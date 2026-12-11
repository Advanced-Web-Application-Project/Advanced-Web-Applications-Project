export function screeningCreationInput(form, films, timeOptions) {
  const id = (value) =>
    /^([1-9]\d*)$/.test(value) && Number(value) <= 2147483647
      ? Number(value)
      : null;
  const cityId = id(form.cityId),
    screenId = id(form.screenId),
    filmId = id(form.filmId);
  const film = films.find((item) => item.id === filmId);
  if (
    !cityId ||
    !screenId ||
    !filmId ||
    !film ||
    !Number.isInteger(film.runtime_minutes) ||
    film.runtime_minutes < 1 ||
    film.runtime_minutes > 1000 ||
    !Number.isInteger(film.version)
  )
    throw Error("Choose a city, screen and film with a known runtime.");
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(form.localStart))
    throw Error("Choose a Helsinki start date and time.");
  if (
    !timeOptions ||
    timeOptions.localStart !== form.localStart ||
    !timeOptions.options.length
  )
    throw Error("Choose a valid Helsinki time and wait for its time choices.");
  if (
    timeOptions.options.length > 1 &&
    !timeOptions.options.some((option) => option.occurrence === form.occurrence)
  )
    throw Error("Choose EEST or EET.");
  return {
    ...(timeOptions.options.length > 1 ? { occurrence: form.occurrence } : {}),
    cityId,
    screenId,
    filmId,
    filmVersion: film.version,
    localStart: form.localStart,
  };
}
export function validateSchedulingOptions([cities, screens, films]) {
  const id = (value) =>
    Number.isInteger(value) && value > 0 && value <= 2147483647;
  if (
    !Array.isArray(cities) ||
    !Array.isArray(screens) ||
    !Array.isArray(films) ||
    cities.some((c) => !id(c.id) || typeof c.name !== "string") ||
    screens.some(
      (s) =>
        !id(s.id) ||
        !id(s.city_id) ||
        !cities.some((c) => c.id === s.city_id) ||
        ![100, 200].includes(s.capacity),
    ) ||
    films.some(
      (f) =>
        !id(f.id) ||
        typeof f.title !== "string" ||
        !id(f.version) ||
        !(
          f.runtime_minutes === null ||
          (Number.isInteger(f.runtime_minutes) && f.runtime_minutes > 0)
        ),
    )
  )
    throw Error("Unexpected screening choices.");
  return { cities, screens, films };
}
function invalidScreeningResult(value, input) {
  return (
    !value ||
    !Number.isInteger(value.id) ||
    value.id < 1 ||
    value.film_id !== input.filmId ||
    value.screen_id !== input.screenId ||
    value.city_id !== input.cityId ||
    typeof value.film_title !== "string" ||
    !Number.isInteger(value.runtime_minutes) ||
    value.runtime_minutes < 1 ||
    value.runtime_minutes > 1000 ||
    value.turnaround_minutes !== 30 ||
    !Number.isFinite(Date.parse(value.screening_time)) ||
    Date.parse(value.occupied_until) - Date.parse(value.screening_time) !==
      (value.runtime_minutes + 30) * 60000
  );
}
export function validateCreatedScreening(value, input, userId) {
  if (
    invalidScreeningResult(value, input) ||
    !Number.isFinite(Date.parse(value.created_at)) ||
    value.created_by_user_id !== userId
  )
    throw Error("UNCONFIRMED_SCREENING_SAVE");
  return value;
}
export function validateEditingScreening(value, screeningId) {
  if (
    !value ||
    value.id !== screeningId ||
    !Number.isInteger(value.version) ||
    value.version < 1 ||
    !Number.isInteger(value.film_id) ||
    !Number.isInteger(value.screen_id) ||
    !Number.isInteger(value.city_id) ||
    !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(value.local_start) ||
    !Number.isFinite(Date.parse(value.screening_time)) ||
    typeof value.has_customer_history !== "boolean" ||
    typeof value.has_active_allocations !== "boolean" ||
    ![null, "first", "second"].includes(value.occurrence)
  )
    throw Error("Unexpected screening edit details.");
  return value;
}
export function editingForm(value) {
  return {
    cityId: String(value.city_id),
    screenId: String(value.screen_id),
    filmId: String(value.film_id),
    localStart: value.requires_time_review ? "" : value.local_start,
    occurrence: value.occurrence ?? "",
    expectedVersion: value.version,
  };
}
export function validateEditedScreening(value, input, userId, id) {
  const unchanged = value?.unchanged === true;
  if (
    !value ||
    value.id !== id ||
    value.version !== input.expectedVersion + (unchanged ? 0 : 1) ||
    (!unchanged && value.updated_by_user_id !== userId)
  )
    throw Error("UNCONFIRMED_SCREENING_SAVE");
  if (
    invalidScreeningResult(value, input) ||
    (!unchanged && !Number.isFinite(Date.parse(value.updated_at)))
  )
    throw Error("UNCONFIRMED_SCREENING_SAVE");
  return value;
}
const messages = {
  STALE_SCREENING_EDIT:
    "This screening changed. Your input is kept. Reload screening, review its current details and save again.",
  SCREENING_ACTIVE_ALLOCATIONS:
    "Active customer allocations prevent film, screen or time changes. Your input is kept.",
  SCREENING_HISTORY_SCREEN_FIXED:
    "Customer booking history fixes this screening to its original screen.",
  SCREENING_ALREADY_STARTED: "A screening that has started cannot be edited.",
  STALE_SCREENING_FILM:
    "Film details changed. Reload choices, review the runtime and save again.",
  SCREENING_RUNTIME_MISSING:
    "This film needs a valid runtime. Update it in Films before scheduling.",
  SCREENING_EXISTING_RUNTIME_MISSING:
    "An existing screening on this screen has no runtime. Resolve its film runtime before scheduling here.",
  SCREENING_INVENTORY_INCOMPLETE:
    "This screen's seat inventory is incomplete. Contact your administrator.",
  SCREENING_OVERLAP:
    "This time overlaps another screening, including its 30-minute turnaround. Choose another time or screen.",
  SCREENING_START_NOT_FUTURE: "Choose a future start time in Europe/Helsinki.",
  NONEXISTENT_SCREENING_TIME:
    "That Helsinki time does not exist when the clocks move forward. Choose another time.",
  AMBIGUOUS_SCREENING_TIME: "Choose EEST or EET for this time.",
  SCREEN_CITY_MISMATCH: "Choose a screen in the selected city.",
  SCREENING_BUSY:
    "The schedule is busy or changed. Review the list before trying again.",
  STAFF_FORBIDDEN: "Your account cannot create screenings.",
  FILM_NOT_FOUND: "This film is no longer available. Reload the choices.",
  SCREEN_NOT_FOUND: "This screen is no longer available. Reload the choices.",
};
export function screeningCreationError(error) {
  return (
    messages[error.code] ||
    "We couldn't confirm that the screening was saved. Check the screening list before trying again; your input has been kept."
  );
}

export function validateScreeningTimeOptions(value, localStart) {
  if (
    !value ||
    value.localStart !== localStart ||
    !Array.isArray(value.options) ||
    value.options.length > 2 ||
    value.options.some(
      (option) =>
        !Number.isFinite(Date.parse(option.instant)) ||
        typeof option.label !== "string" ||
        !(
          option.occurrence === null ||
          ["first", "second"].includes(option.occurrence)
        ),
    )
  )
    throw Error("Invalid screening time choices");
  return value;
}

// A known scheduling rejection did not commit. Transport/malformed-success
// failures require explicit reconciliation before another submission.
export function screeningSaveUnconfirmed(error) {
  return (
    !messages[error.code] &&
    (!error.status || error.status >= 500 || error.code === "INVALID_RESPONSE")
  );
}
