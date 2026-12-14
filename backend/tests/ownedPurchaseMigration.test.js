import test from "node:test";
import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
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
import { createCustomerActor } from "../src/features/customer/customerAccess.js";
import { createBookingsRepository } from "../src/features/bookings/bookingsRepository.js";
import { createBookingsService } from "../src/features/bookings/bookingsService.js";
import { createPaymentsRepository } from "../src/features/payments/paymentsRepository.js";
import { createPaymentsService } from "../src/features/payments/paymentsService.js";
const source = process.env.TEST_DATABASE_URL,
  mode = "isolated-development",
  key = () => randomBytes(32).toString("base64url");
test(
  "0024 preserves populated history and sequences; exact purchase expiry through DST and late settlement",
  { skip: !source, timeout: 90000 },
  async (t) => {
    const parent = assertIsolatedDevelopment(source, mode),
      admin = createClient(source);
    await admin.connect();
    await assertConnectedLocalTarget(admin, parent);
    const name = `rio_test_owned_upgrade_${process.pid}`,
      url = new URL(source);
    url.pathname = "/" + name;
    await admin.query(`CREATE DATABASE ${name}`);
    const directory = await mkdtemp(join(tmpdir(), "rio-owned-0023-"));
    let c, pool;
    t.after(async () => {
      await pool?.end();
      await c?.end();
      await admin.query(`DROP DATABASE ${name} WITH (FORCE)`);
      await admin.end();
      await rm(directory, { recursive: true, force: true });
    });
    const files = new URL("../../database/migrations/", import.meta.url);
    for (const name of await readdir(files))
      if (name.endsWith(".sql") && name < "0024")
        await copyFile(new URL(name, files), join(directory, name));
    const target = { databaseUrl: url.href, mode };
    await migrateDatabase({
      ...target,
      directory: pathToFileURL(directory + "/"),
    });
    await seedBrowsing(target);
    await seedInventory(target);
    await seedDemoPrices(target);
    c = createClient(url.href);
    await c.connect();
    const user = (
      await c.query(
        "INSERT INTO users(role,email,password_hash,customer_email_verified_at) VALUES('customer','owned@example.invalid','unused-fixture-hash',clock_timestamp()) RETURNING *",
      )
    ).rows[0];
    const show = (
      await c.query(
        "SELECT id,screen_id,film_id FROM screenings ORDER BY id LIMIT 1",
      )
    ).rows[0];
    const guest = (
      await c.query(
        "INSERT INTO bookings(screening_id,guest_email,status) VALUES($1,$2,'paid') RETURNING id",
        [show.id, user.email],
      )
    ).rows[0];
    const payment = randomUUID();
    await c.query(
      "INSERT INTO booking_payments(id,booking_id,amount_cents,state,snapshot) VALUES($1,$2,1200,'paid','{}')",
      [payment, guest.id],
    );
    await c.query(
      "INSERT INTO payment_events(event_id,payment_id,event_type) VALUES('evt_owned_upgrade',$1,'checkout.session.completed')",
      [payment],
    );
    const fields = [
      "purchase_created_at",
      "purchase_expires_at",
      "purchase_request_key_hash",
      "purchase_request_fingerprint",
      "purchase_quote_snapshot",
    ];
    const tables = (
      await c.query(
        "SELECT tablename FROM pg_tables WHERE schemaname='public' ORDER BY tablename",
      )
    ).rows.map((r) => r.tablename);
    const sequences = (
      await c.query(
        "SELECT sequencename FROM pg_sequences WHERE schemaname='public' ORDER BY sequencename",
      )
    ).rows.map((r) => r.sequencename);
    async function snapshot(after = false) {
      const result = {};
      for (const table of tables) {
        const strip =
          table === "bookings" && after
            ? fields.map((f) => `-'${f}'`).join("")
            : after && table === "films"
              ? "-'archived_at'"
              : after && table === "screenings"
                ? "-'lifecycle_status'"
                : "";
        result[table] = (
          await c.query(
            `SELECT to_jsonb(x)${strip} AS value FROM ${table} x ORDER BY (to_jsonb(x)${strip})::text`,
          )
        ).rows;
        if (table === "rio_schema_migrations" && after)
          result[table] = result[table].filter((r) => r.value.name < "0024");
      }
      for (const seq of sequences)
        result[seq] = (
          await c.query(`SELECT last_value,is_called FROM ${seq}`)
        ).rows;
      return result;
    }
    const before = await snapshot();
    assert.deepEqual((await migrateDatabase(target)).applied, [
      "0024_owned_purchases.sql",
      "0026_staff_account_audit.sql",
      "0027_programme_lifecycle.sql",
      "0028_movie_showcase.sql",
      "0029_tmdb_import_runs.sql",
      "0030_tmdb_discovery_runs.sql",
              "0031_staff_discovery_commands.sql",
    ]);
    assert.deepEqual(await snapshot(true), before);
    assert.deepEqual(await migrateDatabase(target), {
      applied: [],
      previouslyApplied: 30,
    });
    assert.deepEqual(await snapshot(true), before);
    assert.equal(
      (
        await c.query(
          "SELECT count(*)::int AS n FROM bookings WHERE purchase_created_at IS NOT NULL",
        )
      ).rows[0].n,
      0,
    );
    pool = createDatabasePool({ databaseUrl: url.href });
    let now;
    const query = (client, sql, args = []) =>
      /clock_timestamp\(\)|statement_timestamp\(\)/.test(sql)
        ? client.query(
            sql.replaceAll(
              /clock_timestamp\(\)|statement_timestamp\(\)/g,
              `$${args.length + 1}::timestamptz`,
            ),
            [...args, now],
          )
        : client.query(sql, args);
    // Test-only database clock adapter; no runtime clock override or disabled guard.
    const timedPool = {
      query: (sql, args) => query(pool, sql, args),
      async connect() {
        const client = await pool.connect();
        return {
          query: (sql, args) => query(client, sql, args),
          release: () => client.release(),
        };
      },
    };
    const bookings = createBookingsService(createBookingsRepository(timedPool));
    const actor = createCustomerActor(
      { id: user.id, email: user.email },
      {
        version: user.session_version,
        expiresAt: Date.parse("2030-01-01T00:00:00Z"),
      },
    );
    for (const instant of [
      "2027-01-15T12:00:00Z",
      "2027-06-15T12:00:00Z",
      "2027-03-28T00:58:00Z",
      "2026-10-25T00:28:00Z",
      "2026-10-25T00:58:00Z",
      "2026-10-25T01:28:00Z",
    ]) {
      await t.test(instant, async () => {
        now = instant;
        const sc = (
          await c.query(
            "INSERT INTO screenings(film_id,screen_id,screening_time) VALUES($1,$2,($3::timestamptz+interval '1 day') AT TIME ZONE 'Europe/Helsinki') RETURNING id",
            [show.film_id, show.screen_id, instant],
          )
        ).rows[0];
        const seat = (
          await c.query(
            "SELECT id FROM seats WHERE screen_id=$1 AND display_label='2'",
            [show.screen_id],
          )
        ).rows[0].id;
        const body = { screeningId: sc.id, seatId: [seat] },
          quote = await bookings.quoteCustomerPurchase(body, actor),
          request = { ...body, expectedQuote: quote.quoteFingerprint },
          k = key();
        const hold = await bookings.createCustomerPurchase(request, k, actor),
          deadline = Date.parse(hold.expiresAt);
        assert.equal(deadline - Date.parse(hold.createdAt), 300000);
        assert.equal(hold.kind, "purchase");
        now = new Date(deadline - 1).toISOString();
        assert.equal(
          (await bookings.createCustomerPurchase(request, k, actor)).expiresAt,
          hold.expiresAt,
        );
        assert.equal(
          (await bookings.readCustomerPurchase(String(hold.bookingId), actor))
            .status,
          "hold",
        );
        await bookings.withCustomerPaymentBooking(
          hold.bookingId,
          actor,
          (ctx) => assert.equal(ctx.active, true),
        );
        now = new Date(deadline).toISOString();
        assert.equal(
          (await bookings.readCustomerPurchase(String(hold.bookingId), actor))
            .status,
          "expired",
        );
        const unified = await bookings.readCustomerBooking(
          String(hold.bookingId),
          actor,
        );
        assert.equal(unified.status, "expired");
        assert.equal(unified.canPay, false);
        assert.equal(unified.canRelease, false);
        assert.equal(
          (await bookings.listCustomerBookings({}, actor)).bookings.some(
            (booking) => booking.bookingId === hold.bookingId,
          ),
          false,
          "The default list hides an abandoned checkout; its owned receipt remains accessible above",
        );
        await assert.rejects(
          bookings.createCustomerPurchase(request, k, actor),
          { code: "HOLD_NOT_ACTIVE" },
        );
        await bookings.withCustomerPaymentBooking(
          hold.bookingId,
          actor,
          async (ctx) => {
            assert.equal(ctx.active, false);
            assert.equal(await ctx.confirm(), false);
          },
        );
        // A paid provider event arriving at equality is refunded by the same payment engine.
        const id = randomUUID();
        await c.query(
          "INSERT INTO booking_payments(id,booking_id,amount_cents,snapshot,kind) VALUES($1,$2,1200,$3,'customer')",
          [
            id,
            hold.bookingId,
            JSON.stringify({ purpose: "purchase", expiresAt: hold.expiresAt }),
          ],
        );
        const payments = createPaymentsService({
          repository: createPaymentsRepository(timedPool),
          bookings,
          stripe: {},
          frontendUrl: "http://127.0.0.1:5173",
        });
        try {
          await payments.webhook({
            id: "evt_" + id,
            type: "checkout.session.completed",
            livemode: false,
            data: {
              object: {
                id: "cs_" + id,
                metadata: { rio_payment: id },
                livemode: false,
                mode: "payment",
                status: "complete",
                payment_status: "paid",
                amount_total: 1200,
                currency: "eur",
                payment_intent: "pi_" + id,
              },
            },
          });
          assert.equal(
            (
              await c.query("SELECT state FROM booking_payments WHERE id=$1", [
                id,
              ])
            ).rows[0].state,
            "refund_pending",
          );
        } finally {
          await payments.close();
        }
        now = new Date(deadline + 3600000).toISOString();
        assert.equal(
          (await bookings.readCustomerPurchase(String(hold.bookingId), actor))
            .status,
          "expired",
        );
        await bookings.withCustomerPaymentBooking(
          hold.bookingId,
          actor,
          (ctx) => assert.equal(ctx.active, false),
        );
      });
    }
  },
);
