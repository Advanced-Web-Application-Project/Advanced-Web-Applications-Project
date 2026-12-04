import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { DatabaseCommandError } from "./connection.js";
export const LEGACY_FILM_MIGRATION = "0014_film_administration.sql";
export const LEGACY_FILM_CHECKSUM =
  "8b3720a0efdabc586c9b934505652945ba6c83596efff8fe9658703abc1957a9";
export const FILM_RECONCILIATION = "0015_reconcile_film_administration.sql";
export function canonicalFilmHistory(
  recorded,
  { reconcileFilmMigration = false } = {},
) {
  const legacy = recorded.find((item) => item.name === LEGACY_FILM_MIGRATION);
  if (reconcileFilmMigration && !legacy)
    throw new DatabaseCommandError(
      "Film reconciliation requires the known alternate 0014 ledger entry. Use the normal migration command for canonical databases.",
    );
  if (legacy && legacy.checksum !== LEGACY_FILM_CHECKSUM)
    throw new DatabaseCommandError(
      "Alternate film migration checksum is unknown. No reconciliation is allowed.",
    );
  const applied = recorded.filter((item) => item !== legacy);
  const reconciled = applied.some((item) => item.name === FILM_RECONCILIATION);
  if (legacy && !reconciled && !reconcileFilmMigration)
    throw new DatabaseCommandError(
      "Known alternate film migration requires explicit reconciliation: npm run db:reconcile:film:dev. Do not rename ledger entries or reset data.",
    );
  return {
    applied,
    legacy,
    needsReconciliation: Boolean(legacy && !reconciled),
  };
}
export async function assertArchivedFilmHistory() {
  const archived = await readFile(
    new URL(
      "../../../database/migration-history/0014_film_administration.sql",
      import.meta.url,
    ),
  );
  if (
    createHash("sha256").update(archived).digest("hex") !== LEGACY_FILM_CHECKSUM
  )
    throw new DatabaseCommandError(
      "Archived film migration history differs. Restore the immutable file before reconciliation.",
    );
}
export async function assertLegacyFilmSchema(client) {
  const columns = (
    await client.query(
      `SELECT table_name,column_name,data_type FROM information_schema.columns WHERE table_schema='public' AND table_name IN ('films','film_change_events')`,
    )
  ).rows;
  for (const [table, column, type] of [
    ["films", "runtime_minutes", "integer"],
    ["films", "version", "integer"],
    ["films", "staff_managed_text", "boolean"],
    ["films", "updated_at", "timestamp with time zone"],
    ["films", "updated_by_user_id", "integer"],
    ["film_change_events", "id", "bigint"],
    ["film_change_events", "film_id", "integer"],
    ["film_change_events", "actor_user_id", "integer"],
    ["film_change_events", "film_version", "integer"],
    ["film_change_events", "title", "text"],
    ["film_change_events", "description", "text"],
    ["film_change_events", "runtime_minutes", "integer"],
    ["film_change_events", "occurred_at", "timestamp with time zone"],
  ])
    if (
      !columns.some(
        (row) =>
          row.table_name === table &&
          row.column_name === column &&
          row.data_type === type,
      )
    )
      throw new DatabaseCommandError(
        "Alternate film schema does not match the known history. Inspect it before reconciliation.",
      );
  const triggers = (
    await client.query(
      `SELECT c.relname,t.tgname FROM pg_trigger t JOIN pg_class c ON c.oid=t.tgrelid JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='public' AND t.tgenabled='O' AND ((c.relname='films' AND t.tgname='films_guard_edit') OR (c.relname='screenings' AND t.tgname='screenings_lock_film'))`,
    )
  ).rows;
  if (triggers.length !== 2)
    throw new DatabaseCommandError(
      "Alternate film guards are missing or disabled. Inspect before reconciliation.",
    );
}
