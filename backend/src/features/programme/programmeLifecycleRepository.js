import { StaffAuthError } from "../staff/staffAuthError.js";
import { lockPosterPublication } from "../films/posterLock.js";

const fail = (code, message) => {
  throw new StaffAuthError(409, code, message);
};
async function screeningSummary(client, id) {
  const row = (
    await client.query(
      `SELECT sc.id,sc.version,sc.lifecycle_status AS state,
    sc.screen_id,sc.film_id,s.city_id,
    upper(c.name)||' '||(SELECT count(*) FROM screens sibling WHERE sibling.city_id=s.city_id AND (sibling.capacity,sibling.id)<=(s.capacity,s.id))::text AS screen_name,f.title,public.screening_start(sc) AS starts_at,
    public.screening_start(sc)>clock_timestamp() AS future,
    (SELECT count(*)::int FROM bookings b WHERE b.screening_id=sc.id AND b.booking_type<>'ceo') AS history_count,
    (SELECT count(*)::int FROM bookings b WHERE b.screening_id=sc.id AND b.booking_type<>'ceo' AND b.status IN ('hold','reserved')) AS unpaid_count,
    (SELECT count(*)::int FROM bookings b WHERE b.screening_id=sc.id AND b.booking_type<>'ceo' AND
      (b.status IN ('paid','company_invoiced') OR EXISTS(SELECT 1 FROM invoices i WHERE i.booking_id=b.id) OR EXISTS(SELECT 1 FROM booking_payments p WHERE p.booking_id=b.id
        AND (NOT p.provider_closed OR p.state NOT IN ('expired','refunded'))))) AS financial_count
    FROM screenings sc JOIN films f ON f.id=sc.film_id JOIN screens s ON s.id=sc.screen_id JOIN cities c ON c.id=s.city_id WHERE sc.id=$1`,
      [id],
    )
  ).rows[0];
  if (!row)
    throw new StaffAuthError(
      404,
      "SCREENING_NOT_FOUND",
      "Screening not found.",
    );
  const blockers =
    row.state !== "active"
      ? []
      : !row.future
        ? [
            {
              message:
                "A screening that has started cannot be removed or cancelled.",
            },
          ]
        : row.financial_count
          ? [
              {
                message:
                  "Paid bookings, company invoices or unresolved payment attempts must be resolved before cancellation.",
              },
            ]
          : [];
  return {
    ...row,
    entity: "screening",
    action:
      row.state === "active" && !blockers.length
        ? row.history_count
          ? "cancel"
          : "remove"
        : null,
    blockers,
  };
}
async function filmSummary(client, id) {
  const film = (
    await client.query(
      "SELECT id,title,version,archived_at FROM films WHERE id=$1",
      [id],
    )
  ).rows[0];
  if (!film) throw new StaffAuthError(404, "FILM_NOT_FOUND", "Film not found.");
  const rows = (
    await client.query(
      `SELECT sc.id AS "screeningId",public.screening_start(sc) AS starts_at,s.city_id,s.capacity,
    'Resolve this upcoming or still-occupied screening before archiving.' AS message
    FROM screenings sc JOIN screens s ON s.id=sc.screen_id JOIN films f ON f.id=sc.film_id WHERE sc.film_id=$1 AND sc.lifecycle_status='active'
    AND (public.screening_start(sc)>clock_timestamp() OR f.runtime_minutes IS NULL OR f.runtime_minutes NOT BETWEEN 1 AND 1000 OR public.screening_start(sc)+(f.runtime_minutes+30)*interval '1 minute'>clock_timestamp()) ORDER BY public.screening_start(sc),sc.id`,
      [id],
    )
  ).rows;
  return {
    id: film.id,
    title: film.title,
    version: film.version,
    entity: "film",
    state: film.archived_at ? "archived" : "active",
    action: !film.archived_at && !rows.length ? "archive" : null,
    blockers: rows,
  };
}

export function createProgrammeLifecycleRepository(pool) {
  return {
    summary: (entity, id) =>
      entity === "film" ? filmSummary(pool, id) : screeningSummary(pool, id),
    async change(entity, id, action, input, actor) {
      const client = await pool.connect();
      try {
        await client.query("BEGIN");
        await client.query("SET LOCAL search_path = public, pg_catalog");
        await client.query("SET LOCAL lock_timeout = '5s'");
        await client.query("SET LOCAL statement_timeout = '15s'");
        await lockPosterPublication(client);
        await client.query("SELECT public.lock_schedule()");
        const staff = (
          await client.query(
            `SELECT id FROM users WHERE id=$1 AND session_version=$2
          AND role='administrator' AND is_enabled FOR SHARE`,
            [actor.userId, actor.sessionVersion],
          )
        ).rows[0];
        if (!staff)
          throw new StaffAuthError(
            401,
            "STAFF_AUTH_REQUIRED",
            "Sign in again before changing the programme.",
          );
        if (entity === "film") {
          await client.query("SELECT id FROM films WHERE id=$1 FOR UPDATE", [
            id,
          ]);
        } else {
          const ref = (
            await client.query(
              "SELECT film_id,screen_id FROM screenings WHERE id=$1",
              [id],
            )
          ).rows[0];
          if (ref) {
            await client.query("SELECT id FROM films WHERE id=$1 FOR SHARE", [
              ref.film_id,
            ]);
            await client.query(
              "SELECT id FROM screens WHERE id=$1 FOR NO KEY UPDATE",
              [ref.screen_id],
            );
            await client.query(
              "SELECT id FROM screenings WHERE id=$1 FOR NO KEY UPDATE",
              [id],
            );
            await client.query(
              "SELECT id FROM bookings WHERE screening_id=$1 ORDER BY id FOR NO KEY UPDATE",
              [id],
            );
            await client.query(
              "SELECT p.id FROM booking_payments p JOIN bookings b ON b.id=p.booking_id WHERE b.screening_id=$1 ORDER BY p.id FOR UPDATE OF p",
              [id],
            );
          }
        }
        const before =
          entity === "film"
            ? await filmSummary(client, id)
            : await screeningSummary(client, id);
        const state = {
          remove: "removed",
          cancel: "cancelled",
          archive: "archived",
        }[action];
        if (before.state === state) {
          await client.query("COMMIT");
          return { ...before, unchanged: true };
        }
        if (before.version !== input.expectedVersion)
          fail(
            "STALE_PROGRAMME_ACTION",
            "This record changed. Review it before trying again.",
          );
        if (before.action !== action)
          fail(
            "PROGRAMME_ACTION_BLOCKED",
            "This action is unavailable. Review the current programme and bookings.",
          );
        let bookingStates = [];
        if (entity === "film") {
          await client.query(
            "UPDATE films SET archived_at=clock_timestamp(),updated_by_user_id=$2,updated_by_email=(SELECT email FROM users WHERE id=$2) WHERE id=$1",
            [id, staff.id],
          );
        } else {
          if (action === "cancel") {
            bookingStates = (
              await client.query(
                "SELECT id,status FROM bookings WHERE screening_id=$1 AND booking_type<>'ceo' AND status IN ('hold','reserved') ORDER BY id",
                [id],
              )
            ).rows;
            await client.query(
              "UPDATE bookings SET status='expired' WHERE screening_id=$1 AND booking_type<>'ceo' AND status IN ('hold','reserved')",
              [id],
            );
          }
          await client.query(
            "UPDATE screenings SET lifecycle_status=$2,updated_at=clock_timestamp(),updated_by_user_id=$3,updated_by_email=(SELECT email FROM users WHERE id=$3) WHERE id=$1",
            [id, state, staff.id],
          );
        }
        const after =
          entity === "film"
            ? await filmSummary(client, id)
            : await screeningSummary(client, id);
        await client.query(
          `INSERT INTO programme_lifecycle_events(actor_user_id,film_id,screening_id,action,target_version,reason,before_state)
          VALUES($1,$2,$3,$4,$5,$6,$7)`,
          [
            staff.id,
            entity === "film" ? id : null,
            entity === "screening" ? id : null,
            state,
            after.version,
            input.reason || null,
            JSON.stringify({ ...before, bookingStates }),
          ],
        );
        await client.query("COMMIT");
        return after;
      } catch (error) {
        await client.query("ROLLBACK").catch(() => {});
        if (["55P03", "57014", "40P01", "40001", "P0070"].includes(error.code))
          fail(
            "PROGRAMME_ACTION_CONFLICT",
            "The programme changed or is busy. Review it before trying again.",
          );
        throw error;
      } finally {
        client.release();
      }
    },
  };
}
