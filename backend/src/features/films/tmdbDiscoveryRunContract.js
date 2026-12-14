import {
  discoveryWindow,
  DiscoveryInputError,
} from "./tmdbReleaseDiscovery.js";

export const DISCOVERY_RUN_MAX_AGE_MS = 24 * 60 * 60 * 1000;
export const DISCOVERY_RUN_MAX_BYTES = 16 * 1024 * 1024;
export const DISCOVERY_RUN_MAX_CANDIDATES = 10000;
export class DiscoveryRunError extends DiscoveryInputError {
  constructor(code) {
    super(code);
    this.code = code;
  }
}
const fail = (code = "INVALID_PARTITIONED_PREVIEW") => {
  throw new DiscoveryRunError(code);
};
export function discoveryRunWindow(options = {}) {
  const window = discoveryWindow(options);
  if ((Date.parse(window.through) - Date.parse(window.from)) / 86400000 >= 60)
    fail("WINDOW_EXCEEDS_SIXTY_DATES");
  return window;
}
export function windowDates(window) {
  const dates = [];
  for (
    let day = Date.parse(window.from);
    day <= Date.parse(window.through);
    day += 86400000
  )
    dates.push(new Date(day).toISOString().slice(0, 10));
  return dates;
}
function timestamp(value) {
  if (
    typeof value !== "string" ||
    !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(value) ||
    !Number.isFinite(Date.parse(value)) ||
    new Date(value).toISOString() !== value
  )
    fail();
  return Date.parse(value);
}
export function assertDiscoveryRunFresh(createdAt, now = new Date()) {
  const created = timestamp(createdAt);
  if (created > now.getTime() + 300000) fail("FUTURE_DISCOVERY_RUN");
  if (now.getTime() - created >= DISCOVERY_RUN_MAX_AGE_MS)
    fail("STALE_DISCOVERY_RUN");
}
export function validateDiscoveryCandidate(row) {
  if (
    !row ||
    !Number.isSafeInteger(row.id) ||
    row.id < 1 ||
    typeof row.title !== "string" ||
    !row.title.trim() ||
    [...row.title.trim()].length > 255 ||
    row.title.includes("\0") ||
    typeof row.adult !== "boolean" ||
    typeof row.video !== "boolean"
  )
    fail("INVALID_CANDIDATE");
  return {
    id: row.id,
    title: row.title.trim(),
    adult: row.adult,
    video: row.video,
  };
}

// This validates partition coverage/provenance, not a fictional single provider
// query. Film/release/exclusion validation is shared with the existing importer.
export function validatePartitionedPreview(value, { now = new Date() } = {}) {
  if (
    !value ||
    value.version !== 2 ||
    value.mode !== "preview" ||
    value.kind !== "partitioned-discovery" ||
    value.queryVersion !== 1 ||
    value.scope !== "worldwide-theatrical" ||
    value.language !== "en-US" ||
    value.status !== "complete" ||
    value.complete !== true ||
    !Array.isArray(value.issues) ||
    value.issues.length ||
    value.window?.timeZone !== "Europe/Helsinki" ||
    value.window?.inclusive !== true ||
    typeof value.window.from !== "string" ||
    typeof value.window.through !== "string"
  )
    fail();
  const window = discoveryRunWindow(value.window),
    dates = windowDates(window);
  assertDiscoveryRunFresh(value.createdAt, now);
  const created = timestamp(value.createdAt),
    completed = timestamp(value.completedAt),
    generated = timestamp(value.generatedAt);
  if (
    completed < created ||
    generated < completed ||
    generated > now.getTime() + 300000
  )
    fail();
  if (!Array.isArray(value.days) || value.days.length !== dates.length) fail();
  const union = new Set();
  let occurrences = 0;
  value.days.forEach((day, index) => {
    if (
      day?.date !== dates[index] ||
      day.status !== "complete" ||
      !Number.isInteger(day.providerTotalResults) ||
      day.providerTotalResults < 0 ||
      day.providerTotalResults > 10000 ||
      !Number.isInteger(day.providerTotalPages) ||
      day.providerTotalPages < 0 ||
      day.providerTotalPages > 500 ||
      (day.providerTotalResults === 0
        ? day.providerTotalPages > 1
        : day.providerTotalPages !==
          Math.ceil(day.providerTotalResults / 20)) ||
      day.pagesFetched !== Math.max(1, day.providerTotalPages) ||
      !Array.isArray(day.candidateIds) ||
      day.candidateIds.length !== day.providerTotalResults
    )
      fail();
    const checked = timestamp(day.checkedAt);
    if (checked < created || checked > completed) fail();
    const seen = new Set();
    for (const id of day.candidateIds) {
      if (!Number.isSafeInteger(id) || id < 1 || seen.has(id)) fail();
      seen.add(id);
      union.add(id);
      occurrences++;
    }
  });
  if (
    union.size > 10000 ||
    value.candidatesSeen !== union.size ||
    value.checkedCount !== union.size ||
    value.unverifiedCount !== 0 ||
    value.overlapCount !== occurrences - union.size ||
    !Array.isArray(value.films) ||
    !Array.isArray(value.excluded) ||
    value.films.length + value.excluded.length !== union.size ||
    !Number.isSafeInteger(value.requestAttempts) ||
    value.requestAttempts < value.days.reduce((n, d) => n + d.pagesFetched, 0)
  )
    fail();
  const outcomes = [...value.films, ...value.excluded];
  for (const item of outcomes) {
    if (!union.delete(item?.tmdbId)) fail();
    const checked = timestamp(item.checkedAt);
    if (checked < created || checked > completed) fail();
  }
  if (
    union.size ||
    Buffer.byteLength(JSON.stringify(value)) > DISCOVERY_RUN_MAX_BYTES
  )
    fail();
  return window;
}
