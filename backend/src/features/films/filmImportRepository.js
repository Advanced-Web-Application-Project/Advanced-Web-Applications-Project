import { assertConnectedLocalTarget } from "../../../scripts/database/connection.js";

const ARTWORK_COLUMN = "artwork_url";

const UPSERT_TMDB_FILM_SQL = `
  INSERT INTO films (title, description, ${ARTWORK_COLUMN}, metadata_api_id)
  VALUES ($1, $2, $3, $4)
  ON CONFLICT (metadata_api_id)
  WHERE metadata_api_id IS NOT NULL AND metadata_api_id LIKE 'tmdb:%'
  DO UPDATE SET
    title = CASE WHEN films.staff_managed_text THEN films.title ELSE EXCLUDED.title END,
    description = CASE WHEN films.staff_managed_text THEN films.description ELSE COALESCE(EXCLUDED.description, films.description) END,
    ${ARTWORK_COLUMN} = CASE WHEN films.staff_managed_text OR films.poster_media_key IS NOT NULL THEN films.${ARTWORK_COLUMN} ELSE COALESCE(EXCLUDED.${ARTWORK_COLUMN}, films.${ARTWORK_COLUMN}) END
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
    async upsertBatchInTransaction(films) {
      const client = await pool.connect();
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

        const results = [];
        for (const film of films) {
          const { rows } = await client.query(UPSERT_TMDB_FILM_SQL, [
            film.title,
            film.description,
            film.posterUrl,
            film.metadataApiId,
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
        client.release();
      }
    },
  };
}
