export function createScreeningsRepository(pool) {
  return {
    async findScreenings({ filmId, cityId, screenId, dateFrom, dateTo }) {
      const conditions = ["screenings.lifecycle_status='active'"];
      const parameters = [];
      for (const [column, value] of [
        ["screenings.film_id", filmId],
        ["screens.city_id", cityId],
        ["screenings.screen_id", screenId],
      ]) {
        if (value !== undefined) {
          parameters.push(value);
          conditions.push(`${column} = $${parameters.length}`);
        }
      }
      if (dateFrom !== undefined) {
        parameters.push(dateFrom);
        conditions.push(
          `public.screening_start(screenings) >= ($${parameters.length}::date::timestamp AT TIME ZONE 'Europe/Helsinki')`,
        );
        parameters.push(dateTo);
        conditions.push(
          `public.screening_start(screenings) < (($${parameters.length}::date + interval '1 day') AT TIME ZONE 'Europe/Helsinki')`,
        );
      }
      const result = await pool.query(
        `
        SELECT screenings.id,
               public.screening_start(screenings) AS screening_time,
               screenings.film_id,
               films.title AS film_title,
               screens.id AS screen_id,
               screens.city_id,
               screens.capacity AS screen_capacity,
               cities.name AS city_name
        FROM screenings
        JOIN films ON screenings.film_id = films.id
        JOIN screens ON screenings.screen_id = screens.id
        JOIN cities ON screens.city_id = cities.id
        ${conditions.length ? `WHERE ${conditions.join(" AND ")}` : ""}
        ORDER BY public.screening_start(screenings) ASC, screenings.id ASC
      `,
        parameters,
      );
      return result.rows;
    },
  };
}
