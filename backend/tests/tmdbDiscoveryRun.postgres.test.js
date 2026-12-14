import test from "node:test";
import assert from "node:assert/strict";
import { Pool } from "pg";
import {
  createClient,
  assertConnectedLocalTarget,
  assertIsolatedDevelopment,
} from "../scripts/database/connection.js";
import { migrateDatabase } from "../scripts/database/migrate.js";
import { createTmdbDiscoveryRunRepository } from "../src/features/films/tmdbDiscoveryRunRepository.js";
import {
  executeDiscoveryRun,
  exportDiscoveryPreview,
} from "../src/features/films/tmdbDiscoveryRunService.js";
import { validateImportPreview } from "../src/features/films/tmdbImportManifest.js";
import { createTmdbImportRunRepository } from "../src/features/films/tmdbImportRunRepository.js";
import { executeTmdbImportRun } from "../src/features/films/tmdbImportRunService.js";
import { mkdtemp, writeFile, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { setTimeout as sleep } from "node:timers/promises";

const databaseUrl = process.env.TEST_DATABASE_URL;
const candidate = (id) => ({
  id,
  title: `Film ${id}`,
  adult: false,
  video: false,
});
const releases = (id) => ({
  id,
  results: [
    {
      iso_3166_1: "FI",
      release_dates: [{ type: 3, release_date: "2026-12-14T00:00:00.000Z" }],
    },
  ],
});
function provider(overrides = {}) {
  return Object.fromEntries(
    Object.entries({
      discoverMovies: async ({ page }) => ({
        page,
        total_pages: 1,
        total_results: 2,
        results: [candidate(991001), candidate(991002)],
      }),
      fetchMovieReleaseDates: async (id) => releases(id),
      ...overrides,
    }).map(([name, fn]) => [
      name,
      async (...args) => {
        await args[1]?.beforeRequest?.();
        return fn(...args);
      },
    ]),
  );
}
test(
  "durable daily discovery and global verification with real PostgreSQL",
  { skip: !databaseUrl, timeout: 120000 },
  async (t) => {
    const mode = "isolated-development",
      source = assertIsolatedDevelopment(databaseUrl, mode),
      admin = createClient(databaseUrl);
    await admin.connect();
    await assertConnectedLocalTarget(admin, source);
    const database = `rio_test_discovery_runs_${process.pid}`,
      url = new URL(databaseUrl);
    url.pathname = `/${database}`;
    await admin.query(`CREATE DATABASE ${database}`);
    const pool = new Pool({ connectionString: url.href });
    t.after(async () => {
      await pool.end();
      await admin.query(`DROP DATABASE ${database} WITH (FORCE)`);
      await admin.end();
    });
    await migrateDatabase({ databaseUrl: url.href, mode });
    const repository = createTmdbDiscoveryRunRepository(pool, { database });
    const run = (options) =>
      executeDiscoveryRun({
        repository,
        client: provider(),
        from: "2026-12-13",
        through: "2026-12-14",
        ...options,
      });
    const resume = (options) =>
      executeDiscoveryRun({ repository, client: provider(), ...options });
    const films = async () =>
      (await pool.query("SELECT * FROM films ORDER BY id")).rows;
    await t.test(
      "0029 to0030 is additive and preserves existing catalogue and import progress on rerun",
      async () => {
        await pool.query(
          "DROP TABLE staff_discovery_commands,tmdb_discovery_candidates,tmdb_discovery_days,tmdb_discovery_runs;DELETE FROM rio_schema_migrations WHERE name IN ('0030_tmdb_discovery_runs.sql','0031_staff_discovery_commands.sql')",
        );
        await pool.query(
          "INSERT INTO films(title,metadata_api_id) VALUES('Before discovery upgrade','local:upgrade')",
        );
        await createTmdbImportRunRepository(pool, { database }).withCoordinator(
          async (s) =>
            s.create(
              {
                digest: "a".repeat(64),
                window: { from: "2026-12-13", through: "2026-12-14" },
                films: [],
              },
              10,
            ),
        );
        const snapshot = async () => ({
          films: await films(),
          runs: (await pool.query("SELECT * FROM tmdb_import_runs ORDER BY id"))
            .rows,
          ledger: (
            await pool.query(
              "SELECT * FROM rio_schema_migrations WHERE name<'0030' ORDER BY name",
            )
          ).rows,
        });
        const before = await snapshot();
        assert.deepEqual(
          (await migrateDatabase({ databaseUrl: url.href, mode })).applied,
          ["0030_tmdb_discovery_runs.sql", "0031_staff_discovery_commands.sql"],
        );
        assert.deepEqual(await snapshot(), before);
        assert.deepEqual(
          await migrateDatabase({ databaseUrl: url.href, mode }),
          { applied: [], previouslyApplied: 30 },
        );
        assert.deepEqual(await snapshot(), before);
      },
    );
    await t.test(
      "two stages preserve complete days, deduplicate across days and verify each unique ID once",
      async () => {
        const before = await films();
        let enumerated = 0,
          verified = 0;
        const client = provider({
          discoverMovies: async (q) => {
            enumerated++;
            return provider().discoverMovies(q);
          },
          fetchMovieReleaseDates: async (id) => {
            verified++;
            return releases(id);
          },
        });
        const first = await run({ client, maxDays: 1 });
        assert.equal(first.days.complete, 1);
        assert.equal(first.candidates.total, 2);
        assert.equal(verified, 0);
        await assert.rejects(
          exportDiscoveryPreview(repository, first.runId),
          /INCOMPLETE/,
        );
        const second = await resume({
          client,
          runId: first.runId,
          maxChecks: 1,
        });
        assert.equal(second.days.complete, 2);
        assert.equal(second.candidates.checked, 1);
        const done = await resume({ client, runId: first.runId });
        assert.equal(done.status, "complete");
        assert.equal(enumerated, 2);
        assert.equal(verified, 2);
        assert.equal(done.overlapCount, 2);
        const preview = await exportDiscoveryPreview(repository, first.runId);
        assert.equal(preview.overlapCount, 2);
        assert.equal(preview.days.length, 2);
        assert.equal(validateImportPreview(preview).films.length, 2);
        await resume({
          runId: first.runId,
          client: provider({
            discoverMovies() {
              throw Error("must not enumerate");
            },
            fetchMovieReleaseDates() {
              throw Error("must not verify");
            },
          }),
        });
        assert.deepEqual(await films(), before);
        // The existing import engine consumes normalized v2 without catalogue logic duplication.
        const importRepository = createTmdbImportRunRepository(pool, {
          database,
        });
        const imported = await executeTmdbImportRun({
          repository: importRepository,
          manifest: validateImportPreview(preview),
          posterStorage: {},
          tmdbClient: {
            fetchConfiguration: async () => ({
              images: {
                secure_base_url: "https://image.tmdb.org/t/p/",
                poster_sizes: ["w500"],
              },
            }),
            fetchMovieDetails: async (id) => ({
              ...candidate(id),
              poster_path: null,
              overview: "Retained",
              runtime: 95,
            }),
            fetchMovieReleaseDates: async (id) => releases(id),
          },
        });
        assert.equal(imported.counts.inserted, 2);
      },
    );
    await t.test(
      "partial days are never accepted; retry restarts at page one and candidate failure remains pending",
      async () => {
        const before = await films();
        let pageCalls = [];
        const broken = provider({
          discoverMovies: async ({ page }) => {
            pageCalls.push(page);
            return {
              page,
              total_pages: 1,
              total_results: 2,
              results: [candidate(992001)],
            };
          },
        });
        const first = await run({ client: broken });
        assert.equal(first.status, "failed");
        assert.equal(first.days.complete, 0);
        assert.equal(first.candidates.total, 0);
        await assert.rejects(exportDiscoveryPreview(repository, first.runId));
        const failed = await resume({
          runId: first.runId,
          client: provider({
            fetchMovieReleaseDates() {
              throw Error("secret");
            },
          }),
        });
        assert.equal(failed.phase, "verifying");
        assert.equal(failed.candidates.checked, 0);
        const done = await resume({ runId: first.runId });
        assert.equal(done.status, "complete");
        assert.deepEqual(pageCalls, [1, 1]);
        assert.deepEqual(await films(), before);
      },
    );
    await t.test(
      "one incomplete provider day does not prevent other dates from checkpointing, but blocks verification and export",
      async () => {
        const failed = await run({
          from: "2026-12-12",
          through: "2026-12-14",
          client: provider({
            discoverMovies: async (q) => ({
              ...(await provider().discoverMovies(q)),
              total_results: q.from === "2026-12-13" ? 3 : 2,
            }),
          }),
        });
        assert.equal(failed.days.complete, 2);
        assert.equal(failed.days.failed, 1);
        assert.equal(failed.candidates.checked, 0);
        assert.deepEqual(failed.dayFailures, [
          { date: "2026-12-13", code: "INCOMPLETE_PROVIDER_TRAVERSAL" },
        ]);
        await assert.rejects(exportDiscoveryPreview(repository, failed.runId));
        const dates = [];
        const done = await resume({
          runId: failed.runId,
          client: provider({
            discoverMovies: async (q) => {
              dates.push(q.from);
              return provider().discoverMovies(q);
            },
          }),
        });
        assert.equal(done.status, "complete");
        assert.deepEqual(dates, ["2026-12-13"]);
        assert.equal(done.candidates.checked, 2);
      },
    );
    await t.test(
      "late checkpoint failure rolls back candidates and day state together",
      async () => {
        await pool.query(`CREATE FUNCTION fail_discovery_day() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF NEW.status='complete' THEN RAISE EXCEPTION 'injected'; END IF; RETURN NEW; END $$;
      CREATE TRIGGER fail_day BEFORE UPDATE ON tmdb_discovery_days FOR EACH ROW EXECUTE FUNCTION fail_discovery_day()`);
        const failed = await run({});
        assert.equal(failed.candidates.total, 0);
        assert.equal(failed.days.complete, 0);
        await pool.query(
          "DROP TRIGGER fail_day ON tmdb_discovery_days;DROP FUNCTION fail_discovery_day()",
        );
        assert.equal(
          (await resume({ runId: failed.runId })).status,
          "complete",
        );
      },
    );
    await t.test(
      "shared coordinator refuses competing imports; status needs no provider and stale exports refuse",
      async () => {
        const first = await run({ maxDays: 1 });
        let release, started;
        const gate = new Promise((r) => (release = r)),
          ready = new Promise((r) => (started = r));
        const holding = repository.withCoordinator(async () => {
          started();
          await gate;
        });
        await ready;
        try {
          assert.equal(
            (await repository.read(first.runId)).coordinatorActive,
            true,
          );
          await assert.rejects(
            createTmdbImportRunRepository(pool, { database }).withCoordinator(
              async () => {},
            ),
            /Another local/,
          );
        } finally {
          release();
          await holding;
        }
        await pool.query(
          "UPDATE tmdb_discovery_runs SET created_at=clock_timestamp()-interval '25 hours' WHERE id=$1",
          [first.runId],
        );
        assert.equal((await repository.read(first.runId)).status, "stale");
        await assert.rejects(resume({ runId: first.runId }), /STALE/);
        await assert.rejects(
          exportDiscoveryPreview(repository, first.runId),
          /STALE/,
        );
      },
    );
    await t.test(
      "cancellation between day checkpoints, conflict recheck and target binding preserve progress",
      async () => {
        const controller = new AbortController();
        const first = await run({
          signal: controller.signal,
          onProgress: (p) => {
            if (p.days?.complete === 1) controller.abort();
          },
        });
        assert.equal(first.days.complete, 1);
        assert.equal(first.status, "interrupted");
        let detailCalls = 0;
        const done = await resume({
          runId: first.runId,
          client: provider({
            discoverMovies: async ({ page }) => ({
              page,
              total_pages: 1,
              total_results: 2,
              results: [
                { ...candidate(991001), adult: true },
                candidate(991002),
              ],
            }),
            fetchMovieDetails: async (id) => {
              detailCalls++;
              return candidate(id);
            },
          }),
        });
        assert.equal(done.status, "complete");
        assert.equal(detailCalls, 1);
        await pool.query(
          "UPDATE tmdb_discovery_runs SET target_oid=0 WHERE id=$1",
          [first.runId],
        );
        await assert.rejects(repository.read(first.runId), /TARGET_OR_VERSION/);
      },
    );
    await t.test(
      "hard request/storage budgets retain accepted progress and pending work; different active run is not reported as this run",
      async () => {
        const stopped = await run({ limits: { maxRequests: 1 } });
        assert.equal(stopped.errorCode, "REQUEST_BUDGET");
        assert.equal(stopped.days.complete, 1);
        await pool.query(
          "UPDATE tmdb_discovery_runs SET stored_bytes=16777216 WHERE id=$1",
          [stopped.runId],
        );
        const full = await resume({ runId: stopped.runId });
        assert.equal(full.errorCode, "DISCOVERY_STORAGE_BUDGET");
        assert.equal(full.days.complete, 1);
        const count = (
          await pool.query(
            "SELECT count(*)::int AS n FROM tmdb_discovery_candidates WHERE run_id=$1",
            [stopped.runId],
          )
        ).rows[0].n;
        assert.equal(count, 2);
        const other = await run({ maxDays: 1 });
        await pool.query(
          "UPDATE tmdb_discovery_runs SET status='running' WHERE id=$1",
          [other.runId],
        );
        await repository.withCoordinator(async (s) => {
          await s.getRun(stopped.runId);
          const status = await repository.read(other.runId);
          assert.equal(status.status, "interrupted");
          assert.equal(status.coordinatorActive, true);
        });
      },
    );
    await t.test(
      "actual60day CLI killed before a day checkpoint resumes without rescan or repeated global verification",
      async (t) => {
        const directory = await mkdtemp(
          join(tmpdir(), "rio discovery process "),
        );
        t.after(() => rm(directory, { recursive: true, force: true }));
        const hook = join(directory, "provider.mjs"),
          marker = join(directory, "waiting");
        await writeFile(
          hook,
          `import {writeFile} from 'node:fs/promises';globalThis.fetch=async input=>{const u=new URL(input),id=Number(u.pathname.split('/')[3]);
      if(u.pathname==='/3/discover/movie'){const date=u.searchParams.get('release_date.gte');if(date==='2026-11-30'&&process.env.RIO_TEST_PAUSE){await writeFile(process.env.RIO_TEST_MARKER,'ready');await new Promise(()=>{});}
      return Response.json({page:1,total_pages:1,total_results:1,results:[{id:999100,title:'Repeated film',adult:false,video:false}]});}
      if(u.pathname.endsWith('/release_dates'))return Response.json({id,results:[{iso_3166_1:'FI',release_dates:[{type:3,release_date:'2026-12-14T00:00:00.000Z'}]}]});throw Error('Unexpected request');};`,
        );
        const cli = fileURLToPath(
          new URL("../src/features/films/discoveryRunCli.js", import.meta.url),
        );
        const launch = (args, extra = {}) => {
          const child = spawn(
            process.execPath,
            ["--import", hook, cli, ...args],
            {
              cwd: directory,
              env: {
                ...process.env,
                DOTENV_CONFIG_PATH: "/dev/null",
                DATABASE_URL: url.href,
                RIO_DATABASE_MODE: mode,
                TMDB_API_READ_ACCESS_TOKEN: "controlled-provider-token",
                RIO_TEST_MARKER: marker,
                ...extra,
              },
              stdio: ["ignore", "pipe", "pipe"],
            },
          );
          let out = "",
            err = "";
          child.stdout.on("data", (d) => (out += d));
          child.stderr.on("data", (d) => (err += d));
          const done = once(child, "close").then(([code, signal]) => ({
            code,
            signal,
            out,
            err,
          }));
          return { child, done };
        };
        const before = await films();
        const first = launch(
          ["--from", "2026-11-15", "--through", "2027-01-13"],
          { RIO_TEST_PAUSE: "1" },
        );
        t.after(() => first.child.kill("SIGKILL"));
        let seen = false;
        for (let i = 0; i < 400; i++) {
          try {
            await readFile(marker);
            seen = true;
            break;
          } catch {
            await sleep(25);
          }
        }
        assert.ok(seen);
        first.child.kill("SIGKILL");
        const killed = await first.done;
        assert.equal(killed.signal, "SIGKILL");
        const runId = killed.err.match(/run ([a-f0-9-]{36})/)?.[1];
        assert.ok(runId);
        const partial = await launch(["--status", runId], {
          TMDB_API_READ_ACCESS_TOKEN: "",
        }).done;
        assert.equal(partial.code, 2);
        assert.equal(JSON.parse(partial.out).days.complete, 15);
        const refused = await launch(["--export", runId], {
          TMDB_API_READ_ACCESS_TOKEN: "",
        }).done;
        assert.equal(refused.code, 2);
        assert.equal(refused.out, "");
        const resumed = await launch(["--resume", runId]).done;
        assert.equal(resumed.code, 0, resumed.err);
        const done = JSON.parse(resumed.out);
        assert.equal(done.days.complete, 60);
        assert.equal(done.candidates.checked, 1);
        // One reserved but interrupted request plus60accepted days and1verification.
        assert.equal(done.requestAttempts, 62);
        const exported = await launch(["--export", runId], {
          TMDB_API_READ_ACCESS_TOKEN: "",
        }).done;
        assert.equal(exported.code, 0);
        const preview = JSON.parse(exported.out);
        assert.equal(preview.overlapCount, 59);
        assert.equal(validateImportPreview(preview).films.length, 1);
        assert.deepEqual(await films(), before);
      },
    );
  },
);
