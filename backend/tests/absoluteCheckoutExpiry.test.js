import test from "node:test";
import assert from "node:assert/strict";
import { randomBytes, randomUUID, createHash } from "node:crypto";
import { mkdtemp, readdir, copyFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import {
  createClient,
  assertIsolatedDevelopment,
  assertConnectedLocalTarget,
} from "../scripts/database/connection.js";
import { migrateDatabase } from "../scripts/database/migrate.js";
import { seedBrowsing } from "../scripts/database/seed-browsing.js";
import { seedInventory } from "../scripts/database/seed-inventory.js";
import { seedDemoPrices } from "../scripts/database/seed-demo-prices.js";
import { createDatabasePool } from "../src/config/database.js";
import { createBookingsRepository } from "../src/features/bookings/bookingsRepository.js";
import { createBookingsService } from "../src/features/bookings/bookingsService.js";
import { createApp } from "../src/app.js";
const source = process.env.TEST_DATABASE_URL,
  mode = "isolated-development",
  key = () => randomBytes(32).toString("base64url");
test(
  "absolute guest expiry: populated 0020 upgrade, real HTTP/PG DST boundaries, replay and protection",
  { skip: !source, timeout: 90000 },
  async (t) => {
    const parent = assertIsolatedDevelopment(source, mode),
      admin = createClient(source);
    await admin.connect();
    await assertConnectedLocalTarget(admin, parent);
    const name = `rio_test_absolute_hold_${process.pid}`,
      url = new URL(source);
    url.pathname = "/" + name;
    await admin.query(`CREATE DATABASE ${name}`);
    const c = createClient(url.href),
      directory = await mkdtemp(join(tmpdir(), "rio-hold-0020-"));
    let pool, app, server;
    t.after(async () => {
      await app?.locals.closeAuth();
      if (server) await new Promise((r) => server.close(r));
      await pool?.end();
      await c.end();
      await admin.query(`DROP DATABASE ${name} WITH (FORCE)`);
      await admin.end();
      await rm(directory, { recursive: true, force: true });
    });
    const files = new URL("../../database/migrations/", import.meta.url);
    for (const name of await readdir(files))
      if (name.endsWith(".sql") && name < "0021")
        await copyFile(new URL(name, files), join(directory, name));
    const target = { databaseUrl: url.href, mode };
    await migrateDatabase({
      ...target,
      directory: pathToFileURL(directory + "/"),
    });
    await seedBrowsing(target);
    await seedInventory(target);
    await seedDemoPrices(target);
    await c.connect();
    await c.query("SET TIME ZONE 'UTC'");
    const show = (
      await c.query(
        "SELECT id,screen_id,film_id FROM screenings ORDER BY id LIMIT 1",
      )
    ).rows[0];
    const legacy = (
      await c.query(
        "INSERT INTO bookings(screening_id,guest_email,status,booking_time,expiry_time) VALUES($1,'legacy@example.invalid','paid','2026-10-25 03:28','2026-10-25 03:33') RETURNING id",
        [show.id],
      )
    ).rows[0];
    const payment = randomUUID();
    await c.query(
      "INSERT INTO booking_payments(id,booking_id,amount_cents,state,snapshot) VALUES($1,$2,1200,'paid','{}')",
      [payment, legacy.id],
    );
    await c.query(
      "INSERT INTO payment_events(event_id,payment_id,event_type) VALUES('evt_legacy_63',$1,'checkout.session.completed')",
      [payment],
    );
    const beforeBookings = (
      await c.query("SELECT to_jsonb(b) AS value FROM bookings b ORDER BY id")
    ).rows;
    const beforePayments = (
      await c.query(
        "SELECT to_jsonb(p) AS value FROM booking_payments p ORDER BY id",
      )
    ).rows;
    const beforeEvents = (
      await c.query("SELECT * FROM payment_events ORDER BY event_id")
    ).rows;
    const oldLedger = (
      await c.query("SELECT * FROM rio_schema_migrations ORDER BY name")
    ).rows;
    assert.deepEqual((await migrateDatabase(target)).applied, [
      "0021_absolute_checkout_expiry.sql",
      "0022_staff_screening_creation.sql",
      "0023_staff_screening_editing.sql",
      "0024_owned_purchases.sql",
      "0026_staff_account_audit.sql",
      "0027_programme_lifecycle.sql",
      "0028_movie_showcase.sql",
      "0029_tmdb_import_runs.sql",
      "0030_tmdb_discovery_runs.sql",
              "0031_staff_discovery_commands.sql",
    ]);
    assert.deepEqual(
      (
        await c.query(
          "SELECT to_jsonb(b)-'hold_created_at'-'hold_expires_at'-'purchase_created_at'-'purchase_expires_at'-'purchase_request_key_hash'-'purchase_request_fingerprint'-'purchase_quote_snapshot' AS value FROM bookings b ORDER BY id",
        )
      ).rows,
      beforeBookings,
    );
    assert.deepEqual(
      (
        await c.query(
          "SELECT to_jsonb(p) AS value FROM booking_payments p ORDER BY id",
        )
      ).rows,
      beforePayments,
    );
    assert.deepEqual(
      (await c.query("SELECT * FROM payment_events ORDER BY event_id")).rows,
      beforeEvents,
    );
    assert.deepEqual(
      (
        await c.query(
          "SELECT * FROM rio_schema_migrations WHERE name<'0021' ORDER BY name",
        )
      ).rows,
      oldLedger,
    );
    assert.equal(
      (
        await c.query(
          "SELECT count(*)::int AS n FROM bookings WHERE hold_created_at IS NOT NULL OR hold_expires_at IS NOT NULL",
        )
      ).rows[0].n,
      0,
      "Historical ambiguous deadlines must not be guessed/backfilled",
    );
    assert.deepEqual((await migrateDatabase(target)).applied, []);
    pool = createDatabasePool({ databaseUrl: url.href });
    let now = "2026-10-25T00:28:00Z";
    const timedQuery = (client, sql, args = []) => {
      if (
        typeof sql === "string" &&
        /clock_timestamp\(\)|statement_timestamp\(\)/.test(sql)
      )
        return client.query(
          sql.replaceAll(
            /clock_timestamp\(\)|statement_timestamp\(\)/g,
            `$${args.length + 1}::timestamptz`,
          ),
          [...args, now],
        );
      return client.query(sql, args);
    };
    // A test-only adapter supplies fixed DB instants; no production clock option or guard is changed.
    const timedPool = {
      query: (sql, args) => timedQuery(pool, sql, args),
      async connect() {
        const client = await pool.connect();
        return {
          query: (sql, args) => timedQuery(client, sql, args),
          release: () => client.release(),
        };
      },
    };
    const bookings = createBookingsService(createBookingsRepository(timedPool));
    app = createApp({ pool: timedPool, frontendUrl: "http://127.0.0.1:5173" });
    server = await new Promise((r) => {
      const s = app.listen(0, "127.0.0.1", () => r(s));
    });
    const base = `http://127.0.0.1:${server.address().port}/api`;
    const request = async (path, options = {}) => {
      const response = await fetch(base + path, options);
      return { status: response.status, ...(await response.json()) };
    };
    for (const [label, start] of [
      ["winter", "2027-01-15T12:00:00Z"],
      ["summer", "2027-06-15T12:00:00Z"],
      ["spring clock jump", "2027-03-28T00:58:00Z"],
      ["first repeated autumn hour", "2026-10-25T00:28:00Z"],
      ["crossing autumn rollback", "2026-10-25T00:58:00Z"],
      ["second repeated autumn hour", "2026-10-25T01:28:00Z"],
    ]) {
      await t.test(label, async () => {
        now = start;
        const screening = (
          await c.query(
            "INSERT INTO screenings(film_id,screen_id,screening_time) VALUES($1,$2,'2028-01-01 18:00') RETURNING id",
            [show.film_id, show.screen_id],
          )
        ).rows[0];
        const places = (
          await c.query(
            "SELECT id FROM seats WHERE screen_id=$1 AND display_label IN ('2','W1') ORDER BY is_wheelchair",
            [show.screen_id],
          )
        ).rows;
        const payload = {
            screeningId: screening.id,
            seatId: places.map((p, i) => ({
              seatId: p.id,
              category: i ? "child" : "adult",
            })),
            clientEmail: "expiry@example.invalid",
          },
          retryKey = key();
        const create = () =>
          request("/bookings", {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              "Idempotency-Key": retryKey,
            },
            body: JSON.stringify(payload),
          });
        const result = await create();
        assert.equal(result.status, 201);
        const hold = result.data;
        assert.equal(Date.parse(hold.expiresAt) - Date.parse(start), 300000);
        const stored = (
          await c.query("SELECT * FROM bookings WHERE id=$1", [hold.bookingId])
        ).rows[0];
        assert.equal(stored.hold_expires_at - stored.hold_created_at, 300000);
        assert.equal(
          stored.hold_created_at.toISOString(),
          new Date(start).toISOString(),
        );
        assert.equal(
          (await create()).data.bookingId,
          hold.bookingId,
          "Retry must retain original deadline and booking",
        );
        const availability = async () => {
          const r = await request(
            `/seats?screenId=${show.screen_id}&screeningId=${screening.id}`,
          );
          assert.equal(r.status, 200);
          return r.data.filter((p) => places.some((s) => s.id === p.id));
        };
        now = new Date(Date.parse(hold.expiresAt) - 1).toISOString();
        assert.ok((await availability()).every((p) => p.isBooked));
        await bookings.withGuestPaymentBooking(
          hold.bookingId,
          "Bearer " + hold.holdToken,
          async (context) => {
            assert.equal(context.active, true);
            assert.equal(context.expiresAt.toISOString(), hold.expiresAt);
          },
        );
        now = hold.expiresAt;
        assert.ok((await availability()).every((p) => !p.isBooked));
        await bookings.withGuestPaymentBooking(
          hold.bookingId,
          "Bearer " + hold.holdToken,
          async (context) => {
            assert.equal(context.active, false);
            assert.equal(await context.confirm(), false);
          },
        );
        now = new Date(Date.parse(start) + 95 * 60000).toISOString();
        assert.ok(
          (await availability()).every((p) => !p.isBooked),
          "No revival after the repeated hour",
        );
        assert.equal(
          (await create()).status,
          409,
          "Expired idempotent requests must not renew",
        );
        for (let i = 0; i < 2; i++)
          assert.equal(
            (
              await request(`/bookings/${hold.bookingId}`, {
                method: "DELETE",
                headers: { Authorization: "Bearer " + hold.holdToken },
              })
            ).status,
            200,
          );
        assert.equal(
          (
            await c.query(
              "SELECT count(*)::int AS n FROM tickets WHERE booking_id=$1",
              [hold.bookingId],
            )
          ).rows[0].n,
          2,
          "Expiry retains ticket history",
        );
      });
    }
    await t.test(
      "absolute deadline edits retain database overlap guards and malformed durations fail",
      async () => {
        const screening = (
          await c.query(
            "INSERT INTO screenings(film_id,screen_id,screening_time) VALUES($1,$2,'2028-02-01 18:00') RETURNING id",
            [show.film_id, show.screen_id],
          )
        ).rows[0];
        const place = (
          await c.query(
            "SELECT id FROM seats WHERE screen_id=$1 AND display_label='2'",
            [show.screen_id],
          )
        ).rows[0].id;
        const price = (
          await c.query(
            "SELECT id FROM prices WHERE category='adult' AND is_current",
          )
        ).rows[0].id;
        const insert = async (offset) =>
          (
            await c.query(
              `WITH clock AS (SELECT statement_timestamp()+$2*interval '1 second' AS at) INSERT INTO bookings(screening_id,guest_email,status,booking_time,expiry_time,hold_token_hash,hold_created_at,hold_expires_at)
   SELECT $1,'guard@example.invalid','hold',(at-interval '5 minutes') AT TIME ZONE 'Europe/Helsinki',at AT TIME ZONE 'Europe/Helsinki',$3,at-interval '5 minutes',at FROM clock RETURNING id`,
              [
                screening.id,
                offset,
                createHash("sha256").update(key()).digest("hex"),
              ],
            )
          ).rows[0].id;
        const expired = await insert(-1),
          active = await insert(300);
        for (const id of [expired, active])
          await c.query(
            "INSERT INTO tickets(booking_id,seat_id,price_id,ticket_category,amount_charged) VALUES($1,$2,$3,'adult',1200)",
            [id, place, price],
          );
        await assert.rejects(
          c.query(
            "UPDATE bookings SET hold_created_at=statement_timestamp(),hold_expires_at=statement_timestamp()+interval '5 minutes' WHERE id=$1",
            [expired],
          ),
          { code: "23505" },
        );
        await assert.rejects(
          c.query(
            "UPDATE bookings SET hold_expires_at=hold_expires_at+interval '1 second' WHERE id=$1",
            [active],
          ),
          { code: "23514" },
        );
        for (const state of ["paid", "company_invoiced"]) {
          await c.query("UPDATE bookings SET status=$2 WHERE id=$1", [
            active,
            state,
          ]);

          assert.equal(
            (
              await c.query(
                "SELECT public.booking_blocks_place(b,'2099-01-01T00:00:00Z'::timestamptz) AS active FROM bookings b WHERE id=$1",
                [active],
              )
            ).rows[0].active,
            true,
          );
        }
      },
    );
  },
);
