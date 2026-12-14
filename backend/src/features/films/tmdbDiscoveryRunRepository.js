import { randomUUID } from "node:crypto";
import {
  connectLocalTmdb,
  withTmdbCoordinator,
  identifyTmdbCoordinator,
  readTmdbCoordinator,
} from "./tmdbCoordinator.js";
import {
  DiscoveryRunError,
  DISCOVERY_RUN_MAX_BYTES,
  assertDiscoveryRunFresh,
  windowDates,
} from "./tmdbDiscoveryRunContract.js";

export function createTmdbDiscoveryRunRepository(
  pool,
  { database, ownedClient = null, authorize = async () => {} },
) {
  async function getRun(client, id) {
    const row = (
      await client.query(
        `SELECT r.*,window_from::text AS "from",window_through::text AS "through",
      target_oid=(SELECT oid FROM pg_database WHERE datname=current_database()) AS same_target
      FROM public.tmdb_discovery_runs r WHERE id=$1`,
        [id],
      )
    ).rows[0];
    if (
      !row ||
      row.target_database !== database ||
      !row.same_target ||
      row.query_version !== 1
    )
      throw new DiscoveryRunError("DISCOVERY_TARGET_OR_VERSION_MISMATCH");
    return {
      ...row,
      createdAt: row.created_at.toISOString(),
      completedAt: row.completed_at?.toISOString() ?? null,
    };
  }
  async function status(client, id, now = new Date()) {
    const run = await getRun(client, id);
    const days = (
      await client.query(
        `SELECT count(*)::int AS total,count(*) FILTER(WHERE status='complete')::int AS complete,
      count(*) FILTER(WHERE status='failed')::int AS failed,
      COALESCE(sum(cardinality(candidate_ids)) FILTER(WHERE status='complete'),0)::int AS occurrences FROM public.tmdb_discovery_days WHERE run_id=$1`,
        [id],
      )
    ).rows[0];
    const candidates = (
      await client.query(
        `SELECT count(*)::int AS total,count(*) FILTER(WHERE status<>'pending')::int AS checked,
      count(*) FILTER(WHERE status='included')::int AS included,count(*) FILTER(WHERE status='excluded')::int AS excluded
      FROM public.tmdb_discovery_candidates WHERE run_id=$1`,
        [id],
      )
    ).rows[0];
    const phase =
      days.complete < days.total
        ? "enumerating"
        : candidates.checked < candidates.total
          ? "verifying"
          : "complete";
    let result =
      phase === "complete" && run.completedAt ? "complete" : run.status;
    try {
      assertDiscoveryRunFresh(run.createdAt, now);
    } catch {
      result = "stale";
    }
    const owner = await readTmdbCoordinator(client);
    if (
      result === "running" &&
      (!owner.active || (owner.runId && owner.runId !== id))
    )
      result = "interrupted";
    const dayFailures = (
      await client.query(
        "SELECT release_date::text AS date,error_code AS code FROM public.tmdb_discovery_days WHERE run_id=$1 AND status='failed' ORDER BY release_date",
        [id],
      )
    ).rows;
    return {
      version: 1,
      runId: id,
      queryVersion: 1,
      window: {
        from: run.from,
        through: run.through,
        timeZone: "Europe/Helsinki",
        inclusive: true,
      },
      status: result,
      phase,
      dayFailures,
      errorCode: run.error_code,
      days,
      candidates,
      overlapCount: days.occurrences - candidates.total,
      requestAttempts: run.request_attempts,
      storedBytes: run.stored_bytes,
      createdAt: run.createdAt,
      completedAt: run.completedAt,
      coordinatorActive: owner.active,
    };
  }
  async function transaction(client, run, checkActor = true) {
    try {
      await client.query("BEGIN");
      await client.query("SET LOCAL lock_timeout='5s'");
      await client.query("SET LOCAL statement_timeout='30s'");
      if (checkActor) await authorize(client);
      const result = await run();
      await client.query("COMMIT");
      return result;
    } catch (error) {
      await client.query("ROLLBACK").catch(() => {});
      throw error;
    }
  }
  async function reserveBytes(client, id, value) {
    const size = Buffer.byteLength(JSON.stringify(value)) + 256;
    const result = await client.query(
      "UPDATE public.tmdb_discovery_runs SET stored_bytes=stored_bytes+$2 WHERE id=$1 AND stored_bytes+$2<=$3 RETURNING id",
      [id, size, DISCOVERY_RUN_MAX_BYTES],
    );
    if (!result.rowCount)
      throw new DiscoveryRunError("DISCOVERY_STORAGE_BUDGET");
  }
  return {
    async read(id, { snapshot = false, now = new Date() } = {}) {
      const client = await connectLocalTmdb(pool, database);
      try {
        await client.query("BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY");
        const summary = await status(client, id, now);
        if (!snapshot) {
          await client.query("COMMIT");
          return summary;
        }
        const days = (
          await client.query(
            `SELECT release_date::text AS date,status,provider_pages AS "providerTotalPages",provider_results AS "providerTotalResults",
          pages_fetched AS "pagesFetched",candidate_ids AS ids,checked_at FROM public.tmdb_discovery_days WHERE run_id=$1 ORDER BY release_date`,
            [id],
          )
        ).rows.map((d) => ({
          date: d.date,
          status: d.status,
          providerTotalPages: d.providerTotalPages,
          providerTotalResults: d.providerTotalResults,
          pagesFetched: d.pagesFetched,
          candidateIds: d.ids.map(Number),
          checkedAt: d.checked_at?.toISOString() ?? null,
        }));
        const candidates = (
          await client.query(
            "SELECT * FROM public.tmdb_discovery_candidates WHERE run_id=$1 ORDER BY tmdb_id",
            [id],
          )
        ).rows;
        await client.query("COMMIT");
        return { summary, days, candidates };
      } catch (error) {
        await client.query("ROLLBACK").catch(() => {});
        throw error;
      } finally {
        client.release();
      }
    },
    async withCoordinator(run) {
      const coordinated = ownedClient
        ? (callback) => callback(ownedClient)
        : (callback) => withTmdbCoordinator(pool, database, callback);
      return coordinated(async (client) => {
        if (!ownedClient)
          await client.query(
            "UPDATE public.tmdb_discovery_runs SET status='interrupted' WHERE status='running'",
          );
        return run({
          async create(window, withinTransaction = false) {
            const id = randomUUID();
            const create = async () => {
              await client.query(
                `INSERT INTO public.tmdb_discovery_runs(id,target_database,target_oid,window_from,window_through)
                VALUES($1,current_database(),(SELECT oid FROM pg_database WHERE datname=current_database()),$2,$3)`,
                [id, window.from, window.through],
              );
              await client.query(
                "INSERT INTO public.tmdb_discovery_days(run_id,release_date) SELECT $1,d FROM unnest($2::date[]) AS d",
                [id, windowDates(window)],
              );
            };
            if (withinTransaction) await create();
            else await transaction(client, create);
            return id;
          },
          getRun: async (id) => {
            const result = await getRun(client, id);
            await identifyTmdbCoordinator(client, "discovery", id);
            return result;
          },
          status: (id, now) => status(client, id, now),
          async mark(id, state, code = null, date = null) {
            return transaction(
              client,
              async () => {
                if (date)
                  await client.query(
                    "UPDATE public.tmdb_discovery_days SET status='failed',error_code=$3 WHERE run_id=$1 AND release_date=$2 AND status<>'complete'",
                    [id, date, code],
                  );
                await client.query(
                  `UPDATE public.tmdb_discovery_runs SET status=$2,error_code=$3,updated_at=clock_timestamp(),
                completed_at=CASE WHEN $2='complete' THEN COALESCE(completed_at,clock_timestamp()) ELSE completed_at END WHERE id=$1`,
                  [id, state, code],
                );
              },
              Boolean(date),
            );
          },
          async recordAttempt(id) {
            await transaction(client, () =>
              client.query(
                "UPDATE public.tmdb_discovery_runs SET request_attempts=request_attempts+1 WHERE id=$1",
                [id],
              ),
            );
          },
          async nextDay(id, excluded = []) {
            return (
              await client.query(
                "SELECT release_date::text AS date FROM public.tmdb_discovery_days WHERE run_id=$1 AND status<>'complete' AND NOT(release_date=ANY($2::date[])) ORDER BY release_date LIMIT 1",
                [id, excluded],
              )
            ).rows[0]?.date;
          },
          async publishDay(id, date, result) {
            return transaction(client, async () => {
              await reserveBytes(client, id, result);
              await client.query(
                `INSERT INTO public.tmdb_discovery_candidates(run_id,tmdb_id,title,adult,video)
                SELECT $1,id,title,adult,video FROM jsonb_to_recordset($2::jsonb) AS c(id bigint,title text,adult boolean,video boolean)
                ON CONFLICT(run_id,tmdb_id) DO UPDATE SET title=EXCLUDED.title,adult=EXCLUDED.adult,video=EXCLUDED.video,
                conflicted=tmdb_discovery_candidates.conflicted OR tmdb_discovery_candidates.adult<>EXCLUDED.adult OR tmdb_discovery_candidates.video<>EXCLUDED.video`,
                [id, JSON.stringify(result.candidates)],
              );
              const count = (
                await client.query(
                  "SELECT count(*)::int AS n FROM public.tmdb_discovery_candidates WHERE run_id=$1",
                  [id],
                )
              ).rows[0].n;
              if (count > 10000)
                throw new DiscoveryRunError("GLOBAL_CANDIDATE_BUDGET");
              const updated = await client.query(
                `UPDATE public.tmdb_discovery_days SET status='complete',error_code=NULL,provider_pages=$3,provider_results=$4,
                pages_fetched=$5,candidate_ids=$6,checked_at=clock_timestamp() WHERE run_id=$1 AND release_date=$2 AND status<>'complete'`,
                [
                  id,
                  date,
                  result.totalPages,
                  result.totalResults,
                  result.pagesFetched,
                  result.candidates.map((c) => c.id),
                ],
              );
              if (updated.rowCount !== 1)
                throw new DiscoveryRunError("DISCOVERY_CHECKPOINT_CHANGED");
            });
          },
          async nextCandidate(id) {
            return (
              await client.query(
                "SELECT * FROM public.tmdb_discovery_candidates WHERE run_id=$1 AND status='pending' ORDER BY tmdb_id LIMIT 1",
                [id],
              )
            ).rows[0];
          },
          async publishCandidate(id, tmdbId, result) {
            return transaction(client, async () => {
              await reserveBytes(client, id, result);
              const updated = await client.query(
                `UPDATE public.tmdb_discovery_candidates SET status=$3,reason=$4,releases=$5::jsonb,title=COALESCE($6,title),
                checked_at=clock_timestamp() WHERE run_id=$1 AND tmdb_id=$2 AND status='pending'`,
                [
                  id,
                  tmdbId,
                  result.status,
                  result.reason ?? null,
                  JSON.stringify(result.releases ?? []),
                  result.title ?? null,
                ],
              );
              if (updated.rowCount !== 1)
                throw new DiscoveryRunError("DISCOVERY_CHECKPOINT_CHANGED");
            });
          },
        });
      });
    },
  };
}
