import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, writeFile, rm, symlink } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  validateImportPreview,
  readImportPreview,
  parseImportRunArgs,
  MAX_PREVIEW_BYTES,
} from "../src/features/films/tmdbImportManifest.js";
import { runImportRunCli } from "../src/features/films/importRunCli.js";

const preview = (ids = [910001]) => ({
  version: 1,
  mode: "preview",
  scope: "worldwide-theatrical",
  language: "en-US",
  generatedAt: "2026-12-13T10:00:00Z",
  window: {
    from: "2026-12-13",
    through: "2026-12-13",
    timeZone: "Europe/Helsinki",
    inclusive: true,
  },
  complete: true,
  status: "complete",
  issues: [],
  pagesFetched: Math.max(1, Math.ceil(ids.length / 20)),
  providerTotalPages: Math.ceil(ids.length / 20),
  providerTotalResults: ids.length,
  requests: 1 + ids.length,
  candidatesSeen: ids.length,
  checkedCount: ids.length,
  unverifiedCount: 0,
  duplicateCount: 0,
  films: ids.map((tmdbId) => ({
    tmdbId,
    metadataApiId: `tmdb:${tmdbId}`,
    title: `Film ${tmdbId}`,
    releaseDate: "2026-12-13",
    releases: [{ country: "FI", date: "2026-12-13", type: 3 }],
  })),
  excluded: [],
});

test("import refuses incomplete, inconsistent or non-theatrical previews", () => {
  const good = preview([2, 1]);
  assert.deepEqual(
    validateImportPreview(good).films.map((f) => f.tmdbId),
    [1, 2],
  );
  assert.equal(validateImportPreview(good).digest.length, 64);
  for (const edit of [
    (v) => (v.complete = false),
    (v) => (v.status = "partial"),
    (v) => v.issues.push({ code: "PAGE_BUDGET" }),
    (v) => v.candidatesSeen++,
    (v) => v.providerTotalPages++,
    (v) => (v.films[1].tmdbId = 2),
    (v) => (v.films[0].metadataApiId = "tmdb:9"),
    (v) => (v.films[0].releases[0].type = 4),
    (v) => (v.films[0].releases[0].date = "2026-12-14"),
    (v) => (v.films[0].title = "bad\0title"),
    (v) => (v.films[0].releaseDate = "2026-12-12"),
    (v) => (v.window.from = "2026-02-30"),
    (v) => delete v.window.from,
    (v) => (v.unverifiedCount = 1),
    (v) => (v.duplicateCount = 1),
    (v) => (v.scope = "finland"),
    (v) => v.films[0].releases.push(v.films[0].releases[0]),
    (v) => (v.checkedCount = -1),
  ]) {
    const changed = structuredClone(good);
    edit(changed);
    assert.throws(() => validateImportPreview(changed));
  }
  const excluded = preview();
  excluded.excluded = [{ tmdbId: 910001, reason: "UNAVAILABLE" }];
  excluded.films = [];
  assert.equal(validateImportPreview(excluded).films.length, 0);
  assert.equal(validateImportPreview(preview([])).films.length, 0);
  const empty = preview([]);
  empty.providerTotalPages = 1;
  assert.equal(validateImportPreview(empty).films.length, 0);
});

test("preview files are bounded regular JSON files; links and huge inputs refuse", async (t) => {
  const directory = await mkdtemp(join(tmpdir(), "rio import input "));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const path = join(directory, "preview.json");
  await writeFile(path, JSON.stringify(preview()));
  assert.equal((await readImportPreview(path)).films.length, 1);
  await symlink(path, join(directory, "link"));
  await assert.rejects(readImportPreview(join(directory, "link")));
  await assert.rejects(readImportPreview(directory));
  await writeFile(path, Buffer.alloc(MAX_PREVIEW_BYTES + 1));
  await assert.rejects(readImportPreview(path));
  await writeFile(path, "{bad");
  await assert.rejects(readImportPreview(path));
});

test("CLI validates modes and bounds before creating a pool or contacting TMDB", async () => {
  const id = "a7e8d54a-5ecf-4428-92c7-ef44ec079d7d";
  assert.deepEqual(parseImportRunArgs(["--resume", id, "--max-batches=1"]), {
    mode: "resume",
    value: id,
    batchSize: 10,
    maxBatches: 1,
  });
  for (const args of [
    [],
    ["--preview", "x", "--resume", id],
    ["--resume", "x"],
    ["--preview", "x", "--batch-size", "11"],
    ["--resume", id, "--batch-size", "2"],
    ["--status", id, "--max-batches", "1"],
    ["--preview", "x", "--max-batches", "1001"],
    ["--preview", "x", "--preview", "y"],
    ["--wat"],
  ])
    assert.throws(() => parseImportRunArgs(args));
  const errors = [];
  const dependencies = {
    environment: { DATABASE_URL: "postgresql://secret@remote.invalid/db" },
    makePool: () => {
      throw Error("must not connect");
    },
    makeClient: () => {
      throw Error("must not fetch");
    },
    write: () => {},
    writeError: (v) => errors.push(v),
  };
  assert.equal(await runImportRunCli(["--status", id], dependencies), 1);
  assert.equal(await runImportRunCli(["--help"], dependencies), 0);
  assert.equal(
    await runImportRunCli(["--preview", "/missing/token-secret"], dependencies),
    1,
  );
  assert.ok(errors.every((v) => !v.includes("secret")));
});
