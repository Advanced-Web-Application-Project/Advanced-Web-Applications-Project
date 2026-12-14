import test from "node:test";
import assert from "node:assert/strict";
import {
  mkdtemp,
  readdir,
  copyFile,
  rm,
  readFile,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { randomBytes } from "node:crypto";
import { migrateDatabase } from "../scripts/database/migrate.js";
import {
  createClient,
  assertIsolatedDevelopment,
  assertConnectedLocalTarget,
} from "../scripts/database/connection.js";
import {
  canonicalFilmHistory,
  LEGACY_FILM_MIGRATION,
  LEGACY_FILM_CHECKSUM,
  FILM_RECONCILIATION,
} from "../scripts/database/film-migration-history.js";

test("alternate film history requires explicit reconciliation and the known immutable checksum", () => {
  const legacy = {
    name: LEGACY_FILM_MIGRATION,
    checksum: LEGACY_FILM_CHECKSUM,
  };
  assert.throws(
    () => canonicalFilmHistory([legacy]),
    /explicit reconciliation/,
  );
  assert.throws(
    () =>
      canonicalFilmHistory([{ ...legacy, checksum: "0".repeat(64) }], {
        reconcileFilmMigration: true,
      }),
    /checksum is unknown/,
  );
  assert.throws(
    () => canonicalFilmHistory([], { reconcileFilmMigration: true }),
    /requires the known alternate/,
  );
  assert.equal(
    canonicalFilmHistory([legacy, { name: FILM_RECONCILIATION }], {})
      .needsReconciliation,
    false,
  );
});

test(
  "legacy film reconciliation and customer migration preserve retained rows and fail atomically",
  { skip: !process.env.TEST_DATABASE_URL, timeout: 60000 },
  async (t) => {
    const source = process.env.TEST_DATABASE_URL,
      db = assertIsolatedDevelopment(source, "isolated-development"),
      admin = createClient(source);
    await admin.connect();
    await assertConnectedLocalTarget(admin, db);
    const name = `rio_test_account_history_${process.pid}_${randomBytes(3).toString("hex")}`,
      url = new URL(source);
    url.pathname = "/" + name;
    const directory = await mkdtemp(join(tmpdir(), "rio-account-history-"));
    let c;
    t.after(async () => {
      await c?.end();
      await admin.query(`DROP DATABASE IF EXISTS ${name} WITH (FORCE)`);
      await admin.end();
      await rm(directory, { recursive: true, force: true });
    });
    await admin.query(`CREATE DATABASE ${name}`);
    const migrations = new URL("../../database/migrations/", import.meta.url);
    for (const file of await readdir(migrations))
      if (file < "0014")
        await copyFile(new URL(file, migrations), join(directory, file));
    await copyFile(
      new URL(
        "../../database/migration-history/0014_film_administration.sql",
        import.meta.url,
      ),
      join(directory, LEGACY_FILM_MIGRATION),
    );
    const target = { databaseUrl: url.href, mode: "isolated-development" };
    await migrateDatabase({
      ...target,
      directory: pathToFileURL(directory + "/"),
    });
    c = createClient(url.href);
    await c.connect();
    const user = (
      await c.query(
        "INSERT INTO users(role,email,password_hash) VALUES('administrator','history@example.invalid','not-a-live-credential') RETURNING id",
      )
    ).rows[0].id;
    const film = (
      await c.query(
        "INSERT INTO films(title,description,runtime_minutes,version,staff_managed_text,updated_at,updated_by_user_id) VALUES('Retained film','Retained description',101,7,true,'2026-01-01T00:00:00Z',$1) RETURNING id",
        [user],
      )
    ).rows[0].id;
    await c.query(
      "INSERT INTO film_change_events(film_id,actor_user_id,film_version,title,description,runtime_minutes) VALUES($1,$2,7,'Retained film','Retained description',101)",
      [film, user],
    );
    const filmBefore = (await c.query("SELECT * FROM films")).rows,
      eventsBefore = (await c.query("SELECT * FROM film_change_events")).rows,
      ledgerBefore = (
        await c.query("SELECT * FROM rio_schema_migrations ORDER BY name")
      ).rows;
    const preserved = async () => {
      assert.deepEqual(
        (
          await c.query(
            "SELECT id,title,description,metadata_api_id,artwork_url,runtime_minutes,version,staff_managed_text,updated_at,updated_by_user_id FROM films",
          )
        ).rows,
        filmBefore,
      );
      assert.deepEqual(
        (await c.query("SELECT * FROM film_change_events")).rows,
        eventsBefore,
      );
      for (const row of ledgerBefore)
        assert.deepEqual(
          (
            await c.query("SELECT * FROM rio_schema_migrations WHERE name=$1", [
              row.name,
            ])
          ).rows[0],
          row,
        );
    };
    await t.test(
      "normal runner refuses unreconciled history; drift and missing guards cannot be adopted",
      async () => {
        await assert.rejects(
          migrateDatabase(target),
          /explicit reconciliation/,
        );
        await c.query(
          "UPDATE rio_schema_migrations SET checksum=$1 WHERE name=$2",
          ["0".repeat(64), LEGACY_FILM_MIGRATION],
        );
        await assert.rejects(
          migrateDatabase({ ...target, reconcileFilmMigration: true }),
          /checksum is unknown/,
        );
        await c.query(
          "UPDATE rio_schema_migrations SET checksum=$1 WHERE name=$2",
          [LEGACY_FILM_CHECKSUM, LEGACY_FILM_MIGRATION],
        );
        const first = ledgerBefore[0];
        await c.query(
          "UPDATE rio_schema_migrations SET checksum=$1 WHERE name=$2",
          ["0".repeat(64), first.name],
        );
        await assert.rejects(
          migrateDatabase({ ...target, reconcileFilmMigration: true }),
          /history differs/,
        );
        await c.query(
          "UPDATE rio_schema_migrations SET checksum=$1 WHERE name=$2",
          [first.checksum, first.name],
        );
        await c.query("ALTER TABLE films DISABLE TRIGGER films_guard_edit");
        await assert.rejects(
          migrateDatabase({ ...target, reconcileFilmMigration: true }),
          /guards are missing or disabled/,
        );
        await c.query("ALTER TABLE films ENABLE TRIGGER films_guard_edit");
        await preserved();
      },
    );
    await t.test(
      "late failure rolls back canonical additions without changing old history",
      async () => {
        await rm(join(directory, LEGACY_FILM_MIGRATION));
        for (const file of await readdir(migrations))
          if (file >= "0014")
            await copyFile(new URL(file, migrations), join(directory, file));
        await writeFile(
          join(directory, FILM_RECONCILIATION),
          (await readFile(join(directory, FILM_RECONCILIATION), "utf8")) +
            "\nSELECT 1/0;",
        );
        await assert.rejects(
          migrateDatabase({
            ...target,
            directory: pathToFileURL(directory + "/"),
            reconcileFilmMigration: true,
          }),
          { code: "22012" },
        );
        await preserved();
        assert.deepEqual(
          (await c.query("SELECT * FROM rio_schema_migrations ORDER BY name"))
            .rows,
          ledgerBefore,
        );
        assert.equal(
          (
            await c.query(
              "SELECT count(*)::int AS n FROM information_schema.columns WHERE table_name='films' AND column_name='poster_media_key'",
            )
          ).rows[0].n,
          0,
        );
      },
    );
    await t.test(
      "explicit forward upgrade retains events/versions/timestamps and supports normal reruns",
      async () => {
        const result = await migrateDatabase({
          ...target,
          reconcileFilmMigration: true,
        });
        assert.deepEqual(result.applied, [
          "0014_film_run_time_and_media.sql",
          FILM_RECONCILIATION,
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
        ]);
        await preserved();
        assert.deepEqual(await migrateDatabase(target), {
          applied: [],
          previouslyApplied: 31,
        });
        assert.equal(
          (
            await c.query(
              "SELECT customer_email_verified_at FROM users WHERE id=$1",
              [user],
            )
          ).rows[0].customer_email_verified_at,
          null,
        );
      },
    );
  },
);
