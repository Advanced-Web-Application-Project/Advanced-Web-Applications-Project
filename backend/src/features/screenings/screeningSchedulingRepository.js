import { StaffAuthError } from "../staff/staffAuthError.js";
const fail = (status, code, message) => {
  throw new StaffAuthError(status, code, message);
};
const editingFields = `sc.id,sc.lifecycle_status,sc.film_id,sc.screen_id,sc.version,s.city_id,f.title AS film_title,
 f.version AS film_version,f.runtime_minutes,public.screening_start(sc) AS screening_time,
 to_char(sc.screening_time,'YYYY-MM-DD"T"HH24:MI') AS local_start,
 public.screening_start(sc)+(f.runtime_minutes::bigint+30)*interval '1 minute' AS occupied_until,
 sc.created_at,sc.created_by_user_id,sc.created_by_email,sc.updated_at,sc.updated_by_user_id,sc.updated_by_email,
 EXISTS(SELECT 1 FROM bookings b WHERE b.screening_id=sc.id AND b.booking_type<>'ceo') AS has_customer_history,
 EXISTS(SELECT 1 FROM bookings b WHERE b.screening_id=sc.id AND b.booking_type<>'ceo' AND public.booking_blocks_place(b,clock_timestamp())) AS has_active_allocations`;
async function read(client, id) {
  const row = (
    await client.query(
      `SELECT ${editingFields} FROM screenings sc JOIN screens s ON s.id=sc.screen_id JOIN films f ON f.id=sc.film_id WHERE sc.id=$1`,
      [id],
    )
  ).rows[0];
  if (!row) fail(404, "SCREENING_NOT_FOUND", "Screening was not found.");
  for (const field of [
    "screening_time",
    "occupied_until",
    "created_at",
    "updated_at",
  ])
    if (row[field]) row[field] = row[field].toISOString();
  return { ...row, turnaround_minutes: 30 };
}
function mapError(error) {
  if (error.code === "P0060")
    fail(
      409,
      "SCREENING_OVERLAP",
      "This screening overlaps another screening, including its 30-minute turnaround.",
    );
  if (error.code === "P0061")
    fail(
      409,
      "SCREENING_EXISTING_RUNTIME_MISSING",
      "A film on this screen needs a known runtime before scheduling.",
    );
  if (error.code === "P0063")
    fail(
      409,
      "SCREENING_HISTORY_SCREEN_FIXED",
      "Customer booking history fixes this screening to its original screen.",
    );
  if (["55P03", "57014", "40P01", "40001"].includes(error.code))
    fail(
      409,
      "SCREENING_BUSY",
      "The schedule changed or is busy. Review the list before trying again.",
    );
  throw error;
}
async function inventory(client, screen) {
  const counts = (
    await client.query(
      `SELECT count(*) FILTER(WHERE NOT is_wheelchair)::int AS seated,
 count(*) FILTER(WHERE is_wheelchair)::int AS wheelchair,
 count(*) FILTER(WHERE is_ceo_reserved AND NOT is_wheelchair AND seat_label=1)::int AS ceo FROM seats WHERE screen_id=$1`,
      [screen.id],
    )
  ).rows[0];
  if (
    ![100, 200].includes(screen.capacity) ||
    counts.seated !== screen.capacity ||
    counts.wheelchair !== 10 ||
    screen.wheelchair_capacity !== 10 ||
    counts.ceo !== 1
  )
    fail(
      409,
      "SCREENING_INVENTORY_INCOMPLETE",
      "Complete this screen's existing seat inventory before scheduling.",
    );
}
export function createScreeningSchedulingRepository(pool) {
  async function transaction(actor, run) {
    const client = await pool.connect();
    try {
      await client.query("BEGIN ISOLATION LEVEL READ COMMITTED");
      await client.query("SET LOCAL lock_timeout='5s'");
      await client.query("SET LOCAL statement_timeout='15s'");
      await client.query("SELECT public.lock_schedule()");
      const staff = (
        await client.query(
          `SELECT id,email FROM users WHERE id=$1 AND session_version=$2
    AND role='administrator' AND permitted_city_id IS NULL AND is_enabled FOR SHARE`,
          [actor.userId, actor.sessionVersion],
        )
      ).rows[0];
      if (!staff) fail(403, "STAFF_FORBIDDEN", "Scheduling is not permitted.");
      const result = await run(client, staff);
      await client.query("COMMIT");
      return result;
    } catch (error) {
      await client.query("ROLLBACK").catch(() => {});
      mapError(error);
    } finally {
      client.release();
    }
  }
  async function save(input, actor, id = null) {
    return transaction(actor, async (client, staff) => {
      const reference = id
        ? (
            await client.query("SELECT screen_id FROM screenings WHERE id=$1", [
              id,
            ])
          ).rows[0]
        : null;
      if (id && !reference)
        fail(404, "SCREENING_NOT_FOUND", "Screening was not found.");
      const film = (
        await client.query(
          "SELECT id,title,runtime_minutes,version,archived_at FROM films WHERE id=$1 FOR SHARE",
          [input.filmId],
        )
      ).rows[0];
      if (!film) fail(404, "FILM_NOT_FOUND", "Film was not found.");
      if (film.archived_at)
        fail(409, "FILM_ARCHIVED", "Archived films cannot be scheduled.");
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
      const screens = (
        await client.query(
          "SELECT id,city_id,capacity,wheelchair_capacity FROM screens WHERE id=ANY($1::int[]) ORDER BY id FOR NO KEY UPDATE",
          [[input.screenId, ...(reference ? [reference.screen_id] : [])]],
        )
      ).rows;
      const screen = screens.find((s) => s.id === input.screenId);
      if (!screen) fail(404, "SCREEN_NOT_FOUND", "Screen was not found.");
      if (screen.city_id !== input.cityId)
        fail(
          400,
          "SCREEN_CITY_MISMATCH",
          "Screen must belong to the selected city.",
        );
      let before;
      if (id) {
        const locked = (
          await client.query(
            "SELECT sc.id,sc.version,sc.screen_id,public.screening_start(sc)>clock_timestamp() AS can_edit FROM screenings sc WHERE sc.id=$1 FOR NO KEY UPDATE",
            [id],
          )
        ).rows[0];
        if (
          !locked ||
          locked.version !== input.expectedVersion ||
          locked.screen_id !== reference.screen_id
        )
          fail(
            409,
            "STALE_SCREENING_EDIT",
            "Screening changed. Reload it before saving.",
          );
        before = await read(client, id);
        if (before.lifecycle_status !== "active")
          fail(
            409,
            "SCREENING_INACTIVE",
            "This screening was removed or cancelled.",
          );
        if (!locked.can_edit)
          fail(
            409,
            "SCREENING_ALREADY_STARTED",
            "A screening that has started cannot be edited.",
          );
        await client.query(
          "SELECT id FROM bookings WHERE screening_id=$1 ORDER BY id FOR NO KEY UPDATE",
          [id],
        );
        const changed =
          before.film_id !== input.filmId ||
          before.screen_id !== input.screenId ||
          Date.parse(before.screening_time) !== Date.parse(input.startsAt);
        if (!changed) return { ...(await read(client, id)), unchanged: true };
        if (
          (
            await client.query(
              "SELECT 1 FROM bookings b WHERE screening_id=$1 AND booking_type<>'ceo' AND public.booking_blocks_place(b,clock_timestamp()) LIMIT 1",
              [id],
            )
          ).rowCount
        )
          fail(
            409,
            "SCREENING_ACTIVE_ALLOCATIONS",
            "Active customer allocations prevent changes to this screening.",
          );
        if (
          before.screen_id !== input.screenId &&
          (
            await client.query(
              "SELECT 1 FROM bookings WHERE screening_id=$1 AND booking_type<>'ceo' LIMIT 1",
              [id],
            )
          ).rowCount
        )
          fail(
            409,
            "SCREENING_HISTORY_SCREEN_FIXED",
            "Customer booking history fixes this screening to its original screen.",
          );
      }
      const time = (
        await client.query(
          "SELECT $1::timestamptz>clock_timestamp() AS future",
          [input.startsAt],
        )
      ).rows[0];
      if (!time.future)
        fail(
          400,
          "SCREENING_START_NOT_FUTURE",
          "Choose a future Helsinki start time.",
        );
      await inventory(client, screen);
      // Separate statement after the shared schedule and screen locks sees committed rivals.
      await client.query(
        "SELECT public.assert_screening_slot($1,$2,$3::timestamptz,$4)",
        [id, input.screenId, input.startsAt, film.runtime_minutes],
      );
      let savedId = id;
      if (id) {
        await client.query(
          `UPDATE screenings SET film_id=$2,screen_id=$3,screening_time=$4::timestamptz AT TIME ZONE 'Europe/Helsinki',start_instant=$4,
     updated_at=clock_timestamp(),updated_by_user_id=$5,updated_by_email=$6 WHERE id=$1`,
          [id, film.id, screen.id, input.startsAt, staff.id, staff.email],
        );
      } else {
        savedId = (
          await client.query(
            `INSERT INTO screenings(film_id,screen_id,screening_time,start_instant,created_at,created_by_user_id,created_by_email)
     VALUES($1,$2,$3::timestamptz AT TIME ZONE 'Europe/Helsinki',$3,clock_timestamp(),$4,$5) RETURNING id`,
            [film.id, screen.id, input.startsAt, staff.id, staff.email],
          )
        ).rows[0].id;
      }
      const saved = await read(client, savedId);
      if (id)
        await client.query(
          `INSERT INTO screening_change_events(screening_id,actor_user_id,actor_email,screening_version,before_state,after_state)
    VALUES($1,$2,$3,$4,$5::jsonb,$6::jsonb)`,
          [
            id,
            staff.id,
            staff.email,
            saved.version,
            JSON.stringify(before),
            JSON.stringify(saved),
          ],
        );
      return saved;
    });
  }
  return {
    create: (input, actor) => save(input, actor),
    update: (id, input, actor) => save(input, actor, id),
    async editDetails(id) {
      return read(pool, id);
    },
  };
}
