import { StaffAuthError } from "../staff/staffAuthError.js";
const fail = (status, code, message) => {
  throw new StaffAuthError(status, code, message);
};
export function createScreeningSchedulingRepository(pool) {
  return {
    async create(input, actor) {
      const client = await pool.connect();
      try {
        // A fresh statement snapshot after the per-screen lock is essential: a waiting
        // creator must see the previous creator's committed screening.
        await client.query("BEGIN ISOLATION LEVEL READ COMMITTED");
        await client.query("SET LOCAL lock_timeout='5s'");
        await client.query("SET LOCAL statement_timeout='15s'");
        const staff = (
          await client.query(
            `SELECT id,email FROM public.users WHERE id=$1
          AND session_version=$2 AND role='administrator' AND permitted_city_id IS NULL AND is_enabled FOR SHARE`,
            [actor.userId, actor.sessionVersion],
          )
        ).rows[0];
        if (!staff)
          fail(403, "STAFF_FORBIDDEN", "Screening creation is not permitted.");
        // Same film lock as the existing runtime-edit/screening trigger contract.
        const film = (
          await client.query(
            "SELECT id,title,runtime_minutes,version FROM public.films WHERE id=$1 FOR SHARE",
            [input.filmId],
          )
        ).rows[0];
        if (!film) fail(404, "FILM_NOT_FOUND", "Film was not found.");
        if (film.version !== input.filmVersion)
          fail(
            409,
            "STALE_SCREENING_FILM",
            "Film details changed. Reload the choices and review its runtime.",
          );
        if (
          !Number.isInteger(film.runtime_minutes) ||
          film.runtime_minutes < 1 ||
          film.runtime_minutes > 1000
        )
          fail(
            409,
            "SCREENING_RUNTIME_MISSING",
            "Set a valid film runtime before scheduling.",
          );
        const screen = (
          await client.query(
            "SELECT id,city_id,capacity,wheelchair_capacity FROM public.screens WHERE id=$1 FOR NO KEY UPDATE",
            [input.screenId],
          )
        ).rows[0];
        if (!screen) fail(404, "SCREEN_NOT_FOUND", "Screen was not found.");
        if (screen.city_id !== input.cityId)
          fail(
            400,
            "SCREEN_CITY_MISMATCH",
            "Screen must belong to the selected city.",
          );
        const time = (
          await client.query(
            `SELECT $1::timestamptz>clock_timestamp() AS future,
          $1::timestamptz+($2::integer+30)*interval '1 minute' AS occupied_until`,
            [input.startsAt, film.runtime_minutes],
          )
        ).rows[0];
        if (!time.future)
          fail(
            400,
            "SCREENING_START_NOT_FUTURE",
            "Choose a future Helsinki start time.",
          );
        const inventory = (
          await client.query(
            `SELECT count(*) FILTER(WHERE NOT is_wheelchair)::int AS seated,
          count(*) FILTER(WHERE is_wheelchair)::int AS wheelchair,
          count(*) FILTER(WHERE is_ceo_reserved AND NOT is_wheelchair AND seat_label=1)::int AS ceo
          FROM public.seats WHERE screen_id=$1`,
            [screen.id],
          )
        ).rows[0];
        if (
          inventory.seated !== screen.capacity ||
          inventory.wheelchair !== 10 ||
          screen.wheelchair_capacity !== 10 ||
          inventory.ceo !== 1
        )
          fail(
            409,
            "SCREENING_INVENTORY_INCOMPLETE",
            "Complete this screen's existing seat inventory before scheduling.",
          );
        const conflict = (
          await client.query(
            `SELECT sc.id,f.runtime_minutes FROM public.screenings sc
          JOIN public.films f ON f.id=sc.film_id WHERE sc.screen_id=$1
          AND (public.screening_start(sc))<$3::timestamptz
          AND (f.runtime_minutes IS NULL OR (public.screening_start(sc))+
            (f.runtime_minutes::bigint+30)*interval '1 minute'>$2::timestamptz)
          ORDER BY public.screening_start(sc),sc.id LIMIT 1`,
            [screen.id, input.startsAt, time.occupied_until],
          )
        ).rows[0];
        if (conflict)
          fail(
            409,
            conflict.runtime_minutes === null
              ? "SCREENING_EXISTING_RUNTIME_MISSING"
              : "SCREENING_OVERLAP",
            conflict.runtime_minutes === null
              ? "An existing screening has no runtime. Resolve its film runtime before adding screenings to this screen."
              : "This screening overlaps another screening, including its 30-minute turnaround.",
          );
        // The existing AFTER INSERT trigger creates the CEO booking/ticket in this transaction.
        const saved = (
          await client.query(
            `INSERT INTO public.screenings(film_id,screen_id,screening_time,start_instant,created_at,created_by_user_id,created_by_email)
          VALUES($1,$2,$3::timestamptz AT TIME ZONE 'Europe/Helsinki',$3::timestamptz,clock_timestamp(),$4,$5)
          RETURNING id,film_id,screen_id,start_instant AS screening_time,
            created_at,created_by_user_id,created_by_email`,
            [film.id, screen.id, input.startsAt, staff.id, staff.email],
          )
        ).rows[0];
        await client.query("COMMIT");
        return {
          ...saved,
          city_id: screen.city_id,
          film_title: film.title,
          screening_time: saved.screening_time.toISOString(),
          created_at: saved.created_at.toISOString(),
          occupied_until: time.occupied_until.toISOString(),
          runtime_minutes: film.runtime_minutes,
          turnaround_minutes: 30,
        };
      } catch (error) {
        await client.query("ROLLBACK").catch(() => {});
        if (["55P03", "57014", "40P01", "40001"].includes(error.code))
          fail(
            409,
            "SCREENING_BUSY",
            "The schedule changed or is busy. Review the list before trying again.",
          );
        throw error;
      } finally {
        client.release();
      }
    },
  };
}
