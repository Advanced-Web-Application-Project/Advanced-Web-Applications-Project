import { setTimeout as sleep } from "node:timers/promises";
import { discoveryLimits, matchingReleases } from "./tmdbReleaseDiscovery.js";
import {
  DiscoveryRunError,
  discoveryRunWindow,
  assertDiscoveryRunFresh,
  validateDiscoveryCandidate,
} from "./tmdbDiscoveryRunContract.js";
import { validateImportPreview } from "./tmdbImportManifest.js";

export async function enumerateDiscoveryDay({
  client,
  date,
  limits,
  requestOptions,
}) {
  const seen = new Map();
  let totalPages,
    totalResults,
    pagesFetched = 0;
  for (let page = 1; ; page++) {
    const data = await client.discoverMovies(
      { from: date, through: date, page },
      requestOptions,
    );
    if (
      data?.page !== page ||
      !Number.isInteger(data.total_pages) ||
      data.total_pages < 0 ||
      !Number.isSafeInteger(data.total_results) ||
      data.total_results < 0 ||
      !Array.isArray(data.results) ||
      data.results.length > 20 ||
      (data.total_results === 0
        ? data.total_pages > 1
        : data.total_pages !== Math.ceil(data.total_results / 20))
    )
      throw new DiscoveryRunError("INVALID_DISCOVERY_PAGE");
    if (data.total_pages > 500)
      throw new DiscoveryRunError("PROVIDER_PAGE_LIMIT");
    if (data.total_pages > limits.maxPages)
      throw new DiscoveryRunError("PAGE_BUDGET");
    if (data.total_results > limits.maxCandidates)
      throw new DiscoveryRunError("CANDIDATE_BUDGET");
    if (totalPages === undefined) {
      totalPages = data.total_pages;
      totalResults = data.total_results;
    } else if (
      totalPages !== data.total_pages ||
      totalResults !== data.total_results
    )
      throw new DiscoveryRunError("PROVIDER_RESULTS_CHANGED");
    pagesFetched++;
    for (const raw of data.results) {
      const row = validateDiscoveryCandidate(raw);
      if (seen.has(row.id))
        throw new DiscoveryRunError("DUPLICATE_PROVIDER_ROWS");
      seen.set(row.id, row);
    }
    if (!data.results.length && totalResults > 0)
      throw new DiscoveryRunError("EMPTY_DISCOVERY_PAGE");
    if (page >= totalPages) break;
  }
  if (seen.size !== totalResults)
    throw new DiscoveryRunError("INCOMPLETE_PROVIDER_TRAVERSAL");
  return {
    totalPages,
    totalResults,
    pagesFetched,
    candidates: [...seen.values()].sort((a, b) => a.id - b.id),
  };
}
function safeCode(error) {
  return error instanceof DiscoveryRunError ||
    /^TMDB_[A-Z_]+$/.test(error?.code ?? "") ||
    error?.code === "INVALID_RELEASE_DATA"
    ? error.code
    : "DISCOVERY_RUN_FAILED";
}

export async function executeDiscoveryRun({
  repository,
  client,
  runId,
  from,
  through,
  limits: requestedLimits,
  maxDays = 60,
  maxChecks = 10000,
  signal: externalSignal,
  now = () => new Date(),
  onProgress = () => {},
}) {
  const limits = discoveryLimits(requestedLimits);
  if (
    !Number.isInteger(maxDays) ||
    maxDays < 1 ||
    maxDays > 60 ||
    !Number.isInteger(maxChecks) ||
    maxChecks < 1 ||
    maxChecks > 10000 ||
    (runId && (from !== undefined || through !== undefined))
  )
    throw new DiscoveryRunError("INVALID_DISCOVERY_RUN_OPTIONS");
  const window = runId
    ? null
    : discoveryRunWindow({ from, through, now: now() });
  const deadline = new AbortController(),
    signal = externalSignal
      ? AbortSignal.any([externalSignal, deadline.signal])
      : deadline.signal;
  const timer = setTimeout(() => deadline.abort(), limits.maxSeconds * 1000);
  let attempts = 0,
    lastRequest = 0;
  try {
    return await repository.withCoordinator(async (session) => {
      signal.throwIfAborted();
      const id = runId ?? (await session.create(window)),
        run = await session.getRun(id);
      assertDiscoveryRunFresh(run.createdAt, now());
      onProgress({ runId: id, phase: "starting" });
      await session.mark(id, "running");
      let activeDate = null;
      const requestOptions = {
        signal,
        beforeRequest: async () => {
          signal.throwIfAborted();
          assertDiscoveryRunFresh(run.createdAt, now());
          if (attempts >= limits.maxRequests)
            throw new DiscoveryRunError("REQUEST_BUDGET");
          const delay = 250 - (performance.now() - lastRequest);
          if (lastRequest && delay > 0)
            await sleep(delay, undefined, { signal });
          signal.throwIfAborted();
          await session.recordAttempt(id);
          attempts++;
          lastRequest = performance.now();
        },
      };
      try {
        let days = 0;
        const attemptedDays = [];
        while (days < maxDays) {
          signal.throwIfAborted();
          activeDate = await session.nextDay(id, attemptedDays);
          if (!activeDate) break;
          attemptedDays.push(activeDate);
          days++;
          try {
            const result = await enumerateDiscoveryDay({
              client,
              date: activeDate,
              limits,
              requestOptions,
            });
            signal.throwIfAborted();
            assertDiscoveryRunFresh(run.createdAt, now());
            await session.publishDay(id, activeDate, result);
          } catch (error) {
            // A bad provider day must not discard other days' progress or silently
            // qualify the run. Try each date at most once in this invocation.
            if (
              ![
                "INVALID_DISCOVERY_PAGE",
                "PROVIDER_PAGE_LIMIT",
                "PAGE_BUDGET",
                "CANDIDATE_BUDGET",
                "PROVIDER_RESULTS_CHANGED",
                "DUPLICATE_PROVIDER_ROWS",
                "EMPTY_DISCOVERY_PAGE",
                "INVALID_CANDIDATE",
                "INCOMPLETE_PROVIDER_TRAVERSAL",
              ].includes(error?.code)
            )
              throw error;
            await session.mark(id, "running", error.code, activeDate);
          }
          activeDate = null;
          onProgress({ runId: id, ...(await session.status(id, now())) });
        }
        if (!(await session.nextDay(id))) {
          for (let checked = 0; checked < maxChecks; checked++) {
            signal.throwIfAborted();
            const candidate = await session.nextCandidate(id);
            if (!candidate) break;
            const tmdbId = Number(candidate.tmdb_id);
            let row = {
                id: tmdbId,
                title: candidate.title,
                adult: candidate.adult,
                video: candidate.video,
              },
              result;
            try {
              if (candidate.conflicted)
                row = validateDiscoveryCandidate(
                  await client.fetchMovieDetails(tmdbId, requestOptions),
                );
              if (row.id !== tmdbId)
                throw new DiscoveryRunError("INVALID_CANDIDATE");
              if (row.adult || row.video)
                result = {
                  status: "excluded",
                  reason: "ADULT_OR_VIDEO",
                  title: row.title,
                };
              else {
                const payload = await client.fetchMovieReleaseDates(
                  tmdbId,
                  requestOptions,
                );
                const releases = matchingReleases(payload, tmdbId, {
                  from: run.from,
                  through: run.through,
                });
                if (releases.length > 2000)
                  throw new DiscoveryRunError("RELEASE_RECORD_BUDGET");
                result = releases.length
                  ? { status: "included", releases, title: row.title }
                  : {
                      status: "excluded",
                      reason: "NO_THEATRICAL_RELEASE_IN_WINDOW",
                      title: row.title,
                    };
              }
            } catch (error) {
              if (error?.code === "TMDB_NOT_FOUND")
                result = { status: "excluded", reason: "UNAVAILABLE" };
              else throw error;
            }
            signal.throwIfAborted();
            assertDiscoveryRunFresh(run.createdAt, now());
            await session.publishCandidate(id, tmdbId, result);
            if ((checked + 1) % 50 === 0)
              onProgress({ runId: id, ...(await session.status(id, now())) });
          }
        }
        const complete =
          !(await session.nextDay(id)) && !(await session.nextCandidate(id));
        const state = await session.status(id, now());
        await session.mark(
          id,
          complete ? "complete" : state.days.failed ? "failed" : "interrupted",
          state.days.failed ? "DAY_DISCOVERY_INCOMPLETE" : null,
        );
      } catch (error) {
        const code = externalSignal?.aborted
          ? "CANCELLED"
          : deadline.signal.aborted
            ? "TIME_BUDGET"
            : safeCode(error);
        const interrupted = [
          "CANCELLED",
          "TIME_BUDGET",
          "REQUEST_BUDGET",
        ].includes(code);
        await session.mark(
          id,
          interrupted ? "interrupted" : "failed",
          code,
          interrupted ? null : activeDate,
        );
      }
      return {
        ...(await session.status(id, now())),
        cancelled: Boolean(externalSignal?.aborted),
        invocationAttempts: attempts,
      };
    });
  } finally {
    clearTimeout(timer);
  }
}

export async function exportDiscoveryPreview(
  repository,
  id,
  { now = new Date() } = {},
) {
  const { summary, days, candidates } = await repository.read(id, {
    snapshot: true,
    now,
  });
  assertDiscoveryRunFresh(summary.createdAt, now);
  if (summary.status !== "complete" || summary.phase !== "complete")
    throw new DiscoveryRunError("INCOMPLETE_DISCOVERY_RUN");
  const films = [],
    excluded = [];
  for (const row of candidates) {
    const checkedAt = row.checked_at?.toISOString(),
      tmdbId = Number(row.tmdb_id);
    if (row.status === "included")
      films.push({
        tmdbId,
        metadataApiId: `tmdb:${tmdbId}`,
        title: row.title,
        releaseDate: row.releases[0]?.date,
        releases: row.releases,
        checkedAt,
      });
    else excluded.push({ tmdbId, reason: row.reason, checkedAt });
  }
  const preview = {
    version: 2,
    mode: "preview",
    kind: "partitioned-discovery",
    queryVersion: 1,
    scope: "worldwide-theatrical",
    language: "en-US",
    window: summary.window,
    createdAt: summary.createdAt,
    completedAt: summary.completedAt,
    generatedAt: now.toISOString(),
    status: "complete",
    complete: true,
    issues: [],
    days,
    candidatesSeen: candidates.length,
    checkedCount: candidates.length,
    unverifiedCount: 0,
    overlapCount:
      days.reduce((n, d) => n + d.candidateIds.length, 0) - candidates.length,
    requestAttempts: summary.requestAttempts,
    films: films.sort(
      (a, b) =>
        a.releaseDate.localeCompare(b.releaseDate) || a.tmdbId - b.tmdbId,
    ),
    excluded,
  };
  validateImportPreview(preview, { now });
  return preview;
}
