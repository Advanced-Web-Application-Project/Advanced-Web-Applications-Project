import { setTimeout as sleep } from "node:timers/promises";

export const DISCOVERY_DEFAULTS = Object.freeze({
  maxPages: 50,
  maxCandidates: 500,
  maxRequests: 600,
  maxSeconds: 120,
});
const ceilings = {
  maxPages: 500,
  maxCandidates: 10000,
  maxRequests: 11000,
  maxSeconds: 1800,
};
export class DiscoveryInputError extends Error {}
class DiscoveryStop extends Error {
  constructor(code) {
    super(code);
    this.code = code;
  }
}
const datePattern = /^\d{4}-\d{2}-\d{2}$/;
function validDate(value) {
  if (typeof value !== "string" || !datePattern.test(value)) return false;
  const parsed = new Date(value + "T00:00:00.000Z");
  return (
    Number.isFinite(parsed.getTime()) &&
    parsed.toISOString().slice(0, 10) === value
  );
}
const shiftDate = (date, offset) =>
  new Date(Date.parse(date + "T00:00:00.000Z") + offset * 86400000)
    .toISOString()
    .slice(0, 10);

export function discoveryWindow({ from, through, now = new Date() } = {}) {
  if ((from === undefined) !== (through === undefined)) {
    throw new DiscoveryInputError("Provide --from and --through together.");
  }
  if (from === undefined) {
    const parts = new Intl.DateTimeFormat("en-CA", {
      timeZone: "Europe/Helsinki",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    }).formatToParts(now);
    const part = (type) => parts.find((p) => p.type === type).value;
    const today = `${part("year")}-${part("month")}-${part("day")}`;
    from = shiftDate(today, -29);
    through = shiftDate(today, 30);
  }
  if (!validDate(from) || !validDate(through) || from > through) {
    throw new DiscoveryInputError(
      "Use valid inclusive YYYY-MM-DD dates in chronological order.",
    );
  }
  if ((Date.parse(through) - Date.parse(from)) / 86400000 >= 366) {
    throw new DiscoveryInputError(
      "A preview window may contain at most 366 dates.",
    );
  }
  return { from, through, timeZone: "Europe/Helsinki", inclusive: true };
}

export function discoveryLimits(options = {}) {
  const limits = {};
  for (const [key, fallback] of Object.entries(DISCOVERY_DEFAULTS)) {
    const value = options[key] ?? fallback;
    if (!Number.isSafeInteger(value) || value < 1 || value > ceilings[key]) {
      throw new DiscoveryInputError(
        `${key} must be an integer from 1 to ${ceilings[key]}.`,
      );
    }
    limits[key] = value;
  }
  return limits;
}

export function matchingReleases(payload, tmdbId, window) {
  if (payload?.id !== tmdbId || !Array.isArray(payload.results)) {
    throw new DiscoveryStop("INVALID_RELEASE_DATA");
  }
  const matches = new Map();
  for (const territory of payload.results) {
    if (
      !territory ||
      !/^[A-Z]{2}$/.test(territory.iso_3166_1) ||
      !Array.isArray(territory.release_dates)
    ) {
      throw new DiscoveryStop("INVALID_RELEASE_DATA");
    }
    for (const release of territory.release_dates) {
      if (
        !release ||
        !Number.isInteger(release.type) ||
        release.type < 1 ||
        release.type > 6
      ) {
        throw new DiscoveryStop("INVALID_RELEASE_DATA");
      }
      if (![2, 3].includes(release.type)) continue;
      const stamp = release.release_date;
      if (
        typeof stamp !== "string" ||
        !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/.test(
          stamp,
        ) ||
        !validDate(stamp.slice(0, 10)) ||
        Number(stamp.slice(11, 13)) > 23 ||
        Number(stamp.slice(14, 16)) > 59 ||
        Number(stamp.slice(17, 19)) > 59 ||
        !Number.isFinite(Date.parse(stamp))
      ) {
        throw new DiscoveryStop("INVALID_RELEASE_DATA");
      }
      // TMDB territory dates are calendar labels, not Helsinki showtime instants.
      const date = stamp.slice(0, 10);
      if (date < window.from || date > window.through) continue;
      const item = { country: territory.iso_3166_1, date, type: release.type };
      matches.set(`${date}:${item.country}:${item.type}`, item);
    }
  }
  return [...matches.entries()]
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([, item]) => item);
}

// This service has no repository, file storage, database or import dependency.
export async function discoverTheatricalReleases({
  client,
  from,
  through,
  now = new Date(),
  signal: externalSignal,
  limits: requestedLimits,
}) {
  const window = discoveryWindow({ from, through, now });
  const limits = discoveryLimits(requestedLimits);
  const deadline = new AbortController();
  const signal = externalSignal
    ? AbortSignal.any([externalSignal, deadline.signal])
    : deadline.signal;
  const timer = setTimeout(
    () => deadline.abort(new DiscoveryStop("TIME_BUDGET")),
    limits.maxSeconds * 1000,
  );
  const result = {
    version: 1,
    mode: "preview",
    scope: "worldwide-theatrical",
    language: "en-US",
    generatedAt: now.toISOString(),
    window,
    limits,
    status: "complete",
    complete: true,
    pagesFetched: 0,
    providerTotalPages: null,
    providerTotalResults: null,
    requests: 0,
    candidatesSeen: 0,
    checkedCount: 0,
    unverifiedCount: 0,
    duplicateCount: 0,
    films: [],
    excluded: [],
    issues: [],
  };
  const seen = new Map();
  const pageSignatures = new Set();
  let lastRequest = 0;
  const beforeRequest = async () => {
    signal.throwIfAborted();
    if (result.requests >= limits.maxRequests)
      throw new DiscoveryStop("REQUEST_BUDGET");
    // At most four HTTP starts per second, including retries, with one active call.
    const wait = Math.max(0, 250 - (performance.now() - lastRequest));
    if (result.requests && wait) await sleep(wait, undefined, { signal });
    signal.throwIfAborted();
    lastRequest = performance.now();
    result.requests++;
  };
  const options = { signal, beforeRequest };
  const issue = (code, context = {}) => {
    result.complete = false;
    result.issues.push({ code, ...context });
  };
  function failureCode(error) {
    if (deadline.signal.aborted) return "TIME_BUDGET";
    if (externalSignal?.aborted) return "CANCELLED";
    if (error instanceof DiscoveryStop) return error.code;
    return /^TMDB_[A-Z_]+$/.test(error?.code ?? "")
      ? error.code
      : "TMDB_DISCOVERY_FAILED";
  }
  try {
    let advertised;
    for (let page = 1; ; page++) {
      signal.throwIfAborted();
      if (page > limits.maxPages) {
        issue("PAGE_BUDGET");
        break;
      }
      const payload = await client.discoverMovies({ ...window, page }, options);
      if (
        payload?.page !== page ||
        !Number.isSafeInteger(payload.total_pages) ||
        payload.total_pages < 0 ||
        !Number.isSafeInteger(payload.total_results) ||
        payload.total_results < 0 ||
        !Array.isArray(payload.results) ||
        payload.results.length > 20 ||
        payload.total_results < payload.results.length ||
        (payload.total_pages === 0 && payload.total_results !== 0)
      ) {
        throw new DiscoveryStop("INVALID_DISCOVERY_PAGE");
      }
      result.pagesFetched++;
      if (!advertised) {
        advertised = [payload.total_pages, payload.total_results];
        [result.providerTotalPages, result.providerTotalResults] = advertised;
      } else if (
        advertised[0] !== payload.total_pages ||
        advertised[1] !== payload.total_results
      ) {
        issue("PROVIDER_RESULTS_CHANGED", { page });
      }
      if (!payload.results.length && payload.total_results > 0) {
        issue("EMPTY_DISCOVERY_PAGE", { page });
        break;
      }
      const signature = JSON.stringify(payload.results.map((row) => row?.id));
      if (payload.results.length && pageSignatures.has(signature)) {
        issue("REPEATED_DISCOVERY_PAGE", { page });
        break;
      }
      pageSignatures.add(signature);
      for (const row of payload.results) {
        if (
          !row ||
          !Number.isSafeInteger(row.id) ||
          row.id < 1 ||
          typeof row.title !== "string" ||
          !row.title.trim() ||
          Array.from(row.title.trim()).length > 255 ||
          typeof row.adult !== "boolean" ||
          typeof row.video !== "boolean"
        ) {
          issue("INVALID_CANDIDATE", { page });
          continue;
        }
        if (seen.has(row.id)) {
          result.duplicateCount++;
          continue;
        }
        if (seen.size >= limits.maxCandidates) {
          issue("CANDIDATE_BUDGET");
          break;
        }
        seen.set(row.id, {
          id: row.id,
          title: row.title.trim(),
          adult: row.adult,
          video: row.video,
        });
      }
      if (result.issues.some((i) => i.code === "CANDIDATE_BUDGET")) break;
      if (page >= payload.total_pages) break;
      if (page >= 500) {
        issue("PROVIDER_PAGE_LIMIT");
        break;
      }
    }
    result.candidatesSeen = seen.size;
    if (result.duplicateCount) issue("DUPLICATE_PROVIDER_ROWS");
    if (
      result.pagesFetched < result.providerTotalPages ||
      seen.size !== result.providerTotalResults
    ) {
      issue("INCOMPLETE_PROVIDER_TRAVERSAL");
    }
    for (const row of seen.values()) {
      signal.throwIfAborted();
      if (row.adult || row.video) {
        result.excluded.push({ tmdbId: row.id, reason: "ADULT_OR_VIDEO" });
        result.checkedCount++;
        continue;
      }
      try {
        const payload = await client.fetchMovieReleaseDates(row.id, options);
        const matches = matchingReleases(payload, row.id, window);
        result.checkedCount++;
        if (!matches.length) {
          result.excluded.push({
            tmdbId: row.id,
            reason: "NO_THEATRICAL_RELEASE_IN_WINDOW",
          });
          continue;
        }
        result.films.push({
          tmdbId: row.id,
          metadataApiId: `tmdb:${row.id}`,
          title: row.title,
          releaseDate: matches[0].date,
          releases: matches,
        });
      } catch (error) {
        if (error?.code === "TMDB_NOT_FOUND") {
          result.checkedCount++;
          result.excluded.push({ tmdbId: row.id, reason: "UNAVAILABLE" });
          continue;
        }
        const code = failureCode(error);
        if (code === "INVALID_RELEASE_DATA") {
          issue(code, { tmdbId: row.id });
          continue;
        }
        throw error;
      }
    }
  } catch (error) {
    issue(failureCode(error));
  } finally {
    clearTimeout(timer);
  }
  result.candidatesSeen = seen.size;
  result.unverifiedCount = seen.size - result.checkedCount;
  result.films.sort((a, b) =>
    a.releaseDate < b.releaseDate
      ? -1
      : a.releaseDate > b.releaseDate
        ? 1
        : a.tmdbId - b.tmdbId,
  );
  result.status = result.issues.some((i) => i.code === "CANCELLED")
    ? "cancelled"
    : result.complete
      ? "complete"
      : result.pagesFetched
        ? "partial"
        : "failed";
  return result;
}
