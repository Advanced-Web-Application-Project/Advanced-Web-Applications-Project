import { mapTmdbMovieToFilm } from "./tmdbFilmMapper.js";
import { downloadTmdbPoster } from "./tmdbPosterDownload.js";

export async function backfillTmdbPosters({
  repository,
  tmdbClient,
  storage,
  ids = null,
  download = downloadTmdbPoster,
}) {
  if (!storage)
    throw Error(
      "MEDIA_STORAGE_DIR must be configured before downloading posters.",
    );
  const results = [];
  for (const candidate of await repository.listPosterCandidates()) {
    const tmdbId = Number(candidate.metadata_api_id.slice(5));
    if (ids && !ids.includes(tmdbId)) continue;
    if (
      (candidate.poster_media_key && !candidate.poster_source_url) ||
      (candidate.staff_managed_text &&
        !candidate.artwork_url &&
        !candidate.poster_source_url)
    ) {
      results.push({ id: candidate.id, status: "skipped-manual" });
      continue;
    }
    try {
      // Move a manually chosen legacy TMDB image into RIO storage without
      // replacing it with the provider's current artwork. Keep manual ownership.
      if (
        candidate.staff_managed_text &&
        !candidate.poster_media_key &&
        /^https:\/\/image\.tmdb\.org\/t\/p\/w500\/[A-Za-z0-9_-]+\.[A-Za-z0-9]+$/.test(
          candidate.artwork_url ?? "",
        )
      ) {
        const source = candidate.artwork_url;
        const key = await storage.storeProviderOriginal(
          await download(source),
          source,
        );
        const saved = await repository.publishPoster(candidate, key, null);
        results.push({
          id: candidate.id,
          status: saved ? "stored-manual" : "stale",
        });
        continue;
      }
      // Fixed official image origin/size; configuration cannot redirect the server to another host.
      const film = mapTmdbMovieToFilm(
        await tmdbClient.fetchMovieDetails(tmdbId),
        tmdbId,
        { secureBaseUrl: "https://image.tmdb.org/t/p/", posterSize: "w500" },
      );
      if (!film.posterUrl) {
        results.push({ id: candidate.id, status: "no-poster" });
        continue;
      }
      if (
        candidate.staff_managed_text &&
        !candidate.poster_media_key &&
        candidate.artwork_url &&
        candidate.artwork_url !== film.posterUrl
      ) {
        results.push({ id: candidate.id, status: "skipped-manual" });
        continue;
      }
      const key = await storage.storeProviderOriginal(
        await download(film.posterUrl),
        film.posterUrl,
      );
      const saved = await repository.publishPoster(
        candidate,
        key,
        film.posterUrl,
      );
      results.push({ id: candidate.id, status: saved ? "stored" : "stale" });
    } catch {
      results.push({ id: candidate.id, status: "failed" });
    }
  }
  return results;
}
