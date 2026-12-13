import { lockPosterPublication } from "./posterLock.js";
import { StaffAuthError } from "../staff/staffAuthError.js";

const FILM_FIELDS = `
  id, title, metadata_api_id, description, artwork_url,
  runtime_minutes, version, updated_at, updated_by_user_id, updated_by_email,
  poster_media_key, poster_source_url, archived_at
`;

// Keep revocation/reset/role changes serialized with the actual write, not just
// the middleware check. Never trust a client-supplied actor or audit email.
async function lockAdministrator(client, actor) {
  const { rows } = await client.query(
    `SELECT id, email FROM public.users
     WHERE id=$1 AND session_version=$2 AND role='administrator'
       AND permitted_city_id IS NULL AND is_enabled FOR SHARE`,
    [actor.userId, actor.sessionVersion],
  );
  if (!rows[0]) {
    throw new StaffAuthError(
      403,
      "STAFF_FORBIDDEN",
      "This staff action is not permitted.",
    );
  }
  return rows[0];
}

async function recordEdit(client, film, actor) {
  await client.query(
    `INSERT INTO public.film_change_events
       (film_id,actor_user_id,film_version,title,description,runtime_minutes)
     VALUES ($1,$2,$3,$4,$5,$6)`,
    [
      film.id,
      actor.id,
      film.version,
      film.title,
      film.description,
      film.runtime_minutes,
    ],
  );
}

export function createFilmsRepository(pool) {
  async function transaction(actor, run) {
    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      await client.query("SET LOCAL lock_timeout = '5s'");
      await client.query("SET LOCAL statement_timeout = '15s'");
      await lockPosterPublication(client);
      await client.query("SELECT public.lock_schedule()");
      const currentActor = await lockAdministrator(client, actor);
      const result = await run(client, currentActor);
      await client.query("COMMIT");
      return result;
    } catch (error) {
      await client.query("ROLLBACK").catch(() => {});
      throw error;
    } finally {
      client.release();
    }
  }

  return {
    async findFilms({ archived = false } = {}) {
      return (
        await pool.query(
          `SELECT ${FILM_FIELDS} FROM public.films WHERE archived_at IS ${archived ? "NOT " : ""}NULL ORDER BY id`,
        )
      ).rows;
    },
    async findFilm(id, { includeAudit = false } = {}) {
      return (
        await pool.query(
          `SELECT ${FILM_FIELDS} FROM public.films WHERE id=$1 ${includeAudit ? "" : "AND archived_at IS NULL"}`,
          [id],
        )
      ).rows[0];
    },
    async hasPoster(key) {
      return (
        (
          await pool.query(
            "SELECT 1 FROM public.films WHERE poster_media_key=$1 LIMIT 1",
            [key],
          )
        ).rowCount > 0
      );
    },
    async updatePoster(id, { key, createKey, expectedVersion, actor }) {
      return transaction(actor, async (client, audit) => {
        const current = (
          await client.query(
            "SELECT version FROM public.films WHERE id=$1 FOR UPDATE",
            [id],
          )
        ).rows[0];
        if (!current) return { status: "not_found" };
        if (current.version !== expectedVersion) return { status: "conflict" };
        key = createKey ? await createKey() : key;
        const film = (
          await client.query(
            `UPDATE public.films SET poster_media_key=$2,
          poster_source_url=NULL,artwork_url=$3,updated_by_user_id=$4,updated_by_email=$5
          WHERE id=$1 RETURNING ${FILM_FIELDS}`,
            [id, key, `/api/media/posters/${key}`, audit.id, audit.email],
          )
        ).rows[0];
        await recordEdit(client, film, audit);
        return { status: "ok", film };
      });
    },
    async createFilm({
      title,
      runtimeMinutes,
      description,
      artworkUrl,
      actor,
    }) {
      return transaction(actor, async (client, audit) => {
        const { rows } = await client.query(
          `INSERT INTO public.films
             (title,runtime_minutes,description,artwork_url,updated_at,
              updated_by_user_id,updated_by_email,staff_managed_text)
           VALUES ($1,$2,$3,$4,clock_timestamp(),$5,$6,true)
           RETURNING ${FILM_FIELDS}`,
          [
            title,
            runtimeMinutes,
            description,
            artworkUrl,
            audit.id,
            audit.email,
          ],
        );
        await recordEdit(client, rows[0], audit);
        return rows[0];
      });
    },
    async updateFilm(
      id,
      {
        title,
        runtimeMinutes,
        description,
        artworkUrl,
        expectedVersion,
        actor,
      },
    ) {
      try {
        return await transaction(actor, async (client, audit) => {
          const { rows } = await client.query(
            "SELECT runtime_minutes,version FROM public.films WHERE id=$1 FOR UPDATE",
            [id],
          );
          if (!rows[0]) return { status: "not_found" };
          if (rows[0].version !== expectedVersion)
            return { status: "conflict" };
          // The database runtime guard shares the scheduling lock and interval contract.
          const updated = await client.query(
            `UPDATE public.films SET title=$2,runtime_minutes=$3,description=$4,
               artwork_url=$5,updated_by_user_id=$6,updated_by_email=$7,
               staff_managed_text=true,
               poster_media_key=CASE WHEN artwork_url IS NOT DISTINCT FROM $5 THEN poster_media_key ELSE NULL END,
               poster_source_url=CASE WHEN artwork_url IS NOT DISTINCT FROM $5 THEN poster_source_url ELSE NULL END
             WHERE id=$1 AND version=$8 RETURNING ${FILM_FIELDS}`,
            [
              id,
              title,
              runtimeMinutes,
              description,
              artworkUrl,
              audit.id,
              audit.email,
              expectedVersion,
            ],
          );
          if (!updated.rows[0]) return { status: "conflict" };
          await recordEdit(client, updated.rows[0], audit);
          return { status: "ok", film: updated.rows[0] };
        });
      } catch (error) {
        if (error.code === "P0014") return { status: "screening_conflict" };
        if (["55P03", "57014", "40P01", "40001"].includes(error.code))
          return { status: "conflict" };
        throw error;
      }
    },
  };
}
