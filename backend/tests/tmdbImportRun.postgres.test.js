import test from "node:test";
import assert from "node:assert/strict";
import { Pool } from "pg";
import {
  createClient,
  assertIsolatedDevelopment,
  assertConnectedLocalTarget,
} from "../scripts/database/connection.js";
import { migrateDatabase } from "../scripts/database/migrate.js";
import { createTmdbImportRunRepository } from "../src/features/films/tmdbImportRunRepository.js";
import { executeTmdbImportRun } from "../src/features/films/tmdbImportRunService.js";
import { validateImportPreview } from "../src/features/films/tmdbImportManifest.js";
import { mkdtemp, rm, writeFile, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { fileURLToPath } from "node:url";
import { setTimeout as sleep } from "node:timers/promises";
import sharp from "sharp";
import { createPosterStorage } from "../src/features/films/posterStorage.js";

const databaseUrl = process.env.TEST_DATABASE_URL;
const manifest = (ids) =>
  validateImportPreview({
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
    pagesFetched: 1,
    providerTotalPages: ids.length ? 1 : 0,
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
const movie = (id) => ({
  id,
  title: `Film ${id}`,
  overview: "Retained",
  runtime: 95,
  poster_path: null,
  adult: false,
  video: false,
});
const releases = (id) => ({
  id,
  results: [
    {
      iso_3166_1: "FI",
      release_dates: [{ type: 3, release_date: "2026-12-13T00:00:00.000Z" }],
    },
  ],
});
const provider = (overrides = {}) => ({
  fetchConfiguration: async () => ({
    images: {
      secure_base_url: "https://image.tmdb.org/t/p/",
      poster_sizes: ["w500"],
    },
  }),
  fetchMovieDetails: async (id) => movie(id),
  fetchMovieReleaseDates: async (id) => releases(id),
  ...overrides,
});
const noPosters = {
  storeProviderOriginal() {
    throw Error("unexpected media publication");
  },
};

test(
  "resumable import with real isolated PostgreSQL",
  { skip: !databaseUrl, timeout: 60000 },
  async (t) => {
    const mode = "isolated-development";
    const source = assertIsolatedDevelopment(databaseUrl, mode);
    const admin = createClient(databaseUrl);
    await admin.connect();
    await assertConnectedLocalTarget(admin, source);
    const database = `rio_test_import_runs_${process.pid}`;
    const url = new URL(databaseUrl);
    url.pathname = `/${database}`;
    await admin.query(`CREATE DATABASE ${database}`);
    let pool = new Pool({ connectionString: url.href });
    t.after(async () => {
      await pool.end();
      await admin.query(`DROP DATABASE ${database} WITH (FORCE)`);
      await admin.end();
    });
    await migrateDatabase({ databaseUrl: url.href, mode });
    let repository = createTmdbImportRunRepository(pool, { database });
    const run = (options) =>
      executeTmdbImportRun({
        repository,
        tmdbClient: provider(),
        posterStorage: noPosters,
        ...options,
      });
    const films = async () =>
      (await pool.query("SELECT * FROM films ORDER BY id")).rows;

    await t.test(
      "0028 upgrade is additive and a second migration run is a no-op",
      async () => {
        await pool.query(
          "DROP TABLE staff_discovery_commands,tmdb_discovery_candidates,tmdb_discovery_days,tmdb_discovery_runs,tmdb_import_items,tmdb_import_runs; DELETE FROM rio_schema_migrations WHERE name IN ('0029_tmdb_import_runs.sql','0030_tmdb_discovery_runs.sql','0031_staff_discovery_commands.sql')",
        );
        await pool.query(
          "INSERT INTO films(title,description,metadata_api_id) VALUES ('Before upgrade','Preserved','local:upgrade')",
        );
        const before = await films();
        const ledger = (
          await pool.query("SELECT * FROM rio_schema_migrations ORDER BY name")
        ).rows;
        assert.deepEqual(
          (await migrateDatabase({ databaseUrl: url.href, mode })).applied,
          [
            "0029_tmdb_import_runs.sql",
            "0030_tmdb_discovery_runs.sql",
            "0031_staff_discovery_commands.sql",
          ],
        );
        assert.deepEqual(await films(), before);
        assert.deepEqual(
          (
            await pool.query(
              "SELECT * FROM rio_schema_migrations WHERE name<'0029' ORDER BY name",
            )
          ).rows,
          ledger,
        );
        assert.deepEqual(
          await migrateDatabase({ databaseUrl: url.href, mode }),
          { applied: [], previouslyApplied: 30 },
        );
        assert.deepEqual(await films(), before);
      },
    );

    await t.test(
      "bounded batches freeze a worklist; new connections resume and completed runs make no provider calls",
      async () => {
        const input = manifest(
          Array.from({ length: 12 }, (_, i) => 920001 + i),
        );
        const first = await run({
          manifest: input,
          batchSize: 2,
          maxBatches: 1,
        });
        assert.equal(first.status, "interrupted");
        assert.equal(first.counts.inserted, 2);
        assert.equal(first.remaining, 10);
        input.films = [];
        await pool.end();
        pool = new Pool({ connectionString: url.href });
        repository = createTmdbImportRunRepository(pool, { database });
        const done = await run({ runId: first.runId });
        assert.equal(done.status, "complete");
        assert.equal(done.counts.inserted, 12);
        const before = await films();
        const again = await run({
          runId: first.runId,
          tmdbClient: provider({
            fetchConfiguration() {
              throw Error("must not fetch");
            },
          }),
        });
        assert.deepEqual(again.items, done.items);
        assert.deepEqual(await films(), before);
        const refreshed = await run({
          manifest: manifest(done.items.map((i) => i.tmdbId)),
        });
        assert.equal(refreshed.counts.updated, 12);
        assert.deepEqual(
          (await films()).map((f) => f.id),
          before.map((f) => f.id),
        );
      },
    );

    await t.test(
      "checkpoint write failure rolls back the entire film batch and permits explicit retry",
      async () => {
        await pool.query(`CREATE FUNCTION public.fail_import_checkpoint() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
      IF NEW.tmdb_id=930002 AND NEW.status='inserted' THEN RAISE EXCEPTION 'injected checkpoint failure secret'; END IF; RETURN NEW; END $$;
      CREATE TRIGGER injected_checkpoint BEFORE UPDATE ON tmdb_import_items FOR EACH ROW EXECUTE FUNCTION fail_import_checkpoint()`);
        const before = await films();
        const failed = await run({
          manifest: manifest([930001, 930002]),
          batchSize: 2,
        });
        assert.equal(failed.status, "failed");
        assert.equal(failed.counts.failed, 2);
        assert.equal(failed.errorCode, "IMPORT_BATCH_FAILED");
        assert.deepEqual(await films(), before);
        assert.ok(failed.items.every((i) => i.localId === null));
        await pool.query(
          "DROP TRIGGER injected_checkpoint ON tmdb_import_items; DROP FUNCTION fail_import_checkpoint()",
        );
        const done = await run({ runId: failed.runId });
        assert.equal(done.counts.inserted, 2);
        assert.equal(done.counts.failed, 0);
      },
    );

    await t.test(
      "archive races, manual matches, staff text/posters, known and unknown runtimes are protected",
      async () => {
        await pool.query(
          `INSERT INTO films(title,description,metadata_api_id,runtime_minutes,staff_managed_text,poster_media_key,artwork_url)
      VALUES ('Staff title','Staff description','tmdb:940001',120,true,$1,$2),
      ('Archive during fetch',null,'tmdb:940002',90,false,null,null),
      ('FILM: 940003!',null,null,null,true,null,null),
      ('Known runtime',null,'tmdb:940004',110,false,null,null)`,
          [
            "a".repeat(64) + ".jpg",
            "/api/media/posters/" + "a".repeat(64) + ".jpg",
          ],
        );
        const archivedBefore = (await films()).find(
          (f) => f.metadata_api_id === "tmdb:940002",
        );
        const result = await run({
          manifest: manifest([940001, 940002, 940003, 940004, 940005]),
          tmdbClient: provider({
            fetchMovieDetails: async (id) => {
              if (id === 940002)
                await pool.query(
                  "UPDATE films SET archived_at=clock_timestamp() WHERE metadata_api_id='tmdb:940002'",
                );
              return { ...movie(id), runtime: id === 940005 ? 0 : 95 };
            },
          }),
        });
        assert.equal(result.counts.skipped, 1);
        assert.equal(result.counts["needs-review"], 1);
        const rows = await films();
        const retained = rows.find((f) => f.metadata_api_id === "tmdb:940001");
        assert.equal(retained.title, "Staff title");
        assert.equal(retained.description, "Staff description");
        assert.equal(retained.runtime_minutes, 120);
        assert.equal(retained.poster_media_key, "a".repeat(64) + ".jpg");
        const archived = rows.find((f) => f.metadata_api_id === "tmdb:940002");
        assert.equal(archived.title, archivedBefore.title);
        assert.ok(archived.archived_at);
        assert.equal(
          rows.some((f) => f.metadata_api_id === "tmdb:940003"),
          false,
        );
        assert.equal(
          rows.find((f) => f.metadata_api_id === "tmdb:940004").runtime_minutes,
          110,
        );
        assert.equal(
          rows.find((f) => f.metadata_api_id === "tmdb:940005").runtime_minutes,
          null,
        );
        const before = await films();
        await run({ runId: result.runId });
        assert.deepEqual(await films(), before);
      },
    );

    await t.test(
      "changed release eligibility is an explicit skip; provider failure is retryable and redacted",
      async () => {
        const skipped = await run({
          manifest: manifest([950001, 950002]),
          tmdbClient: provider({
            fetchMovieDetails: async (id) => ({
              ...movie(id),
              adult: id === 950001,
            }),
            fetchMovieReleaseDates: async (id) => ({ id, results: [] }),
          }),
        });
        assert.deepEqual(
          skipped.items.map((i) => i.reason),
          ["ADULT_OR_VIDEO", "NO_LONGER_ELIGIBLE"],
        );
        const failed = await run({
          manifest: manifest([950003]),
          tmdbClient: provider({
            fetchMovieDetails() {
              throw Error("credential-in-error");
            },
          }),
        });
        assert.equal(failed.errorCode, "IMPORT_BATCH_FAILED");
        assert.equal(
          JSON.stringify(failed).includes("credential-in-error"),
          false,
        );
        assert.equal((await run({ runId: failed.runId })).counts.inserted, 1);
      },
    );

    await t.test(
      "one coordinator owns the connection; status remains readable and another starter refuses",
      async () => {
        const first = await run({
          manifest: manifest([960001]),
          maxBatches: 1,
        });
        let release, started;
        const gate = new Promise((r) => (release = r)),
          ready = new Promise((r) => (started = r));
        const running = repository.withCoordinator(async () => {
          started();
          await gate;
        });
        await ready;
        try {
          assert.equal(
            (await repository.status(first.runId)).coordinatorActive,
            true,
          );
          await assert.rejects(
            run({ manifest: manifest([960002]) }),
            /Another local/,
          );
        } finally {
          release();
          await running;
        }
        assert.equal(
          (await repository.status(first.runId)).coordinatorActive,
          false,
        );
      },
    );

    await t.test(
      "a simulated lost COMMIT response after real commit does not mark terminal items failed or replay them",
      async () => {
        const actualConnect = pool.connect.bind(pool);
        let armed = false,
          injected = false,
          wrapped;
        pool.connect = async () => {
          const client = await actualConnect();
          if (!wrapped) {
            wrapped = client;
            const query = client.query.bind(client);
            client.query = async (sql, values) => {
              const result = await query(sql, values);
              if (
                typeof sql === "string" &&
                sql.includes("UPDATE public.tmdb_import_items SET status=$3")
              )
                armed = true;
              if (sql === "COMMIT" && armed && !injected) {
                injected = true;
                client.query = query;
                throw Error("simulated lost response");
              }
              return result;
            };
          }
          return client;
        };
        let done;
        try {
          done = await run({ manifest: manifest([965001, 965002]) });
        } finally {
          pool.connect = actualConnect;
        }
        assert.equal(injected, true);
        assert.equal(done.status, "complete");
        assert.equal(done.counts.inserted, 2);
        assert.equal(done.counts.failed, 0);
        const again = await run({
          runId: done.runId,
          tmdbClient: provider({
            fetchConfiguration() {
              throw Error("must not replay");
            },
          }),
        });
        assert.deepEqual(again.items, done.items);
      },
    );

    await t.test(
      "cancel between batches commits progress; dead coordinator connection resumes without replay",
      async () => {
        const controller = new AbortController();
        let calls = 0;
        const cancelled = await run({
          manifest: manifest([970001, 970002]),
          batchSize: 1,
          signal: controller.signal,
          onProgress: (p) => {
            if (p.inserted === 1) controller.abort();
          },
        });
        assert.equal(cancelled.cancelled, true);
        assert.equal(cancelled.counts.inserted, 1);
        assert.equal(cancelled.remaining, 1);
        assert.equal(
          (await run({ runId: cancelled.runId })).counts.inserted,
          2,
        );
        let runId;
        await assert.rejects(
          run({
            manifest: manifest([970003, 970004]),
            batchSize: 1,
            onProgress: (p) => {
              runId = p.runId;
            },
            tmdbClient: provider({
              fetchMovieDetails: async (id) => {
                if (id === 970004) {
                  calls++;
                  await pool.query(`SELECT pg_terminate_backend(pid) FROM pg_locks WHERE locktype='advisory' AND classid=5392719::oid AND objid=1691::oid AND objsubid=2
          AND database=(SELECT oid FROM pg_database WHERE datname=current_database())`);
                }
                return movie(id);
              },
            }),
          }),
        );
        assert.equal(calls, 1);
        const status = await repository.status(runId);
        assert.equal(status.status, "interrupted");
        assert.equal(status.counts.inserted, 1);
        const resumed = await run({ runId });
        assert.equal(resumed.counts.inserted, 2);
        assert.equal(resumed.items[0].localId, status.items[0].localId);
      },
    );

    await t.test(
      "database binding and required media reject before import",
      async () => {
        const done = await run({ manifest: manifest([]) });
        await pool.query(
          "UPDATE tmdb_import_runs SET target_oid=0 WHERE id=$1",
          [done.runId],
        );
        await assert.rejects(run({ runId: done.runId }), /target identity/);
        await assert.rejects(
          run({ manifest: manifest([980001]), posterStorage: null }),
          /managed poster storage/,
        );
      },
    );

    await t.test(
      "real media validation rolls back SQL, preserves referenced bytes and retries safely",
      async (t) => {
        const directory = await mkdtemp(join(tmpdir(), "rio import media "));
        t.after(() => rm(directory, { recursive: true, force: true }));
        const storage = createPosterStorage(directory);
        const bytes = await sharp({
          create: { width: 8, height: 8, channels: 3, background: "red" },
        })
          .png()
          .toBuffer();
        const key = await storage.storeProviderOriginal(
          bytes,
          "https://image.tmdb.org/t/p/w500/existing.png",
        );
        await pool.query(
          "INSERT INTO films(title,metadata_api_id,poster_media_key,poster_source_url,artwork_url) VALUES ('Protected bytes','tmdb:981000',$1,$2,$3)",
          [
            key,
            "https://image.tmdb.org/t/p/w500/existing.png",
            `/api/media/posters/${key}`,
          ],
        );
        const before = await films();
        let downloads = 0;
        const result = await run({
          manifest: manifest([981001, 981002]),
          posterStorage: storage,
          tmdbClient: provider({
            fetchMovieDetails: async (id) => ({
              ...movie(id),
              poster_path: "/poster.png",
            }),
          }),
          downloadPoster: async () =>
            ++downloads === 1 ? bytes : Buffer.from("bad image"),
        });
        assert.equal(result.status, "failed");
        assert.equal(result.errorCode, "INVALID_POSTER");
        assert.deepEqual(await films(), before);
        assert.deepEqual(
          await readFile(join(directory, "posters", key)),
          bytes,
        );
        const done = await run({
          runId: result.runId,
          posterStorage: storage,
          tmdbClient: provider({
            fetchMovieDetails: async (id) => ({
              ...movie(id),
              poster_path: "/poster.png",
            }),
          }),
          downloadPoster: async () => bytes,
        });
        assert.equal(done.counts.inserted, 2);
        assert.deepEqual(
          await readFile(join(directory, "posters", key)),
          bytes,
        );
      },
    );

    await t.test(
      "actual CLI process killed after a committed batch resumes from saved progress; status requires no token",
      async (t) => {
        const directory = await mkdtemp(join(tmpdir(), "rio import process "));
        t.after(() => rm(directory, { recursive: true, force: true }));
        const source = manifest([990001, 990002, 990003, 990004]);
        const payload = {
          version: 1,
          mode: "preview",
          scope: "worldwide-theatrical",
          language: "en-US",
          generatedAt: "2026-12-13T10:00:00Z",
          window: source.window,
          complete: true,
          status: "complete",
          issues: [],
          pagesFetched: 1,
          providerTotalPages: 1,
          providerTotalResults: 4,
          requests: 5,
          candidatesSeen: 4,
          checkedCount: 4,
          unverifiedCount: 0,
          duplicateCount: 0,
          films: source.films.map((f) => ({
            ...f,
            metadataApiId: `tmdb:${f.tmdbId}`,
            releaseDate: "2026-12-13",
            releases: [{ country: "FI", date: "2026-12-13", type: 3 }],
          })),
          excluded: [],
        };
        const path = join(directory, "preview.json"),
          hook = join(directory, "provider.mjs"),
          marker = join(directory, "waiting");
        await writeFile(path, JSON.stringify(payload));
        await writeFile(
          hook,
          `import {writeFile} from 'node:fs/promises';
      globalThis.fetch=async (input)=>{const u=new URL(input),id=Number(u.pathname.split('/')[3]);
      if(u.pathname.endsWith('/configuration'))return Response.json({images:{secure_base_url:'https://image.tmdb.org/t/p/',poster_sizes:['w500']}});
      if(u.pathname.endsWith('/release_dates'))return Response.json({id,results:[{iso_3166_1:'FI',release_dates:[{type:3,release_date:'2026-12-13T00:00:00.000Z'}]}]});
      if(id===990003&&process.env.RIO_TEST_PAUSE){await writeFile(process.env.RIO_TEST_MARKER,'ready');await new Promise(()=>{});}
      return Response.json({id,title:'Process film '+id,overview:'Retained',poster_path:null,adult:false,video:false,runtime:95});};`,
        );
        const cli = new URL(
          "../src/features/films/importRunCli.js",
          import.meta.url,
        );
        const launch = (args, extra = {}) => {
          const child = spawn(
            process.execPath,
            ["--import", hook, fileURLToPath(cli), ...args],
            {
              cwd: directory,
              env: {
                ...process.env,
                DOTENV_CONFIG_PATH: "/dev/null",
                DATABASE_URL: url.href,
                RIO_DATABASE_MODE: mode,
                MEDIA_STORAGE_DIR: join(directory, "media"),
                TMDB_API_READ_ACCESS_TOKEN: "controlled-provider-token",
                RIO_TEST_MARKER: marker,
                ...extra,
              },
              stdio: ["ignore", "pipe", "pipe"],
            },
          );
          let out = "",
            err = "";
          child.stdout.on("data", (c) => (out += c));
          child.stderr.on("data", (c) => (err += c));
          const completed = once(child, "close").then(([code, signal]) => ({
            code,
            signal,
            out,
            err,
          }));
          return { child, completed };
        };
        const first = launch(["--preview", path, "--batch-size", "2"], {
          RIO_TEST_PAUSE: "1",
        });
        t.after(() => first.child.kill("SIGKILL"));
        let seen = false;
        for (let i = 0; i < 200; i++) {
          try {
            await readFile(marker);
            seen = true;
            break;
          } catch {
            await sleep(25);
          }
        }
        assert.equal(
          seen,
          true,
          "controlled provider should pause after first checkpoint",
        );
        first.child.kill("SIGKILL");
        const killed = await first.completed;
        assert.equal(killed.signal, "SIGKILL");
        const runId = killed.err.match(/run ([a-f0-9-]{36})/)?.[1];
        assert.ok(runId);
        const status = await launch(["--status", runId], {
          TMDB_API_READ_ACCESS_TOKEN: "",
          MEDIA_STORAGE_DIR: "",
        }).completed;
        assert.equal(status.code, 2, status.err);
        const stopped = JSON.parse(status.out);
        assert.equal(stopped.counts.inserted, 2);
        assert.equal(stopped.status, "interrupted");
        await writeFile(path, "{source changed after creation}");
        const done = await launch(["--resume", runId]).completed;
        assert.equal(done.code, 0, done.err);
        const result = JSON.parse(done.out);
        assert.equal(result.counts.inserted, 4);
        assert.deepEqual(result.items.slice(0, 2), stopped.items.slice(0, 2));
        const complete = await launch(["--status", runId], {
          TMDB_API_READ_ACCESS_TOKEN: "",
          MEDIA_STORAGE_DIR: "",
        }).completed;
        assert.equal(complete.code, 0);
      },
    );
  },
);
