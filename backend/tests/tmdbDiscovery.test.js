import test from "node:test";
import assert from "node:assert/strict";
import { createTmdbClient } from "../src/features/films/tmdbClient.js";
import { loadTmdbConfig } from "../src/config/tmdbConfig.js";
import { loadTmdbImportConfig } from "../src/config/tmdbImportConfig.js";
import {
  discoverTheatricalReleases,
  discoveryWindow,
  discoveryLimits,
} from "../src/features/films/tmdbReleaseDiscovery.js";
import {
  runDiscoveryCli,
  parseDiscoveryArgs,
} from "../src/features/films/discoverTmdbCli.js";

const window = { from: "2026-11-14", through: "2027-01-12" };
const movie = (id, rest = {}) => ({
  id,
  title: "Film " + id,
  adult: false,
  video: false,
  ...rest,
});
const release = (date = "2026-12-13", type = 3) => ({
  type,
  release_date: date + "T00:00:00.000Z",
});
const dates = (id, records = [release()], country = "US") => ({
  id,
  results: [{ iso_3166_1: country, release_dates: records }],
});
const page = (
  results = [movie(1)],
  current = 1,
  total = 1,
  count = results.length,
) => ({ page: current, total_pages: total, total_results: count, results });
const token = "SECRET-SENTINEL-MUST-NOT-LEAK";
function fixture({
  pages = [page()],
  releases = { 1: dates(1) },
  fetchOverride,
} = {}) {
  const calls = [];
  const client = createTmdbClient({
    accessToken: token,
    sleepImpl: async () => {},
    fetchImpl: async (url, init) => {
      assert.equal(init.headers.Authorization, "Bearer " + token);
      assert.equal(url.includes(token), false);
      assert.equal(init.redirect, "error");
      const parsed = new URL(url);
      calls.push(parsed);
      if (fetchOverride) {
        const override = await fetchOverride(parsed, init, calls.length);
        if (override) return override;
      }
      const payload = parsed.pathname.endsWith("/discover/movie")
        ? pages[Number(parsed.searchParams.get("page")) - 1]
        : releases[Number(parsed.pathname.split("/").at(-2))];
      return new Response(JSON.stringify(payload ?? {}), { status: 200 });
    },
  });
  return { client, calls };
}
const preview = (f, options = {}) =>
  discoverTheatricalReleases({ client: f.client, ...window, ...options });

test("Helsinki default covers exactly 60 civil dates across year, leap and DST boundaries", () => {
  for (const [instant, from, through] of [
    ["2026-12-12T23:30:00Z", "2026-11-14", "2027-01-12"],
    ["2024-02-29T12:00:00Z", "2024-01-31", "2024-03-30"],
    ["2026-03-29T00:30:00Z", "2026-02-28", "2026-04-28"],
    ["2026-10-25T00:30:00Z", "2026-09-26", "2026-11-24"],
  ]) {
    const result = discoveryWindow({ now: new Date(instant) });
    assert.deepEqual(result, {
      from,
      through,
      timeZone: "Europe/Helsinki",
      inclusive: true,
    });
    assert.equal((Date.parse(through) - Date.parse(from)) / 86400000 + 1, 60);
  }
});

test("invalid windows and unsafe CLI/budget options fail before provider access", async () => {
  for (const args of [
    ["--from", "2026-01-01"],
    ["--through", "2026-01-01"],
    ["--from", "2026-02-30", "--through", "2026-03-01"],
    ["--from", "2026-02-01", "--through", "2026-01-01"],
    ["--from", "2024-01-01", "--through", "2025-01-01"],
    ["--max-pages", "0"],
    ["--max-pages", "501"],
    ["--max-pages", "1e2"],
    ["--max-candidates", "10001"],
    ["--max-requests", "11001"],
    ["--max-seconds", "1801"],
    ["--region", "FI"],
    ["--import"],
    ["--max-pages=1", "--max-pages=2"],
    ["--from="],
  ]) {
    let called = false;
    const errors = [];
    const code = await runDiscoveryCli(args, {
      createClient: () => {
        called = true;
      },
      writeError: (s) => errors.push(s),
    });
    assert.equal(code, 1, JSON.stringify(args));
    assert.equal(called, false);
    assert.equal(errors.length, 1);
    assert.equal(errors.join().includes(token), false);
  }
  assert.throws(() => discoveryLimits({ maxRequests: Infinity }));
  assert.equal(parseDiscoveryArgs(["--max-pages=2"]).limits.maxPages, 2);
});

test("provider-only configuration needs no database; import guards remain mandatory", () => {
  assert.equal(
    loadTmdbConfig({ TMDB_API_READ_ACCESS_TOKEN: " " + token + " " })
      .accessToken,
    token,
  );
  assert.throws(() => loadTmdbConfig({}), /TMDB_API_READ_ACCESS_TOKEN/);
  assert.throws(
    () =>
      loadTmdbConfig({
        TMDB_API_READ_ACCESS_TOKEN: token,
        TMDB_API_BASE_URL: "https://untrusted.invalid",
      }),
    /overrides/,
  );
  assert.throws(
    () =>
      loadTmdbConfig({
        TMDB_API_READ_ACCESS_TOKEN: token,
        TMDB_TIMEOUT_MS: "999",
      }),
    /TMDB_TIMEOUT_MS/,
  );
  assert.throws(
    () => loadTmdbImportConfig({ TMDB_API_READ_ACCESS_TOKEN: token }),
    /DATABASE_URL/,
  );
  assert.throws(
    () =>
      loadTmdbImportConfig({
        TMDB_API_READ_ACCESS_TOKEN: token,
        DATABASE_URL: "postgresql://db/appdb",
        RIO_DATABASE_MODE: "production",
      }),
    /loopback/,
  );
});

test("worldwide transport uses theatrical/date filters, no region or primary-date filter", async () => {
  const f = fixture();
  const result = await preview(f);
  assert.equal(result.complete, true);
  const url = f.calls[0];
  assert.equal(url.searchParams.get("with_release_type"), "2|3");
  assert.equal(url.searchParams.get("release_date.gte"), window.from);
  assert.equal(url.searchParams.get("release_date.lte"), window.through);
  assert.equal(url.searchParams.get("include_adult"), "false");
  assert.equal(url.searchParams.get("include_video"), "false");
  for (const key of [
    "region",
    "with_origin_country",
    "primary_release_date.gte",
    "primary_release_date.lte",
  ])
    assert.equal(url.searchParams.has(key), false);
  assert.equal(f.calls[1].pathname, "/3/movie/1/release_dates");
  assert.equal(result.requests, 2);
});

test("multi-page worldwide dates include limited/regular re-releases, preserve civil dates and sort deterministically", async () => {
  const f = fixture({
    pages: [
      page([movie(2, { release_date: "1924-10-10" })], 1, 2, 2),
      page([movie(1)], 2, 2, 2),
    ],
    releases: {
      2: {
        id: 2,
        results: [
          {
            iso_3166_1: "US",
            release_dates: [
              release("2026-11-14", 2),
              release("2026-11-14", 2),
              release("1924-10-10", 3),
            ],
          },
          { iso_3166_1: "FI", release_dates: [release("2027-01-12", 3)] },
        ],
      },
      1: dates(
        1,
        [{ type: 3, release_date: "2026-11-14T23:30:00.000-05:00" }],
        "JP",
      ),
    },
  });
  const result = await preview(f);
  assert.equal(result.status, "complete");
  assert.deepEqual(
    result.films.map((f) => f.tmdbId),
    [1, 2],
  );
  assert.equal(result.films[0].releaseDate, "2026-11-14");
  assert.equal(result.films[1].releases.length, 2);
  assert.equal(result.films[1].metadataApiId, "tmdb:2");
  assert.equal(result.pagesFetched, 2);
});

test("premiere/digital/physical/TV and outside-window dates never become theatrical candidates", async () => {
  const f = fixture({
    releases: {
      1: dates(1, [
        release("2026-12-13", 1),
        release("2026-12-13", 4),
        release("2026-12-13", 5),
        release("2026-12-13", 6),
        release("2026-11-13", 3),
        release("2027-01-13", 2),
      ]),
    },
  });
  const result = await preview(f);
  assert.equal(result.complete, true);
  assert.deepEqual(result.films, []);
  assert.equal(result.excluded[0].reason, "NO_THEATRICAL_RELEASE_IN_WINDOW");
});

test("empty catalogue is complete, while missing release records exclude a candidate", async () => {
  const empty = await preview(fixture({ pages: [page([], 1, 0, 0)] }));
  assert.equal(empty.complete, true);
  assert.equal(empty.requests, 1);
  const result = await preview(
    fixture({ releases: { 1: { id: 1, results: [] } } }),
  );
  assert.equal(result.complete, true);
  assert.equal(result.films.length, 0);
});

test("malformed dates/identities/territories cannot masquerade as a complete preview", async () => {
  for (const invalid of [
    { id: 99, results: [] },
    { id: 1 },
    dates(1, [release("2026-02-30")]),
    dates(1, [{ type: 3, release_date: "" }]),
    dates(1, [{ type: 3, release_date: "2026-12-13T24:00:00.000Z" }]),
    dates(1, [release()], "bad"),
    dates(1, [{ type: "3", release_date: "2026-12-13" }]),
  ]) {
    const result = await preview(fixture({ releases: { 1: invalid } }));
    assert.equal(result.status, "partial");
    assert.equal(result.films.length, 0);
    assert.equal(result.unverifiedCount, 1);
    assert.equal(
      result.issues.some((i) => i.code === "INVALID_RELEASE_DATA"),
      true,
    );
  }
});

test("duplicate and repeated provider pages are deduplicated and explicitly incomplete", async () => {
  const f = fixture({
    pages: [page([movie(1)], 1, 3, 3), page([movie(1)], 2, 3, 3)],
  });
  const result = await preview(f);
  assert.equal(result.complete, false);
  assert.equal(result.pagesFetched, 2);
  assert.equal(
    result.issues.some((i) => i.code === "REPEATED_DISCOVERY_PAGE"),
    true,
  );
  assert.deepEqual(
    result.films.map((r) => r.tmdbId),
    [1],
  );
});

test("cross-page duplicates get one verification and changing totals are partial", async () => {
  const f = fixture({
    pages: [
      page([movie(1), movie(2)], 1, 2, 3),
      page([movie(2), movie(3)], 2, 2, 4),
    ],
    releases: { 1: dates(1), 2: dates(2), 3: dates(3) },
  });
  const result = await preview(f);
  assert.equal(result.duplicateCount, 1);
  assert.equal(result.checkedCount, 3);
  assert.equal(result.complete, false);
  assert.equal(
    result.issues.some((i) => i.code === "PROVIDER_RESULTS_CHANGED"),
    true,
  );
});

test("page, candidate and HTTP-attempt budgets return partial JSON without silently selecting the top results", async () => {
  const pages = [
    page([movie(1), movie(2)], 1, 2, 3),
    page([movie(3)], 2, 2, 3),
  ];
  for (const [limits, code] of [
    [{ maxPages: 1 }, "PAGE_BUDGET"],
    [{ maxCandidates: 1 }, "CANDIDATE_BUDGET"],
    [{ maxRequests: 1 }, "REQUEST_BUDGET"],
  ]) {
    const result = await preview(
      fixture({ pages, releases: { 1: dates(1), 2: dates(2), 3: dates(3) } }),
      { limits },
    );
    assert.equal(result.status, "partial");
    assert.equal(
      result.issues.some((i) => i.code === code),
      true,
    );
    if (limits.maxRequests) assert.equal(result.requests, limits.maxRequests);
  }
});

test("retry attempts count toward the request budget and exhausted 429 stops further calls", async () => {
  const f = fixture({
    fetchOverride: async () =>
      new Response("private provider body " + token, {
        status: 429,
        headers: { "retry-after": "0" },
      }),
  });
  const result = await preview(f, { limits: { maxRequests: 1 } });
  assert.equal(result.status, "failed");
  assert.equal(result.requests, 1);
  assert.equal(f.calls.length, 1);
  assert.equal(result.issues[0].code, "REQUEST_BUDGET");
  assert.equal(JSON.stringify(result).includes(token), false);
});

test("authorization failures never retry or expose provider/credential content", async () => {
  const f = fixture({
    fetchOverride: async () => new Response(token, { status: 401 }),
  });
  const result = await preview(f);
  assert.equal(result.status, "failed");
  assert.equal(f.calls.length, 1);
  assert.equal(result.issues[0].code, "TMDB_AUTH_ERROR");
  assert.equal(JSON.stringify(result).includes(token), false);
});

test("malformed candidate rows and empty/drifting discovery pages are explicit partial results", async () => {
  for (const invalid of [
    null,
    movie(0),
    movie(1, { title: token.repeat(100) }),
    movie(1, { adult: null }),
  ]) {
    const result = await preview(fixture({ pages: [page([invalid])] }));
    assert.equal(result.complete, false);
    assert.equal(
      result.issues.some((i) => i.code === "INVALID_CANDIDATE"),
      true,
    );
    assert.equal(result.films.length, 0);
    assert.equal(JSON.stringify(result).includes(token), false);
  }
  const empty = await preview(fixture({ pages: [page([], 1, 2, 20)] }));
  assert.equal(empty.status, "partial");
  assert.equal(
    empty.issues.some((i) => i.code === "EMPTY_DISCOVERY_PAGE"),
    true,
  );
});

test("cancelled response-body reads finish promptly and do not start another request", async () => {
  const controller = new AbortController();
  const f = fixture({
    fetchOverride: async (_url, init) => ({
      status: 200,
      ok: true,
      json: () =>
        new Promise((_resolve, reject) => {
          init.signal.addEventListener(
            "abort",
            () => reject(init.signal.reason),
            { once: true },
          );
          setTimeout(() => controller.abort(), 20);
        }),
    }),
  });
  const result = await preview(f, { signal: controller.signal });
  assert.equal(result.status, "cancelled");
  assert.equal(f.calls.length, 1);
});

test("a vanished candidate is excluded; malformed pages and late failures never report complete", async () => {
  const gone = await preview(
    fixture({
      fetchOverride: async (url) =>
        url.pathname.endsWith("release_dates")
          ? new Response("", { status: 404 })
          : null,
    }),
  );
  assert.equal(gone.complete, true);
  assert.equal(gone.excluded[0].reason, "UNAVAILABLE");
  const invalid = await preview(fixture({ pages: [{ ...page(), page: 2 }] }));
  assert.equal(invalid.status, "failed");
  const late = await preview(
    fixture({
      fetchOverride: async (url) => {
        if (url.pathname.endsWith("release_dates")) throw Error(token);
      },
    }),
  );
  assert.equal(late.status, "partial");
  assert.equal(late.unverifiedCount, 1);
  assert.equal(JSON.stringify(late).includes(token), false);
});

test("pre-cancellation makes zero requests; time budget aborts an active provider request", async () => {
  const controller = new AbortController();
  controller.abort();
  const f = fixture();
  const cancelled = await preview(f, { signal: controller.signal });
  assert.equal(cancelled.status, "cancelled");
  assert.equal(f.calls.length, 0);
  const hanging = fixture({
    fetchOverride: async (_url, init) =>
      new Promise((_resolve, reject) =>
        init.signal.addEventListener(
          "abort",
          () => reject(init.signal.reason),
          { once: true },
        ),
      ),
  });
  const timed = await preview(hanging, { limits: { maxSeconds: 1 } });
  assert.equal(timed.status, "failed");
  assert.equal(timed.issues[0].code, "TIME_BUDGET");
});

test("cancellation interrupts retry backoff instead of launching another attempt", async () => {
  const controller = new AbortController();
  let calls = 0;
  const client = createTmdbClient({
    accessToken: token,
    fetchImpl: async () => {
      calls++;
      setTimeout(() => controller.abort(), 20);
      return new Response("", { status: 429, headers: { "retry-after": "2" } });
    },
  });
  const result = await discoverTheatricalReleases({
    client,
    ...window,
    signal: controller.signal,
  });
  assert.equal(result.status, "cancelled");
  assert.equal(calls, 1);
});

test("CLI help needs no environment; complete/partial/cancelled output has explicit exit status and no database dependency", async () => {
  const output = [],
    errors = [];
  const write = (s) => output.push(s),
    writeError = (s) => errors.push(s);
  assert.equal(
    await runDiscoveryCli(["--help"], { environment: {}, write, writeError }),
    0,
  );
  assert.match(output.pop(), /Read-only/);
  const env = {
    TMDB_API_READ_ACCESS_TOKEN: token,
    DATABASE_URL: "deliberately-invalid-do-not-connect",
  };
  const baseArgs = ["--from", window.from, "--through", window.through];
  assert.equal(
    await runDiscoveryCli(baseArgs, {
      environment: env,
      createClient: () => fixture().client,
      write,
      writeError,
    }),
    0,
  );
  assert.equal(JSON.parse(output.pop()).complete, true);
  assert.equal(
    await runDiscoveryCli([...baseArgs, "--max-requests", "1"], {
      environment: env,
      createClient: () => fixture().client,
      write,
      writeError,
    }),
    2,
  );
  assert.equal(JSON.parse(output.pop()).status, "partial");
  const controller = new AbortController();
  controller.abort();
  assert.equal(
    await runDiscoveryCli(baseArgs, {
      environment: env,
      signal: controller.signal,
      createClient: () => fixture().client,
      write,
      writeError,
    }),
    130,
  );
  assert.equal(JSON.stringify(output).includes(token), false);
});
