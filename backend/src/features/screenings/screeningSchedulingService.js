import { StaffAuthError } from "../staff/staffAuthError.js";
import { requireStaffPermission } from "../staff/staffAccess.js";
const bad = (message) =>
  new StaffAuthError(400, "INVALID_SCREENING_INPUT", message);
const formatter = new Intl.DateTimeFormat("en-CA", {
  timeZone: "Europe/Helsinki",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  second: "2-digit",
  hourCycle: "h23",
});
function parts(instant) {
  const entries = formatter.formatToParts(new Date(instant));
  const get = (type) => Number(entries.find((p) => p.type === type).value);
  return [
    get("year"),
    get("month"),
    get("day"),
    get("hour"),
    get("minute"),
    get("second"),
  ];
}
export function helsinkiInstants(value) {
  if (
    typeof value !== "string" ||
    !/^([1-9]\d{3})-\d{2}-\d{2}T\d{2}:\d{2}$/.test(value)
  )
    throw bad("Enter a Helsinki date and time to the minute.");
  const numbers = value.match(/\d+/g).map(Number),
    [year, month, day, hour, minute] = numbers;
  const wall = Date.UTC(year, month - 1, day, hour, minute);
  if (new Date(wall).toISOString().slice(0, 16) !== value)
    throw bad("Enter a valid calendar date and time.");
  // Discover timezone offsets around this date through the runtime timezone database,
  // then round-trip candidates. Do not silently normalize a spring gap or pick a fold.
  const offsets = new Set(
    [-36, -12, 0, 12, 36].map((hours) => {
      const sample = wall + hours * 3600000,
        [y, m, d, h, mi, s] = parts(sample);
      return Date.UTC(y, m - 1, d, h, mi, s) - sample;
    }),
  );
  return [...offsets]
    .map((offset) => wall - offset)
    .filter((instant) => {
      const p = parts(instant);
      return numbers.every((number, index) => p[index] === number);
    })
    .sort((a, b) => a - b)
    .map((instant) => new Date(instant).toISOString());
}
export function parseScreeningCreation(body) {
  if (
    !body ||
    typeof body !== "object" ||
    Array.isArray(body) ||
    Object.keys(body).some(
      (k) =>
        ![
          "cityId",
          "screenId",
          "filmId",
          "filmVersion",
          "localStart",
          "occurrence",
        ].includes(k),
    )
  )
    throw bad(
      "Only city, screen, film, film revision and Helsinki start may be supplied.",
    );
  const result = {};
  for (const name of ["cityId", "screenId", "filmId", "filmVersion"]) {
    if (
      !Number.isInteger(body[name]) ||
      body[name] < 1 ||
      body[name] > 2147483647
    )
      throw bad(`${name} must be a positive integer.`);
    result[name] = body[name];
  }
  const candidates = helsinkiInstants(body.localStart);
  if (candidates.length === 0)
    throw new StaffAuthError(
      422,
      "NONEXISTENT_SCREENING_TIME",
      "That Helsinki time does not exist because the clocks move forward. Choose another time.",
    );
  if (candidates.length > 1 && !["first", "second"].includes(body.occurrence))
    throw new StaffAuthError(
      422,
      "AMBIGUOUS_SCREENING_TIME",
      "Choose EEST or EET for this Helsinki time.",
    );
  if (candidates.length === 1 && body.occurrence !== undefined)
    throw bad("This Helsinki time has only one occurrence.");
  return {
    ...result,
    localStart: body.localStart,
    startsAt: candidates[body.occurrence === "second" ? 1 : 0],
  };
}
function screeningId(value) {
  if (
    typeof value !== "string" ||
    !/^([1-9]\d*)$/.test(value) ||
    Number(value) > 2147483647
  )
    throw bad("screeningId must be a positive integer.");
  return Number(value);
}
export function createScreeningSchedulingService(repository) {
  return {
    timeOptions(query, actor) {
      requireStaffPermission(actor, "screenings:write");
      if (Object.keys(query).some((key) => key !== "localStart"))
        throw bad("Only a Helsinki start time may be supplied.");
      const candidates = helsinkiInstants(query.localStart);
      const zone = new Intl.DateTimeFormat("en-GB", {
        timeZone: "Europe/Helsinki",
        timeZoneName: "short",
      });
      const wall = Date.parse(query.localStart + ":00Z");
      return {
        localStart: query.localStart,
        options: candidates.map((instant, index) => {
          const offset = (wall - Date.parse(instant)) / 60000;
          const suffix = zone
            .formatToParts(new Date(instant))
            .find((p) => p.type === "timeZoneName").value;
          return {
            occurrence:
              candidates.length === 1 ? null : index === 0 ? "first" : "second",
            instant,
            label: `${suffix} (UTC${offset < 0 ? "-" : "+"}${String(Math.floor(Math.abs(offset) / 60)).padStart(2, "0")}:${String(Math.abs(offset) % 60).padStart(2, "0")})`,
          };
        }),
      };
    },
    async editDetails(rawId, actor) {
      requireStaffPermission(actor, "screenings:write");
      const value = await repository.editDetails(screeningId(rawId));
      const choices = helsinkiInstants(value.local_start);
      const requiresTimeReview = Date.parse(value.screening_time) % 60000 !== 0;
      const comparable = new Date(
        Math.floor(Date.parse(value.screening_time) / 60000) * 60000,
      ).toISOString();
      const index = choices.indexOf(comparable);
      if (index < 0)
        throw new StaffAuthError(
          409,
          "SCREENING_TIME_UNSUPPORTED",
          "Review this legacy screening time before editing.",
        );
      return {
        ...value,
        requires_time_review: requiresTimeReview,
        occurrence:
          choices.length === 1 ? null : index === 0 ? "first" : "second",
      };
    },
    async update(rawId, body, actor) {
      requireStaffPermission(actor, "screenings:write");
      if (
        !body ||
        !Number.isInteger(body.expectedVersion) ||
        body.expectedVersion < 1 ||
        body.expectedVersion > 2147483647
      )
        throw bad("A valid expected screening version is required.");
      const { expectedVersion, ...fields } = body;
      return repository.update(
        screeningId(rawId),
        { ...parseScreeningCreation(fields), expectedVersion },
        actor,
      );
    },
    async create(body, actor) {
      requireStaffPermission(actor, "screenings:write");
      return repository.create(parseScreeningCreation(body), actor);
    },
  };
}
