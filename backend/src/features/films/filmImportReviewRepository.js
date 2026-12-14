import { readTmdbCoordinator } from "./tmdbCoordinator.js";
import { assertDiscoveryRunFresh } from "./tmdbDiscoveryRunContract.js";
import { StaffAuthError } from "../staff/staffAuthError.js";

const definitions = {
  discovery: {
    runs: "tmdb_discovery_runs",
    items: "tmdb_discovery_candidates",
    title: "title",
    statuses: ["pending", "included", "excluded"],
  },
  import: {
    runs: "tmdb_import_runs",
    items: "tmdb_import_items",
    title: "preview_title",
    statuses: [
      "pending",
      "failed",
      "inserted",
      "updated",
      "skipped",
      "needs-review",
    ],
  },
};
const poster = (value) =>
  typeof value === "string" &&
  /^\/api\/media\/posters\/(?:tmdb-)?[a-f0-9]{64}\.(?:jpg|png|webp)$/.test(
    value,
  )
    ? value
    : null;
const knownCodes = new Set([
  "DAY_DISCOVERY_INCOMPLETE",
  "INCOMPLETE_PROVIDER_TRAVERSAL",
  "ADULT_OR_VIDEO",
  "NO_THEATRICAL_RELEASE_IN_WINDOW",
  "UNAVAILABLE",
  "ARCHIVED_FILM",
  "MANUAL_TITLE_MATCH",
  "PROVIDER_UNAVAILABLE",
  "IMPORT_FAILED",
]);
const safeCode = (value) =>
  knownCodes.has(value) ? value : value ? "REVIEW_REQUIRED" : null;
// Runtime projections are SELECT-only. The guarded local CLI repositories remain unchanged.
export function createFilmImportReviewRepository(pool) {
  async function snapshot(read) {
    const client = await pool.connect();
    try {
      await client.query("BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY");
      await client.query("SET LOCAL statement_timeout='5s'");
      const now = (await client.query("SELECT transaction_timestamp() AS now"))
        .rows[0].now;
      const owner = await readTmdbCoordinator(client);
      const result = await read(client, owner, now);
      await client.query("COMMIT");
      return { ...result, asOf: now.toISOString() };
    } catch (error) {
      await client.query("ROLLBACK").catch(() => {});
      if (["42P01", "42703"].includes(error.code))
        throw new StaffAuthError(
          503,
          "IMPORT_REVIEW_UNAVAILABLE",
          "Film import history is not available yet.",
        );
      throw error;
    } finally {
      client.release();
    }
  }
  async function projectRun(client, row, kind, owner, now) {
    const definition = definitions[kind];
    const counts = Object.fromEntries(
      definition.statuses.map((status) => [status, 0]),
    );
    const groups = (
      await client.query(
        `SELECT status,count(*)::int AS count FROM public.${definition.items} WHERE run_id=$1 GROUP BY status`,
        [row.id],
      )
    ).rows;
    for (const group of groups) counts[group.status] = group.count;
    const total = Object.values(counts).reduce((a, b) => a + b, 0);
    let status = row.status,
      phase = null,
      days = null;
    if (kind === "discovery") {
      days = (
        await client.query(
          `SELECT count(*)::int AS total,count(*) FILTER(WHERE status='complete')::int AS complete,count(*) FILTER(WHERE status='failed')::int AS failed FROM public.tmdb_discovery_days WHERE run_id=$1`,
          [row.id],
        )
      ).rows[0];
      phase =
        days.complete < days.total
          ? "enumerating"
          : counts.pending
            ? "verifying"
            : "complete";
      if (phase === "complete" && row.completed_at) status = "complete";
      try {
        assertDiscoveryRunFresh(row.created_at.toISOString(), now);
      } catch (error) {
        status =
          error.code === "FUTURE_DISCOVERY_RUN" ? "unavailable" : "stale";
      }
    } else if (!counts.pending && !counts.failed) status = "complete";
    const active =
      owner.active && owner.kind === kind && owner.runId === row.id;
    if (status === "running" && !active) status = "interrupted";
    if (!row.same_target || (kind === "discovery" && row.query_version !== 1))
      status = "unavailable";
    return {
      id: row.id,
      window: { from: row.from, through: row.through },
      status,
      phase,
      active: active && status === "running",
      total,
      counts,
      days,
      errorCode: safeCode(row.error_code),
      createdAt: row.created_at.toISOString(),
      updatedAt: row.updated_at.toISOString(),
    };
  }
  const selectRun = (kind) =>
    `SELECT r.*,window_from::text AS "from",window_through::text AS "through", target_database=current_database() AND target_oid=(SELECT oid FROM pg_database WHERE datname=current_database()) AS same_target, to_char(created_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS cursor_stamp FROM public.${definitions[kind].runs} r`;
  return {
    list({ kind, after, limit }) {
      return snapshot(async (client, owner, now) => {
        const rows = (
          await client.query(
            selectRun(kind) +
              ` WHERE ($1::timestamptz IS NULL OR (created_at,id)<($1::timestamptz,$2::uuid)) ORDER BY created_at DESC,id DESC LIMIT $3`,
            [after?.[0] ?? null, after?.[1] ?? null, limit + 1],
          )
        ).rows;
        const visible = rows.slice(0, limit),
          runs = [];
        for (const row of visible)
          runs.push(await projectRun(client, row, kind, owner, now));
        const last = visible.at(-1);
        return {
          kind,
          runs,
          nextCursor:
            rows.length > limit
              ? Buffer.from(
                  JSON.stringify([last.cursor_stamp, last.id]),
                ).toString("base64url")
              : null,
        };
      });
    },
    detail(id, { kind, after, limit, status }) {
      return snapshot(async (client, owner, now) => {
        const row = (await client.query(selectRun(kind) + " WHERE id=$1", [id]))
          .rows[0];
        if (!row)
          throw new StaffAuthError(
            404,
            "IMPORT_REVIEW_NOT_FOUND",
            "This import record was not found.",
          );
        const run = await projectRun(client, row, kind, owner, now);
        const definition = definitions[kind];
        const join =
          kind === "import"
            ? "f.id=i.film_id"
            : "f.metadata_api_id='tmdb:'||i.tmdb_id::text";
        const rows = (
          await client.query(
            `SELECT i.tmdb_id::text AS "tmdbId",i.${definition.title} AS title,i.status,i.reason,f.id AS "filmId",f.title AS "currentTitle",f.artwork_url AS "artworkUrl",f.archived_at IS NOT NULL AS archived FROM public.${definition.items} i LEFT JOIN public.films f ON ${join} WHERE i.run_id=$1 AND ($2::bigint IS NULL OR i.tmdb_id>$2) AND ($3::text IS NULL OR i.status=$3) ORDER BY i.tmdb_id LIMIT $4`,
            [id, after, status, limit + 1],
          )
        ).rows;
        const items = rows.slice(0, limit).map((item) => ({
          ...item,
          reason: safeCode(item.reason),
          filmId: run.status === "unavailable" ? null : item.filmId,
          currentTitle: run.status === "unavailable" ? null : item.currentTitle,
          archived: run.status === "unavailable" ? false : item.archived,
          artworkUrl:
            run.status === "unavailable" ? null : poster(item.artworkUrl),
        }));
        const days =
          kind === "discovery"
            ? (
                await client.query(
                  "SELECT release_date::text AS date,status,error_code FROM public.tmdb_discovery_days WHERE run_id=$1 ORDER BY release_date",
                  [id],
                )
              ).rows.map((day) => ({
                date: day.date,
                status: day.status,
                errorCode: safeCode(day.error_code),
              }))
            : [];
        return {
          kind,
          run,
          items,
          days,
          filter: status,
          nextCursor: rows.length > limit ? items.at(-1).tmdbId : null,
        };
      });
    },
  };
}
