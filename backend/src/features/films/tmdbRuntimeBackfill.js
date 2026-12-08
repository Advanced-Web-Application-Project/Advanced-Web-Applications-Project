import { parseTmdbRuntime } from "./tmdbFilmMapper.js";

export async function backfillTmdbRuntimes({
  repository,
  tmdbClient,
  ids = null,
}) {
  const results = [];
  for (const candidate of await repository.listRuntimeCandidates()) {
    const tmdbId = Number(candidate.metadata_api_id.slice(5));
    if (ids && !ids.includes(tmdbId)) continue;
    try {
      const movie = await tmdbClient.fetchMovieDetails(tmdbId);
      if (movie?.id !== tmdbId) throw Error("Unexpected movie identity");
      const minutes = parseTmdbRuntime(movie.runtime);
      const status =
        minutes === null
          ? "unknown"
          : await repository.publishRuntime(candidate, minutes);
      results.push({ id: candidate.id, status, runtimeMinutes: minutes });
    } catch {
      results.push({ id: candidate.id, status: "failed" });
    }
  }
  return results;
}
