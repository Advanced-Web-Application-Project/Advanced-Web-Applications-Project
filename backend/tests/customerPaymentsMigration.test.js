import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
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
const source = process.env.TEST_DATABASE_URL;
test(
  "0019 preserves existing guest payment IDs, signed events, tickets and ledger through in-place generalization",
  { skip: !source, timeout: 60000 },
  async (t) => {
    const mode = "isolated-development",
      parent = assertIsolatedDevelopment(source, mode),
      admin = createClient(source);
    await admin.connect();
    await assertConnectedLocalTarget(admin, parent);
    const name = `rio_test_pay_upgrade_${process.pid}`,
      url = new URL(source);
    url.pathname = "/" + name;
    await admin.query(`CREATE DATABASE ${name}`);
    const directory = await mkdtemp(join(tmpdir(), "rio-payments-0018-")),
      c = createClient(url.href);
    t.after(async () => {
      await c.end();
      await admin.query(`DROP DATABASE ${name} WITH (FORCE)`);
      await admin.end();
      await rm(directory, { recursive: true, force: true });
    });
    const files = new URL("../../database/migrations/", import.meta.url);
    for (const file of await readdir(files))
      if (file.endsWith(".sql") && file < "0019")
        await copyFile(new URL(file, files), join(directory, file));
    const target = { databaseUrl: url.href, mode };
    await migrateDatabase({
      ...target,
      directory: pathToFileURL(directory + "/"),
    });
    await seedBrowsing(target);
    await seedInventory(target);
    await seedDemoPrices(target);
    await c.connect();
    const show = (
      await c.query("SELECT id,screen_id FROM screenings ORDER BY id LIMIT 1")
    ).rows[0];
    const seat = (
      await c.query(
        "SELECT id FROM seats WHERE screen_id=$1 AND display_label='2'",
        [show.screen_id],
      )
    ).rows[0];
    const price = (
      await c.query(
        "SELECT id FROM prices WHERE category='adult' AND is_current",
      )
    ).rows[0];
    const booking = (
      await c.query(
        "INSERT INTO bookings(screening_id,guest_email,status) VALUES($1,'upgrade@example.invalid','paid') RETURNING *",
        [show.id],
      )
    ).rows[0];
    const ticket = (
      await c.query(
        "INSERT INTO tickets(booking_id,seat_id,price_id,ticket_category,amount_charged) VALUES($1,$2,$3,'adult',1200) RETURNING *",
        [booking.id, seat.id, price.id],
      )
    ).rows[0];
    const id = randomUUID();
    const before = (
      await c.query(
        "INSERT INTO guest_payments(id,booking_id,amount_cents,state,session_id,payment_intent_id,snapshot) VALUES($1,$2,1200,'paid','cs_test_retained','pi_test_retained',$3) RETURNING *",
        [
          id,
          booking.id,
          JSON.stringify({
            bookingId: booking.id,
            tickets: [
              { seatId: seat.id, category: "adult", amountCharged: 1200 },
            ],
          }),
        ],
      )
    ).rows[0];
    const event = (
      await c.query(
        "INSERT INTO payment_events(event_id,payment_id,event_type) VALUES('evt_retained',$1,'checkout.session.completed') RETURNING *",
        [id],
      )
    ).rows[0];
    const oldLedger = (
      await c.query("SELECT * FROM rio_schema_migrations ORDER BY name")
    ).rows;
    assert.deepEqual((await migrateDatabase(target)).applied, [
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
    ]);
    const after = (
      await c.query("SELECT * FROM booking_payments WHERE id=$1", [id])
    ).rows[0];
    assert.equal(after.kind, "guest");
    assert.equal(after.provider_state, null);
    assert.equal(after.provider_closed, false);
    delete after.kind;
    delete after.provider_state;
    delete after.provider_closed;
    assert.deepEqual(after, before);
    assert.deepEqual(
      (await c.query("SELECT * FROM payment_events WHERE payment_id=$1", [id]))
        .rows[0],
      event,
    );
    assert.deepEqual(
      (await c.query("SELECT * FROM tickets WHERE id=$1", [ticket.id])).rows[0],
      ticket,
    );
    assert.deepEqual(
      (await c.query("SELECT * FROM bookings WHERE id=$1", [booking.id]))
        .rows[0],
      {
        ...booking,
        hold_created_at: null,
        hold_expires_at: null,
        purchase_created_at: null,
        purchase_expires_at: null,
        purchase_request_key_hash: null,
        purchase_request_fingerprint: null,
        purchase_quote_snapshot: null,
      },
    );
    assert.deepEqual(
      (
        await c.query(
          "SELECT * FROM rio_schema_migrations WHERE name<'0019' ORDER BY name",
        )
      ).rows,
      oldLedger,
    );
    assert.deepEqual(await migrateDatabase(target), {
      applied: [],
      previouslyApplied: 30,
    });
    await assert.rejects(
      c.query(
        "INSERT INTO booking_payments(id,booking_id,amount_cents,snapshot) VALUES($1,$2,1200,'{}')",
        [randomUUID(), booking.id],
      ),
      { code: "23505" },
    );
    await assert.rejects(
      c.query("DELETE FROM bookings WHERE id=$1", [booking.id]),
      { code: "23001" },
    );
  },
);
