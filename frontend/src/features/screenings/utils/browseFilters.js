export function helsinkiDay(now = new Date()) {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Europe/Helsinki",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(now);
  return ["year", "month", "day"]
    .map((type) => parts.find((p) => p.type === type).value)
    .join("-");
}
export function addDays(day, amount) {
  const date = new Date(`${day}T12:00:00Z`);
  date.setUTCDate(date.getUTCDate() + amount);
  return date.toISOString().slice(0, 10);
}
export function isCalendarDay(value) {
  return (
    typeof value === "string" &&
    /^[1-9]\d{3}-\d{2}-\d{2}$/.test(value) &&
    Number.isFinite(Date.parse(value)) &&
    new Date(value).toISOString().slice(0, 10) === value
  );
}
export function readBrowseFilters(params, today = helsinkiDay()) {
  const rawCity = params.get("cityId");
  const cityId =
    /^\d+$/.test(rawCity ?? "") &&
    Number(rawCity) > 0 &&
    Number(rawCity) <= 2147483647
      ? Number(rawCity)
      : null;
  const rawDay = params.get("date");
  const dateFrom =
    isCalendarDay(rawDay) && rawDay >= today && rawDay <= "9999-12-24"
      ? rawDay
      : today;
  const range = params.get("range") === "day" ? "day" : "week";
  return {
    cityId,
    dateFrom,
    dateTo: range === "day" ? dateFrom : addDays(dateFrom, 6),
    range,
    search: (params.get("q") ?? "").slice(0, 200),
  };
}
export function upcomingScreenings(rows, filters, now = Date.now()) {
  return rows
    .filter((row) => {
      if (filters.cityId && row.city_id !== filters.cityId) return false;
      if (Date.parse(row.screening_time) <= now) return false;
      const day = helsinkiDay(new Date(row.screening_time));
      return day >= filters.dateFrom && day <= filters.dateTo;
    })
    .sort(
      (a, b) =>
        Date.parse(a.screening_time) - Date.parse(b.screening_time) ||
        a.id - b.id,
    );
}
