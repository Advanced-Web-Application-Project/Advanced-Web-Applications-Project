import { assertConnectedLocalTarget } from "../../../scripts/database/connection.js";
import { lockPosterPublication } from "./posterLock.js";
export function createPosterMaintenanceRepository(pool, database) {
  const listFilms = async (client = pool) =>
    (
      await client.query(
        "SELECT id,version,poster_media_key,poster_source_url,artwork_url FROM public.films ORDER BY id",
      )
    ).rows;
  return {
    listFilms,
    async withMaintenance(run) {
      const client = await pool.connect();
      try {
        await assertConnectedLocalTarget(client, database);
        await client.query("BEGIN");
        await client.query("SET LOCAL lock_timeout = '5s'");
        await client.query("SET LOCAL statement_timeout = '30s'");
        await lockPosterPublication(client);
        // Also serialize reference reads/unlinks with direct SQL film writes.
        await client.query(
          "LOCK TABLE public.films IN SHARE ROW EXCLUSIVE MODE",
        );
        const result = await run(client);
        await client.query("COMMIT");
        return result;
      } catch (error) {
        await client.query("ROLLBACK").catch(() => {});
        throw error;
      } finally {
        client.release();
      }
    },
    async replaceReference(client, film, oldKey, newKey, artworkUrl) {
      const result = await client.query(
        `UPDATE public.films SET
        poster_media_key=CASE WHEN poster_media_key=$2 THEN $3 ELSE poster_media_key END,
        artwork_url=$4 WHERE id=$1 AND version=$5 RETURNING id`,
        [film.id, oldKey, newKey, artworkUrl, film.version],
      );
      if (result.rowCount !== 1) throw Error("Stale media reference");
    },
  };
}
