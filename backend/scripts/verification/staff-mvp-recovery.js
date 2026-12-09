import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { mkdtemp, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout } from "node:timers/promises";
import { createMvpRequest } from "./staff-mvp-client.js";
import { helsinkiLocalMinute } from "./staff-mvp-fixture.js";
import { startMvpGateway } from "./staff-mvp-gateway.js";

export async function verifyStaffMvpRecovery(fixture, staffOrigin) {
  const request = createMvpRequest(fixture.apiOrigin, staffOrigin);
  const publicRequest = createMvpRequest(
    fixture.apiOrigin,
    fixture.customerOrigin,
  );
  const sessions = {},
    examples = [];
  async function login(key) {
    const account = fixture.accounts[key];
    const result = await request("/staff/login", {
      method: "POST",
      body: { email: account.email, password: account.password },
      headers: { "X-RIO-Staff": "1" },
    });
    assert.equal(result.status, 200);
    return (sessions[key] = {
      cookie: result.cookie,
      csrf: result.body.data.csrfToken,
    });
  }
  for (const key of Object.keys(fixture.accounts)) await login(key);
  let sequence = 2;
  async function screening(scenario) {
    const created = await request("/staff/screenings", {
      method: "POST",
      session: sessions.administrator,
      body: {
        cityId: scenario.city_id,
        screenId: scenario.id,
        filmId: scenario.filmId,
        filmVersion: 1,
        localStart: helsinkiLocalMinute(
          new Date(
            Date.parse(scenario.screeningTime) + sequence++ * 6 * 3600000,
          ),
        ),
      },
    });
    assert.equal(created.status, 201);
    return created.body.data.id;
  }
  async function selection(scenario, screeningId, labels) {
    const rows = (
      await fixture.pool.query(
        "SELECT id,display_label FROM seats WHERE screen_id=$1 AND display_label=ANY($2::text[])",
        [scenario.id, labels],
      )
    ).rows;
    assert.equal(rows.length, labels.length);
    return {
      screeningId,
      clientEmail: "recovery@example.invalid",
      seatId: rows.map((s) => ({
        seatId: s.id,
        category: s.display_label.startsWith("W") ? "child" : "adult",
      })),
    };
  }
  async function quote(body, session) {
    const result = await (session ? request : publicRequest)(
      session ? "/staff/reservations/quote" : "/bookings/quote",
      { method: "POST", body, session },
    );
    assert.equal(result.status, 200);
    return { ...body, expectedQuote: result.body.data.quoteFingerprint };
  }
  function confirm(
    body,
    session,
    key = randomBytes(32).toString("base64url"),
    transport = session ? request : publicRequest,
  ) {
    return transport(session ? "/staff/reservations" : "/bookings", {
      method: "POST",
      body,
      session,
      headers: { "Idempotency-Key": key },
    });
  }
  async function rows(screeningId) {
    return (
      await fixture.pool.query(
        `SELECT b.id,b.status,b.staff_actor_user_id,b.staff_expires_at,b.staff_quote_snapshot,
       t.id AS ticket_id,t.seat_id,t.ticket_category,t.amount_charged FROM bookings b
       LEFT JOIN tickets t ON t.booking_id=b.id WHERE b.screening_id=$1 AND b.booking_type='customer' ORDER BY b.id,t.id`,
        [screeningId],
      )
    ).rows;
  }
  async function sharedView(scenario, screeningId, session, occupied) {
    const customer = await publicRequest(
      `/seats/availability?screenId=${scenario.id}&screeningId=${screeningId}`,
    );
    const staff = await request(`/staff/screenings/${screeningId}`, {
      session,
    });
    const seats = await publicRequest(
      `/seats?screenId=${scenario.id}&screeningId=${screeningId}`,
    );
    assert.equal(customer.status, 200);
    assert.equal(staff.status, 200);
    assert.equal(seats.status, 200);
    assert.equal(
      customer.body.data.seated.available,
      scenario.capacity -
        1 -
        occupied.filter((p) => p.category === "adult").length,
    );
    assert.equal(
      customer.body.data.wheelchair.available,
      10 - occupied.filter((p) => p.category === "child").length,
    );
    for (const part of ["seated", "wheelchair"])
      assert.equal(
        staff.body.data.availability[part].available,
        customer.body.data[part].available,
      );
    for (const place of occupied)
      assert.equal(
        seats.body.data.find((s) => s.id === place.seatId).isBooked,
        true,
      );
    return {
      seated: customer.body.data.seated.available,
      wheelchair: customer.body.data.wheelchair.available,
    };
  }
  for (const key of ["oulu", "tampere"]) {
    const scenario = fixture.scenarios.find(
      (s) =>
        s.city_id === fixture.accounts[key].cityId &&
        s.capacity === (key === "oulu" ? 100 : 200),
    );
    const session = sessions[key];
    for (const kind of ["same place", "new internal gap"]) {
      const id = await screening(scenario);
      const left = await quote(await selection(scenario, id, ["2"]), session);
      const right = await quote(
        await selection(scenario, id, [kind === "same place" ? "2" : "4"]),
      );
      const blocker = await fixture.pool.connect();
      let pending,
        bothBlocked = false;
      try {
        await blocker.query("BEGIN");
        await blocker.query(
          "SELECT id FROM screens WHERE id=$1 FOR NO KEY UPDATE",
          [scenario.id],
        );
        pending = Promise.all([confirm(left, session), confirm(right)]);
        const deadline = Date.now() + 5000;
        while (Date.now() < deadline) {
          const waiting = (
            await fixture.pool.query(
              "SELECT count(*)::int AS n FROM pg_stat_activity WHERE datname=current_database() AND wait_event_type='Lock' AND query LIKE '%screens%FOR NO KEY UPDATE%'",
            )
          ).rows[0].n;
          if (waiting >= 2) {
            bothBlocked = true;
            break;
          }
          await setTimeout(10);
        }
      } finally {
        await blocker.query("ROLLBACK");
        blocker.release();
      }
      const results = await pending;
      assert.equal(
        bothBlocked,
        true,
        "Both real HTTP mutations overlapped at the shared screen lock",
      );
      assert.deepEqual(results.map((r) => r.status).sort(), [201, 409]);
      const stored = await rows(id);
      assert.equal(stored.length, 1, "Exactly one booking/ticket committed");
      const winner = results[0].status === 201 ? left : right;
      const availability = await sharedView(
        scenario,
        id,
        session,
        winner.seatId,
      );
      examples.push({
        kind,
        city: scenario.city,
        capacity: scenario.capacity,
        screeningId: id,
        bothRequestsObservedWaiting: true,
        statuses: [201, 409],
        committedBookings: 1,
        committedTickets: 1,
        customerAndStaffAvailability: availability,
      });
    }
  }
  const scenario = fixture.scenarios[0],
    session = sessions.oulu;
  const staleId = await screening(scenario);
  const stale = await quote(await selection(scenario, staleId, ["2"]), session);
  const competing = await quote(await selection(scenario, staleId, ["2"]));
  assert.equal((await confirm(competing)).status, 201);
  const before = await rows(staleId);
  const rejected = await confirm(stale, session);
  assert.equal(rejected.status, 409);
  assert.deepEqual(await rows(staleId), before);
  const fresh = await quote(await selection(scenario, staleId, ["3"]), session);
  assert.equal((await confirm(fresh, session)).status, 201);
  examples.push({
    kind: "stale availability",
    screeningId: staleId,
    rejectionStatus: 409,
    noPartialWrites: true,
    explicitNewQuoteAndConfirmation: true,
    customerAndStaffAvailability: await sharedView(scenario, staleId, session, [
      ...stale.seatId,
      ...fresh.seatId,
    ]),
  });

  const priceId = await screening(scenario);
  const reviewed = await quote(
    await selection(scenario, priceId, ["2", "W1"]),
    session,
  );
  const prices = await request("/staff/prices", {
    session: sessions.administrator,
  });
  const adult = prices.body.data.find((p) => p.category === "adult");
  assert.equal(
    (
      await request("/prices", {
        method: "PUT",
        session: sessions.administrator,
        body: {
          category: "adult",
          amountCents: adult.amount_cents + 2,
          expectedVersion: adult.version,
        },
      })
    ).status,
    200,
  );
  const changed = await confirm(reviewed, session);
  assert.equal(changed.status, 409);
  assert.equal(changed.body.code, "QUOTE_CHANGED");
  assert.deepEqual(await rows(priceId), []);
  const updated = await quote(
    await selection(scenario, priceId, ["2", "W1"]),
    session,
  );
  assert.equal((await confirm(updated, session)).status, 201);
  examples.push({
    kind: "staff stale price",
    screeningId: priceId,
    code: changed.body.code,
    noPartialWrites: true,
    explicitNewQuoteAndConfirmation: true,
    customerAndStaffAvailability: await sharedView(
      scenario,
      priceId,
      session,
      updated.seatId,
    ),
  });

  const folder = await mkdtemp(join(tmpdir(), "rio-test-recovery-gateway-"));
  let gateway;
  try {
    await writeFile(
      join(folder, "index.html"),
      "<!doctype html><title>Verification gateway</title>",
    );
    gateway = await startMvpGateway({
      directory: folder,
      getApiOrigin: () => fixture.apiOrigin,
    });
    const proxied = createMvpRequest(gateway.origin, staffOrigin);
    const id = await screening(scenario),
      body = await quote(await selection(scenario, id, ["2", "W1"]), session);
    const key = randomBytes(32).toString("base64url");
    gateway.dropNextReservationResponse();
    await assert.rejects(
      confirm(body, session, key, proxied),
      "The real committed response is lost to the client",
    );
    const committed = await rows(id);
    assert.equal(new Set(committed.map((r) => r.id)).size, 1);
    assert.equal(committed.length, 2);
    await fixture.pool.query(
      "UPDATE staff_sessions SET expire=clock_timestamp()-interval '1 second' WHERE sess->'staff'->>'userId'=$1",
      [String(fixture.accounts.oulu.id)],
    );
    assert.equal((await confirm(body, session, key, proxied)).status, 401);
    assert.deepEqual(await rows(id), committed);
    const renewed = await login("oulu");
    assert.equal(
      (await request("/staff/session", { session: renewed })).status,
      200,
    );
    assert.deepEqual(
      await rows(id),
      committed,
      "Checking/signing in never replays the mutation",
    );
    const recovered = await confirm(body, renewed, key, proxied);
    assert.equal(recovered.status, 201);
    assert.equal(recovered.body.data.bookingId, committed[0].id);
    assert.deepEqual(
      await rows(id),
      committed,
      "Retry preserves tickets, quote, actor and deadline",
    );
    assert.deepEqual(gateway.faultEvidence(), {
      droppedCommittedResponses: 1,
      matchedRetries: 1,
    });
    assert.equal(
      (await request("/staff/logout", { method: "POST", session: renewed }))
        .status,
      200,
    );
    assert.equal((await confirm(body, renewed, key)).status, 401);
    assert.deepEqual(await rows(id), committed);
    examples.push({
      kind: "committed response loss and session recovery",
      screeningId: id,
      bookingId: committed[0].id,
      realResponseDropped: true,
      expiredAndLoggedOutSessionRejected: true,
      signInDidNotReplay: true,
      explicitRetryReturnedOriginal: true,
      storedSnapshotUnchanged: true,
      ...gateway.faultEvidence(),
      customerAndStaffAvailability: await sharedView(
        scenario,
        id,
        sessions.administrator,
        body.seatId,
      ),
    });
  } finally {
    await gateway?.close();
    await rm(folder, { recursive: true, force: true });
  }
  return {
    verifiedAt: new Date().toISOString(),
    scope:
      "Real overlapping HTTP/Express/PostgreSQL mutations and committed-response fault; browser verification recorded separately",
    examples,
  };
}
