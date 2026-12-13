import { setTimeout as sleep } from "node:timers/promises";
import { importTmdbFilms } from "./filmImportService.js";
import { matchingReleases } from "./tmdbReleaseDiscovery.js";
import { ImportRunInputError } from "./tmdbImportManifest.js";

function safeFailure(error) {
  const allowed = [
    "TMDB_TIMEOUT",
    "TMDB_NETWORK_ERROR",
    "TMDB_AUTH_ERROR",
    "TMDB_NOT_FOUND",
    "TMDB_RATE_LIMITED",
    "TMDB_SERVER_ERROR",
    "TMDB_HTTP_ERROR",
    "TMDB_MALFORMED_RESPONSE",
    "TMDB_POSTER_UNAVAILABLE",
    "INVALID_POSTER",
    "INVALID_RELEASE_DATA",
  ];
  return allowed.includes(error?.code) ? error.code : "IMPORT_BATCH_FAILED";
}

export async function executeTmdbImportRun({
  repository,
  manifest,
  runId,
  batchSize = 10,
  maxBatches = 10,
  tmdbClient,
  posterStorage,
  downloadPoster,
  signal,
  onProgress = () => {},
}) {
  if (
    !manifest === !runId ||
    !Number.isInteger(batchSize) ||
    batchSize < 1 ||
    batchSize > 10 ||
    !Number.isInteger(maxBatches) ||
    maxBatches < 1 ||
    maxBatches > 1000 ||
    !posterStorage
  )
    throw new ImportRunInputError(
      "Use a saved complete preview or run ID, a batch size of 1–10, a limit of 1–1000 batches and managed poster storage.",
    );
  let lastRequest = 0;
  const requestOptions = {
    signal,
    beforeRequest: async () => {
      signal?.throwIfAborted();
      const wait = 250 - (performance.now() - lastRequest);
      if (lastRequest && wait > 0) await sleep(wait, undefined, { signal });
      signal?.throwIfAborted();
      lastRequest = performance.now();
    },
  };
  return repository.withCoordinator(async (session) => {
    signal?.throwIfAborted();
    const id = runId ?? (await session.create(manifest, batchSize));
    const run = await session.getRun(id);
    onProgress({ runId: id });
    await session.mark(id, "running");
    let activeIds = [];
    try {
      for (let batch = 0; batch < maxBatches; batch++) {
        if (signal?.aborted) break;
        activeIds = await session.nextBatch(id, run.batch_size);
        if (!activeIds.length) break;
        await importTmdbFilms({
          rawIds: activeIds,
          tmdbClient,
          posterStorage,
          downloadPoster,
          requestOptions,
          filmImportRepository: session.importRepository(id),
          reviewMovie: async (movie, tmdbId) => {
            if (
              typeof movie.adult !== "boolean" ||
              typeof movie.video !== "boolean"
            )
              throw Error("Invalid movie eligibility");
            if (movie.adult || movie.video) return "ADULT_OR_VIDEO";
            const payload = await tmdbClient.fetchMovieReleaseDates(
              tmdbId,
              requestOptions,
            );
            return matchingReleases(payload, tmdbId, {
              from: run.from,
              through: run.through,
            }).length
              ? null
              : "NO_LONGER_ELIGIBLE";
          },
        });
        activeIds = [];
        onProgress({ runId: id, ...(await session.summary(id)).counts });
      }
      const remaining = await session.nextBatch(id, 1);
      await session.mark(id, remaining.length ? "interrupted" : "complete");
    } catch (error) {
      // If COMMIT succeeded but its response was lost, terminal items are never
      // marked failed. A dead connection leaves durable state for the next resume.
      await session.mark(
        id,
        signal?.aborted ? "interrupted" : "failed",
        signal?.aborted ? null : safeFailure(error),
        signal?.aborted ? [] : activeIds,
      );
    }
    return {
      ...(await session.summary(id)),
      cancelled: Boolean(signal?.aborted),
    };
  });
}
