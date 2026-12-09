import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { createMvpRequest } from "./staff-mvp-client.js";
import { helsinkiLocalMinute } from "./staff-mvp-fixture.js";

async function signIn(request, account) {
  const result = await request("/staff/login", {
    method: "POST",
    body: { email: account.email, password: account.password },
    headers: { "X-RIO-Staff": "1" },
  });
  assert.equal(result.status, 200);
  return { cookie: result.cookie, csrf: result.body.data.csrfToken };
}

// Setup only. Allocations use existing services; paid/elapsed fixture history
// is explicitly simulated inside the generated database, never retained data.
export async function createStaffAuditScenarios(fixture, staffOrigin) {
  const request = createMvpRequest(fixture.apiOrigin, staffOrigin);
  const admin = await signIn(request, fixture.accounts.administrator);
  const scenarios = [];
  for (const original of [fixture.scenarios[0], fixture.scenarios.at(-1)]) {
    const localStart = helsinkiLocalMinute(
      new Date(Date.parse(original.screeningTime) + 8 * 3600000),
    );
    const created = await request("/staff/screenings", {
      method: "POST",
      session: admin,
      body: {
        cityId: original.city_id,
        screenId: original.id,
        filmId: original.filmId,
        filmVersion: 1,
        localStart,
      },
    });
    assert.equal(created.status, 201);
    const screeningId = created.body.data.id;
    const seats = (
      await fixture.pool.query(
        "SELECT id,display_label FROM seats WHERE screen_id=$1",
        [original.id],
      )
    ).rows;
    const place = (label) => ({
      seatId: seats.find((s) => s.display_label === label).id,
      category: label.startsWith("W") ? "child" : "adult",
    });
    async function allocate(labels, staff, email) {
      const body = {
        screeningId,
        clientEmail: email,
        seatId: labels.map(place),
      };
      const q = await request(
        staff ? "/staff/reservations/quote" : "/bookings/quote",
        {
          method: "POST",
          body,
          session: staff ? admin : undefined,
          origin: staff ? staffOrigin : fixture.customerOrigin,
        },
      );
      assert.equal(q.status, 200);
      const made = await request(staff ? "/staff/reservations" : "/bookings", {
        method: "POST",
        session: staff ? admin : undefined,
        origin: staff ? staffOrigin : fixture.customerOrigin,
        body: { ...body, expectedQuote: q.body.data.quoteFingerprint },
        headers: { "Idempotency-Key": randomBytes(32).toString("base64url") },
      });
      assert.equal(made.status, 201);
      return made.body.data.bookingId;
    }
    const paid = await allocate(
      ["2", "W10"],
      false,
      "audit-paid@example.invalid",
    );
    await fixture.pool.query("UPDATE bookings SET status='paid' WHERE id=$1", [
      paid,
    ]);
    const reserved = await allocate(
      ["3"],
      true,
      "audit-reserved@example.invalid",
    );
    const hold = await allocate(
      ["4", "W1"],
      false,
      "audit-hold@example.invalid",
    );
    const expired = await allocate(
      ["5", "W2"],
      false,
      "audit-expired@example.invalid",
    );
    await expireAuditHold(fixture, expired);
    scenarios.push({
      ...original,
      screeningId,
      localStart,
      screeningTime: created.body.data.screening_time,
      bookings: { paid, reserved, hold, expired },
      places: Object.fromEntries(
        [
          "1",
          "2",
          "3",
          "4",
          "5",
          "6",
          "7",
          "8",
          "9",
          "10",
          "W1",
          "W2",
          "W10",
        ].map((label) => [label, place(label).seatId]),
      ),
    });
  }
  await request("/staff/logout", { method: "POST", session: admin });
  return scenarios;
}

async function expireAuditHold(fixture, bookingId) {
  return fixture.pool.query(
    `WITH clock AS (SELECT clock_timestamp() AS n)
    UPDATE bookings SET hold_created_at=clock.n-interval '6 minutes',hold_expires_at=clock.n-interval '1 minute',expiry_time=(clock.n-interval '1 minute') AT TIME ZONE 'Europe/Helsinki' FROM clock WHERE id=$1 RETURNING id`,
    [bookingId],
  );
}

export async function verifyStaffMvpAcceptance(fixture, staffOrigin) {
  const request = createMvpRequest(fixture.apiOrigin, staffOrigin),
    examples = [];
  const scenarios = await createStaffAuditScenarios(fixture, staffOrigin);
  const sessions = {};
  for (const key of Object.keys(fixture.accounts))
    sessions[key] = await signIn(request, fixture.accounts[key]);
  async function snapshot() {
    const result = {};
    for (const table of [
      "films",
      "screenings",
      "bookings",
      "tickets",
      "prices",
      "film_change_events",
      "screening_change_events",
    ])
      result[table] = (
        await fixture.pool.query(
          `SELECT md5(COALESCE(jsonb_agg(to_jsonb(row) ORDER BY id)::text,'[]')) AS digest FROM ${table} row`,
        )
      ).rows[0].digest;
    return result;
  }
  const before = await snapshot();
  const own = scenarios[0],
    other = scenarios[1],
    cashier = sessions.oulu,
    admin = sessions.administrator;
  const form = {
    cityId: own.city_id,
    screenId: own.id,
    filmId: own.filmId,
    filmVersion: 1,
    localStart: own.localStart,
  };
  const reservation = {
    screeningId: own.screeningId,
    seatId: [{ seatId: own.places["6"], category: "adult" }],
    clientEmail: "audit-invalid@example.invalid",
  };
  const failures = [
    ["anonymous list", 401, "/staff/screenings", {}],
    [
      "anonymous contact read",
      401,
      `/staff/screenings/${own.screeningId}/bookings/${own.bookings.reserved}`,
      {},
    ],
    [
      "cashier foreign screening",
      404,
      `/staff/screenings/${other.screeningId}`,
      { session: cashier },
    ],
    [
      "cashier foreign contact",
      404,
      `/staff/screenings/${other.screeningId}/bookings/${other.bookings.reserved}`,
      { session: cashier },
    ],
    [
      "foreign filter",
      403,
      `/staff/screenings?cityId=${other.city_id}`,
      { session: cashier },
    ],
    [
      "cashier film write",
      403,
      "/films",
      {
        method: "POST",
        session: cashier,
        body: { title: "Forbidden", runtimeMinutes: 90 },
      },
    ],
    [
      "cashier price write",
      403,
      "/prices",
      {
        method: "PUT",
        session: cashier,
        body: { category: "adult", amountCents: 1000, expectedVersion: 1 },
      },
    ],
    [
      "cashier schedule create",
      403,
      "/staff/screenings",
      { method: "POST", session: cashier, body: form },
    ],
    [
      "cashier schedule edit",
      403,
      `/staff/screenings/${own.screeningId}`,
      {
        method: "PATCH",
        session: cashier,
        body: { ...form, expectedVersion: 1 },
      },
    ],
    [
      "missing csrf",
      403,
      "/staff/screenings",
      { method: "POST", session: { ...admin, csrf: "" }, body: form },
    ],
    [
      "foreign origin",
      403,
      "/staff/screenings",
      {
        method: "POST",
        session: admin,
        origin: "http://untrusted.example.invalid",
        body: form,
      },
    ],
    [
      "malformed detail reference",
      400,
      "/staff/screenings/not-a-number",
      { session: admin },
    ],
    [
      "invalid calendar filter",
      400,
      "/staff/screenings?dateFrom=2030-02-30",
      { session: admin },
    ],
    [
      "client owned deadline",
      400,
      "/staff/reservations/quote",
      {
        method: "POST",
        session: cashier,
        body: { ...reservation, expiresAt: "2099-01-01" },
      },
    ],
    [
      "invalid contact",
      400,
      "/staff/reservations/quote",
      {
        method: "POST",
        session: cashier,
        body: { ...reservation, clientEmail: "bad" },
      },
    ],
    [
      "duplicate place",
      400,
      "/staff/reservations/quote",
      {
        method: "POST",
        session: cashier,
        body: {
          ...reservation,
          seatId: [reservation.seatId[0], reservation.seatId[0]],
        },
      },
    ],
    [
      "six attendee places",
      409,
      "/staff/reservations/quote",
      {
        method: "POST",
        session: cashier,
        body: {
          ...reservation,
          seatId: ["5", "6", "7", "8", "9", "10"].map((l) => ({
            seatId: own.places[l],
            category: "adult",
          })),
        },
      },
    ],
    [
      "CEO selection",
      409,
      "/staff/reservations/quote",
      {
        method: "POST",
        session: cashier,
        body: {
          ...reservation,
          seatId: [{ seatId: own.places["1"], category: "adult" }],
        },
      },
    ],
    [
      "overlapping screening",
      409,
      "/staff/screenings",
      { method: "POST", session: admin, body: form },
    ],
    [
      "forged schedule actor",
      400,
      "/staff/screenings",
      { method: "POST", session: admin, body: { ...form, actor: 1 } },
    ],
    [
      "stale edit revision",
      409,
      `/staff/screenings/${own.screeningId}`,
      {
        method: "PATCH",
        session: admin,
        body: { ...form, expectedVersion: 99 },
      },
    ],
    [
      "booked screening edit",
      409,
      `/staff/screenings/${own.screeningId}`,
      {
        method: "PATCH",
        session: admin,
        body: {
          ...form,
          localStart: helsinkiLocalMinute(
            new Date(Date.parse(own.screeningTime) + 2 * 3600000),
          ),
          expectedVersion: 1,
        },
      },
    ],
  ];
  for (const [kind, status, path, options] of failures) {
    const response = await request(path, options);
    assert.equal(response.status, status, kind);
    assert.equal(response.body.success, false, kind);
    assert.ok(
      !JSON.stringify(response.body).includes("audit-reserved@example.invalid"),
      kind,
    );
    examples.push({ kind, status, code: response.body.code });
  }
  assert.deepEqual(
    await snapshot(),
    before,
    "Every rejected operation preserves application and audit rows",
  );
  for (const scenario of scenarios) {
    const session = scenario.city === "Oulu" ? sessions.oulu : sessions.tampere;
    const detail = await request(`/staff/screenings/${scenario.screeningId}`, {
      session,
    });
    assert.equal(detail.status, 200);
    const state = (label) =>
      detail.body.data.places.find((p) => p.display_label === label)
        .occupancy_state;
    assert.deepEqual(["1", "2", "3", "4", "5", "W1", "W2"].map(state), [
      "ceo",
      "paid",
      "reserved",
      "hold",
      "available",
      "hold",
      "available",
    ]);
    const history = await request(
      `/staff/screenings/${scenario.screeningId}/bookings/${scenario.bookings.expired}`,
      { session },
    );
    assert.equal(history.status, 200);
    const record = history.body.data.bookings[0];
    assert.equal(record.status, "hold");
    assert.equal(record.deadline_elapsed, true);
    assert.equal(record.blocks_places, false);
    assert.equal(record.place_count, 2);
    assert.equal(record.contact_email, "audit-expired@example.invalid");
    const customer = await request(
      `/seats/availability?screenId=${scenario.id}&screeningId=${scenario.screeningId}`,
      { origin: fixture.customerOrigin },
    );
    assert.equal(customer.body.data.seated.available, scenario.capacity - 4);
    assert.equal(customer.body.data.wheelchair.available, 8);
    const publicSeats = await request(
      `/seats?screenId=${scenario.id}&screeningId=${scenario.screeningId}`,
      { origin: fixture.customerOrigin },
    );
    assert.ok(!JSON.stringify(publicSeats.body).includes("audit-"));
    assert.ok(publicSeats.body.data.every((p) => !("occupancy_state" in p)));
    assert.equal(
      (await expireAuditHold(fixture, scenario.bookings.hold)).rowCount,
      1,
    );
    const after = await request(`/staff/screenings/${scenario.screeningId}`, {
      session,
    });
    assert.equal(
      after.body.data.availability.seated.available,
      scenario.capacity - 3,
    );
    assert.equal(after.body.data.availability.wheelchair.available, 9);
    const retained = await request(
      `/staff/screenings/${scenario.screeningId}/bookings/${scenario.bookings.hold}`,
      { session },
    );
    assert.equal(retained.body.data.bookings[0].blocks_places, false);
    assert.equal(retained.body.data.bookings[0].place_count, 2);
    const again = await request(
      `/seats/availability?screenId=${scenario.id}&screeningId=${scenario.screeningId}`,
      { origin: fixture.customerOrigin },
    );
    assert.equal(
      again.body.data.seated.available,
      after.body.data.availability.seated.available,
    );
    assert.equal(
      again.body.data.wheelchair.available,
      after.body.data.availability.wheelchair.available,
    );
    examples.push({
      kind: "occupancy states and retained expiry",
      city: scenario.city,
      capacity: scenario.capacity,
      screeningId: scenario.screeningId,
      states: { 1: "ceo", 2: "paid", 3: "reserved", 4: "hold", 5: "available" },
      expiredHistoryRetained: true,
      expiredHoldsStopBlocking: true,
      customerAndStaffAgree: true,
    });
  }
  return {
    verifiedAt: new Date().toISOString(),
    scope:
      "Real HTTP/Express/PostgreSQL permission, input, scheduling-rejection and occupancy/history audit; browser checks recorded separately",
    rejectedOperationsPreservedApplicationAndAuditRows: true,
    fixturePaidIsSimulated: true,
    examples,
  };
}
