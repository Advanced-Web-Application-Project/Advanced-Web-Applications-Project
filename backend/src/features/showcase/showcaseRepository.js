import { randomUUID } from "node:crypto";
import { filmIdentity } from "./trailerLookup.js";
import { StaffAuthError } from "../staff/staffAuthError.js";
const fields =
  "f.id,f.title,f.description,f.runtime_minutes,f.artwork_url,f.metadata_api_id,f.archived_at";
export function createShowcaseRepository(pool) {
  return {
    async read() {
      const { rows } =
        await pool.query(`SELECT s.version,COALESCE((SELECT jsonb_agg(x ORDER BY position)
        FROM (SELECT e.position,${fields},c.identity_hash,c.trailers,c.next_check_at,c.checked_at
          FROM public.movie_showcase_films e JOIN public.films f ON f.id=e.film_id
          LEFT JOIN public.movie_trailer_cache c ON c.film_id=f.id) x),'[]'::jsonb) films
        FROM public.movie_showcase s WHERE s.id=1`);
      return rows[0];
    },
    async choices() {
      return (
        await pool.query(
          `SELECT ${fields} FROM public.films f WHERE archived_at IS NULL ORDER BY title,id`,
        )
      ).rows;
    },
    async save(filmIds, expectedVersion, actor) {
      const db = await pool.connect();
      try {
        await db.query("BEGIN");
        await db.query("SET LOCAL lock_timeout='5s'");
        await db.query("SET LOCAL statement_timeout='15s'");
        await db.query("SELECT public.lock_schedule()");
        const current = await db.query(
          `SELECT id FROM public.users WHERE id=$1 AND session_version=$2
          AND role='administrator' AND permitted_city_id IS NULL AND is_enabled FOR SHARE`,
          [actor.userId, actor.sessionVersion],
        );
        if (!current.rowCount)
          throw new StaffAuthError(
            403,
            "STAFF_FORBIDDEN",
            "This staff action is not permitted.",
          );
        const {
          rows: [state],
        } = await db.query(
          "SELECT version FROM public.movie_showcase WHERE id=1 FOR UPDATE",
        );
        if (state.version !== expectedVersion)
          throw new StaffAuthError(
            409,
            "SHOWCASE_CONFLICT",
            "The showcase changed. Review the current selection before saving.",
          );
        const films = await db.query(
          "SELECT id FROM public.films WHERE id=ANY($1::int[]) AND archived_at IS NULL ORDER BY id FOR SHARE",
          [filmIds],
        );
        if (films.rowCount !== 5)
          throw new StaffAuthError(
            409,
            "SHOWCASE_FILM_UNAVAILABLE",
            "Choose five films from the active catalogue.",
          );
        await db.query("DELETE FROM public.movie_showcase_films");
        await db.query(
          "INSERT INTO public.movie_showcase_films(position,film_id) SELECT ordinality::int,id FROM unnest($1::int[]) WITH ORDINALITY AS x(id,ordinality)",
          [filmIds],
        );
        await db.query(
          "UPDATE public.movie_showcase SET version=version+1 WHERE id=1",
        );
        await db.query(
          "INSERT INTO public.movie_showcase_events(actor_user_id,version,film_ids) VALUES($1,$2,$3)",
          [actor.userId, state.version + 1, filmIds],
        );
        await db.query("COMMIT");
        return { version: state.version + 1, filmIds };
      } catch (error) {
        await db.query("ROLLBACK");
        throw error;
      } finally {
        db.release();
      }
    },
    async claim(film) {
      const attempt = randomUUID();
      const result = await pool.query(
        `INSERT INTO public.movie_trailer_cache(film_id,identity_hash,attempt_id,next_check_at)
        SELECT id,$2,$3,clock_timestamp()+interval '2 minutes' FROM public.films
        WHERE id=$1 AND archived_at IS NULL AND EXISTS(SELECT 1 FROM public.movie_showcase_films WHERE film_id=$1)
        ON CONFLICT(film_id) DO UPDATE SET identity_hash=EXCLUDED.identity_hash,attempt_id=EXCLUDED.attempt_id,
        trailers=CASE WHEN movie_trailer_cache.identity_hash=EXCLUDED.identity_hash THEN movie_trailer_cache.trailers ELSE '[]'::jsonb END,
        next_check_at=EXCLUDED.next_check_at WHERE movie_trailer_cache.identity_hash<>EXCLUDED.identity_hash OR movie_trailer_cache.next_check_at<=clock_timestamp()
        RETURNING attempt_id`,
        [film.id, filmIdentity(film), attempt],
      );
      return result.rowCount ? attempt : null;
    },
    async complete(film, attempt, trailers, failed) {
      await pool.query(
        `UPDATE public.movie_trailer_cache SET trailers=CASE WHEN $5 THEN trailers ELSE $4::jsonb END,checked_at=clock_timestamp(),
        next_check_at=clock_timestamp()+CASE WHEN $5 THEN interval '15 minutes' WHEN jsonb_array_length($4::jsonb)=0 THEN interval '6 hours' ELSE interval '24 hours' END
        WHERE film_id=$1 AND identity_hash=$2 AND attempt_id=$3`,
        [
          film.id,
          filmIdentity(film),
          attempt,
          JSON.stringify(trailers),
          failed,
        ],
      );
    },
  };
}
