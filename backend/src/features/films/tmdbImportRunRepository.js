import { randomUUID } from "node:crypto";
import { assertConnectedLocalTarget } from "../../../scripts/database/connection.js";
import { createFilmImportRepository } from "./filmImportRepository.js";
import { ImportRunInputError } from "./tmdbImportManifest.js";

const LOCK = [5392719, 1691];
const normalizedTitle = (sql) =>
  `lower(regexp_replace(${sql}, '[^[:alnum:]]', '', 'g'))`;

export function createTmdbImportRunRepository(pool, { database }) {
  async function connect() {
    const client = await pool.connect();
    try {
      await assertConnectedLocalTarget(client, database);
      return client;
    } catch (error) {
      client.release();
      throw error;
    }
  }
  async function getRun(client, id) {
    const row = (
      await client.query(
        `SELECT r.*,window_from::text AS "from",window_through::text AS "through",
      target_oid=(SELECT oid FROM pg_database WHERE datname=current_database()) AS same_target
      FROM public.tmdb_import_runs r WHERE id=$1`,
        [id],
      )
    ).rows[0];
    if (!row || row.target_database !== database || !row.same_target)
      throw new ImportRunInputError(
        "Run not found in this isolated database, or its target identity changed. Create a new run for a different database.",
      );
    return row;
  }
  async function summary(client, id) {
    const row = await getRun(client, id);
    const items = (
      await client.query(
        `SELECT tmdb_id::text AS "tmdbId",status,reason,film_id AS "localId"
      FROM public.tmdb_import_items WHERE run_id=$1 ORDER BY tmdb_id`,
        [id],
      )
    ).rows.map((r) => ({ ...r, tmdbId: Number(r.tmdbId) }));
    const counts = Object.fromEntries(
      [
        "pending",
        "failed",
        "inserted",
        "updated",
        "skipped",
        "needs-review",
      ].map((s) => [s, items.filter((i) => i.status === s).length]),
    );
    const remaining = counts.pending + counts.failed;
    return {
      version: 1,
      runId: id,
      window: { from: row.from, through: row.through },
      manifestSha256: row.manifest_sha256,
      batchSize: row.batch_size,
      status: remaining ? row.status : "complete",
      errorCode: remaining ? row.error_code : null,
      total: items.length,
      remaining,
      counts,
      items,
    };
  }
  return {
    async status(id) {
      const client = await connect();
      try {
        // A single snapshot keeps counts and run state consistent during an active batch.
        await client.query("BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY");
        const result = await summary(client, id);
        const active = (
          await client.query(
            `SELECT EXISTS(SELECT 1 FROM pg_locks WHERE locktype='advisory'
          AND classid=$1::oid AND objid=$2::oid AND objsubid=2 AND granted
          AND database=(SELECT oid FROM pg_database WHERE datname=current_database())) AS active`,
            LOCK,
          )
        ).rows[0].active;
        await client.query("COMMIT");
        if (result.status === "running" && !active)
          result.status = "interrupted";
        return { ...result, coordinatorActive: active };
      } catch (error) {
        await client.query("ROLLBACK").catch(() => {});
        throw error;
      } finally {
        client.release();
      }
    },
    async withCoordinator(run) {
      const client = await connect();
      let locked = false,
        broken = false;
      const onError = () => {
        broken = true;
      };
      client.on("error", onError);
      try {
        locked = (
          await client.query(
            "SELECT pg_try_advisory_lock($1::int,$2::int) AS locked",
            LOCK,
          )
        ).rows[0].locked;
        if (!locked)
          throw new ImportRunInputError(
            "Another local TMDB import is running. Read its status or retry later.",
          );
        await client.query(
          "UPDATE public.tmdb_import_runs SET status='interrupted',updated_at=clock_timestamp() WHERE status='running'",
        );
        const filmRepository = createFilmImportRepository(pool, { database });
        const session = {
          async create(manifest, batchSize) {
            const id = randomUUID();
            try {
              await client.query("BEGIN");
              await client.query(
                `INSERT INTO public.tmdb_import_runs
                (id,target_database,target_oid,manifest_sha256,window_from,window_through,batch_size)
                VALUES ($1,current_database(),(SELECT oid FROM pg_database WHERE datname=current_database()),$2,$3,$4,$5)`,
                [
                  id,
                  manifest.digest,
                  manifest.window.from,
                  manifest.window.through,
                  batchSize,
                ],
              );
              await client.query(
                `INSERT INTO public.tmdb_import_items(run_id,tmdb_id,preview_title)
                SELECT $1,id,title FROM unnest($2::bigint[],$3::text[]) AS item(id,title)`,
                [
                  id,
                  manifest.films.map((f) => f.tmdbId),
                  manifest.films.map((f) => f.title),
                ],
              );
              await client.query("COMMIT");
              return id;
            } catch (error) {
              await client.query("ROLLBACK").catch(() => {});
              throw error;
            }
          },
          getRun: (id) => getRun(client, id),
          summary: (id) => summary(client, id),
          async nextBatch(id, size) {
            return (
              await client.query(
                `SELECT tmdb_id::text AS id FROM public.tmdb_import_items
              WHERE run_id=$1 AND status IN ('pending','failed') ORDER BY tmdb_id LIMIT $2`,
                [id, size],
              )
            ).rows.map((r) => Number(r.id));
          },
          async mark(id, status, errorCode = null, failedIds = []) {
            try {
              await client.query("BEGIN");
              await client.query(
                `UPDATE public.tmdb_import_items SET status='failed',reason=$3,updated_at=clock_timestamp()
                WHERE run_id=$1 AND tmdb_id=ANY($2::bigint[]) AND status IN ('pending','failed')`,
                [id, failedIds, errorCode],
              );
              await client.query(
                "UPDATE public.tmdb_import_runs SET status=$2,error_code=$3,updated_at=clock_timestamp() WHERE id=$1",
                [id, status, errorCode],
              );
              await client.query("COMMIT");
            } catch (error) {
              await client.query("ROLLBACK").catch(() => {});
              throw error;
            }
          },
          importRepository(id) {
            return {
              upsertBatchInTransaction(films, options) {
                return filmRepository.upsertBatchInTransaction(films, {
                  ...options,
                  client,
                  async beforeWrite(transaction, candidates) {
                    const accepted = [],
                      results = [];
                    for (const film of candidates) {
                      const current = (
                        await transaction.query(
                          "SELECT id,archived_at FROM public.films WHERE metadata_api_id=$1 FOR UPDATE",
                          [film.metadataApiId],
                        )
                      ).rows[0];
                      let reason = current?.archived_at
                        ? "ARCHIVED_FILM"
                        : film.importSkipReason;
                      let action = "skipped";
                      if (!reason && !current) {
                        const match = await transaction.query(
                          `SELECT 1 FROM public.films f JOIN public.tmdb_import_items i ON i.run_id=$1 AND i.tmdb_id=$2
                          WHERE (f.metadata_api_id IS NULL OR f.metadata_api_id NOT LIKE 'tmdb:%')
                          AND ${normalizedTitle("f.title")}<>'' AND ${normalizedTitle("f.title")} IN (${normalizedTitle("$3::text")},${normalizedTitle("i.preview_title")}) LIMIT 1`,
                          [id, film.tmdbId, film.title],
                        );
                        if (match.rowCount) {
                          reason = "MANUAL_FILM_MATCH";
                          action = "needs-review";
                        }
                      }
                      if (reason)
                        results.push({
                          tmdbId: film.tmdbId,
                          localId: current?.id ?? null,
                          action,
                          reason,
                        });
                      else accepted.push(film);
                    }
                    return { films: accepted, results };
                  },
                  async afterWrite(transaction, results) {
                    for (const item of results) {
                      const updated = await transaction.query(
                        `UPDATE public.tmdb_import_items SET status=$3,reason=$4,film_id=$5,updated_at=clock_timestamp()
                        WHERE run_id=$1 AND tmdb_id=$2 AND status IN ('pending','failed')`,
                        [
                          id,
                          item.tmdbId,
                          item.action,
                          item.reason ?? null,
                          item.localId,
                        ],
                      );
                      if (updated.rowCount !== 1)
                        throw Error("Import checkpoint changed unexpectedly");
                    }
                    await transaction.query(
                      "UPDATE public.tmdb_import_runs SET updated_at=clock_timestamp() WHERE id=$1",
                      [id],
                    );
                  },
                });
              },
            };
          },
        };
        return await run(session);
      } finally {
        if (locked)
          await client
            .query("SELECT pg_advisory_unlock($1::int,$2::int)", LOCK)
            .catch(() => {
              broken = true;
            });
        client.removeListener("error", onError);
        client.release(broken);
      }
    },
  };
}
