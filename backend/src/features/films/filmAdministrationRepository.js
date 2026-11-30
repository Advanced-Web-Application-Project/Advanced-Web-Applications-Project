import { FilmAdministrationError } from "./filmAdministrationService.js";
import { StaffAuthError } from "../staff/staffAuthError.js";
const fields = `id,title,description,metadata_api_id,artwork_url,runtime_minutes,version,
 staff_managed_text,updated_at,updated_by_user_id`;
export function createFilmAdministrationRepository(pool) {
  const get = async (executor, id) =>
    (
      await executor.query(
        `SELECT ${fields},
    EXISTS(SELECT 1 FROM public.screenings s WHERE s.film_id=f.id AND
    s.screening_time >= (statement_timestamp() AT TIME ZONE 'Europe/Helsinki')) AS has_future_screenings
    FROM public.films f WHERE id=$1`,
        [id],
      )
    ).rows[0];
  return {
    get: (id) => get(pool, id),
    async list(q, after) {
      const rows = (
        await pool.query(
          `SELECT ${fields} FROM public.films
        WHERE id>$2 AND strpos(lower(title),lower($1))>0 ORDER BY id LIMIT 51`,
          [q, after],
        )
      ).rows;
      return {
        films: rows.slice(0, 50),
        nextAfter: rows.length > 50 ? rows[49].id : null,
      };
    },
    async save(id, input, actor) {
      const client = await pool.connect();
      try {
        await client.query("BEGIN");
        await client.query("SET LOCAL lock_timeout = '5s'");
        await client.query("SET LOCAL statement_timeout = '15s'");
        const currentActor = (
          await client.query(
            `SELECT id FROM public.users WHERE id=$1
          AND session_version=$2 AND role='administrator' AND permitted_city_id IS NULL
          AND is_enabled FOR SHARE`,
            [actor.userId, actor.sessionVersion],
          )
        ).rows[0];
        if (!currentActor)
          throw new StaffAuthError(
            403,
            "STAFF_FORBIDDEN",
            "This staff action is not permitted.",
          );
        let filmId = id;
        if (id !== null) {
          const current = (
            await client.query(
              "SELECT id,version,runtime_minutes FROM public.films WHERE id=$1 FOR UPDATE",
              [id],
            )
          ).rows[0];
          if (!current)
            throw new FilmAdministrationError(
              404,
              "FILM_NOT_FOUND",
              "Film not found.",
            );
          if (current.version !== input.expectedVersion)
            throw new FilmAdministrationError(
              409,
              "STALE_FILM_EDIT",
              "Film changed. Reload and compare the latest film with your draft before saving.",
            );
          if (current.runtime_minutes !== null && input.runtimeMinutes === null)
            throw new FilmAdministrationError(
              400,
              "INVALID_FILM",
              "A known runtime cannot be cleared.",
            );
          await client.query(
            `UPDATE public.films SET title=$2,description=$3,runtime_minutes=$4,
            staff_managed_text=true,updated_by_user_id=$5 WHERE id=$1`,
            [
              id,
              input.title,
              input.description,
              input.runtimeMinutes,
              actor.userId,
            ],
          );
        } else {
          filmId = (
            await client.query(
              `INSERT INTO public.films(title,description,runtime_minutes,staff_managed_text,updated_at,updated_by_user_id)
            VALUES($1,$2,$3,true,clock_timestamp(),$4) RETURNING id`,
              [
                input.title,
                input.description,
                input.runtimeMinutes,
                actor.userId,
              ],
            )
          ).rows[0].id;
        }
        const result = await get(client, filmId);
        await client.query(
          `INSERT INTO public.film_change_events(film_id,actor_user_id,film_version,title,description,runtime_minutes)
          VALUES($1,$2,$3,$4,$5,$6)`,
          [
            filmId,
            actor.userId,
            result.version,
            result.title,
            result.description,
            result.runtime_minutes,
          ],
        );
        await client.query("COMMIT");
        return result;
      } catch (error) {
        await client.query("ROLLBACK").catch(() => {});
        throw error;
      } finally {
        client.release();
      }
    },
  };
}
