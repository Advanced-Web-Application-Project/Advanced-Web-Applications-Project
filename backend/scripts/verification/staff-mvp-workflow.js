import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { helsinkiLocalMinute } from "./staff-mvp-fixture.js";

// Real HTTP/Express/PostgreSQL acceptance. Cookies, CSRF tokens, retry keys and
// private hold credentials remain in memory and are never included in evidence.
export async function verifyStaffMvpWorkflow(fixture, staffOrigin) {
  const examples = [],
    sessions = {};
  async function request(
    path,
    { method = "GET", body, session, headers = {} } = {},
  ) {
    const response = await fetch(fixture.apiOrigin + "/api" + path, {
      method,
      headers: {
        Origin: staffOrigin,
        ...(body ? { "Content-Type": "application/json" } : {}),
        ...(session
          ? { Cookie: session.cookie, "X-CSRF-Token": session.csrf }
          : {}),
        ...headers,
      },
      body: body ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(10000),
    });
    return {
      status: response.status,
      body: await response.json(),
      cookie: response.headers.get("set-cookie")?.split(";")[0],
    };
  }
  for (const [key, account] of Object.entries(fixture.accounts)) {
    const result = await request("/staff/login", {
      method: "POST",
      body: { email: account.email, password: account.password },
      headers: { "X-RIO-Staff": "1" },
    });
    assert.equal(result.status, 200, "Fixture account signs in");
    sessions[key] = { cookie: result.cookie, csrf: result.body.data.csrfToken };
  }
  const admin = sessions.administrator;
  const made = await request("/films", {
    method: "POST",
    session: admin,
    body: {
      title: "Staff MVP verified film",
      runtimeMinutes: 85,
      description: "Synthetic staff verification film.",
    },
  });
  assert.equal(made.status, 201);
  const edited = await request("/films/" + made.body.data.id, {
    method: "PUT",
    session: admin,
    body: {
      title: "Staff MVP verified film — edited",
      runtimeMinutes: 90,
      description: "Retained manual film, edited through real API.",
      expectedVersion: made.body.data.version,
    },
  });
  assert.equal(edited.status, 200);
  const target = fixture.scenarios[0],
    localStart = helsinkiLocalMinute(
      new Date(Date.parse(target.screeningTime) + 3 * 3600000),
    );
  const created = await request("/staff/screenings", {
    method: "POST",
    session: admin,
    body: {
      cityId: target.city_id,
      screenId: target.id,
      filmId: edited.body.data.id,
      filmVersion: edited.body.data.version,
      localStart,
    },
  });
  assert.equal(created.status, 201);
  const publicShows = await request("/screenings?screenId=" + target.id);
  assert.ok(
    publicShows.body.data.some(
      (s) => s.id === created.body.data.id && s.film_id === edited.body.data.id,
    ),
  );
  const occupancy = await request("/staff/screenings/" + created.body.data.id, {
    session: admin,
  });
  assert.equal(
    occupancy.body.data.availability.seated.available,
    target.capacity - 1,
  );
  assert.equal(occupancy.body.data.availability.wheelchair.available, 10);
  const originalTickets = (
    await fixture.pool.query(
      "SELECT id,booking_id,seat_id,price_id,amount_charged FROM tickets WHERE booking_id=ANY($1::int[]) ORDER BY id",
      [fixture.scenarios.map((s) => s.fixturePaidBookingId)],
    )
  ).rows;
  const price = await request("/staff/prices", { session: admin }),
    adult = price.body.data.find((p) => p.category === "adult");
  const changed = await request("/prices", {
    method: "PUT",
    session: admin,
    body: {
      category: "adult",
      amountCents: 1201,
      expectedVersion: adult.version,
    },
  });
  assert.equal(changed.status, 200);
  const prices = await request("/prices");
  assert.equal(
    prices.body.data.find((p) => p.category === "child").amount_cents,
    601,
  );
  assert.deepEqual(
    (
      await fixture.pool.query(
        "SELECT id,booking_id,seat_id,price_id,amount_charged FROM tickets WHERE booking_id=ANY($1::int[]) ORDER BY id",
        [fixture.scenarios.map((s) => s.fixturePaidBookingId)],
      )
    ).rows,
    originalTickets,
  );
  examples.push({
    workflow: "administrator",
    filmId: edited.body.data.id,
    screeningId: created.body.data.id,
    filmVersion: edited.body.data.version,
    screenId: target.id,
    automaticCEO: true,
    adultCents: 1201,
    childCents: 601,
    historicalFixtureChargesUnchanged: true,
  });
  for (const key of ["oulu", "tampere"]) {
    const account = fixture.accounts[key],
      session = sessions[key],
      scenario = fixture.scenarios.find(
        (s) =>
          s.city_id === account.cityId &&
          s.capacity === (key === "oulu" ? 100 : 200),
      );
    const date = scenario.localStart.slice(0, 10);
    const list = await request(
      `/staff/screenings?dateFrom=${date}&dateTo=${date}`,
      { session },
    );
    assert.equal(list.status, 200);
    assert.ok(
      list.body.data.screenings.every((s) => s.city_id === account.cityId),
    );
    assert.equal(list.body.data.cities.length, 1);
    const other = fixture.scenarios.find((s) => s.city_id !== account.cityId);
    assert.equal(
      (await request("/staff/screenings/" + other.screeningId, { session }))
        .status,
      404,
    );
    assert.equal(
      (
        await request(
          `/staff/screenings?cityId=${other.city_id}&dateFrom=${date}&dateTo=${date}`,
          { session },
        )
      ).status,
      403,
    );
    assert.equal((await request("/staff/films", { session })).status, 403);
    assert.equal(
      (
        await request("/films", {
          method: "POST",
          session,
          body: { title: "Forbidden", runtimeMinutes: 90 },
        })
      ).status,
      403,
    );
    assert.equal(
      (
        await request("/prices", {
          method: "PUT",
          session,
          body: { category: "adult", amountCents: 900, expectedVersion: 1 },
        })
      ).status,
      403,
    );
    assert.equal(
      (
        await request("/staff/screenings", {
          method: "POST",
          session,
          body: {
            cityId: scenario.city_id,
            screenId: scenario.id,
            filmId: scenario.filmId,
            filmVersion: 1,
            localStart,
          },
        })
      ).status,
      403,
    );
    const input = {
      screeningId: scenario.screeningId,
      seatId: scenario.manualPlaces,
      clientEmail: `assisted-${key}@example.invalid`,
    };
    const quote = await request("/staff/reservations/quote", {
      method: "POST",
      session,
      body: input,
    });
    assert.equal(quote.status, 200);
    assert.equal(quote.body.data.totalCents, 1802);
    const retryKey = randomBytes(32).toString("base64url"),
      body = { ...input, expectedQuote: quote.body.data.quoteFingerprint };
    const confirm = () =>
      request("/staff/reservations", {
        method: "POST",
        session,
        body,
        headers: { "Idempotency-Key": retryKey },
      });
    const reserved = await confirm();
    assert.equal(reserved.status, 201);
    const repeat = await confirm();
    assert.equal(repeat.body.data.bookingId, reserved.body.data.bookingId);
    assert.equal(repeat.body.data.expiresAt, reserved.body.data.expiresAt);
    assert.equal(
      Date.parse(scenario.screeningTime) -
        Date.parse(reserved.body.data.expiresAt),
      7200000,
    );
    const stored = (
      await fixture.pool.query(
        "SELECT guest_email,user_id,booking_type,staff_actor_user_id,staff_expires_at FROM bookings WHERE id=$1",
        [reserved.body.data.bookingId],
      )
    ).rows[0];
    assert.equal(stored.guest_email, input.clientEmail);
    assert.equal(stored.user_id, null);
    assert.equal(stored.booking_type, "customer");
    assert.equal(stored.staff_actor_user_id, account.id);
    assert.equal(
      stored.staff_expires_at.toISOString(),
      reserved.body.data.expiresAt,
    );
    const bookingView = await request(
      `/staff/screenings/${scenario.screeningId}/bookings/${reserved.body.data.bookingId}`,
      { session },
    );
    assert.equal(bookingView.status, 200);
    const seats = await request(
      `/seats?screenId=${scenario.id}&screeningId=${scenario.screeningId}`,
    );
    assert.ok(
      scenario.manualPlaces.every(
        (p) => seats.body.data.find((s) => s.id === p.seatId).isBooked,
      ),
    );
    const availability = await request(
      `/seats/availability?screenId=${scenario.id}&screeningId=${scenario.screeningId}`,
    );
    assert.equal(
      availability.body.data.seated.available,
      scenario.capacity - 3,
    );
    assert.equal(availability.body.data.wheelchair.available, 8);
    examples.push({
      workflow: "cashier",
      city: scenario.city,
      capacity: scenario.capacity,
      screenId: scenario.id,
      screeningId: scenario.screeningId,
      bookingId: reserved.body.data.bookingId,
      actorUserId: account.id,
      contactSeparateFromActor: true,
      storedExpiry: reserved.body.data.expiresAt,
      showtime: scenario.screeningTime,
      totalCents: 1802,
      places: quote.body.data.tickets.map((t) => ({
        seatId: t.seatId,
        label: t.displayLabel,
        category: t.category,
        amountCharged: t.amountCharged,
      })),
      customerAvailability: availability.body.data,
      wrongCityAndAdminWritesRejected: true,
      idempotentRetryPreservedDeadline: true,
    });
  }
  assert.equal((await request("/bookings")).status, 401);
  const source = fixture.scenarios[0];
  const free = (
    await fixture.pool.query(
      "SELECT id,display_label FROM seats WHERE screen_id=$1 AND display_label IN ('4','W2')",
      [source.id],
    )
  ).rows;
  const selection = {
    screeningId: source.screeningId,
    seatId: free.map((s) => ({
      seatId: s.id,
      category: s.display_label === "W2" ? "child" : "adult",
    })),
  };
  const oldQuote = await request("/bookings/quote", {
    method: "POST",
    body: selection,
  });
  assert.equal(oldQuote.status, 200);
  const current = await request("/staff/prices", { session: admin });
  assert.equal(
    (
      await request("/prices", {
        method: "PUT",
        session: admin,
        body: {
          category: "adult",
          amountCents: 1203,
          expectedVersion: current.body.data.find((p) => p.category === "adult")
            .version,
        },
      })
    ).status,
    200,
  );
  const count = async () =>
      (await fixture.pool.query("SELECT count(*)::int AS n FROM bookings"))
        .rows[0].n,
    before = await count();
  const stale = await request("/bookings", {
    method: "POST",
    body: {
      ...selection,
      clientEmail: "guest@example.invalid",
      expectedQuote: oldQuote.body.data.quoteFingerprint,
    },
    headers: { "Idempotency-Key": randomBytes(32).toString("base64url") },
  });
  assert.equal(stale.status, 409);
  assert.equal(stale.body.code, "QUOTE_CHANGED");
  assert.equal(await count(), before);
  const quote = await request("/bookings/quote", {
      method: "POST",
      body: selection,
    }),
    retryKey = randomBytes(32).toString("base64url");
  const body = {
    ...selection,
    clientEmail: "guest@example.invalid",
    expectedQuote: quote.body.data.quoteFingerprint,
  };
  const hold = await request("/bookings", {
    method: "POST",
    body,
    headers: { "Idempotency-Key": retryKey },
  });
  assert.equal(hold.status, 201);
  const again = await request("/bookings", {
    method: "POST",
    body,
    headers: { "Idempotency-Key": retryKey },
  });
  assert.equal(again.body.data.bookingId, hold.body.data.bookingId);
  assert.equal(
    (
      await request("/bookings/" + hold.body.data.bookingId, {
        method: "DELETE",
        headers: { Authorization: "Bearer " + hold.body.data.holdToken },
      })
    ).status,
    200,
  );
  examples.push({
    workflow: "guest regression",
    staleQuoteRejectedWithoutAllocation: true,
    totalCents: quote.body.data.totalCents,
    retryRecoveredSameHold: true,
    ownedReleaseSucceeded: true,
  });
  assert.equal(
    (
      await fixture.pool.query(
        "SELECT count(*)::int AS n FROM booking_payments",
      )
    ).rows[0].n,
    0,
  );
  return {
    verifiedAt: new Date().toISOString(),
    scope:
      "First #98 local operational milestone; real HTTP/Express/PostgreSQL, not browser completion.",
    paidState:
      "Synthetic fixture-only state; zero payment-provider ledger rows.",
    examples,
    deferred: [
      "Simultaneous cross-channel allocation/gap race acceptance",
      "Fresh-context third-party-blocked poster/upload/reservation workflow",
      "Media replacement/persistence and deployed verification",
      "Complete responsive/keyboard/error/retry/empty-state audit",
    ],
  };
}
