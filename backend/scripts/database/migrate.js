import {
  canonicalFilmHistory,
  assertLegacyFilmSchema,
  assertArchivedFilmHistory,
} from "./film-migration-history.js";
import { createHash } from "node:crypto";
import { readFile, readdir } from "node:fs/promises";
import {
  assertIsolatedDevelopment,
  assertConnectedLocalTarget,
  createClient,
  DatabaseCommandError,
} from "./connection.js";

const DEFAULT_MIGRATIONS = new URL(
  "../../../database/migrations/",
  import.meta.url,
);

async function readMigrations(directory) {
  const names = (await readdir(directory))
    .filter((name) => name.endsWith(".sql"))
    .sort();
  if (
    !names.length ||
    names.some((name) => !/^\d{4}_[a-z0-9_]+\.sql$/.test(name)) ||
    new Set(names.map((name) => name.slice(0, 4))).size !== names.length
  ) {
    throw new DatabaseCommandError(
      "Migrations need unique four-digit versions and lowercase SQL filenames",
    );
  }
  return Promise.all(
    names.map(async (name) => {
      const sql = await readFile(new URL(name, directory), "utf8");
      return {
        name,
        sql,
        checksum: createHash("sha256").update(sql).digest("hex"),
      };
    }),
  );
}

export async function migrateDatabase({
  databaseUrl,
  mode,
  directory = DEFAULT_MIGRATIONS,
  reconcileFilmMigration = false,
}) {
  const database = assertIsolatedDevelopment(databaseUrl, mode);
  const migrations = await readMigrations(directory);
  const client = createClient(databaseUrl);
  try {
    await client.connect();
    await assertConnectedLocalTarget(client, database);
    await client.query("BEGIN");
    await client.query("SET LOCAL lock_timeout = '5s'");
    await client.query("SET LOCAL statement_timeout = '30s'");
    await client.query("SET LOCAL search_path = public, pg_catalog");
    await client.query("SELECT pg_advisory_xact_lock(7420839)");
    const ledger = (
      await client.query(
        "SELECT to_regclass('public.rio_schema_migrations') AS name",
      )
    ).rows[0].name;
    if (!ledger) {
      const objects = (
        await client.query(`
        SELECT 1 FROM pg_catalog.pg_class c
        JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
        WHERE n.nspname = 'public'
        UNION ALL
        SELECT 1 FROM pg_catalog.pg_proc p
        JOIN pg_catalog.pg_namespace n ON n.oid = p.pronamespace
        WHERE n.nspname = 'public'
        UNION ALL
        SELECT 1 FROM pg_catalog.pg_type t
        JOIN pg_catalog.pg_namespace n ON n.oid = t.typnamespace
        WHERE n.nspname = 'public'
        LIMIT 1
      `)
      ).rows;
      if (objects.length) {
        throw new DatabaseCommandError(
          "Untracked public schema is not empty; inspect it read-only. Automatic baseline adoption is disabled",
        );
      }
      await client.query(`
        CREATE TABLE public.rio_schema_migrations (
          name text PRIMARY KEY,
          checksum text NOT NULL,
          applied_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP
        )
      `);
    }
    const recorded = (
      await client.query(
        "SELECT name, checksum FROM public.rio_schema_migrations ORDER BY name",
      )
    ).rows;
    const { applied, legacy, needsReconciliation } = canonicalFilmHistory(
      recorded,
      { reconcileFilmMigration },
    );
    for (let index = 0; index < applied.length; index += 1) {
      if (
        applied[index].name !== migrations[index]?.name ||
        applied[index].checksum !== migrations[index]?.checksum
      ) {
        throw new DatabaseCommandError(
          "Applied migration history differs from files. Restore immutable migration files; do not re-baseline",
        );
      }
    }
    if (legacy) await assertArchivedFilmHistory();
    if (needsReconciliation) await assertLegacyFilmSchema(client);
    const pending = migrations.slice(applied.length);
    if (
      needsReconciliation &&
      !pending.some(
        (item) => item.name === "0015_reconcile_film_administration.sql",
      )
    )
      throw new DatabaseCommandError(
        "Canonical film reconciliation migration is required; no partial history adoption is allowed.",
      );
    for (const migration of pending) {
      if (migration.name === "0011_price_administration.sql") {
        // Prevent 0011's category deduplication from destroying retained IDs.
        // 0012 restores these exact references before this transaction commits.
        if (
          !pending.some(
            (item) => item.name === "0012_preserve_price_history.sql",
          )
        ) {
          throw new DatabaseCommandError(
            "Migration 0011 requires the forward history-preservation migration 0012; use the complete current migration set",
          );
        }
        await client.query(
          "LOCK TABLE public.prices, public.tickets IN ACCESS EXCLUSIVE MODE",
        );
        await client.query(
          "CREATE TEMP TABLE rio_prices_before_0011 ON COMMIT DROP AS SELECT id,category,amount_cents FROM public.prices",
        );
        await client.query(
          "CREATE TEMP TABLE rio_ticket_prices_before_0011 ON COMMIT DROP AS SELECT id,price_id FROM public.tickets",
        );
      }
      await client.query(migration.sql);
      await client.query(
        "INSERT INTO public.rio_schema_migrations (name, checksum) VALUES ($1, $2)",
        [migration.name, migration.checksum],
      );
    }
    await client.query("COMMIT");
    return {
      applied: pending.map((migration) => migration.name),
      previouslyApplied: recorded.length,
    };
  } catch (error) {
    await client.query("ROLLBACK").catch(() => {});
    throw error;
  } finally {
    await client.end();
  }
}
