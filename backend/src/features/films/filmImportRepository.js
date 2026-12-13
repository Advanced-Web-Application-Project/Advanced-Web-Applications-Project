import { lockPosterPublication } from "./posterLock.js";
import { assertConnectedLocalTarget } from "../../../scripts/database/connection.js";

const ARTWORK_COLUMN = "artwork_url";

const REPLACE_PROVIDER_POSTER = `EXCLUDED.poster_media_key IS NOT NULL AND
  (films.poster_source_url IS NOT NULL OR (films.poster_media_key IS NULL AND
    (NOT films.staff_managed_text OR films.artwork_url=EXCLUDED.poster_source_url)))`;

const UPSERT_TMDB_FILM_SQL = `
  INSERT INTO films (title, description, ${ARTWORK_COLUMN}, metadata_api_id,poster_media_key,poster_source_url,runtime_minutes)
  VALUES ($1, $2, $3, $4,$5,$6,$7)
  ON CONFLICT (metadata_api_id)
  WHERE metadata_api_id IS NOT NULL AND metadata_api_id LIKE 'tmdb:%'
  DO UPDATE SET
    runtime_minutes = CASE WHEN films.runtime_minutes IS NULL AND NOT films.staff_managed_text
      AND NOT EXISTS (SELECT 1 FROM public.screenings sc WHERE sc.film_id=films.id
        AND public.screening_start(sc)>=clock_timestamp())
      THEN EXCLUDED.runtime_minutes ELSE films.runtime_minutes END,
    title = CASE WHEN films.staff_managed_text THEN films.title ELSE EXCLUDED.title END,
    description = CASE WHEN films.staff_managed_text THEN films.description ELSE COALESCE(EXCLUDED.description, films.description) END,
    poster_media_key = CASE WHEN ${REPLACE_PROVIDER_POSTER} THEN EXCLUDED.poster_media_key ELSE films.poster_media_key END,
    poster_source_url = CASE WHEN ${REPLACE_PROVIDER_POSTER} THEN EXCLUDED.poster_source_url ELSE films.poster_source_url END,
    ${ARTWORK_COLUMN} = CASE WHEN ${REPLACE_PROVIDER_POSTER} THEN EXCLUDED.${ARTWORK_COLUMN} WHEN films.staff_managed_text OR films.poster_media_key IS NOT NULL THEN films.${ARTWORK_COLUMN} ELSE COALESCE(EXCLUDED.${ARTWORK_COLUMN}, films.${ARTWORK_COLUMN}) END
  RETURNING
    id,
    title,
    description,
    ${ARTWORK_COLUMN} AS poster_url,
    metadata_api_id,
    (xmax = 0) AS inserted;
`;

export function createFilmImportRepository(pool, { database } = {}) {
  return {
    async listRuntimeCandidates() {
      return (
        await pool.query(`SELECT id,metadata_api_id,version FROM public.films
        WHERE metadata_api_id LIKE 'tmdb:%' AND runtime_minutes IS NULL
          AND NOT staff_managed_text ORDER BY id`)
      ).rows;
    },
    async publishRuntime(candidate, minutes) {
      const client = await pool.connect();
      try {
        await assertConnectedLocalTarget(client, database);
        await client.query("BEGIN");
        await client.query("SET LOCAL lock_timeout = '5s'");
        await client.query("SET LOCAL statement_timeout = '15s'");
        await client.query("SELECT public.lock_schedule()");
        // Serialize with staff edits and screening insertion before checking future screenings.
        const current = (
          await client.query(
            `SELECT version,runtime_minutes,staff_managed_text
          FROM public.films WHERE id=$1 AND metadata_api_id=$2 FOR UPDATE`,
            [candidate.id, candidate.metadata_api_id],
          )
        ).rows[0];
        let status = "stale";
        if (
          current &&
          current.version === candidate.version &&
          current.runtime_minutes === null &&
          !current.staff_managed_text
        ) {
          const future = await client.query(
            `SELECT 1 FROM public.screenings sc WHERE sc.film_id=$1
            AND public.screening_start(sc)>=clock_timestamp() LIMIT 1`,
            [candidate.id],
          );
          if (future.rowCount) status = "skipped-screenings";
          else {
            await client.query(
              "UPDATE public.films SET runtime_minutes=$2 WHERE id=$1",
              [candidate.id, minutes],
            );
            status = "stored";
          }
        }
        await client.query("COMMIT");
        return status;
      } catch (error) {
        await client.query("ROLLBACK").catch(() => {});
        throw error;
      } finally {
        client.release();
      }
    },
    async listPosterCandidates() {
      return (
        await pool.query(`SELECT id,metadata_api_id,version,artwork_url,poster_media_key,poster_source_url,staff_managed_text
        FROM public.films WHERE metadata_api_id LIKE 'tmdb:%' ORDER BY id`)
      ).rows;
    },
    async publishPoster(candidate, createKey, sourceUrl) {
      const client = await pool.connect();
      try {
        await assertConnectedLocalTarget(client, database);
        await client.query("BEGIN");
        await client.query("SET LOCAL lock_timeout = '5s'");
        await lockPosterPublication(client);
        const current = (
          await client.query(
            "SELECT version,poster_media_key,poster_source_url FROM public.films WHERE id=$1 FOR UPDATE",
            [candidate.id],
          )
        ).rows[0];
        if (
          !current ||
          current.version !== candidate.version ||
          (current.poster_media_key && !current.poster_source_url)
        ) {
          await client.query("COMMIT");
          return false;
        }
        const key =
          typeof createKey === "function" ? await createKey() : createKey;
        const result = await client.query(
          `UPDATE public.films SET poster_media_key=$2,poster_source_url=$3,artwork_url=$4
          WHERE id=$1 AND version=$5 AND metadata_api_id=$6
          AND (poster_media_key IS NULL OR poster_source_url IS NOT NULL)
          RETURNING id`,
          [
            candidate.id,
            key,
            sourceUrl,
            `/api/media/posters/${key}`,
            candidate.version,
            candidate.metadata_api_id,
          ],
        );
        await client.query("COMMIT");
        return result.rowCount === 1;
      } catch (error) {
        await client.query("ROLLBACK").catch(() => {});
        throw error;
      } finally {
        client.release();
      }
    },
    async upsertBatchInTransaction(
      films,
      { preparePosters, beforeWrite, afterWrite, client: suppliedClient } = {},
    ) {
      const client = suppliedClient ?? (await pool.connect());
      try {
        if (!database)
          throw new Error(
            "Isolated database name is required by the film import repository.",
          );
        await assertConnectedLocalTarget(client, database);
        await client.query("BEGIN");
        await client.query("SET LOCAL search_path = public, pg_catalog");
        await client.query("SET LOCAL lock_timeout = '5s'");
        await client.query("SET LOCAL statement_timeout = '30s'");
        await lockPosterPublication(client);
        await client.query("SELECT public.lock_schedule()");

        const reviewed = beforeWrite
          ? await beforeWrite(client, films)
          : { films, results: [] };
        await preparePosters?.(reviewed.films);
        const results = [...reviewed.results];
        for (const film of reviewed.films) {
          const { rows } = await client.query(UPSERT_TMDB_FILM_SQL, [
            film.title,
            film.description,
            film.posterUrl,
            film.metadataApiId,
            film.posterMediaKey ?? null,
            film.posterSourceUrl ?? null,
            film.runtimeMinutes ?? null,
          ]);
          const row = rows[0];
          results.push({
            localId: row.id,
            tmdbId: film.tmdbId,
            metadataApiId: row.metadata_api_id,
            title: row.title,
            description: row.description,
            posterUrl: row.poster_url,
            action: row.inserted ? "inserted" : "updated",
          });
        }

        await afterWrite?.(client, results);
        await client.query("COMMIT");
        return results;
      } catch (err) {
        try {
          await client.query("ROLLBACK");
        } catch {
          // Preserve original error if rollback fails on a broken connection.
        }
        throw err;
      } finally {
        if (!suppliedClient) client.release();
      }
    },
  };
}
