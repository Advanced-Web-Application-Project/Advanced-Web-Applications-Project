import test from "node:test";
import assert from "node:assert/strict";
import {
  discoveryRunWindow,
  windowDates,
  assertDiscoveryRunFresh,
} from "../src/features/films/tmdbDiscoveryRunContract.js";
import { enumerateDiscoveryDay } from "../src/features/films/tmdbDiscoveryRunService.js";
import {
  parseDiscoveryRunArgs,
  runDiscoveryRunCli,
} from "../src/features/films/discoveryRunCli.js";
import { validateImportPreview } from "../src/features/films/tmdbImportManifest.js";

const candidate = (id) => ({
  id,
  title: `Film ${id}`,
  adult: false,
  video: false,
});
const limits = { maxPages: 50, maxCandidates: 500 };
const stamp = "2026-12-14T10:00:00.000Z";
function manifest() {
  return {
    version: 2,
    mode: "preview",
    kind: "partitioned-discovery",
    queryVersion: 1,
    scope: "worldwide-theatrical",
    language: "en-US",
    window: {
      from: "2026-12-13",
      through: "2026-12-14",
      timeZone: "Europe/Helsinki",
      inclusive: true,
    },
    status: "complete",
    complete: true,
    issues: [],
    createdAt: stamp,
    completedAt: stamp,
    generatedAt: stamp,
    days: ["2026-12-13", "2026-12-14"].map((date) => ({
      date,
      status: "complete",
      providerTotalPages: 1,
      providerTotalResults: 1,
      pagesFetched: 1,
      candidateIds: [1],
      checkedAt: stamp,
    })),
    candidatesSeen: 1,
    checkedCount: 1,
    unverifiedCount: 0,
    overlapCount: 1,
    requestAttempts: 3,
    films: [
      {
        tmdbId: 1,
        metadataApiId: "tmdb:1",
        title: "Film 1",
        releaseDate: "2026-12-14",
        releases: [{ country: "FI", date: "2026-12-14", type: 3 }],
        checkedAt: stamp,
      },
    ],
    excluded: [],
  };
}

test("discovery freezes sixty Helsinki dates and caps new runner windows without changing M1", () => {
  const w = discoveryRunWindow({ now: new Date("2026-12-13T23:59:00Z") });
  assert.equal(w.from, "2026-11-15");
  assert.equal(w.through, "2027-01-13");
  assert.equal(windowDates(w).length, 60);
  assert.throws(() =>
    discoveryRunWindow({ from: "2026-01-01", through: "2026-03-02" }),
  );
  assert.throws(
    () => assertDiscoveryRunFresh(stamp, new Date("2026-12-15T10:00:00Z")),
    /STALE/,
  );
  assert.throws(
    () => assertDiscoveryRunFresh(stamp, new Date("2026-12-14T09:00:00Z")),
    /FUTURE/,
  );
});
test("complete day enumeration validates pages before publishing anything", async () => {
  const rows = Array.from({ length: 21 }, (_, i) => candidate(i + 1));
  const result = await enumerateDiscoveryDay({
    client: {
      discoverMovies: async ({ page }) => ({
        page,
        total_pages: 2,
        total_results: 21,
        results: page === 1 ? rows.slice(0, 20) : rows.slice(20),
      }),
    },
    date: "2026-12-14",
    limits,
  });
  assert.equal(result.candidates.length, 21);
  assert.equal(result.pagesFetched, 2);
  for (const payload of [
    {
      page: 1,
      total_pages: 1,
      total_results: 2,
      results: [candidate(1), candidate(1)],
    },
    { page: 1, total_pages: 1, total_results: 1, results: [] },
    { page: 1, total_pages: 501, total_results: 10001, results: [] },
    {
      page: 1,
      total_pages: 1,
      total_results: 1,
      results: [{ ...candidate(1), title: "bad\0title" }],
    },
  ])
    await assert.rejects(
      enumerateDiscoveryDay({
        client: { discoverMovies: async () => payload },
        date: "2026-12-14",
        limits,
      }),
    );
  await assert.rejects(
    enumerateDiscoveryDay({
      client: {
        discoverMovies: async ({ page }) => ({
          page,
          total_pages: page === 1 ? 2 : 1,
          total_results: page === 1 ? 21 : 1,
          results: page === 1 ? rows.slice(0, 20) : [candidate(21)],
        }),
      },
      date: "2026-12-14",
      limits,
    }),
    /PROVIDER_RESULTS_CHANGED/,
  );
});
test("v2 manifest validates actual day membership, global union, freshness and shared outcomes", () => {
  const now = new Date(stamp),
    good = manifest();
  assert.equal(validateImportPreview(good, { now }).films.length, 1);
  for (const mutate of [
    (v) => v.days.pop(),
    (v) => (v.days[1].date = v.days[0].date),
    (v) => (v.days[0].candidateIds = [2]),
    (v) => (v.overlapCount = 0),
    (v) => (v.films[0].tmdbId = 2),
    (v) => (v.films[0].releases[0].type = 4),
    (v) => (v.days[0].status = "failed"),
    (v) => (v.checkedCount = 0),
    (v) => (v.complete = false),
    (v) => v.issues.push({ code: "PARTIAL" }),
    (v) => (v.queryVersion = 2),
    (v) => (v.completedAt = "2026-12-14T09:00:00.000Z"),
    (v) => (v.days[0].checkedAt = "2026-12-15T10:00:00.000Z"),
  ]) {
    const value = structuredClone(good);
    mutate(value);
    assert.throws(() => validateImportPreview(value, { now }));
  }
  assert.throws(() =>
    validateImportPreview(good, { now: new Date("2026-12-15T10:00:00Z") }),
  );
});
test("CLI validates actions and bounded limits before connecting; help needs no environment", async () => {
  const id = "a7e8d54a-5ecf-4428-92c7-ef44ec079d7d";
  assert.equal(
    parseDiscoveryRunArgs(["--resume", id, "--max-days", "1"]).maxDays,
    1,
  );
  for (const argv of [
    ["--resume", id, "--from", "2026-12-14"],
    ["--status", id, "--max-days", "1"],
    ["--export", id, "--resume", id],
    ["--max-days", "61"],
    ["--max-checks", "10001"],
    ["--max-requests", "11001"],
    ["--from", "2026-12-14"],
    ["--bogus"],
    ["--resume", "x"],
  ])
    assert.throws(() => parseDiscoveryRunArgs(argv));
  let calls = 0;
  const options = {
    environment: {},
    makePool: () => {
      calls++;
      throw Error("should not connect");
    },
    write: () => {},
    writeError: () => {},
  };
  assert.equal(await runDiscoveryRunCli(["--help"], options), 0);
  assert.equal(await runDiscoveryRunCli([], options), 1);
  assert.equal(calls, 0);
});
