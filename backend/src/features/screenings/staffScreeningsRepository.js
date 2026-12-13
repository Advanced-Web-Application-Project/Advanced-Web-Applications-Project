import { screeningPhase } from "./screeningProgramme.js";

// Aggregate reads reuse the same authoritative booking_blocks_place predicate as
// customer seat snapshots. No allocation/expiry writes or independent hold rules.
export function createStaffScreeningsRepository(pool) {
  return {
    async programme({ cityId, screenId }, permittedCity) {
      const result = await pool.query(
        `
        WITH clock AS (SELECT statement_timestamp() AS as_of), programme AS (
          SELECT sc.id, sc.lifecycle_status, sc.film_id, f.title AS film_title,
            f.artwork_url AS film_artwork_url, f.runtime_minutes,
            sc.screen_id, s.city_id,
            public.screening_start(sc) AS screening_time,
            CASE WHEN f.runtime_minutes BETWEEN 1 AND 1000 THEN
              public.screening_start(sc) + f.runtime_minutes * interval '1 minute'
              END AS ends_at,
            CASE WHEN f.runtime_minutes BETWEEN 1 AND 1000 THEN
              public.screening_start(sc) + (f.runtime_minutes + 30) * interval '1 minute'
              END AS occupied_until
          FROM screenings sc JOIN films f ON f.id=sc.film_id
            JOIN screens s ON s.id=sc.screen_id
          WHERE ($1::integer IS NULL OR s.city_id=$1)
            AND ($2::integer IS NULL OR s.city_id=$2)
            AND ($3::integer IS NULL OR s.id=$3)
        )
        SELECT clock.as_of,
          COALESCE((SELECT jsonb_agg(to_jsonb(c) ORDER BY c.id) FROM cities c
            WHERE ($1::integer IS NULL OR c.id=$1)), '[]'::jsonb) AS cities,
          COALESCE((SELECT jsonb_agg(to_jsonb(s) ORDER BY s.id) FROM screens s
            WHERE ($1::integer IS NULL OR s.city_id=$1)), '[]'::jsonb) AS screens,
          COALESCE((SELECT jsonb_agg(to_jsonb(p) ORDER BY p.screening_time,p.id)
            FROM programme p), '[]'::jsonb) AS screenings
        FROM clock`,
        [permittedCity, cityId ?? null, screenId ?? null],
      );
      const data = result.rows[0];
      return {
        ...data,
        screenings: data.screenings.map((row) => ({
          ...row,
          status: screeningPhase(row, data.as_of),
        })),
      };
    },
    async listStaffScreenings(filters, permittedCity) {
      const { cityId, screenId, dateFrom, dateTo } = filters;
      const result = await pool.query(
        `
      WITH clock AS (
        SELECT statement_timestamp() AS as_of,
          statement_timestamp() AT TIME ZONE 'Europe/Helsinki' AS local_now
      ), programme AS (
        SELECT sc.id, sc.lifecycle_status, sc.film_id, f.title AS film_title, f.artwork_url AS film_artwork_url, public.screening_start(sc) AS screening_time,
          s.id AS screen_id, s.city_id, c.name AS city_name, s.capacity, s.wheelchair_capacity
        FROM screenings sc JOIN screens s ON s.id=sc.screen_id
        JOIN cities c ON c.id=s.city_id JOIN films f ON f.id=sc.film_id
        WHERE sc.lifecycle_status='active' AND ($1::integer IS NULL OR s.city_id=$1)
          AND ($2::integer IS NULL OR s.city_id=$2)
          AND ($3::integer IS NULL OR s.id=$3)
          AND sc.screening_time >= $4::date
          AND sc.screening_time < $5::date + interval '1 day'
      ), selected AS (
        SELECT * FROM programme ORDER BY screening_time,id LIMIT 501
      ), paid_bookings AS (
        SELECT b.id FROM bookings b JOIN programme sc ON sc.id=b.screening_id
        WHERE b.status='paid' AND b.booking_type<>'ceo'
      ), paid_tickets AS (
        SELECT t.amount_charged FROM tickets t JOIN paid_bookings b ON b.id=t.booking_id
      ), revenue AS (
        SELECT COALESCE(sum(amount_charged),0)::text AS total_cents,
          COALESCE(bool_and(amount_charged>=0),true) AND NOT EXISTS (
            SELECT 1 FROM paid_bookings b WHERE NOT EXISTS (
              SELECT 1 FROM tickets t WHERE t.booking_id=b.id
            )
          ) AS complete FROM paid_tickets
      ), counted AS (
        SELECT sc.*, clock.as_of, inv.* FROM selected sc CROSS JOIN clock
        CROSS JOIN LATERAL (
          SELECT count(*) FILTER (WHERE NOT is_wheelchair)::int AS seated_count,
            count(*) FILTER (WHERE is_wheelchair)::int AS wheelchair_count,
            count(*) FILTER (WHERE NOT is_wheelchair AND NOT is_booked)::int AS seated_available,
            count(*) FILTER (WHERE is_wheelchair AND NOT is_booked)::int AS wheelchair_available
          FROM (
            SELECT seat.is_wheelchair, EXISTS (
              SELECT 1 FROM tickets t JOIN bookings b ON b.id=t.booking_id
              WHERE t.seat_id=seat.id AND b.screening_id=sc.id
                AND public.booking_blocks_place(b,clock.as_of)
            ) AS is_booked FROM seats seat WHERE seat.screen_id=sc.screen_id
          ) places
        ) inv
        ORDER BY sc.screening_time,sc.id LIMIT 500
      )
      SELECT clock.as_of,
        (SELECT row_to_json(revenue) FROM revenue) AS revenue,
        (SELECT count(*)>500 FROM selected) AS truncated,
        COALESCE((SELECT jsonb_agg(to_jsonb(c) ORDER BY c.id) FROM cities c
          WHERE ($1::integer IS NULL OR c.id=$1)), '[]'::jsonb) AS cities,
        COALESCE((SELECT jsonb_agg(to_jsonb(s) ORDER BY s.id) FROM screens s
          WHERE ($1::integer IS NULL OR s.city_id=$1)), '[]'::jsonb) AS screens,
        COALESCE((SELECT jsonb_agg(to_jsonb(x) ORDER BY x.screening_time,x.id) FROM counted x), '[]'::jsonb) AS screenings
      FROM clock`,
        [permittedCity, cityId ?? null, screenId ?? null, dateFrom, dateTo],
      );
      const data = result.rows[0];
      const total = Number(data.revenue.total_cents);
      const complete =
        data.revenue.complete && Number.isSafeInteger(total) && total >= 0;
      return {
        ...data,
        revenue: {
          currency: "EUR",
          total_cents: complete ? total : null,
          complete,
        },
        screenings: data.screenings.map((row) => {
          const complete =
            row.seated_count === row.capacity &&
            row.wheelchair_count === row.wheelchair_capacity;
          return {
            id: row.id,
            film_id: row.film_id,
            film_title: row.film_title,
            film_artwork_url: row.film_artwork_url ?? null,
            screening_time: new Date(row.screening_time).toISOString(),
            screen_id: row.screen_id,
            city_id: row.city_id,
            city_name: row.city_name,
            availability: {
              as_of: data.as_of,
              inventory_complete: complete,
              seated: {
                total: row.capacity,
                available: complete ? row.seated_available : null,
              },
              wheelchair: {
                total: row.wheelchair_capacity,
                available: complete ? row.wheelchair_available : null,
              },
            },
          };
        }),
      };
    },
  };
}
