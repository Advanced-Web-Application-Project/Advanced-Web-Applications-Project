import { createBookingsRepository } from "../src/features/bookings/bookingsRepository.js";
import test from "node:test";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import {
  createBookingsService,
  parseStaffReservation,
} from "../src/features/bookings/bookingsService.js";
import { createStaffActor } from "../src/features/staff/staffAccess.js";
import {
  createClient,
  assertIsolatedDevelopment,
  assertConnectedLocalTarget,
} from "../scripts/database/connection.js";
import { migrateDatabase } from "../scripts/database/migrate.js";
import { seedBrowsing } from "../scripts/database/seed-browsing.js";
import { seedInventory } from "../scripts/database/seed-inventory.js";
import { seedDemoPrices } from "../scripts/database/seed-demo-prices.js";
import { manageStaff } from "../scripts/database/manage-staff.js";
import { startServer } from "../src/server.js";
const key = () => randomBytes(32).toString("base64url");
const valid = {
  screeningId: 1,
  seatId: [2],
  clientEmail: "guest@example.invalid",
};
test("staff input counts wheelchair attendees, rejects forged policy and requires explicit review", () => {
  assert.equal(
    parseStaffReservation({
      ...valid,
      seatId: [{ seatId: 101, category: "CHILD" }],
    }).items[0].category,
    "child",
  );
  for (const extra of [
    { role: "administrator" },
    { cityId: 1 },
    { totalCents: 0 },
    { expiresAt: "2099-01-01" },
    { userId: 1 },
    { createdBy: 1 },
  ])
    assert.throws(() => parseStaffReservation({ ...valid, ...extra }), {
      status: 400,
    });
  assert.throws(
    () => parseStaffReservation({ ...valid, seatId: [2, 3, 4, 5, 6, 101] }),
    { code: "IMMEDIATE_PAYMENT_REQUIRED" },
  );
  assert.throws(
    () =>
      parseStaffReservation({
        ...valid,
        seatId: [{ seatId: 2, amountCharged: 0 }],
      }),
    { status: 400 },
  );
  assert.throws(() => parseStaffReservation(valid, true), {
    code: "QUOTE_REQUIRED",
  });
});
test("a role-shaped object cannot create/quote; active replay does not reprice or reapply the three-hour creation gate", async () => {
  const actor = createStaffActor({
    id: 1,
    role: "cashier",
    permitted_city_id: 1,
  });
  const s = createBookingsService({});
  await assert.rejects(
    s.quoteStaffReservation(valid, { role: "administrator" }),
    { code: "STAFF_FORBIDDEN" },
  );
  await assert.rejects(
    s.createStaffReservation(
      { ...valid, expectedQuote: "a".repeat(64) },
      key(),
      { role: "administrator" },
    ),
    { code: "STAFF_FORBIDDEN" },
  );
  const booking = {
    id: 7,
    screening_id: 1,
    staff_actor_user_id: 1,
    status: "reserved",
    staff_expires_at: new Date("2030-01-15T12:00:00Z"),
    staff_created_at: new Date("2030-01-15T11:00:00Z"),
    staff_quote_snapshot: {
      totalCents: 1200,
      tickets: [
        { seatId: 2, priceId: 1, category: "adult", amountCharged: 1200 },
      ],
    },
  };
  // Use the service's normal request fingerprint; no SQL or wall-clock injection.
  const { fingerprintHoldRequest, parseBookingRequest } =
    await import("../src/features/bookings/bookingsService.js");
  const body = { ...valid, expectedQuote: "a".repeat(64) };
  booking.staff_request_fingerprint = fingerprintHoldRequest(
    parseBookingRequest(body),
  );
  const replay = createBookingsService({
    transaction: (run) =>
      run(null, {
        lockStaffActor: async () => true,
        lockRequestKey: async () => {},
        findStaffReservation: async () => ({ id: 7 }),
        lockBooking: async () => booking,
        reservationWindow: async () => ({
          eligible: false,
          as_of: new Date("2030-01-15T11:59:59Z"),
        }),
      }),
  });
  const result = await replay.createStaffReservation(body, key(), actor);
  assert.equal(result.bookingId, 7);
  assert.equal(result.totalCents, 1200);
  booking.staff_expires_at = new Date("2030-01-15T11:00:00Z");
  await assert.rejects(replay.createStaffReservation(body, key(), actor), {
    code: "RESERVATION_NOT_ACTIVE",
  });

  assert.ok(!("priceId" in result.tickets[0]));
});
const databaseUrl = process.env.TEST_DATABASE_URL;
test(
  "real PostgreSQL staff reservation API, isolation, atomic allocation and immutable history",
  { skip: !databaseUrl, timeout: 90000 },
  async (t) => {
    const mode = "isolated-development",
      parent = assertIsolatedDevelopment(databaseUrl, mode),
      admin = createClient(databaseUrl);
    await admin.connect();
    await assertConnectedLocalTarget(admin, parent);
    const name = `rio_test_staff_reserve_${process.pid}`,
      url = new URL(databaseUrl);
    url.pathname = "/" + name;
    let c, runtime;
    t.after(async () => {
      await runtime?.shutdown();
      await c?.end();
      await admin.query(`DROP DATABASE IF EXISTS ${name} WITH (FORCE)`);
      await admin.end();
    });
    await admin.query(`CREATE DATABASE ${name}`);
    const target = { databaseUrl: url.href, mode };
    await migrateDatabase(target);
    await seedBrowsing(target);
    await seedInventory(target);
    await seedDemoPrices(target);
    c = createClient(url.href);
    await c.connect();
    const accounts = {};
    for (const [label, role, city] of [
      ["admin", "administrator"],
      ["oulu", "cashier", "Oulu"],
      ["tampere", "cashier", "Tampere"],
    ]) {
      const password = key(),
        email = label + "@example.invalid";
      await manageStaff({
        ...target,
        input: { action: "provision", role, email, ...(city ? { city } : {}) },
        readPassword: () => password,
      });
      accounts[label] = { email, password };
    }
    const staffOrigin = "http://127.0.0.1:5188",
      customerOrigin = "http://127.0.0.1:5173";
    runtime = await startServer({
      host: "127.0.0.1",
      config: {
        databaseUrl: url.href,
        frontendUrl: customerOrigin,
        port: 0,
        staff: {
          origin: staffOrigin,
          secret: key(),
          secureCookies: false,
          trustProxyHops: 0,
        },
      },
    });
    const base = `http://127.0.0.1:${runtime.server.address().port}`,
      sessions = {};
    async function request(
      path,
      {
        method = "GET",
        body,
        session,
        token = true,
        headers = {},
        origin = staffOrigin,
      } = {},
    ) {
      const res = await fetch(base + "/api" + path, {
        method,
        headers: {
          Origin: origin,
          ...(body ? { "Content-Type": "application/json" } : {}),
          ...(session
            ? {
                Cookie: session.cookie,
                ...(token ? { "X-CSRF-Token": session.csrf } : {}),
              }
            : {}),
          ...headers,
        },
        ...(body ? { body: JSON.stringify(body) } : {}),
      });
      return {
        status: res.status,
        body: await res.json(),
        cookie: res.headers.get("set-cookie"),
        cache: res.headers.get("cache-control"),
      };
    }
    for (const [label, body] of Object.entries(accounts)) {
      const res = await request("/staff/login", {
        method: "POST",
        body,
        headers: { "X-RIO-Staff": "1" },
      });
      assert.equal(res.status, 200);
      sessions[label] = {
        cookie: res.cookie.split(";")[0],
        csrf: res.body.data.csrfToken,
      };
    }
    const screens = (
      await c.query(
        "SELECT s.*,c.name AS city FROM screens s JOIN cities c ON c.id=s.city_id ORDER BY s.id",
      )
    ).rows;
    async function show(capacity = 100, city = "Oulu", hours = 6) {
      const screen = screens.find(
        (s) => s.capacity === capacity && s.city === city,
      );
      return (
        await c.query(
          "INSERT INTO screenings(film_id,screen_id,screening_time) SELECT min(id),$1,(clock_timestamp()+$2*interval '1 hour') AT TIME ZONE 'Europe/Helsinki' FROM films RETURNING *",
          [screen.id, hours],
        )
      ).rows[0];
    }
    async function bodyFor(sc, labels = ["2"], categories = {}) {
      const seats = (
        await c.query(
          "SELECT id,display_label FROM seats WHERE screen_id=$1 AND display_label=ANY($2::text[]) ORDER BY id",
          [sc.screen_id, labels],
        )
      ).rows;
      return {
        screeningId: sc.id,
        clientEmail: "assisted@example.invalid",
        seatId: seats.map((s) => ({
          seatId: s.id,
          category: categories[s.display_label] ?? "adult",
        })),
      };
    }
    const quote = (body, session = sessions.admin) =>
      request("/staff/reservations/quote", { method: "POST", body, session });
    const reserve = (
      body,
      expectedQuote,
      identity = key(),
      session = sessions.admin,
    ) =>
      request("/staff/reservations", {
        method: "POST",
        body: { ...body, expectedQuote },
        session,
        headers: { "Idempotency-Key": identity },
      });
    await t.test(
      "session, CSRF and current city scope are enforced before allocation",
      async () => {
        const sc = await show(),
          body = await bodyFor(sc);
        assert.equal(
          (await request("/staff/reservations/quote", { method: "POST", body }))
            .status,
          401,
        );
        assert.equal(
          (
            await request("/staff/reservations/quote", {
              method: "POST",
              body,
              session: sessions.admin,
              token: false,
            })
          ).status,
          403,
        );
        const q = await quote(body);
        assert.equal(q.status, 200);
        assert.equal(q.cache, "no-store");
        assert.equal(
          (
            await request("/staff/reservations", {
              method: "POST",
              body: { ...body, expectedQuote: q.body.data.quoteFingerprint },
              session: sessions.admin,
              token: false,
            })
          ).status,
          403,
        );
        for (const [city, label, foreign] of [
          ["Oulu", "oulu", "tampere"],
          ["Tampere", "tampere", "oulu"],
        ]) {
          const other = await show(100, city),
            b = await bodyFor(other);
          const ownQuote = await quote(b, sessions[label]);
          assert.equal(ownQuote.status, 200);
          assert.equal((await quote(b, sessions.admin)).status, 200);
          assert.equal(
            (
              await reserve(
                b,
                ownQuote.body.data.quoteFingerprint,
                key(),
                sessions[label],
              )
            ).status,
            201,
          );
          assert.equal((await quote(b, sessions[foreign])).status, 404);
          assert.equal(
            (
              await reserve(
                b,
                q.body.data.quoteFingerprint,
                key(),
                sessions[foreign],
              )
            ).status,
            404,
          );
        }
        assert.equal(
          (
            await reserve(
              body,
              q.body.data.quoteFingerprint,
              undefined,
              sessions.admin,
            )
          ).status,
          201,
        );
      },
    );
    let created, createdBody, createdKey, createdQuote;
    await t.test(
      "both capacities persist adult/child wheelchair quotes, exact deadline and separate audit actor; retry is private and atomic",
      async () => {
        for (const capacity of [100, 200]) {
          const sc = await show(capacity),
            body = await bodyFor(sc, ["2", "3", "W1"], { W1: "child" }),
            q = await quote(body);
          assert.equal(q.status, 200);
          assert.equal(q.body.data.totalCents, 3000);
          assert.equal(
            Date.parse(q.body.data.screeningTime) -
              Date.parse(q.body.data.expiresAt),
            7200000,
          );
          assert.ok(
            q.body.data.tickets.some(
              (t) => t.displayLabel === "W1" && t.isWheelchair,
            ),
          );
          const identity = key(),
            results = await Promise.all([
              reserve(body, q.body.data.quoteFingerprint, identity),
              reserve(body, q.body.data.quoteFingerprint, identity),
            ]);
          assert.deepEqual(
            results.map((r) => r.status),
            [201, 201],
          );
          assert.deepEqual(results[0].body.data, results[1].body.data);
          const result = results[0].body.data;
          assert.equal(result.status, "reserved");
          assert.equal(result.paymentStatus, "unpaid");
          assert.equal(result.totalCents, 3000);
          assert.equal(result.tickets.length, 3);
          assert.ok(!JSON.stringify(result).includes(identity));
          assert.ok(!JSON.stringify(result).includes("staff_request"));
          assert.ok(!JSON.stringify(result).includes("priceId"));
          const stored = (
            await c.query(
              "SELECT b.*,u.email AS actor_email FROM bookings b JOIN users u ON u.id=b.staff_actor_user_id WHERE b.id=$1",
              [result.bookingId],
            )
          ).rows[0];
          assert.equal(stored.user_id, null);
          assert.equal(stored.guest_email, body.clientEmail);
          assert.equal(stored.actor_email, accounts.admin.email);
          assert.equal(stored.hold_token_hash, null);
          const read = await request(
            `/staff/screenings/${sc.id}/bookings/${result.bookingId}`,
            { session: sessions.admin },
          );
          assert.equal(
            read.body.data.bookings[0].contact_email,
            body.clientEmail,
          );
          assert.equal(read.body.data.bookings[0].total_cents, 3000);
          const seats = await request(
            `/seats?screenId=${sc.screen_id}&screeningId=${sc.id}`,
            { origin: customerOrigin },
          );
          for (const t of result.tickets)
            assert.equal(
              seats.body.data.find((s) => s.id === t.seatId).isBooked,
              true,
            );
          if (capacity === 100) {
            created = result;
            createdBody = body;
            createdKey = identity;
            createdQuote = q.body.data.quoteFingerprint;
          }
        }
      },
    );
    await t.test(
      "forged fields, duplicate/foreign/CEO/unavailable places, count and timing fail without allocation",
      async () => {
        const sc = await show(),
          body = await bodyFor(sc);
        for (const extra of [
          { role: "administrator" },
          { cityId: 1 },
          { amountCharged: 1 },
          { expiry_time: "2099-01-01" },
          { userId: 1 },
        ])
          assert.equal((await quote({ ...body, ...extra })).status, 400);
        assert.equal(
          (await quote(await bodyFor(sc, ["2", "3", "4", "5", "6", "W1"]))).body
            .code,
          "IMMEDIATE_PAYMENT_REQUIRED",
        );
        assert.equal(
          (await quote({ ...body, seatId: [body.seatId[0], body.seatId[0]] }))
            .status,
          400,
        );
        const foreign = await bodyFor(await show(100, "Tampere"));
        assert.equal(
          (await quote({ ...body, seatId: foreign.seatId })).status,
          409,
        );
        assert.equal((await quote(await bodyFor(sc, ["1"]))).status, 409);
        const late = await bodyFor(await show(100, "Oulu", 2.9));
        assert.equal(
          (await quote(late)).body.code,
          "IMMEDIATE_PAYMENT_REQUIRED",
        );
        assert.equal(
          (await reserve(body, "a".repeat(64))).body.code,
          "QUOTE_CHANGED",
        );
        assert.equal(
          (
            await request("/staff/reservations", {
              method: "POST",
              body,
              session: sessions.admin,
            })
          ).body.code,
          "QUOTE_REQUIRED",
        );
        const q = await quote(body);
        assert.equal(
          (
            await request("/staff/reservations", {
              method: "POST",
              body: { ...body, expectedQuote: q.body.data.quoteFingerprint },
              session: sessions.admin,
            })
          ).body.code,
          "IDEMPOTENCY_KEY_REQUIRED",
        );
        assert.equal(
          (
            await request("/bookings", {
              method: "POST",
              body: { ...body, status: "reserved" },
              origin: customerOrigin,
            })
          ).body.data.status,
          "hold",
        );
        assert.equal((await quote(body)).status, 409);
      },
    );
    await t.test(
      "quote changes require explicit review; retry conflict and guest release never mutate reservations",
      async () => {
        const wrong = await reserve(
          { ...createdBody, clientEmail: "different@example.invalid" },
          createdQuote,
          createdKey,
        );
        assert.equal(wrong.body.code, "IDEMPOTENCY_KEY_CONFLICT");
        const publicRelease = await request(`/bookings/${created.bookingId}`, {
          method: "DELETE",
          headers: { Authorization: `Bearer ${createdKey}` },
          origin: customerOrigin,
        });
        assert.equal(publicRelease.status, 404);
        const sc = await show(),
          body = await bodyFor(sc),
          q = await quote(body);
        await c.query(
          "UPDATE prices SET amount_cents=1201 WHERE category='adult' AND is_current",
        );
        assert.equal(
          (await reserve(body, q.body.data.quoteFingerprint)).body.code,
          "QUOTE_CHANGED",
        );
        const fresh = await quote(body);
        assert.equal(fresh.body.data.totalCents, 1201);
        assert.equal(
          (await reserve(body, fresh.body.data.quoteFingerprint)).status,
          201,
        );
        assert.equal(
          (await reserve(createdBody, createdQuote, createdKey)).body.data
            .totalCents,
          3000,
        );
        await c.query(
          "UPDATE prices SET amount_cents=1200 WHERE category='adult' AND is_current",
        );
      },
    );
    await t.test(
      "session loss rejects a mutation; explicit authenticated retry returns the original reservation",
      async () => {
        const old = sessions.admin;
        assert.equal(
          (await request("/staff/logout", { method: "POST", session: old }))
            .status,
          200,
        );
        assert.equal(
          (await reserve(createdBody, createdQuote, createdKey, old)).status,
          401,
        );
        const signed = await request("/staff/login", {
          method: "POST",
          body: accounts.admin,
          headers: { "X-RIO-Staff": "1" },
        });
        sessions.admin = {
          cookie: signed.cookie.split(";")[0],
          csrf: signed.body.data.csrfToken,
        };
        assert.equal(
          (await reserve(createdBody, createdQuote, createdKey)).body.data
            .bookingId,
          created.bookingId,
        );
      },
    );
    await t.test(
      "staff/customer and staff/staff races share atomic allocation and same-row gap rules",
      async () => {
        for (const [kind, rightLabel] of [
          ["staff", "2"],
          ["customer", "2"],
          ["customer", "4"],
        ]) {
          const sc = await show(),
            left = await bodyFor(sc, ["2"]),
            right = await bodyFor(sc, [rightLabel]);
          const q1 = await quote(left),
            q2 =
              kind === "staff"
                ? await quote(right)
                : await request("/bookings/quote", {
                    method: "POST",
                    body: right,
                    origin: customerOrigin,
                  });
          assert.equal(q1.status, 200);
          assert.equal(q2.status, 200);
          const results = await Promise.all([
            reserve(left, q1.body.data.quoteFingerprint),
            kind === "staff"
              ? reserve(right, q2.body.data.quoteFingerprint)
              : request("/bookings", {
                  method: "POST",
                  body: {
                    ...right,
                    expectedQuote: q2.body.data.quoteFingerprint,
                  },
                  origin: customerOrigin,
                }),
          ]);
          assert.equal(results.filter((r) => r.status === 201).length, 1);
          assert.equal(results.filter((r) => r.status === 409).length, 1);
          const count = (
            await c.query(
              "SELECT count(*)::integer AS n FROM bookings WHERE screening_id=$1 AND booking_type='customer'",
              [sc.id],
            )
          ).rows[0].n;
          assert.equal(count, 1);
        }
      },
    );
    await t.test(
      "late ticket failure rolls back booking, quote, audit and all tickets",
      async () => {
        const sc = await show(),
          body = await bodyFor(sc, ["2", "3"]),
          q = await quote(body),
          badSeat = body.seatId[1].seatId;
        await c.query(
          `CREATE FUNCTION fail_staff_fixture() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF NEW.seat_id=${badSeat} AND EXISTS(SELECT 1 FROM bookings WHERE id=NEW.booking_id AND staff_actor_user_id IS NOT NULL) THEN RAISE EXCEPTION 'fixture late ticket failure'; END IF; RETURN NEW; END $$; CREATE TRIGGER zzz_fail_staff_fixture BEFORE INSERT ON tickets FOR EACH ROW EXECUTE FUNCTION fail_staff_fixture()`,
        );
        try {
          assert.equal(
            (await reserve(body, q.body.data.quoteFingerprint)).status,
            500,
          );
          assert.equal(
            (
              await c.query(
                "SELECT count(*)::integer AS n FROM bookings WHERE screening_id=$1 AND booking_type='customer'",
                [sc.id],
              )
            ).rows[0].n,
            0,
          );
        } finally {
          await c.query(
            "DROP TRIGGER zzz_fail_staff_fixture ON tickets; DROP FUNCTION fail_staff_fixture()",
          );
        }
      },
    );
    await t.test(
      "audit/charged snapshots cannot be rewritten/deleted; expiry equality and DST use the same predicate in reads and guards",
      async () => {
        for (const sql of [
          "UPDATE bookings SET staff_actor_user_id=NULL WHERE id=$1",
          "UPDATE bookings SET staff_quote_snapshot='{}' WHERE id=$1",
          "UPDATE bookings SET expiry_time=expiry_time+interval '1 hour' WHERE id=$1",
          "DELETE FROM bookings WHERE id=$1",
          "UPDATE tickets SET amount_charged=0 WHERE booking_id=$1",
          "DELETE FROM tickets WHERE booking_id=$1",
        ])
          await assert.rejects(c.query(sql, [created.bookingId]));
        const boundary = (
          await c.query(
            "SELECT public.staff_reservation_eligible('2030-01-15 15:00Z','2030-01-15 12:00Z') AS equal,public.staff_reservation_eligible('2030-01-15 15:00Z','2030-01-15 12:00:00.000001Z') AS late",
          )
        ).rows[0];
        assert.deepEqual(boundary, { equal: true, late: false });
        const windows = (
          await c.query(
            "SELECT (('2030-10-27 05:30'::timestamp AT TIME ZONE 'Europe/Helsinki')-interval '2 hours') AS autumn,(('2030-03-31 05:30'::timestamp AT TIME ZONE 'Europe/Helsinki')-interval '2 hours') AS spring",
          )
        ).rows[0];
        assert.equal(windows.autumn.toISOString(), "2030-10-27T01:30:00.000Z");
        assert.equal(windows.spring.toISOString(), "2030-03-31T00:30:00.000Z");
        for (const expiry of [windows.autumn, windows.spring]) {
          const b = (
            await c.query(
              "SELECT (jsonb_populate_record(NULL::bookings,$1::jsonb)).*",
              [
                JSON.stringify({
                  booking_type: "customer",
                  status: "reserved",
                  expiry_time: "2030-10-27T03:30:00",
                  staff_expires_at: expiry.toISOString(),
                }),
              ],
            )
          ).rows[0];
          const checks = (
            await c.query(
              "SELECT public.booking_blocks_place(jsonb_populate_record(NULL::bookings,$1::jsonb),$2::timestamptz-interval '1 microsecond') AS before,public.booking_blocks_place(jsonb_populate_record(NULL::bookings,$1::jsonb),$2::timestamptz) AS at_deadline",
              [JSON.stringify(b), expiry],
            )
          ).rows[0];
          assert.deepEqual(checks, { before: true, at_deadline: false });
          if (expiry === windows.autumn)
            assert.equal(
              (
                await c.query(
                  "SELECT public.booking_blocks_place(jsonb_populate_record(NULL::bookings,$1::jsonb),'2030-10-27T00:45:00Z') AS active",
                  [JSON.stringify(b)],
                )
              ).rows[0].active,
              true,
            );
        }
        // Deliberately isolated expired fixture: real guards permit reuse, reads retain history.
        const sc = await show(),
          body = await bodyFor(sc);
        const actor = (
          await c.query("SELECT id FROM users WHERE email=$1", [
            accounts.admin.email,
          ])
        ).rows[0].id;
        const history = (
          await c.query(
            "INSERT INTO bookings(screening_id,guest_email,status,expiry_time,staff_actor_user_id,staff_created_at,staff_expires_at,staff_request_key_hash,staff_request_fingerprint,staff_quote_snapshot) VALUES($1,'history@example.invalid','reserved','2000-01-01',$2,clock_timestamp()-interval '1 day',clock_timestamp()-interval '1 second',$3,$3,$4) RETURNING id",
            [
              sc.id,
              actor,
              randomBytes(32).toString("hex"),
              JSON.stringify({
                tickets: [
                  {
                    seatId: body.seatId[0].seatId,
                    category: "adult",
                    amountCharged: 1200,
                    priceId: 1,
                  },
                ],
              }),
            ],
          )
        ).rows[0].id;
        await c.query(
          "INSERT INTO tickets(booking_id,seat_id,price_id,ticket_category,amount_charged) VALUES($1,$2,1,'adult',1200)",
          [history, body.seatId[0].seatId],
        );
        assert.equal((await quote(body)).status, 200);
        const fresh = await quote(body);
        assert.equal(
          (await reserve(body, fresh.body.data.quoteFingerprint)).status,
          201,
        );
        const read = (
          await request(`/staff/screenings/${sc.id}/bookings/${history}`, {
            session: sessions.admin,
          })
        ).body.data.bookings[0];
        assert.equal(read.blocks_places, false);
        assert.equal(read.deadline_elapsed, true);
        assert.equal(read.total_cents, 1200);
      },
    );
    await t.test(
      "revocation after middleware authentication fails inside the write transaction",
      async () => {
        const row = (
          await c.query("SELECT * FROM users WHERE email=$1", [
            accounts.tampere.email,
          ])
        ).rows[0];
        const stale = createStaffActor(row);
        await c.query("UPDATE users SET is_enabled=false WHERE id=$1", [
          row.id,
        ]);
        const repository = createBookingsRepository({
          connect: async () => ({ query: c.query.bind(c), release() {} }),
        });
        const service = createBookingsService(repository);
        await assert.rejects(service.quoteStaffReservation(valid, stale), {
          status: 401,
        });
        await assert.rejects(
          service.createStaffReservation(
            { ...valid, expectedQuote: "a".repeat(64) },
            key(),
            stale,
          ),
          { status: 401 },
        );
      },
    );
  },
);
