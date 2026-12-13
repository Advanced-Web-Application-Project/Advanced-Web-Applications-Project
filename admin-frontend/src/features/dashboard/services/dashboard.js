import { validateScreeningList } from "../../screenings/services/screeningList.js";

export function validateDashboard(data) {
  validateScreeningList(data);
  if (
    data.revenue !== undefined &&
    (data.revenue?.currency !== "EUR" ||
      typeof data.revenue.complete !== "boolean" ||
      (data.revenue.complete
        ? !Number.isSafeInteger(data.revenue.total_cents) ||
          data.revenue.total_cents < 0
        : data.revenue.total_cents !== null))
  )
    throw Error("Invalid revenue response");
  if (
    !/^\d{4}-\d{2}-\d{2}$/.test(data.filters.dateFrom) ||
    !Number.isFinite(Date.parse(data.filters.dateFrom)) ||
    new Date(data.filters.dateFrom).toISOString().slice(0, 10) !==
      data.filters.dateFrom ||
    data.filters.dateTo !== data.filters.dateFrom ||
    typeof data.truncated !== "boolean" ||
    data.screenings.some(
      (row) =>
        !Number.isInteger(row.id) ||
        row.id < 1 ||
        typeof row.film_title !== "string" ||
        !Number.isFinite(Date.parse(row.screening_time)) ||
        !Number.isInteger(row.screen_id) ||
        !Number.isInteger(row.city_id) ||
        typeof row.city_name !== "string" ||
        typeof row.availability?.inventory_complete !== "boolean" ||
        [row.availability?.seated, row.availability?.wheelchair].some(
          (value) =>
            !Number.isInteger(value?.total) ||
            value.total < 0 ||
            (row.availability.inventory_complete &&
              (!Number.isInteger(value.available) ||
                value.available < 0 ||
                value.available > value.total)),
        ),
    )
  )
    throw Error("Invalid dashboard response");
  return data;
}
export function dashboardSummary(data) {
  const upcoming = data.screenings
    .filter((row) => Date.parse(row.screening_time) >= Date.parse(data.as_of))
    .toSorted(
      (a, b) =>
        Date.parse(a.screening_time) - Date.parse(b.screening_time) ||
        a.id - b.id,
    );
  return {
    listed: data.screenings.length,
    upcoming,
  };
}
export function formatTicketRevenue(revenue) {
  return revenue?.complete === true
    ? new Intl.NumberFormat("en-IE", {
        style: "currency",
        currency: "EUR",
      }).format(revenue.total_cents / 100)
    : "Unavailable";
}
export function programmeQuery(data, screening = null) {
  const query = new URLSearchParams({
    dateFrom: data.filters.dateFrom,
    dateTo: data.filters.dateTo,
  });
  const city = screening?.city_id ?? data.filters.cityId;
  if (city != null) query.set("cityId", String(city));
  if (screening) query.set("screenId", String(screening.screen_id));
  return `?${query}`;
}
