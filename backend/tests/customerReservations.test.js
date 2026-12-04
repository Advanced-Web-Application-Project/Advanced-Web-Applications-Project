import { createBookingsRepository } from "../src/features/bookings/bookingsRepository.js";
import { createDatabasePool } from "../src/config/database.js";
import { createStaffActor } from "../src/features/staff/staffAccess.js";
import test from "node:test";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { createCustomerActor } from "../src/features/customer/customerAccess.js";
import {
  parseCustomerReservation,
  createBookingsService,
} from "../src/features/bookings/bookingsService.js";
import {
  createClient,
  assertIsolatedDevelopment,
  assertConnectedLocalTarget,
} from "../scripts/database/connection.js";
import { migrateDatabase } from "../scripts/database/migrate.js";
import { seedBrowsing } from "../scripts/database/seed-browsing.js";
import { seedInventory } from "../scripts/database/seed-inventory.js";
import { seedDemoPrices } from "../scripts/database/seed-demo-prices.js";
import { hashPassword } from "../src/shared/security/passwordHash.js";
import { startServer } from "../src/server.js";
const key = () => randomBytes(32).toString("base64url");
test("customer request rejects forged identity, policy and contact fields", async () => {
  const actor = createCustomerActor(
    { id: 1, email: "owner@example.invalid" },
    { version: 0, expiresAt: Date.now() + 1000 },
  );
  const valid = { screeningId: 1, seatId: [2] };
  assert.equal(
    parseCustomerReservation(valid, actor).clientEmail,
    "owner@example.invalid",
  );
  for (const extra of [
    { userId: 2 },
    { clientEmail: "other@example.invalid" },
    { expiresAt: "2099" },
    { totalCents: 0 },
    { role: "administrator" },
  ])
    assert.throws(
      () => parseCustomerReservation({ ...valid, ...extra }, actor),
      { status: 400 },
    );
  assert.throws(
    () =>
      parseCustomerReservation(
        { ...valid, seatId: [2, 3, 4, 5, 6, 101] },
        actor,
      ),
    { code: "IMMEDIATE_PAYMENT_REQUIRED" },
  );
  assert.throws(() => parseCustomerReservation(valid, actor, true), {
    code: "QUOTE_REQUIRED",
  });
  await assert.rejects(
    createBookingsService({}).quoteCustomerReservation(valid, { userId: 1 }),
    { code: "CUSTOMER_AUTH_REQUIRED" },
  );
});
const databaseUrl = process.env.TEST_DATABASE_URL;
test(
  "real customer reservation HTTP/PG ownership, retries, limits, concurrency and retained history",
  { skip: !databaseUrl, timeout: 90000 },
  async (t) => {
    const mode = "isolated-development",
      parent = assertIsolatedDevelopment(databaseUrl, mode),
      admin = createClient(databaseUrl);
    await admin.connect();
    await assertConnectedLocalTarget(admin, parent);
    const name = `rio_test_customer_reserve_${process.pid}`,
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
    const password = key(),
      hash = await hashPassword(password),
      users = [];
    for (const email of ["owner@example.invalid", "other@example.invalid"]) {
      users.push(
        (
          await c.query(
            `INSERT INTO users(role,email,password_hash,customer_email_verified_at) VALUES('customer',$1,$2,clock_timestamp()) RETURNING id`,
            [email, hash],
          )
        ).rows[0].id,
      );
    }
    const screeningRows = (
      await c.query(
        `UPDATE screenings SET screening_time=(clock_timestamp()+interval '1 day') AT TIME ZONE 'Europe/Helsinki' RETURNING id,screen_id`,
      )
    ).rows;
    const origin = "http://127.0.0.1:5173";
    runtime = await startServer({
      host: "127.0.0.1",
      config: {
        databaseUrl: url.href,
        frontendUrl: origin,
        port: 0,
        customer: {
          origin,
          secret: key(),
          secureCookies: false,
          trustProxyHops: 0,
        },
      },
    });
    const base = `http://127.0.0.1:${runtime.server.address().port}/api`,
      sessions = [];
    async function req(
      path,
      { method = "GET", body, session, csrf = true, headers = {} } = {},
    ) {
      const res = await fetch(base + path, {
        method,
        headers: {
          Origin: origin,
          ...(body ? { "Content-Type": "application/json" } : {}),
          ...(session
            ? {
                Cookie: session.cookie,
                ...(csrf ? { "X-CSRF-Token": session.csrf } : {}),
              }
            : {}),
          ...headers,
        },
        ...(body ? { body: JSON.stringify(body) } : {}),
      });
      return {
        status: res.status,
        data: await res.json(),
        cookie: res.headers.get("set-cookie"),
        cache: res.headers.get("cache-control"),
      };
    }
    for (const email of ["owner@example.invalid", "other@example.invalid"]) {
      const res = await req("/customer/login", {
        method: "POST",
        body: { email, password },
        headers: { "X-RIO-Customer": "1" },
      });
      assert.equal(res.status, 200);
      sessions.push({
        cookie: res.cookie.split(";")[0],
        csrf: res.data.data.csrfToken,
      });
    }
    const [owner, other] = sessions,
      sc = screeningRows[0];
    const seats = (
      await c.query(
        "SELECT id,is_wheelchair,is_ceo_reserved FROM seats WHERE screen_id=$1 ORDER BY is_wheelchair,physical_row,physical_column",
        [sc.screen_id],
      )
    ).rows;
    const wheel = seats.filter((s) => s.is_wheelchair),
      normal = seats.filter((s) => !s.is_wheelchair && !s.is_ceo_reserved);
    let body = {
      screeningId: sc.id,
      seatId: [{ seatId: wheel[0].id, category: "child" }],
    };
    const quote = async (b = body, s = owner) =>
      req("/customer/reservations/quote", {
        method: "POST",
        body: b,
        session: s,
      });
    const reserve = async (b, k, s = owner) =>
      req("/customer/reservations", {
        method: "POST",
        body: b,
        session: s,
        headers: { "Idempotency-Key": k },
      });
    await t.test(
      "current verified session and CSRF, never client ownership",
      async () => {
        assert.equal((await quote(body, null)).status, 401);
        assert.equal(
          (
            await req("/customer/reservations/quote", {
              method: "POST",
              body,
              session: owner,
              csrf: false,
            })
          ).status,
          403,
        );
        for (const extra of [
          { userId: users[1] },
          { clientEmail: "other@example.invalid" },
          { totalCents: 1 },
        ])
          assert.equal((await quote({ ...body, ...extra })).status, 400);
        assert.equal(
          (await quote({ ...body, seatId: wheel.slice(0, 6).map((s) => s.id) }))
            .data.code,
          "IMMEDIATE_PAYMENT_REQUIRED",
        );
      },
    );
    let receipt, confirmed, requestKey;
    await t.test(
      "wheelchair child quote, concurrent retry and owner-only reload retrieval",
      async () => {
        const q = await quote();
        assert.equal(q.status, 200, JSON.stringify(q.data));
        assert.equal(q.data.data.totalCents, 600);
        assert.equal(
          Date.parse(q.data.data.screeningTime) -
            Date.parse(q.data.data.expiresAt),
          7200000,
        );
        confirmed = { ...body, expectedQuote: q.data.data.quoteFingerprint };
        requestKey = key();
        const results = await Promise.all([
          reserve(confirmed, requestKey),
          reserve(confirmed, requestKey),
        ]);
        for (const res of results)
          assert.equal(res.status, 201, JSON.stringify(res.data));
        receipt = results[0].data.data;
        assert.equal(receipt.bookingId, results[1].data.data.bookingId);
        assert.equal(receipt.contactEmail, "owner@example.invalid");
        const stored = (
          await c.query(
            "SELECT user_id,guest_email,customer_expires_at,staff_actor_user_id FROM bookings WHERE id=$1",
            [receipt.bookingId],
          )
        ).rows[0];
        assert.equal(stored.user_id, users[0]);
        assert.equal(stored.staff_actor_user_id, null);
        assert.equal(
          (
            await req(`/customer/reservations/${receipt.bookingId}`, {
              session: other,
            })
          ).status,
          404,
        );
        const retrieved = await req(
          `/customer/reservations/${receipt.bookingId}`,
          { session: owner },
        );
        assert.equal(retrieved.status, 200);
        assert.equal(retrieved.cache, "no-store");
        assert.equal(retrieved.data.data.totalCents, 600);
        assert.equal(
          (await reserve({ ...confirmed, seatId: [wheel[1].id] }, requestKey))
            .data.code,
          "IDEMPOTENCY_KEY_CONFLICT",
        );
        assert.equal(
          (
            await c.query(
              "SELECT count(*)::int n FROM tickets WHERE booking_id=$1",
              [receipt.bookingId],
            )
          ).rows[0].n,
          1,
        );
      },
    );
    await t.test(
      "history is immutable and expiry is read from stored absolute instants",
      async () => {
        await assert.rejects(
          c.query("UPDATE bookings SET user_id=$1 WHERE id=$2", [
            users[1],
            receipt.bookingId,
          ]),
        );
        await assert.rejects(
          c.query("DELETE FROM tickets WHERE booking_id=$1", [
            receipt.bookingId,
          ]),
        );
        await assert.rejects(
          c.query("DELETE FROM bookings WHERE id=$1", [receipt.bookingId]),
        );
        const row = (
          await c.query(
            "SELECT b.customer_expires_at AS expiry,public.booking_blocks_place(b,b.customer_expires_at-interval '1 millisecond') AS before,public.booking_blocks_place(b,b.customer_expires_at) AS at FROM bookings b WHERE id=$1",
            [receipt.bookingId],
          )
        ).rows[0];
        assert.equal(row.before, true);
        assert.equal(row.at, false);
        // Paid status is not inferred from a receipt or client request.
        assert.equal(
          (await reserve({ ...confirmed, status: "paid" }, key())).status,
          400,
        );
      },
    );
    await t.test(
      "five places, competing allocations and quote changes",
      async () => {
        const five = {
            screeningId: sc.id,
            seatId: wheel.slice(1, 6).map((s) => s.id),
          },
          q = await quote(five);
        assert.equal(q.status, 200);
        const b = { ...five, expectedQuote: q.data.data.quoteFingerprint };
        const results = await Promise.all([
          reserve(b, key()),
          reserve(b, key(), other),
        ]);
        assert.deepEqual(results.map((r) => r.status).sort(), [201, 409]);
        const next = { screeningId: sc.id, seatId: [wheel[6].id] },
          p = await quote(next);
        assert.equal(p.status, 200);
        await c.query(
          "UPDATE prices SET amount_cents=1400 WHERE category='adult' AND is_current",
        );
        assert.equal(
          (
            await reserve(
              { ...next, expectedQuote: p.data.data.quoteFingerprint },
              key(),
            )
          ).data.code,
          "QUOTE_CHANGED",
        );
        // Existing retry retains original charges, unaffected by new prices.
        assert.equal(
          (await reserve(confirmed, requestKey)).data.data.totalCents,
          600,
        );
      },
    );
    await t.test(
      "late creation and protected CEO; exact boundary/DST arithmetic",
      async () => {
        const ceo = seats.find((s) => s.is_ceo_reserved);
        assert.equal(
          (await quote({ screeningId: sc.id, seatId: [ceo.id] })).status,
          409,
        );
        assert.equal(
          (await quote({ screeningId: sc.id, seatId: [normal[1].id] })).status,
          409,
        ); // new internal gap by CEO boundary
        const late = screeningRows.find((s) => s.id !== sc.id);
        await c.query(
          "UPDATE screenings SET screening_time=(clock_timestamp()+interval '2 hours 59 minutes') AT TIME ZONE 'Europe/Helsinki' WHERE id=$1",
          [late.id],
        );
        const lateSeat = (
          await c.query(
            "SELECT id FROM seats WHERE screen_id=$1 AND is_wheelchair LIMIT 1",
            [late.screen_id],
          )
        ).rows[0].id;
        assert.equal(
          (await quote({ screeningId: late.id, seatId: [lateSeat] })).data.code,
          "IMMEDIATE_PAYMENT_REQUIRED",
        );
        const boundary = (
          await c.query(`SELECT public.staff_reservation_eligible('2030-01-01T12:00Z','2030-01-01T09:00Z') AS exact,public.staff_reservation_eligible('2030-01-01T12:00Z','2030-01-01T09:00:00.001Z') AS late,
  extract(epoch FROM ((timestamp '2030-10-27 04:30' AT TIME ZONE 'Europe/Helsinki')-((timestamp '2030-10-27 04:30' AT TIME ZONE 'Europe/Helsinki')-interval '2 hours')))::integer AS seconds`)
        ).rows[0];
        assert.deepEqual(boundary, { exact: true, late: false, seconds: 7200 });
      },
    );
    await t.test(
      "both cities/capacities reserve seated adult/child and wheelchair places",
      async () => {
        const screens = (
          await c.query(
            "SELECT s.id,s.capacity,c.name FROM screens s JOIN cities c ON c.id=s.city_id ORDER BY s.id",
          )
        ).rows;
        assert.deepEqual(
          [...new Set(screens.map((s) => s.capacity))].sort(),
          [100, 200],
        );
        assert.deepEqual([...new Set(screens.map((s) => s.name))].sort(), [
          "Oulu",
          "Tampere",
        ]);
        for (const screen of screens) {
          const show = screeningRows.find(
            (show) => show.screen_id === screen.id && show.id !== sc.id,
          );
          // A separate future fixture screening keeps earlier concurrency cases independent.
          await c.query(
            "UPDATE screenings SET screening_time=(clock_timestamp()+interval '2 days') AT TIME ZONE 'Europe/Helsinki' WHERE id=$1",
            [show.id],
          );
          const places = (
            await c.query(
              "SELECT id,display_label FROM seats WHERE screen_id=$1 AND display_label IN ('2','3','W10') ORDER BY id",
              [screen.id],
            )
          ).rows;
          const b = {
            screeningId: show.id,
            seatId: places.map((p, i) => ({
              seatId: p.id,
              category: i === 1 ? "child" : "adult",
            })),
          };
          const q = await quote(b);
          assert.equal(q.status, 200, JSON.stringify(q.data));
          const result = await reserve(
            { ...b, expectedQuote: q.data.data.quoteFingerprint },
            key(),
          );
          assert.equal(result.status, 201, JSON.stringify(result.data));
          assert.equal(result.data.data.tickets.length, 3);
          assert.equal(result.data.data.cityName, screen.name);
          const read = await req(
            `/seats?screenId=${screen.id}&screeningId=${show.id}`,
          );
          for (const place of places)
            assert.equal(
              read.data.data.find((p) => p.id === place.id).isBooked,
              true,
            );
        }
      },
    );
    await t.test(
      "customer, guest and staff requests share the allocation lock",
      async () => {
        const b = { screeningId: sc.id, seatId: [wheel[7].id] },
          q = await quote(b),
          confirmed = { ...b, expectedQuote: q.data.data.quoteFingerprint };
        const guestQuote = await req("/bookings/quote", {
          method: "POST",
          body: b,
        });
        assert.equal(guestQuote.status, 200);
        const results = await Promise.all([
          reserve(confirmed, key()),
          req("/bookings", {
            method: "POST",
            body: {
              ...b,
              clientEmail: "guest@example.invalid",
              expectedQuote: guestQuote.data.data.quoteFingerprint,
            },
            headers: { "Idempotency-Key": key() },
          }),
        ]);
        assert.deepEqual(results.map((r) => r.status).sort(), [201, 409]);
        const row = (
          await c.query(
            "INSERT INTO users(role,email,password_hash) VALUES('administrator','staff@example.invalid',$1) RETURNING *",
            [hash],
          )
        ).rows[0];
        // A staff identity cannot authenticate through the customer website.
        assert.equal(
          (
            await req("/customer/login", {
              method: "POST",
              body: { email: row.email, password },
              headers: { "X-RIO-Customer": "1" },
            })
          ).status,
          401,
        );
        const pool = createDatabasePool({ databaseUrl: url.href }),
          service = createBookingsService(createBookingsRepository(pool)),
          actor = createStaffActor(row);
        try {
          const selection = { screeningId: sc.id, seatId: [wheel[8].id] },
            sq = await service.quoteStaffReservation(
              { ...selection, clientEmail: "assisted@example.invalid" },
              actor,
            ),
            cq = await quote(selection);
          const outcomes = await Promise.allSettled([
            service.createStaffReservation(
              {
                ...selection,
                clientEmail: "assisted@example.invalid",
                expectedQuote: sq.quoteFingerprint,
              },
              key(),
              actor,
            ),
            reserve(
              { ...selection, expectedQuote: cq.data.data.quoteFingerprint },
              key(),
            ).then((r) => {
              if (r.status !== 201) throw new Error(r.data.code);
              return r.data.data;
            }),
          ]);
          assert.equal(
            outcomes.filter((r) => r.status === "fulfilled").length,
            1,
          );
          assert.equal(
            outcomes.filter((r) => r.status === "rejected").length,
            1,
          );
          // Revalidation occurs after middleware too: branded stale identities fail inside a transaction.
          const customer = createCustomerActor(
            { id: users[0], email: "owner@example.invalid" },
            {
              version: (
                await c.query("SELECT session_version FROM users WHERE id=$1", [
                  users[0],
                ])
              ).rows[0].session_version,
              expiresAt: Date.now() + 10000,
            },
          );
          await service.quoteCustomerReservation(
            { screeningId: sc.id, seatId: [wheel[9].id] },
            customer,
          );
          await c.query("UPDATE users SET is_enabled=false WHERE id=$1", [
            users[0],
          ]);
          await assert.rejects(
            service.quoteCustomerReservation(selection, customer),
            { code: "CUSTOMER_AUTH_REQUIRED" },
          );
          await c.query("UPDATE users SET is_enabled=true WHERE id=$1", [
            users[0],
          ]);
        } finally {
          await pool.end();
        }
      },
    );
    await t.test(
      "late customer ticket failure rolls back the booking and retry identity",
      async () => {
        // The fixture deliberately rejects ticket insertion after the booking INSERT.
        const selection = { screeningId: sc.id, seatId: [wheel[9].id] },
          before = (await c.query("SELECT count(*)::int n FROM bookings"))
            .rows[0].n;
        // Re-login after the deliberate disable/re-enable case revoked the previous session.
        const fresh = await req("/customer/login", {
          method: "POST",
          body: { email: "owner@example.invalid", password },
          headers: { "X-RIO-Customer": "1" },
        });
        const session = {
          cookie: fresh.cookie.split(";")[0],
          csrf: fresh.data.data.csrfToken,
        };
        const reviewed = await quote(selection, session);
        assert.equal(reviewed.status, 200);
        await c.query(
          `CREATE FUNCTION reject_customer_ticket_fixture() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF EXISTS(SELECT 1 FROM bookings WHERE id=NEW.booking_id AND customer_created_at IS NOT NULL) THEN RAISE EXCEPTION 'isolated fixture failure'; END IF; RETURN NEW; END $$; CREATE TRIGGER reject_customer_ticket_fixture BEFORE INSERT ON tickets FOR EACH ROW EXECUTE FUNCTION reject_customer_ticket_fixture()`,
        );
        try {
          const result = await reserve(
            {
              ...selection,
              expectedQuote: reviewed.data.data.quoteFingerprint,
            },
            key(),
            session,
          );
          assert.equal(result.status, 500);
          assert.equal(
            (await c.query("SELECT count(*)::int n FROM bookings")).rows[0].n,
            before,
          );
        } finally {
          await c.query(
            "DROP TRIGGER reject_customer_ticket_fixture ON tickets; DROP FUNCTION reject_customer_ticket_fixture()",
          );
        }
      },
    );
    await t.test(
      "owner list is private, bounded, stable, read-only and recovers creations without references",
      async () => {
        const fresh = await req("/customer/login", {
          method: "POST",
          body: { email: "owner@example.invalid", password },
          headers: { "X-RIO-Customer": "1" },
        });
        assert.equal(fresh.status, 200);
        const session = {
          cookie: fresh.cookie.split(";")[0],
          csrf: fresh.data.data.csrfToken,
        };
        const list = (suffix = "", identity = session) =>
          req("/customer/reservations" + suffix, { session: identity });
        assert.equal((await list("", null)).status, 401);
        assert.equal(
          (
            await req("/customer/reservations", {
              headers: { Cookie: "rio.staff=unrelated-staff-cookie" },
            })
          ).status,
          401,
        );
        for (const suffix of [
          "?userId=1",
          "?email=owner@example.invalid",
          "?limit=1000",
          "?before=0",
          "?before=-1",
          "?before=2147483648",
          "?before=abc",
          "?before=1&before=2",
          "?before[]=1",
        ])
          assert.equal((await list(suffix)).status, 400, suffix);
        const unsupported = (
          await c.query(
            "INSERT INTO bookings(user_id,guest_email,screening_id,status,expiry_time) VALUES($1,'owner@example.invalid',$2,'expired',localtimestamp-interval '1 day') RETURNING id",
            [users[0], sc.id],
          )
        ).rows[0].id;
        const unclaimed = (
          await c.query(
            "INSERT INTO bookings(guest_email,screening_id,status,expiry_time) VALUES('owner@example.invalid',$1,'expired',localtimestamp-interval '1 day') RETURNING id",
            [sc.id],
          )
        ).rows[0].id;
        async function make() {
          const show = (
            await c.query(
              "INSERT INTO screenings(screen_id,film_id,screening_time) SELECT screen_id,film_id,(clock_timestamp()+interval '3 days') AT TIME ZONE 'Europe/Helsinki' FROM screenings WHERE id=$1 RETURNING id",
              [sc.id],
            )
          ).rows[0].id;
          const body = {
              screeningId: show,
              seatId: [{ seatId: wheel[0].id, category: "child" }],
            },
            q = await quote(body, session);
          assert.equal(q.status, 200);
          const result = await reserve(
            { ...body, expectedQuote: q.data.data.quoteFingerprint },
            key(),
            session,
          );
          assert.equal(result.status, 201);
          return result.data.data;
        }
        const created = [];
        for (let i = 0; i < 25; i++) created.push(await make());
        // Stored state fixtures only: no provider payment was performed or claimed.
        await c.query("UPDATE bookings SET status='paid' WHERE id=$1", [
          created[1].bookingId,
        ]);
        await c.query("UPDATE bookings SET status='expired' WHERE id=$1", [
          created[2].bookingId,
        ]);
        const ownedIds = async (user) =>
          (
            await c.query(
              "SELECT id FROM bookings WHERE user_id=$1 AND customer_quote_snapshot IS NOT NULL ORDER BY id DESC",
              [user],
            )
          ).rows.map((row) => row.id);
        const first = await list();
        assert.equal(first.status, 200);
        assert.equal(first.cache, "no-store");
        const page = first.data.data;
        assert.equal(page.reservations.length, 20);
        assert.equal(page.nextBefore, page.reservations.at(-1).bookingId);
        assert.deepEqual(
          page.reservations.map((r) => r.bookingId),
          (await ownedIds(users[0])).slice(0, 20),
        );
        assert.ok(
          page.reservations.every(
            (r) => r.contactEmail === "owner@example.invalid",
          ),
        );
        assert.ok(
          !page.reservations.some((r) =>
            [unsupported, unclaimed].includes(r.bookingId),
          ),
        );
        const originalAmount = created[0].totalCents;
        await c.query(
          "UPDATE prices SET amount_cents=amount_cents+2 WHERE category='adult' AND is_current",
        );
        const newest = await make();
        const before = (
          await c.query(
            "SELECT jsonb_agg(to_jsonb(b) ORDER BY id) AS rows FROM bookings b",
          )
        ).rows[0].rows;
        const next = await list("?before=" + page.nextBefore),
          repeat = await list("?before=" + page.nextBefore);
        assert.equal(next.status, 200);
        assert.deepEqual(
          next.data.data.reservations.map((r) => r.bookingId),
          repeat.data.data.reservations.map((r) => r.bookingId),
        );
        assert.equal(next.data.data.nextBefore, null);
        const combined = [...page.reservations, ...next.data.data.reservations];
        assert.equal(
          new Set(combined.map((r) => r.bookingId)).size,
          combined.length,
        );
        assert.ok(!combined.some((r) => r.bookingId === newest.bookingId));
        assert.equal(
          combined.find((r) => r.bookingId === created[0].bookingId).totalCents,
          originalAmount,
        );
        assert.equal(
          combined.find((r) => r.bookingId === created[1].bookingId)
            .paymentStatus,
          "paid",
        );
        assert.equal(
          combined.find((r) => r.bookingId === created[2].bookingId).status,
          "expired",
        );
        const refreshed = await list();
        assert.equal(
          refreshed.data.data.reservations[0].bookingId,
          newest.bookingId,
        );
        assert.equal(
          (await req(`/customer/reservations/${newest.bookingId}`, { session }))
            .data.data.totalCents,
          newest.totalCents,
        );
        assert.deepEqual((await list("?before=1")).data.data.reservations, []);
        const otherExpected = await ownedIds(users[1]),
          otherPage = await list("", other);
        assert.equal(otherPage.status, 200);
        assert.deepEqual(
          otherPage.data.data.reservations.map((r) => r.bookingId),
          otherExpected.slice(0, 20),
        );
        const foreignCursor = otherExpected[0] ?? 2147483647,
          boundary = await list("?before=" + foreignCursor);
        assert.deepEqual(
          boundary.data.data.reservations.map((r) => r.bookingId),
          (await ownedIds(users[0]))
            .filter((id) => id < foreignCursor)
            .slice(0, 20),
        );
        assert.equal(
          (
            await req(`/customer/reservations/${newest.bookingId}`, {
              session: other,
            })
          ).status,
          404,
        );
        assert.deepEqual(
          (
            await c.query(
              "SELECT jsonb_agg(to_jsonb(b) ORDER BY id) AS rows FROM bookings b",
            )
          ).rows[0].rows,
          before,
        );
        // In-flight old actors are rejected inside list transactions too.
        const pool = createDatabasePool({ databaseUrl: url.href }),
          service = createBookingsService(createBookingsRepository(pool));
        try {
          const row = (
              await c.query("SELECT session_version FROM users WHERE id=$1", [
                users[0],
              ])
            ).rows[0],
            actor = createCustomerActor(
              { id: users[0], email: "owner@example.invalid" },
              { version: row.session_version, expiresAt: Date.now() + 60000 },
            );
          await c.query(
            "UPDATE users SET customer_email_verified_at=NULL WHERE id=$1",
            [users[0]],
          );
          assert.equal((await list()).status, 401);
          await assert.rejects(service.listCustomerReservations({}, actor), {
            code: "CUSTOMER_AUTH_REQUIRED",
          });
          await c.query(
            "UPDATE users SET customer_email_verified_at=clock_timestamp() WHERE id=$1",
            [users[0]],
          );
        } finally {
          await pool.end();
        }
      },
    );
    await t.test(
      "password/session revocation and disable invalidate existing sessions",
      async () => {
        await c.query(
          "UPDATE users SET session_version=session_version+1 WHERE id=$1",
          [users[0]],
        );
        assert.equal(
          (
            await req(`/customer/reservations/${receipt.bookingId}`, {
              session: owner,
            })
          ).status,
          401,
        );
        await c.query("UPDATE users SET is_enabled=false WHERE id=$1", [
          users[1],
        ]);
        assert.equal((await quote(body, other)).status, 401);
      },
    );
  },
);
