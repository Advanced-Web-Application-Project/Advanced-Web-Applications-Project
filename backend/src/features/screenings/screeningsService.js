import {
  DatabaseIdError,
  parseOptionalDatabaseId,
} from "../../utils/databaseId.js";

export { DatabaseIdError as ScreeningFilterError };

// Optional public calendar range; legacy ID-only reads keep their contract.
function calendarDate(query, name) {
  const value = query[name];
  if (
    Object.keys(query).some((key) => key.startsWith(`${name}[`)) ||
    typeof value !== "string" ||
    !/^[1-9]\d{3}-\d{2}-\d{2}$/.test(value) ||
    !Number.isFinite(Date.parse(value)) ||
    new Date(value).toISOString().slice(0, 10) !== value
  )
    throw new DatabaseIdError(`${name} must be a calendar date (YYYY-MM-DD).`);
  return value;
}

export function createScreeningsService(repository) {
  return {
    async listScreenings(query) {
      const filters = {};
      for (const name of ["cityId", "screenId", "filmId"]) {
        const value = parseOptionalDatabaseId(query, name);
        if (value !== undefined) filters[name] = value;
      }
      if (
        Object.keys(query).some((name) => /^date(?:From|To)(?:$|\[)/.test(name))
      ) {
        filters.dateFrom = calendarDate(query, "dateFrom");
        filters.dateTo =
          query.dateTo === undefined &&
          !Object.keys(query).some((key) => key.startsWith("dateTo["))
            ? filters.dateFrom
            : calendarDate(query, "dateTo");
        const days =
          (Date.parse(filters.dateTo) - Date.parse(filters.dateFrom)) /
          86400000;
        if (days < 0 || days > 30)
          throw new DatabaseIdError(
            "Choose an ordered date range of at most 31 days.",
          );
      }
      return repository.findScreenings(filters);
    },
  };
}
