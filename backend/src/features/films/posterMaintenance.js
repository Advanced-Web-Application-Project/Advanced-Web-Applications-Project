import { constants } from "node:fs";
import { lstat, open, readdir, unlink } from "node:fs/promises";
import { join, isAbsolute } from "node:path";
import { createHash } from "node:crypto";
import {
  POSTER_KEY,
  POSTER_MAX_BYTES,
  POSTER_CACHE_MAX_AGE_MS,
} from "./posterStorage.js";
import {
  validateTmdbPosterSource,
  downloadTmdbPoster,
} from "./tmdbPosterDownload.js";
const DAY = 86400000;
export const POSTER_REFRESH_AFTER_MS = 150 * DAY;
function artworkKey(value) {
  try {
    const url = new URL(value, "http://rio.invalid");
    const key = decodeURIComponent(
      url.pathname.slice("/api/media/posters/".length),
    );
    return url.pathname.startsWith("/api/media/posters/") &&
      POSTER_KEY.test(key)
      ? key
      : null;
  } catch {
    return null;
  }
}
function uses(film, key) {
  return film.poster_media_key === key || artworkKey(film.artwork_url) === key;
}
function artworkReplacement(value, oldKey, newKey) {
  if (artworkKey(value) !== oldKey) return value;
  const url = new URL(value, "http://rio.invalid");
  url.pathname = "/api/media/posters/" + newKey;
  return value.startsWith("/")
    ? url.pathname + url.search + url.hash
    : url.href;
}
const stamp = (stat) => [stat.dev, stat.ino, stat.size, stat.mtimeMs].join(":");
async function regular(path, maxBytes) {
  const file = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW);
  try {
    const stat = await file.stat();
    if (!stat.isFile() || stat.size > maxBytes)
      throw Error("Unsafe media file");
    return { bytes: await file.readFile(), stamp: stamp(stat) };
  } finally {
    await file.close();
  }
}
async function inspect(directory, films, now, selectedKeys) {
  if (!isAbsolute(directory))
    throw Error("An absolute media directory is required");
  const base = await lstat(directory);
  if (!base.isDirectory() || base.isSymbolicLink())
    throw Error("Unsafe media directory");
  const folder = join(directory, "posters");
  let names = [];
  try {
    const stat = await lstat(folder);
    if (!stat.isDirectory() || stat.isSymbolicLink())
      throw Error("Unsafe poster directory");
    names = await readdir(folder);
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
  }
  if (names.length > 20000)
    throw Error("Media inventory exceeds the bounded maintenance batch");
  const keys = new Set(
    names
      .map((name) => (name.endsWith(".json") ? name.slice(0, -5) : name))
      .filter((name) => POSTER_KEY.test(name)),
  );
  for (const film of films) {
    if (POSTER_KEY.test(film.poster_media_key ?? ""))
      keys.add(film.poster_media_key);
    const key = artworkKey(film.artwork_url);
    if (key) keys.add(key);
  }
  for (const key of selectedKeys ?? []) keys.add(key);
  const entries = [];
  for (const key of [...keys].sort()) {
    if (selectedKeys && !selectedKeys.includes(key)) continue;
    const entry = {
      key,
      references: films.filter((f) => uses(f, key)),
      state: key.startsWith("tmdb-") ? "invalid" : "manual",
      ageDays: null,
    };
    if (!key.startsWith("tmdb-")) {
      try {
        const stat = await lstat(join(folder, key));
        if (!stat.isFile() || stat.isSymbolicLink()) entry.state = "invalid";
      } catch (error) {
        entry.state = error.code === "ENOENT" ? "manual-missing" : "invalid";
      }
      entries.push(entry);
      continue;
    }
    try {
      const sidecar = await regular(join(folder, key + ".json"), 4096);
      const metadata = JSON.parse(sidecar.bytes);
      if (typeof metadata.fetchedAt !== "string")
        throw Error("Missing fetch time");
      const age = now - Date.parse(metadata.fetchedAt);
      if (!Number.isFinite(age) || age < 0) throw Error("Invalid fetch time");
      entry.source = validateTmdbPosterSource(metadata.sourceUrl);
      const sources = metadata.sourceUrls ?? [metadata.sourceUrl];
      if (
        !Array.isArray(sources) ||
        !sources.length ||
        sources.length > 16 ||
        sources.some((source) => validateTmdbPosterSource(source) !== source) ||
        !sources.includes(entry.source)
      )
        throw Error("Invalid source provenance");
      entry.ambiguous =
        metadata.provenanceIncomplete === true ||
        new Set(sources).size !== 1 ||
        entry.references.some(
          (film) =>
            film.poster_source_url && film.poster_source_url !== entry.source,
        );

      entry.metadataStamp = sidecar.stamp;
      entry.ageDays = Math.floor(age / DAY);
      try {
        const image = await regular(join(folder, key), POSTER_MAX_BYTES);
        if (
          createHash("sha256").update(image.bytes).digest("hex") !==
          key.slice(5, key.lastIndexOf("."))
        )
          throw Error("Invalid media hash");
        entry.imageStamp = image.stamp;
        entry.state =
          age >= POSTER_CACHE_MAX_AGE_MS
            ? "expired"
            : age >= POSTER_REFRESH_AFTER_MS
              ? "due"
              : "fresh";
      } catch (error) {
        if (error.code !== "ENOENT") throw error;
        entry.state = "missing";
      }
    } catch {
      entry.state = "invalid";
    }
    if (entry.ambiguous && entry.state !== "invalid") entry.state = "ambiguous";
    entries.push(entry);
  }
  return entries;
}
const eligibleRefresh = (e) =>
  e.references.length > 0 &&
  e.references.every((film) => film.poster_media_key === e.key) &&
  ["due", "expired", "missing"].includes(e.state);
const eligiblePurge = (e) =>
  e.references.length === 0 &&
  (e.state === "expired" || (e.state === "ambiguous" && e.ageDays >= 180));
const publicEntry = (e) => ({
  key: e.key,
  state: e.state,
  ageDays: e.ageDays,
  filmIds: e.references.map((f) => f.id),
  refreshEligible: eligibleRefresh(e),
  purgeEligible: eligiblePurge(e),
});
const signature = (e) =>
  JSON.stringify([
    e.state,
    e.imageStamp,
    e.metadataStamp,
    e.source,
    e.references,
  ]);
export async function maintainPosters({
  repository,
  storage,
  directory,
  action = "inventory",
  apply = false,
  keys = null,
  now = Date.now(),
  download = downloadTmdbPoster,
}) {
  if (
    !["inventory", "refresh", "purge"].includes(action) ||
    typeof apply !== "boolean" ||
    (action === "inventory" && apply) ||
    !storage ||
    !Number.isFinite(now)
  )
    throw Error("Invalid maintenance action");
  if (
    keys &&
    (!Array.isArray(keys) ||
      !keys.length ||
      keys.length > 100 ||
      keys.some((k) => !POSTER_KEY.test(k)))
  )
    throw Error("Invalid maintenance keys");
  const inventory = () =>
    repository
      .listFilms()
      .then((films) => inspect(directory, films, now, keys));
  const original = await inventory();
  const report = {
    action,
    apply,
    entries: original.map(publicEntry),
    results: [],
  };
  if (action === "inventory") return report;
  if (!apply) {
    report.results = original.map((e) => ({
      key: e.key,
      status: (action === "refresh" ? eligibleRefresh(e) : eligiblePurge(e))
        ? "would-" + action
        : "kept",
    }));
    return report;
  }
  if (action === "purge") {
    report.results = await repository.withMaintenance(async (client) => {
      const current = await inspect(
        directory,
        await repository.listFilms(client),
        now,
        keys,
      );
      const results = [];
      for (const entry of current) {
        if (!eligiblePurge(entry)) {
          results.push({ key: entry.key, status: "kept" });
          continue;
        }
        try {
          const image = await lstat(join(directory, "posters", entry.key)),
            meta = await lstat(join(directory, "posters", entry.key + ".json"));
          if (
            !image.isFile() ||
            !meta.isFile() ||
            stamp(image) !== entry.imageStamp ||
            stamp(meta) !== entry.metadataStamp
          )
            throw Error("Changed media file");
          await unlink(join(directory, "posters", entry.key));
          await unlink(join(directory, "posters", entry.key + ".json"));
          results.push({ key: entry.key, status: "purged" });
        } catch {
          results.push({ key: entry.key, status: "failed" });
        }
      }
      return results;
    });
    return report;
  }
  for (const entry of original) {
    if (!eligibleRefresh(entry)) {
      report.results.push({
        key: entry.key,
        status:
          entry.key.startsWith("tmdb-") &&
          entry.references.length &&
          (["invalid", "ambiguous"].includes(entry.state) ||
            !entry.references.every(
              (film) => film.poster_media_key === entry.key,
            ))
            ? "blocked"
            : "kept",
      });
      continue;
    }
    try {
      // A real bounded download of the exact selected URL must precede renewing age.
      // In particular manual provider choices never use TMDB's current movie poster.
      const bytes = await download(entry.source);
      const result = await repository.withMaintenance(async (client) => {
        const current = (
          await inspect(directory, await repository.listFilms(client), now, [
            entry.key,
          ])
        )[0];
        if (!current || signature(current) !== signature(entry))
          return { key: entry.key, status: "stale" };
        const newKey = await storage.storeProviderOriginal(bytes, entry.source);
        if (newKey !== entry.key)
          for (const film of current.references)
            await repository.replaceReference(
              client,
              film,
              entry.key,
              newKey,
              artworkReplacement(film.artwork_url, entry.key, newKey),
            );
        return {
          key: entry.key,
          status: "refreshed",
          newKey,
          filmIds: current.references.map((f) => f.id),
        };
      });
      report.results.push(result);
    } catch {
      report.results.push({ key: entry.key, status: "failed" });
    }
  }
  return report;
}
