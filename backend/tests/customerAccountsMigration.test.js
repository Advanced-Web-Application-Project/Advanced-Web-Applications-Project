import test from "node:test";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { mkdtemp, readdir, copyFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { migrateDatabase } from "../scripts/database/migrate.js";
import { seedBrowsing } from "../scripts/database/seed-browsing.js";
import { seedInventory } from "../scripts/database/seed-inventory.js";
import {
  assertIsolatedDevelopment,
  assertConnectedLocalTarget,
  createClient,
} from "../scripts/database/connection.js";

test(
  "upgrading main 0014 preserves identity, allocation, charged amount and staff audit history",
  { skip: !process.env.TEST_DATABASE_URL },
  async (t) => {
    const databaseUrl = process.env.TEST_DATABASE_URL,
      database = assertIsolatedDevelopment(databaseUrl, "isolated-development"),
      admin = createClient(databaseUrl);
    await admin.connect();
    await assertConnectedLocalTarget(admin, database);
    const name = `rio_test_customer_upgrade_${process.pid}_${randomBytes(3).toString("hex")}`,
      url = new URL(databaseUrl);
    url.pathname = `/${name}`;
    const directory = await mkdtemp(join(tmpdir(), "rio-customer-upgrade-"));
    let client;
    t.after(async () => {
      await client?.end();
      await admin.query(`DROP DATABASE IF EXISTS ${name} WITH (FORCE)`);
      await admin.end();
      await rm(directory, { recursive: true, force: true });
    });
    await admin.query(`CREATE DATABASE ${name}`);
    const migrations = new URL("../../database/migrations/", import.meta.url);
    for (const file of await readdir(migrations))
      if (file.endsWith(".sql") && Number(file.slice(0, 4)) <= 14)
        await copyFile(new URL(file, migrations), join(directory, file));
    const target = { databaseUrl: url.href, mode: "isolated-development" };
    await migrateDatabase({
      ...target,
      directory: pathToFileURL(directory + "/"),
    });
    await seedBrowsing(target);
    await seedInventory(target);
    client = createClient(url.href);
    await client.connect();
    const user = (
      await client.query(
        "INSERT INTO users(email,password_hash,loyalty_progress) VALUES('retained@example.invalid','legacy-not-a-login',7) RETURNING id",
      )
    ).rows[0].id;
    const staff = (
      await client.query(
        "INSERT INTO users(role,email,password_hash) VALUES('administrator','staff@example.invalid','legacy-not-a-login') RETURNING id",
      )
    ).rows[0].id;
    await client.query(
      "INSERT INTO staff_auth_events(actor_user_id,event_type) VALUES($1,'login')",
      [staff],
    );
    const show = (
      await client.query(
        "SELECT id,screen_id FROM screenings ORDER BY id LIMIT 1",
      )
    ).rows[0];
    const seat = (
      await client.query(
        "SELECT id FROM seats WHERE screen_id=$1 AND display_label='2'",
        [show.screen_id],
      )
    ).rows[0].id;
    await client.query("BEGIN ISOLATION LEVEL READ COMMITTED");
    const booking = (
      await client.query(
        "INSERT INTO bookings(user_id,screening_id,status) VALUES($1,$2,'paid') RETURNING id",
        [user, show.id],
      )
    ).rows[0].id;
    await client.query(
      "INSERT INTO tickets(booking_id,seat_id,amount_charged) VALUES($1,$2,1357)",
      [booking, seat],
    );
    await client.query("COMMIT");
    const tables = [
      "users",
      "bookings",
      "tickets",
      "staff_auth_events",
      "films",
      "prices",
      "screenings",
      "seats",
    ];
    async function snapshot() {
      const result = {};
      for (const table of tables)
        result[table] = (
          await client.query(
            `SELECT jsonb_agg(to_jsonb(t) ORDER BY to_jsonb(t)) AS rows FROM ${table} t`,
          )
        ).rows[0].rows;
      return result;
    }
    const before = await snapshot();
    assert.deepEqual(await migrateDatabase(target), {
      previouslyApplied: 14,
      applied: [
        "0015_reconcile_film_administration.sql",
        "0016_customer_accounts.sql",
        "0017_customer_reservations.sql",
        "0018_guest_payments.sql",
        "0019_customer_reservation_payments.sql",
        "0020_ticket_confirmations.sql",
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
      ],
    });
    const after = await snapshot();
    for (const user of after.users) {
      assert.equal(user.customer_email_verified_at, null);
      delete user.customer_email_verified_at;
    }
    for (const film of after.films) {
      assert.equal(film.archived_at, null);
      delete film.archived_at;
      delete film.staff_managed_text;
    }
    for (const booking of after.bookings)
      for (const key of Object.keys(booking))
        if (
          key.startsWith("customer_") ||
          [
            "hold_created_at",
            "hold_expires_at",
            "purchase_created_at",
            "purchase_expires_at",
            "purchase_request_key_hash",
            "purchase_request_fingerprint",
            "purchase_quote_snapshot",
          ].includes(key)
        ) {
          assert.equal(booking[key], null);
          delete booking[key];
        }
    for (const screening of after.screenings)
      for (const field of [
        "start_instant",
        "created_at",
        "created_by_user_id",
        "created_by_email",
        "updated_at",
        "updated_by_user_id",
        "updated_by_email",
      ]) {
        assert.equal(screening[field], null);
        delete screening[field];
      }
    for (const screening of after.screenings) {
      assert.equal(screening.lifecycle_status, "active");
      delete screening.lifecycle_status;
      assert.equal(screening.version, 1);
      delete screening.version;
    }
    assert.deepEqual(after, before);
    assert.equal(
      (
        await client.query(
          "SELECT amount_charged FROM tickets WHERE booking_id=$1",
          [booking],
        )
      ).rows[0].amount_charged,
      1357,
    );
    assert.deepEqual(await migrateDatabase(target), {
      previouslyApplied: 30,
      applied: [],
    });
  },
);
