import test from "node:test";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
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
    // Own the fixture connection through its socket close. Pool.query retires
    // clients after expected SQL errors before their sockets finish closing.
    const fixture = createClient(url.href);
    t.after(async () => {
      try {
        try {
          await runtime?.shutdown();
        } finally {
          await fixture.end();
        }
        await admin.query(`DROP DATABASE ${name}`);
      } finally {
        await admin.end();
      }
    });
    await fixture.connect();
    await migrateDatabase(target);
    await seedBrowsing({ ...target, includeDemoScreenings: false });
    await seedInventory(target);
    await seedDemoPrices(target);
    await fixture.query(
      "UPDATE films SET runtime_minutes=CASE WHEN id=(SELECT min(id) FROM films) THEN 60 ELSE 20 END",
    );
    const films = (await fixture.query("SELECT * FROM films ORDER BY id")).rows,
      screens = (await fixture.query("SELECT * FROM screens ORDER BY id")).rows;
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
          (await fixture.query("SELECT count(*)::int AS n FROM screenings"))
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
            await fixture.query(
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
          await fixture.query(
            "SELECT id FROM screenings WHERE screen_id=$1 AND screening_time='2030-02-10 12:00'",
            [screens[0].id],
          )
        ).rows;
        assert.equal(ids.length, 1);
        assert.equal(
          (
            await fixture.query(
              "SELECT count(*)::int AS n FROM bookings WHERE screening_id=$1 AND booking_type='ceo'",
              [ids[0].id],
            )
          ).rows[0].n,
          1,
        );
      },
    );
    await t.test(
      "runtime edit and creation serialize; compatible changes may both commit",
      async () => {
        const film = (
          await fixture.query(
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
        assert.ok(made.status === 201 || edit.status === 200);
        assert.equal(edit.status, 200);
        if (made.status !== 201)
          assert.equal(made.body.code, "STALE_SCREENING_FILM");
        assert.equal(
          (
            await fixture.query(
              "SELECT runtime_minutes FROM films WHERE id=$1",
              [film.id],
            )
          ).rows[0].runtime_minutes,
          100,
        );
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
            await fixture.query(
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
            await fixture.query(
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
                  await fixture.query(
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
    async function fresh(title) {
      return (
        await fixture.query(
          "INSERT INTO films(title,runtime_minutes) VALUES($1,60) RETURNING *",
          [title],
        )
      ).rows[0];
    }
    async function details(id, session = sessions.admin) {
      return request(`/staff/screenings/${id}/edit`, { session });
    }
    async function edit(id, input, session = sessions.admin) {
      return request(`/staff/screenings/${id}`, {
        method: "PATCH",
        session,
        body: input,
      });
    }
    const editBody = (screen, time, film, version = 1) => ({
      ...body(screen, time, film),
      expectedVersion: version,
    });
    await t.test(
      "editing is administrator/CSRF/origin protected and rejects stale or forged input",
      async () => {
        const film = await fresh("Editing protected"),
          made = await create(body(screens[0], "2032-01-15T12:00", film)),
          id = made.body.data.id;
        assert.equal((await details(id, null)).status, 401);
        assert.equal((await details(id, sessions.cashier)).status, 403);
        assert.equal((await details(id)).body.data.version, 1);
        const input = editBody(screens[0], "2032-01-15T14:00", film);
        assert.equal((await edit(id, input, null)).status, 401);
        assert.equal((await edit(id, input, sessions.cashier)).status, 403);
        assert.equal(
          (await edit(id, { ...input, expectedVersion: undefined })).status,
          400,
        );
        assert.equal((await edit(id, { ...input, actor: 1 })).status, 400);
        assert.equal(
          (await edit(id, { ...input, expectedVersion: 99 })).body.code,
          "STALE_SCREENING_EDIT",
        );
        assert.equal(
          (await edit(id, input, { ...sessions.admin, csrf: "x" })).status,
          403,
        );
        assert.equal(
          (
            await request(`/staff/screenings/${id}`, {
              method: "PATCH",
              session: sessions.admin,
              body: input,
              headers: { Origin: "https://foreign.invalid" },
            })
          ).status,
          403,
        );
        assert.equal((await details(id)).body.data.version, 1);
      },
    );
    await t.test(
      "CEO-only relocation retains screening, booking and ticket IDs with atomic target protection and audit",
      async () => {
        const film = await fresh("CEO move"),
          made = await create(body(screens[0], "2032-01-16T12:00", film)),
          id = made.body.data.id;
        const before = (
          await fixture.query(
            "SELECT b.id AS booking,t.id AS ticket,t.seat_id FROM bookings b JOIN tickets t ON t.booking_id=b.id WHERE b.screening_id=$1 AND booking_type='ceo'",
            [id],
          )
        ).rows[0];
        const target = screens.find((s) => s.capacity === 200);
        const saved = await edit(
          id,
          editBody(target, "2032-01-16T14:00", film),
        );
        assert.equal(saved.status, 200, JSON.stringify(saved.body));
        assert.equal(saved.body.data.id, id);
        assert.equal(saved.body.data.version, 2);
        assert.equal(
          saved.body.data.updated_by_user_id,
          saved.body.data.created_by_user_id,
        );
        const after = (
          await fixture.query(
            "SELECT b.id AS booking,t.id AS ticket,t.seat_id,s.screen_id,s.is_ceo_reserved,t.amount_charged FROM bookings b JOIN tickets t ON t.booking_id=b.id JOIN seats s ON s.id=t.seat_id WHERE b.screening_id=$1 AND booking_type='ceo'",
            [id],
          )
        ).rows[0];
        assert.equal(after.booking, before.booking);
        assert.equal(after.ticket, before.ticket);
        assert.notEqual(after.seat_id, before.seat_id);
        assert.equal(after.screen_id, target.id);
        assert.equal(after.is_ceo_reserved, true);
        assert.equal(Number(after.amount_charged), 0);
        assert.equal(
          (
            await fixture.query(
              "SELECT count(*)::int AS n FROM screening_change_events WHERE screening_id=$1",
              [id],
            )
          ).rows[0].n,
          1,
        );
        assert.equal(
          (
            await request(`/staff/screenings/${id}`, {
              session: sessions.admin,
            })
          ).body.data.availability.seated.available,
          199,
        );
        assert.equal(
          (await edit(id, editBody(target, "2032-01-16T15:00", film))).body
            .code,
          "STALE_SCREENING_EDIT",
        );
      },
    );
    await t.test(
      "active holds, reservations, paid and company-secured records block changes; expired history fixes screen and remains untouched",
      async () => {
        const film = await fresh("Booking protection");
        let day = 17;
        for (const status of ["hold", "reserved", "paid", "company_invoiced"]) {
          const local = `2032-01-${day++}T12:00`,
            made = await create(body(screens[0], local, film)),
            id = made.body.data.id;
          await fixture.query(
            "INSERT INTO bookings(screening_id,guest_email,status,expiry_time) VALUES($1,'fixture@example.invalid',$2,(clock_timestamp()+interval '1 hour') AT TIME ZONE 'Europe/Helsinki')",
            [id, status],
          );
          assert.equal(
            (
              await edit(
                id,
                editBody(screens[0], local.replace("12:00", "14:00"), film),
              )
            ).body.code,
            "SCREENING_ACTIVE_ALLOCATIONS",
          );
          assert.equal((await details(id)).body.data.version, 1);
        }
        const made = await create(body(screens[0], "2032-01-22T12:00", film)),
          id = made.body.data.id;
        const booking = (
          await fixture.query(
            "INSERT INTO bookings(screening_id,guest_email,status,expiry_time) VALUES($1,'expired@example.invalid','hold',(clock_timestamp()-interval '1 hour') AT TIME ZONE 'Europe/Helsinki') RETURNING id",
            [id],
          )
        ).rows[0];
        await fixture.query(
          "INSERT INTO tickets(booking_id,seat_id,amount_charged,ticket_category) SELECT $1,id,1200,'adult' FROM seats WHERE screen_id=$2 AND display_label='2'",
          [booking.id, screens[0].id],
        );
        const before = (
          await fixture.query(
            "SELECT to_jsonb(b) AS b,(SELECT jsonb_agg(t) FROM tickets t WHERE t.booking_id=b.id) AS tickets FROM bookings b WHERE id=$1",
            [booking.id],
          )
        ).rows[0];
        assert.equal(
          (await edit(id, editBody(screens[1], "2032-01-22T14:00", film))).body
            .code,
          "SCREENING_HISTORY_SCREEN_FIXED",
        );
        const saved = await edit(
          id,
          editBody(screens[0], "2032-01-22T14:00", film),
        );
        assert.equal(saved.status, 200, JSON.stringify(saved.body));
        assert.deepEqual(
          (
            await fixture.query(
              "SELECT to_jsonb(b) AS b,(SELECT jsonb_agg(t) FROM tickets t WHERE t.booking_id=b.id) AS tickets FROM bookings b WHERE id=$1",
              [booking.id],
            )
          ).rows[0],
          before,
        );
        assert.equal((await details(id)).body.data.has_customer_history, true);
      },
    );
    await t.test(
      "stale concurrent edits cannot overwrite; create and edit cannot overlap",
      async () => {
        const film = await fresh("Concurrent edits"),
          made = await create(body(screens[0], "2032-02-01T12:00", film)),
          id = made.body.data.id;
        const rivals = await Promise.all([
          edit(id, editBody(screens[0], "2032-02-01T14:00", film)),
          edit(id, editBody(screens[0], "2032-02-01T16:00", film)),
        ]);
        assert.deepEqual(rivals.map((r) => r.status).sort(), [200, 409]);
        assert.equal((await details(id)).body.data.version, 2);
        const moved = await create(body(screens[0], "2032-02-02T12:00", film)),
          other = await fresh("Concurrent creation");
        const race = await Promise.all([
          edit(
            moved.body.data.id,
            editBody(screens[0], "2032-02-02T14:00", film),
          ),
          create(body(screens[0], "2032-02-02T14:00", other)),
        ]);
        assert.equal(
          race.filter((r) => [200, 201].includes(r.status)).length,
          1,
        );
        assert.equal(
          race.filter((r) => r.body.code === "SCREENING_OVERLAP").length,
          1,
        );
      },
    );
    await t.test(
      "safe runtime edits work with CEO-only future screenings; overlapping runtime/create races cannot both commit",
      async () => {
        const film = await fresh("Runtime safe"),
          made = await create(body(screens[0], "2032-03-01T12:00", film)),
          id = made.body.data.id;
        const change = async (film, runtimeMinutes) =>
          request(`/films/${film.id}`, {
            method: "PUT",
            session: sessions.admin,
            body: {
              title: film.title,
              runtimeMinutes,
              expectedVersion: film.version,
            },
          });
        const safe = await change(film, 70);
        assert.equal(safe.status, 200, JSON.stringify(safe.body));
        const current = (
            await fixture.query("SELECT * FROM films WHERE id=$1", [film.id])
          ).rows[0],
          other = await fresh("Runtime rival");
        const race = await Promise.all([
          change(current, 100),
          create(body(screens[0], "2032-03-01T13:45", other)),
        ]);
        assert.equal(
          race.filter((r) => [200, 201].includes(r.status)).length,
          1,
        );
        assert.ok(race.some((r) => r.status === 409));
        await fixture.query(
          "INSERT INTO bookings(screening_id,guest_email,status) VALUES($1,'paid@example.invalid','paid')",
          [id],
        );
        const latest = (
          await fixture.query("SELECT * FROM films WHERE id=$1", [film.id])
        ).rows[0];
        assert.equal(
          (await change(latest, 50)).body.code,
          "SCREENING_RUNTIME_CONFLICT",
        );
      },
    );
    await t.test(
      "allocation and edit serialize without silently moving a reviewed guest checkout",
      async () => {
        const film = await fresh("Allocation race"),
          made = await create(body(screens[0], "2032-04-01T12:00", film)),
          id = made.body.data.id;
        const seat = (
          await fixture.query(
            "SELECT id FROM seats WHERE screen_id=$1 AND display_label='2'",
            [screens[0].id],
          )
        ).rows[0];
        const payload = {
          screeningId: id,
          seatId: [{ seatId: seat.id, category: "adult" }],
        };
        const quoted = await request("/bookings/quote", {
          method: "POST",
          body: payload,
        });
        assert.equal(quoted.status, 200);
        const results = await Promise.all([
          edit(id, editBody(screens[0], "2032-04-01T14:00", film)),
          request("/bookings", {
            method: "POST",
            headers: {
              "Idempotency-Key": randomBytes(32).toString("base64url"),
            },
            body: {
              ...payload,
              clientEmail: "race@example.invalid",
              expectedQuote: quoted.body.data.quoteFingerprint,
            },
          }),
        ]);
        assert.equal(
          results.filter((r) => [200, 201].includes(r.status)).length,
          1,
          JSON.stringify(results),
        );
        assert.ok(
          results.some((r) =>
            ["SCREENING_ACTIVE_ALLOCATIONS", "QUOTE_CHANGED"].includes(
              r.body.code,
            ),
          ),
        );
      },
    );
    await t.test(
      "edited autumn occurrences and exact interval boundaries retain the explicit instant",
      async () => {
        const film = await fresh("Edited clock change"),
          made = await create(body(screens[0], "2032-09-01T12:00", film)),
          id = made.body.data.id;
        const first = await edit(id, {
          ...editBody(screens[0], "2032-10-31T03:30", film),
          occurrence: "first",
        });
        assert.equal(first.status, 200, JSON.stringify(first.body));
        assert.equal(
          first.body.data.screening_time,
          "2032-10-31T00:30:00.000Z",
        );
        assert.equal((await details(id)).body.data.occurrence, "first");
        const second = await edit(id, {
          ...editBody(screens[0], "2032-10-31T03:30", film, 2),
          occurrence: "second",
        });
        assert.equal(second.status, 200);
        assert.equal(
          second.body.data.screening_time,
          "2032-10-31T01:30:00.000Z",
        );
        assert.equal(
          (await edit(id, editBody(screens[0], "2033-03-27T03:30", film, 3)))
            .body.code,
          "NONEXISTENT_SCREENING_TIME",
        );
        const next = await fresh("Boundary neighbour");
        const boundary = await create(
          body(screens[0], "2032-10-31T05:00", next),
        );
        assert.equal(boundary.status, 201);
        assert.equal(
          (await edit(id, editBody(screens[0], "2032-10-31T04:00", film, 3)))
            .body.code,
          "SCREENING_OVERLAP",
        );
        assert.equal((await details(id)).body.data.version, 3);
      },
    );
    await t.test(
      "legacy seconds require explicit time review and are never silently rounded on read",
      async () => {
        const film = await fresh("Legacy seconds");
        const id = (
          await fixture.query(
            "INSERT INTO screenings(film_id,screen_id,screening_time) VALUES($1,$2,'2032-05-01 12:00:45.123') RETURNING id",
            [film.id, screens[0].id],
          )
        ).rows[0].id;
        const result = await details(id);
        assert.equal(result.status, 200);
        assert.equal(result.body.data.requires_time_review, true);
        assert.match(result.body.data.screening_time, /09:00:45.123Z$/);
        assert.equal(
          (
            await fixture.query("SELECT version FROM screenings WHERE id=$1", [
              id,
            ])
          ).rows[0].version,
          1,
        );
        assert.equal(
          (await edit(id, editBody(screens[0], "2032-05-01T14:00", film)))
            .status,
          200,
        );
      },
    );
    await t.test(
      "runtime extensions of an already-running film cannot overlap the next screening",
      async () => {
        const film = await fresh("Running film"),
          next = await fresh("After running film");
        const running = (
          await fixture.query(
            "INSERT INTO screenings(film_id,screen_id,screening_time) VALUES($1,$2,(clock_timestamp()-interval '1 hour') AT TIME ZONE 'Europe/Helsinki') RETURNING id",
            [film.id, screens[0].id],
          )
        ).rows[0];
        await fixture.query(
          "INSERT INTO screenings(film_id,screen_id,screening_time) VALUES($1,$2,(clock_timestamp()+interval '1 hour') AT TIME ZONE 'Europe/Helsinki')",
          [next.id, screens[0].id],
        );
        const change = (minutes) =>
          request("/films/" + film.id, {
            method: "PUT",
            session: sessions.admin,
            body: {
              title: film.title,
              runtimeMinutes: minutes,
              expectedVersion: film.version,
            },
          });
        assert.equal(
          (await change(100)).body.code,
          "SCREENING_RUNTIME_CONFLICT",
        );
        await fixture.query(
          "INSERT INTO bookings(screening_id,guest_email,status) VALUES($1,'running@example.invalid','paid')",
          [running.id],
        );
        assert.equal(
          (await change(50)).body.code,
          "SCREENING_RUNTIME_CONFLICT",
        );
        assert.equal(
          (
            await fixture.query(
              "SELECT runtime_minutes FROM films WHERE id=$1",
              [film.id],
            )
          ).rows[0].runtime_minutes,
          60,
        );
      },
    );
    await t.test(
      "missing runtime, incomplete inventory and actor revocation leave no allocations",
      async () => {
        const film = (
          await fixture.query(
            "INSERT INTO films(title) VALUES('Missing runtime') RETURNING *",
          )
        ).rows[0];
        assert.equal(
          (await create(body(screens[0], "2030-03-15T12:00", film))).body.code,
          "SCREENING_RUNTIME_MISSING",
        );
        const screen = screens.at(-1),
          seat = (
            await fixture.query(
              "SELECT id FROM seats WHERE screen_id=$1 AND is_wheelchair LIMIT 1",
              [screen.id],
            )
          ).rows[0];
        await fixture.query("DELETE FROM seats WHERE id=$1", [seat.id]);
        assert.equal(
          (await create(body(screen, "2030-03-15T12:00"))).body.code,
          "SCREENING_INVENTORY_INCOMPLETE",
        );
        const before = (
          await fixture.query("SELECT count(*)::int AS n FROM screenings")
        ).rows[0].n;
        await fixture.query(
          "UPDATE users SET is_enabled=false WHERE email=$1",
          [accounts.admin.email],
        );
        assert.ok(
          [401, 403].includes(
            (await create(body(screens[0], "2030-04-15T12:00"))).status,
          ),
        );
        assert.equal(
          (await fixture.query("SELECT count(*)::int AS n FROM screenings"))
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
        } = await fixture.query(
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
          fixture.query(
            "UPDATE screenings SET start_instant='2031-10-26T05:30:00Z' WHERE id=$1",
            [legacy.id],
          ),
          { code: "23514" },
        );
        assert.equal(
          (
            await fixture.query(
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
