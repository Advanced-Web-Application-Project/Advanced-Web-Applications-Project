import { importTmdbFilms } from "../src/features/films/filmImportService.js";
import test from "node:test";
import assert from "node:assert/strict";
import { downloadTmdbPoster } from "../src/features/films/tmdbPosterDownload.js";
import { backfillTmdbPosters } from "../src/features/films/tmdbPosterBackfill.js";
import { createPosterStorage } from "../src/features/films/posterStorage.js";
import { mkdtemp, readFile, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import sharp from "sharp";

test("TMDB image fetch never sends credentials, follows redirects or accepts arbitrary hosts", async () => {
  let options;
  const bytes = await downloadTmdbPoster(
    "https://image.tmdb.org/t/p/w500/a.jpg",
    {
      fetchImpl: async (_url, input) => {
        options = input;
        return new Response("fixture");
      },
    },
  );
  assert.equal(bytes.toString(), "fixture");
  assert.equal(options.redirect, "error");
  assert.equal(options.headers.Authorization, undefined);
  for (const source of [
    "http://127.0.0.1/a",
    "https://evil.invalid/t/p/w500/a.jpg",
    "https://image.tmdb.org/t/p/w500/a.jpg?token=private",
  ])
    await assert.rejects(
      () => downloadTmdbPoster(source),
      (e) => e.code === "INVALID_POSTER_SOURCE",
    );
  await assert.rejects(
    () =>
      downloadTmdbPoster("https://image.tmdb.org/t/p/w500/a.jpg", {
        fetchImpl: async () =>
          new Response("x", {
            status: 302,
            headers: { Location: "https://evil.invalid" },
          }),
      }),
    (e) => e.code === "TMDB_POSTER_UNAVAILABLE",
  );
  await assert.rejects(
    () =>
      downloadTmdbPoster("https://image.tmdb.org/t/p/w500/a.jpg", {
        fetchImpl: async () =>
          new Response(new Uint8Array(5 * 1024 * 1024 + 1)),
      }),
    (e) => e.code === "TMDB_POSTER_UNAVAILABLE",
  );
});

test("TMDB cache preserves original bytes and records fetch age separately from manual images", async (t) => {
  const dir = await mkdtemp(join(tmpdir(), "rio-tmdb-poster-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const bytes = await sharp({
    create: { width: 20, height: 30, channels: 3, background: "gold" },
  })
    .png()
    .toBuffer();
  const storage = createPosterStorage(dir),
    source = "https://image.tmdb.org/t/p/w500/a.png";
  const key = await storage.storeProviderOriginal(bytes, source);
  assert.match(key, /^tmdb-[a-f0-9]{64}\.png$/);
  assert.deepEqual(await storage.read(key), bytes);
  const meta = JSON.parse(
    await readFile(join(dir, "posters", key + ".json"), "utf8"),
  );
  assert.equal(meta.sourceUrl, source);
  assert.ok(Date.parse(meta.fetchedAt));
  await writeFile(
    join(dir, "posters", key + ".json"),
    JSON.stringify({ ...meta, fetchedAt: "2020-01-01T00:00:00Z" }),
  );
  await assert.rejects(
    () => storage.read(key),
    (e) => e.code === "POSTER_REFRESH_REQUIRED",
  );
  const refreshed = await storage.storeProviderOriginal(bytes, source);
  assert.equal(refreshed, key);
  assert.deepEqual(await storage.read(key), bytes);
});

test("backfill skips manual posters, keeps failed records and detects concurrent edits", async () => {
  const candidates = [
    {
      id: 1,
      metadata_api_id: "tmdb:550",
      version: 2,
      artwork_url: "https://image.tmdb.org/t/p/w500/a.jpg",
    },
    {
      id: 2,
      metadata_api_id: "tmdb:551",
      version: 2,
      poster_media_key: "manual.jpg",
      poster_source_url: null,
    },
    {
      id: 3,
      metadata_api_id: "tmdb:552",
      version: 2,
      artwork_url: "https://image.tmdb.org/t/p/w500/a.jpg",
    },
  ];
  let published = 0;
  const results = await backfillTmdbPosters({
    repository: {
      listPosterCandidates: async () => candidates,
      publishPoster: async () => {
        published++;
        return false;
      },
    },
    tmdbClient: {
      fetchMovieDetails: async (id) => ({
        id,
        title: "Fixture",
        poster_path: "/a.jpg",
      }),
    },
    storage: { storeProviderOriginal: async () => "tmdb-key.jpg" },
    download: async () => {
      if (published) throw Error("offline");
      return Buffer.from("fixture");
    },
  });
  assert.deepEqual(
    results.map((r) => r.status),
    ["stale", "skipped-manual", "failed"],
  );
  assert.equal(published, 1);
});

test("a failed poster download prevents the entire metadata import from publishing", async () => {
  let writes = 0,
    downloads = 0;
  const input = {
    rawIds: "550,551",
    tmdbClient: {
      fetchConfiguration: async () => ({
        images: {
          secure_base_url: "https://image.tmdb.org/t/p/",
          poster_sizes: ["w500"],
        },
      }),
      fetchMovieDetails: async (id) => ({
        id,
        title: "Fixture",
        poster_path: "/a.jpg",
      }),
    },
    filmImportRepository: {
      upsertBatchInTransaction: async () => {
        writes++;
        return [];
      },
    },
    posterStorage: { storeProviderOriginal: async () => "tmdb-key.jpg" },
    downloadPoster: async () => {
      if (++downloads === 2) throw Error("offline");
      return Buffer.from("fixture");
    },
  };
  await assert.rejects(() => importTmdbFilms(input));
  assert.equal(writes, 0);
  const result = await importTmdbFilms({
    ...input,
    rawIds: "550",
    downloadPoster: async () => Buffer.from("fixture"),
    filmImportRepository: {
      upsertBatchInTransaction: async (films, { preparePosters }) => {
        await preparePosters();
        assert.equal(films[0].posterUrl, "/api/media/posters/tmdb-key.jpg");
        assert.equal(
          films[0].posterSourceUrl,
          "https://image.tmdb.org/t/p/w500/a.jpg",
        );
        return [{ ...films[0], localId: 1, action: "inserted" }];
      },
    },
  });
  assert.equal(result.insertedCount, 1);
});

test("backfill updates an unmanaged legacy provider URL when TMDB changes the poster", async () => {
  const published = [];
  const downloads = [];
  const results = await backfillTmdbPosters({
    repository: {
      listPosterCandidates: async () => [
        {
          id: 1,
          metadata_api_id: "tmdb:550",
          version: 2,
          artwork_url: "https://image.tmdb.org/t/p/w500/old.jpg",
          staff_managed_text: false,
        },
        {
          id: 2,
          metadata_api_id: "tmdb:551",
          version: 2,
          artwork_url: "https://image.tmdb.org/t/p/w500/manual.jpg",
          staff_managed_text: true,
        },
      ],
      publishPoster: async (candidate, key, source) => {
        published.push({ id: candidate.id, source });
        return true;
      },
    },
    tmdbClient: {
      fetchMovieDetails: async (id) => ({
        id,
        title: "Fixture",
        poster_path: "/new.jpg",
      }),
    },
    storage: { storeProviderOriginal: async () => "tmdb-key.jpg" },
    download: async (source) => {
      downloads.push(source);
      return Buffer.from("fixture");
    },
  });
  assert.deepEqual(
    results.map((r) => r.status),
    ["stored", "stored-manual"],
  );
  assert.deepEqual(published, [
    { id: 1, source: "https://image.tmdb.org/t/p/w500/new.jpg" },
    { id: 2, source: null },
  ]);
  assert.deepEqual(downloads, [
    "https://image.tmdb.org/t/p/w500/new.jpg",
    "https://image.tmdb.org/t/p/w500/manual.jpg",
  ]);
});
