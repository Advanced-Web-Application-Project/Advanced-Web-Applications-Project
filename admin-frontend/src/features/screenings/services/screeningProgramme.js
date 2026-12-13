export function screeningDay(value) {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Europe/Helsinki",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(new Date(value));
  const get = (type) => parts.find((part) => part.type === type).value;
  return `${get("year")}-${get("month")}-${get("day")}`;
}
export function formatProgrammeDay(day) {
  return new Intl.DateTimeFormat("en-GB", {
    timeZone: "Europe/Helsinki",
    dateStyle: "full",
  }).format(new Date(`${day}T12:00:00Z`));
}
export function screenProgrammePath(screen, source, day = null) {
  const query = new URLSearchParams();
  query.set("cityId", String(screen.city_id));
  query.set("screenId", String(screen.id));
  if (source.get("view") === "archive") query.set("view", "archive");
  for (const key of ["dateFrom", "dateTo"]) {
    const value = day ?? source.get(key);
    if (value) query.set(key, value);
  }
  return `/screenings?${query}`;
}
export function groupProgrammeByFilm(rows) {
  const groups = new Map();
  for (const row of rows.toSorted(
    (a, b) =>
      Date.parse(a.screening_time) - Date.parse(b.screening_time) ||
      a.id - b.id,
  )) {
    const key = row.film_id ?? `screening-${row.id}`;
    if (!groups.has(key)) groups.set(key, { key, film: row, screenings: [] });
    groups.get(key).screenings.push(row);
  }
  return [...groups.values()];
}

export function programmeScreenName(screen, data) {
  const city =
    data.cities.find((city) => city.id === screen.city_id)?.name ??
    "Assigned city";
  const siblings = data.screens
    .filter((item) => item.city_id === screen.city_id)
    .toSorted((a, b) => a.capacity - b.capacity || a.id - b.id);
  return `${city.toLocaleUpperCase("fi-FI")} ${siblings.findIndex((item) => item.id === screen.id) + 1}`;
}
export function validateScreenDates(rows, screenId) {
  if (
    !Array.isArray(rows) ||
    rows.some(
      (row) =>
        row.screen_id !== screenId ||
        !Number.isInteger(row.id) ||
        !Number.isInteger(row.film_id) ||
        !Number.isFinite(Date.parse(row.screening_time)),
    )
  )
    throw Error("Invalid screen programme dates");
  return rows;
}
export function programmeDates(rows) {
  const groups = new Map();
  for (const row of rows) {
    const day = screeningDay(row.screening_time);
    if (!groups.has(day)) groups.set(day, []);
    groups.get(day).push(row);
  }
  return [...groups]
    .toSorted(([a], [b]) => a.localeCompare(b))
    .map(([day, screenings]) => ({
      day,
      count: screenings.length,
      films: new Set(screenings.map((row) => row.film_id)).size,
    }));
}

export const programmeStatuses = {
  removed: "Removed",
  cancelled: "Cancelled",
  scheduled: "Scheduled",
  showing: "In progress",
  turnaround: "Turnaround",
  archived: "Archived",
  runtime_missing: "Runtime needed",
};
export function validProgrammeDay(value) {
  return (
    typeof value === "string" &&
    /^[1-9]\d{3}-\d{2}-\d{2}$/.test(value) &&
    Number.isFinite(Date.parse(value)) &&
    new Date(value).toISOString().slice(0, 10) === value
  );
}
export function programmeClock(instant) {
  return new Intl.DateTimeFormat("en-GB", {
    timeZone: "Europe/Helsinki",
    hour: "2-digit",
    minute: "2-digit",
    timeZoneName: "short",
  }).format(new Date(instant));
}
export function validateProgramme(data) {
  const id = (value) => Number.isInteger(value) && value > 0;
  if (
    !data ||
    !Number.isFinite(Date.parse(data.as_of)) ||
    !Array.isArray(data.cities) ||
    !Array.isArray(data.screens) ||
    !Array.isArray(data.screenings) ||
    data.cities.some((city) => !id(city.id) || typeof city.name !== "string") ||
    data.screens.some(
      (screen) =>
        !id(screen.id) ||
        !data.cities.some((city) => city.id === screen.city_id),
    ) ||
    data.screenings.some(
      (row) =>
        !id(row.id) ||
        !id(row.film_id) ||
        typeof row.film_title !== "string" ||
        !Number.isFinite(Date.parse(row.screening_time)) ||
        !data.screens.some(
          (screen) =>
            screen.id === row.screen_id && screen.city_id === row.city_id,
        ) ||
        !Object.hasOwn(programmeStatuses, row.status) ||
        (!["runtime_missing", "removed", "cancelled"].includes(row.status) &&
          (!Number.isFinite(Date.parse(row.ends_at)) ||
            !Number.isFinite(Date.parse(row.occupied_until)) ||
            Date.parse(row.ends_at) <= Date.parse(row.screening_time) ||
            Date.parse(row.occupied_until) - Date.parse(row.ends_at) !==
              30 * 60000)),
    )
  )
    throw Error("Invalid screening programme");
  return data;
}
export function programmeRows(rows, archive) {
  return rows
    .filter(
      (row) =>
        ["archived", "removed", "cancelled"].includes(row.status) === archive,
    )
    .toSorted(
      (a, b) =>
        Date.parse(a.screening_time) - Date.parse(b.screening_time) ||
        a.id - b.id,
    );
}
