import { createHash } from "node:crypto";

export const filmIdentity = (film) =>
  createHash("sha256")
    .update(
      JSON.stringify([film.metadata_api_id, film.title, film.runtime_minutes]),
    )
    .digest("hex");
const titleKey = (title) =>
  title.normalize("NFKC").trim().toLocaleLowerCase("en").replace(/\s+/g, " ");
export function chooseTrailers(payload) {
  if (!Array.isArray(payload?.results)) throw Error("Invalid movie videos");
  const seen = new Set();
  return payload.results
    .filter(
      (video) =>
        video.site === "YouTube" &&
        video.type === "Trailer" &&
        video.official === true &&
        /^[A-Za-z0-9_-]{11}$/.test(video.key) &&
        typeof video.name === "string",
    )
    .sort(
      (a, b) =>
        Number(b.iso_639_1 === "en") - Number(a.iso_639_1 === "en") ||
        String(b.published_at ?? "").localeCompare(
          String(a.published_at ?? ""),
        ) ||
        a.key.localeCompare(b.key),
    )
    .filter((video) => {
      if (seen.has(video.key)) return false;
      seen.add(video.key);
      return true;
    })
    .slice(0, 3)
    .map((video) => ({
      provider: "youtube",
      key: video.key,
      name: video.name.slice(0, 200),
    }));
}
export async function lookupTrailers(client, film) {
  const known = /^tmdb:([1-9]\d*)$/.exec(film.metadata_api_id ?? "");
  let id = known ? Number(known[1]) : null;
  if (!id) {
    const search = await client.searchMovies(film.title);
    // Never choose between remakes or silently trust a truncated search result.
    if (!Array.isArray(search?.results) || search.total_pages > 1) return [];
    const exact = search.results.filter(
      (row) =>
        row.adult !== true &&
        [row.title, row.original_title].some(
          (t) => typeof t === "string" && titleKey(t) === titleKey(film.title),
        ),
    );
    if (
      exact.length !== 1 ||
      !Number.isSafeInteger(exact[0].id) ||
      exact[0].id < 1
    )
      return [];
    const details = await client.fetchMovieDetails(exact[0].id);
    if (
      details.id !== exact[0].id ||
      !Number.isInteger(details.runtime) ||
      !Number.isInteger(film.runtime_minutes) ||
      Math.abs(details.runtime - film.runtime_minutes) > 2
    )
      return [];
    id = details.id;
  }
  return chooseTrailers(await client.fetchMovieVideos(id));
}

// At most two provider jobs at a time; the database lease coordinates replicas.
export function createTrailerWorker(repository, client) {
  const pending = new Map(),
    active = new Set();
  let closed = false;
  function pump() {
    while (!closed && client && active.size < 2 && pending.size) {
      const [id, film] = pending.entries().next().value;
      pending.delete(id);
      const task = (async () => {
        const lease = await repository.claim(film);
        if (!lease) return;
        try {
          await repository.complete(
            film,
            lease,
            await lookupTrailers(client, film),
            false,
          );
        } catch {
          await repository.complete(film, lease, [], true);
        }
      })()
        .catch(() => {})
        .finally(() => {
          active.delete(task);
          pump();
        });
      active.add(task);
    }
  }
  return {
    enqueue(films) {
      if (closed || !client) return;
      pending.clear();
      for (const film of films.slice(0, 5)) pending.set(film.id, film);
      pump();
    },
    async close() {
      closed = true;
      pending.clear();
      await Promise.all(active);
    },
  };
}
