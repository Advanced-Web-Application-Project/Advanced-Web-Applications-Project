import test from "node:test";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { Pool } from "pg";
import { migrateDatabase } from "../scripts/database/migrate.js";
import { seedBrowsing } from "../scripts/database/seed-browsing.js";
import { seedInventory } from "../scripts/database/seed-inventory.js";
import { seedDemoPrices } from "../scripts/database/seed-demo-prices.js";
import { manageStaff } from "../scripts/database/manage-staff.js";
import {
  assertIsolatedDevelopment,
  assertConnectedLocalTarget,
  createClient,
} from "../scripts/database/connection.js";
import { startServer } from "../src/server.js";
const source = process.env.TEST_DATABASE_URL,
  mode = "isolated-development",
  origin = "http://127.0.0.1:5174";
test(
  "real screening creation, serialization, Helsinki occurrences and shared booking deadlines",
  { skip: !source, timeout: 60000 },
  async (t) => {
    const admin = createClient(source);
    await admin.connect();
    await assertConnectedLocalTarget(
      admin,
      assertIsolatedDevelopment(source, mode),
    );
    const name = `rio_test_schedule_${process.pid}`,
      url = new URL(source);
    url.pathname = "/" + name;
    await admin.query(`CREATE DATABASE ${name}`);
    const target = { databaseUrl: url.href, mode };
    let runtime;
    const pool = new Pool({ connectionString: url.href });
    t.after(async () => {
      await runtime?.shutdown();
      await pool.end();
      await admin.query(`DROP DATABASE ${name} WITH (FORCE)`);
      await admin.end();
    });
    await migrateDatabase(target);
    await seedBrowsing({ ...target, includeDemoScreenings: false });
    await seedInventory(target);
    await seedDemoPrices(target);
    await pool.query(
      "UPDATE films SET runtime_minutes=CASE WHEN id=(SELECT min(id) FROM films) THEN 60 ELSE 20 END",
    );
    const films = (await pool.query("SELECT * FROM films ORDER BY id")).rows,
      screens = (await pool.query("SELECT * FROM screens ORDER BY id")).rows;
    const accounts = {};
    for (const [label, role, city] of [
      ["admin", "administrator"],
      ["cashier", "cashier", "Oulu"],
    ]) {
      const password = randomBytes(24).toString("base64url"),
        email = label + "@example.invalid";
      await manageStaff({
        ...target,
        input: { action: "provision", role, email, ...(city ? { city } : {}) },
        readPassword: async () => password,
      });
      accounts[label] = { email, password };
    }
    runtime = await startServer({
      config: {
        databaseUrl: url.href,
        frontendUrl: "http://127.0.0.1:5173",
        port: 0,
        staff: {
          origin,
          secret: randomBytes(32).toString("base64url"),
          secureCookies: false,
          trustProxyHops: 0,
        },
      },
      host: "127.0.0.1",
    });
    const base = "http://127.0.0.1:" + runtime.server.address().port;
    async function request(
      path,
      { method = "GET", body, session, headers = {} } = {},
    ) {
      const res = await fetch(base + "/api" + path, {
        method,
        headers: {
          Origin: origin,
          ...(body ? { "Content-Type": "application/json" } : {}),
          ...(session
            ? { Cookie: session.cookie, "X-CSRF-Token": session.csrf }
            : {}),
          ...headers,
        },
        body: body ? JSON.stringify(body) : undefined,
      });
      return {
        status: res.status,
        body: await res.json(),
        cookie: res.headers.get("set-cookie")?.split(";")[0],
      };
    }
    const sessions = {};
    for (const label of Object.keys(accounts)) {
      const login = await request("/staff/login", {
        method: "POST",
        body: accounts[label],
        headers: { "X-RIO-Staff": "1" },
      });
      assert.equal(login.status, 200);
      sessions[label] = {
        cookie: login.cookie,
        csrf: login.body.data.csrfToken,
      };
    }
    const body = (
      screen = screens[0],
      localStart = "2030-01-15T12:00",
      film = films[0],
    ) => ({
      cityId: screen.city_id,
      screenId: screen.id,
      filmId: film.id,
      filmVersion: film.version,
      localStart,
    });
    const create = (input, session = sessions.admin) =>
      request("/staff/screenings", { method: "POST", body: input, session });
    await t.test(
      "permission/CSRF/origin/input checks cannot allocate",
      async () => {
        assert.equal((await create(body(), null)).status, 401);
        assert.equal((await create(body(), sessions.cashier)).status, 403);
        assert.equal(
          (
            await request("/staff/screenings", {
              method: "POST",
              body: body(),
              session: { ...sessions.admin, csrf: "x" },
            })
          ).status,
          403,
        );
        assert.equal(
          (
            await request("/staff/screenings", {
              method: "POST",
              body: body(),
              session: sessions.admin,
              headers: { Origin: "https://foreign.invalid" },
            })
          ).status,
          403,
        );
        assert.equal(
          (
            await create({
              ...body(),
              cityId: screens.find((s) => s.city_id !== screens[0].city_id)
                .city_id,
            })
          ).body.code,
          "SCREEN_CITY_MISMATCH",
        );
        assert.equal(
          (await create({ ...body(), filmVersion: 999 })).body.code,
          "STALE_SCREENING_FILM",
        );
        assert.equal(
          (await create({ ...body(), localStart: "2000-01-01T18:00" })).body
            .code,
          "SCREENING_START_NOT_FUTURE",
        );
        assert.equal(
          (await create({ ...body(), runtimeMinutes: 1 })).status,
          400,
        );
        assert.equal(
          (
            await request(
              "/staff/screening-time-options?localStart=2030-10-27T03%3A30",
              { session: sessions.cashier },
            )
          ).status,
          403,
        );
        assert.equal(
          (await pool.query("SELECT count(*)::int AS n FROM screenings"))
            .rows[0].n,
          0,
        );
      },
    );
    await t.test(
      "both capacities retain IDs, audit and atomic CEO allocation; customer sees exact instant",
      async () => {
        for (const screen of [
          screens.find((s) => s.capacity === 100),
          screens.find((s) => s.capacity === 200),
        ]) {
          const made = await create(body(screen));
          assert.equal(made.status, 201, JSON.stringify(made.body));
          const row = made.body.data;
          assert.equal(row.screening_time, "2030-01-15T10:00:00.000Z");
          assert.equal(row.occupied_until, "2030-01-15T11:30:00.000Z");
          assert.equal(row.created_by_email, accounts.admin.email);
          const availability = (
            await request(
              "/seats/availability?screeningId=" +
                row.id +
                "&screenId=" +
                screen.id,
            )
          ).body.data;
          assert.equal(availability.seated.available, screen.capacity - 1);
          assert.equal(availability.wheelchair.available, 10);
          const ceo = (
            await pool.query(
              "SELECT b.id,t.amount_charged,s.seat_label FROM bookings b JOIN tickets t ON t.booking_id=b.id JOIN seats s ON s.id=t.seat_id WHERE b.screening_id=$1 AND b.booking_type='ceo'",
              [row.id],
            )
          ).rows;
          assert.equal(ceo.length, 1);
          assert.equal(ceo[0].amount_charged, 0);
          assert.equal(ceo[0].seat_label, 1);
          const listed = (
            await request("/screenings?screenId=" + screen.id)
          ).body.data.find((s) => s.id === row.id);
          assert.equal(listed.screening_time, row.screening_time);
        }
      },
    );
    await t.test(
      "half-open overlap rule works in either insertion order and permits exact boundaries",
      async () => {
        assert.equal(
          (await create(body(screens[0], "2030-01-15T13:30"))).status,
          201,
        );
        assert.equal(
          (await create(body(screens[0], "2030-01-15T10:30"))).status,
          201,
        );
        for (const localStart of [
          "2030-01-15T11:00",
          "2030-01-15T12:00",
          "2030-01-15T13:29",
        ])
          assert.equal(
            (await create(body(screens[0], localStart))).body.code,
            "SCREENING_OVERLAP",
          );
      },
    );
    await t.test(
      "concurrent different-film creates on one screen produce one complete screening",
      async () => {
        const requests = await Promise.all([
          create(body(screens[0], "2030-02-10T12:00", films[0])),
          create(body(screens[0], "2030-02-10T12:00", films[1])),
        ]);
        assert.deepEqual(requests.map((r) => r.status).sort(), [201, 409]);
        const ids = (
          await pool.query(
            "SELECT id FROM screenings WHERE screen_id=$1 AND screening_time='2030-02-10 12:00'",
            [screens[0].id],
          )
        ).rows;
        assert.equal(ids.length, 1);
        assert.equal(
          (
            await pool.query(
              "SELECT count(*)::int AS n FROM bookings WHERE screening_id=$1 AND booking_type='ceo'",
              [ids[0].id],
            )
          ).rows[0].n,
          1,
        );
      },
    );
    await t.test(
      "runtime edit and creation cannot both commit from incompatible film revisions",
      async () => {
        const film = (
          await pool.query(
            "INSERT INTO films(title,runtime_minutes) VALUES('Runtime race',90) RETURNING *",
          )
        ).rows[0];
        const [made, edit] = await Promise.all([
          create(body(screens[0], "2030-02-20T12:00", film)),
          request("/films/" + film.id, {
            method: "PUT",
            session: sessions.admin,
            body: {
              title: film.title,
              runtimeMinutes: 100,
              expectedVersion: film.version,
            },
          }),
        ]);
        assert.ok(!(made.status === 201 && edit.status === 200));
        assert.ok(made.status === 201 || edit.status === 200);
        if (made.status === 201)
          assert.equal(edit.body.code, "SCREENING_RUNTIME_CONFLICT");
        else assert.equal(made.body.code, "STALE_SCREENING_FILM");
      },
    );
    await t.test(
      "both autumn occurrences stay distinct through reads, quotes and stored reservation expiry",
      async () => {
        const localStart = "2030-10-27T03:30",
          options = await request(
            "/staff/screening-time-options?" +
              new URLSearchParams({ localStart }),
            { session: sessions.admin },
          );
        assert.equal(options.status, 200);
        assert.deepEqual(
          options.body.data.options.map((o) => o.label),
          ["EEST (UTC+03:00)", "EET (UTC+02:00)"],
        );
        assert.equal(
          (await create({ ...body(screens[0], localStart, films[1]) })).body
            .code,
          "AMBIGUOUS_SCREENING_TIME",
        );
        assert.equal(
          (await create(body(screens[0], "2030-03-31T03:30", films[1]))).body
            .code,
          "NONEXISTENT_SCREENING_TIME",
        );
        const ids = [];
        for (const [occurrence, instant] of [
          ["first", "2030-10-27T00:30:00.000Z"],
          ["second", "2030-10-27T01:30:00.000Z"],
        ]) {
          const made = await create({
            ...body(screens[0], localStart, films[1]),
            occurrence,
          });
          assert.equal(made.status, 201, JSON.stringify(made.body));
          const id = made.body.data.id;
          ids.push(id);
          assert.equal(made.body.data.screening_time, instant);
          const seat = (
            await pool.query(
              "SELECT id FROM seats WHERE screen_id=$1 AND display_label='2'",
              [screens[0].id],
            )
          ).rows[0];
          const input = {
            screeningId: id,
            seatId: [seat.id],
            clientEmail: "dst@example.invalid",
          };
          const q = await request("/staff/reservations/quote", {
            method: "POST",
            body: input,
            session: sessions.admin,
          });
          assert.equal(q.status, 200, JSON.stringify(q.body));
          assert.equal(q.body.data.screeningTime, instant);
          assert.equal(
            q.body.data.expiresAt,
            new Date(Date.parse(instant) - 7200000).toISOString(),
          );
          const reservation = await request("/staff/reservations", {
            method: "POST",
            body: { ...input, expectedQuote: q.body.data.quoteFingerprint },
            session: sessions.admin,
            headers: {
              "Idempotency-Key": randomBytes(32).toString("base64url"),
            },
          });
          assert.equal(
            reservation.status,
            201,
            JSON.stringify(reservation.body),
          );
          const stored = (
            await pool.query(
              "SELECT staff_expires_at FROM bookings WHERE screening_id=$1 AND staff_actor_user_id IS NOT NULL",
              [id],
            )
          ).rows[0];
          assert.equal(
            stored.staff_expires_at.toISOString(),
            q.body.data.expiresAt,
          );
          const publicQuote = await request("/bookings/quote", {
            method: "POST",
            body: {
              screeningId: id,
              seatId: [
                (
                  await pool.query(
                    "SELECT id FROM seats WHERE screen_id=$1 AND display_label='3'",
                    [screens[0].id],
                  )
                ).rows[0].id,
              ],
            },
          });
          assert.equal(publicQuote.status, 200);
          assert.equal(publicQuote.body.data.screeningTime, instant);
          const detail = await request("/staff/screenings/" + id, {
            session: sessions.admin,
          });
          assert.equal(detail.body.data.screening.screening_time, instant);
        }
        const listed = (
          await request("/screenings?screenId=" + screens[0].id)
        ).body.data.filter((s) => ids.includes(s.id));
        assert.deepEqual(
          listed.map((s) => s.screening_time),
          ["2030-10-27T00:30:00.000Z", "2030-10-27T01:30:00.000Z"],
        );
      },
    );
    await t.test(
      "missing runtime, incomplete inventory and actor revocation leave no allocations",
      async () => {
        const film = (
          await pool.query(
            "INSERT INTO films(title) VALUES('Missing runtime') RETURNING *",
          )
        ).rows[0];
        assert.equal(
          (await create(body(screens[0], "2030-03-15T12:00", film))).body.code,
          "SCREENING_RUNTIME_MISSING",
        );
        const screen = screens.at(-1),
          seat = (
            await pool.query(
              "SELECT id FROM seats WHERE screen_id=$1 AND is_wheelchair LIMIT 1",
              [screen.id],
            )
          ).rows[0];
        await pool.query("DELETE FROM seats WHERE id=$1", [seat.id]);
        assert.equal(
          (await create(body(screen, "2030-03-15T12:00"))).body.code,
          "SCREENING_INVENTORY_INCOMPLETE",
        );
        const before = (
          await pool.query("SELECT count(*)::int AS n FROM screenings")
        ).rows[0].n;
        await pool.query("UPDATE users SET is_enabled=false WHERE email=$1", [
          accounts.admin.email,
        ]);
        assert.ok(
          [401, 403].includes(
            (await create(body(screens[0], "2030-04-15T12:00"))).status,
          ),
        );
        assert.equal(
          (await pool.query("SELECT count(*)::int AS n FROM screenings"))
            .rows[0].n,
          before,
        );
      },
    );
    await t.test(
      "legacy wall times retain their interpretation and explicit instants must match",
      async () => {
        const screen = screens.find((item) => item.capacity === 200);
        const {
          rows: [legacy],
        } = await pool.query(
          `INSERT INTO screenings(film_id,screen_id,screening_time)
         VALUES($1,$2,'2031-10-26 03:30') RETURNING id,
         screening_time AT TIME ZONE 'Europe/Helsinki' AS original,
         public.screening_start(screenings) AS effective,start_instant,created_at,created_by_user_id,created_by_email`,
          [films[0].id, screen.id],
        );
        assert.equal(
          legacy.effective.toISOString(),
          legacy.original.toISOString(),
        );
        for (const key of [
          "start_instant",
          "created_at",
          "created_by_user_id",
          "created_by_email",
        ])
          assert.equal(legacy[key], null);
        await assert.rejects(
          pool.query(
            "UPDATE screenings SET start_instant='2031-10-26T05:30:00Z' WHERE id=$1",
            [legacy.id],
          ),
          { code: "23514" },
        );
        assert.equal(
          (
            await pool.query(
              "SELECT start_instant FROM screenings WHERE id=$1",
              [legacy.id],
            )
          ).rows[0].start_instant,
          null,
        );
      },
    );
  },
);
