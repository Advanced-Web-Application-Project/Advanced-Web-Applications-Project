import dotenv from "dotenv";
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { mkdtemp, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { randomUUID } from "node:crypto";
import { loadTmdbImportConfig } from "../src/config/tmdbImportConfig.js";
import {
  createClient,
  assertConnectedLocalTarget,
} from "./database/connection.js";
import { migrateDatabase } from "./database/migrate.js";
import { discoveryWindow } from "../src/features/films/tmdbReleaseDiscovery.js";
import { validateImportPreview } from "../src/features/films/tmdbImportManifest.js";
import { startServer } from "../src/server.js";

dotenv.config({ quiet: true, path: process.env.DOTENV_CONFIG_PATH ?? ".env" });
const execute = promisify(execFile),
  cwd = fileURLToPath(new URL("../", import.meta.url));
let admin, client, runtime, directory, database, evidence;
let created = false;
try {
  const args = process.argv.slice(2);
  if (args.length && (args.length !== 2 || args[0] !== "--date"))
    throw Error("Use only --date YYYY-MM-DD, or omit it for Helsinki today.");
  const today =
    args[1] ??
    new Intl.DateTimeFormat("en-CA", {
      timeZone: "Europe/Helsinki",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    }).format(new Date());
  discoveryWindow({ from: today, through: today });
  const config = loadTmdbImportConfig();
  directory = await mkdtemp(join(tmpdir(), "rio live import run "));
  const cli = async (script, args, environment = {}) => {
    try {
      return JSON.parse(
        (
          await execute(process.execPath, [script, ...args], {
            cwd,
            timeout: 180000,
            maxBuffer: 20 * 1024 * 1024,
            env: { ...process.env, ...environment },
          })
        ).stdout,
      );
    } catch {
      throw Error(
        "Live CLI verification failed; provider/connection output omitted. Inspect credentials, connectivity and migrations privately.",
      );
    }
  };
  // Preview and eligibility come from actual TMDB, never a fixture or pinned ID list.
  const preview = await cli("src/features/films/discoverTmdbCli.js", [
    "--from",
    today,
    "--through",
    today,
  ]);
  const manifest = validateImportPreview(preview);
  assert.ok(
    manifest.films.length > 1 && manifest.films.length <= 20,
    "Choose a complete one-day preview with 2–20 eligible films for bounded verification.",
  );
  const path = join(directory, "preview.json");
  await writeFile(path, JSON.stringify(preview), { mode: 0o600 });
  admin = createClient(config.databaseUrl);
  await admin.connect();
  await assertConnectedLocalTarget(admin, config.dbName);
  database = `rio_test_tmdb_run_live_${randomUUID().replaceAll("-", "")}`;
  const url = new URL(config.databaseUrl);
  url.pathname = `/${database}`;
  await admin.query(`CREATE DATABASE ${database}`);
  created = true;
  await migrateDatabase({
    databaseUrl: url.href,
    mode: "isolated-development",
  });
  client = createClient(url.href);
  await client.connect();
  const environment = {
    DATABASE_URL: url.href,
    RIO_DATABASE_MODE: "isolated-development",
    MEDIA_STORAGE_DIR: join(directory, "media"),
  };
  // Exit 2 is expected after a deliberately limited first batch.
  let first;
  try {
    await execute(
      process.execPath,
      [
        "src/features/films/importRunCli.js",
        "--preview",
        path,
        "--batch-size",
        "1",
        "--max-batches",
        "1",
      ],
      { cwd, timeout: 60000, env: { ...process.env, ...environment } },
    );
    throw Error("Expected interrupted first batch");
  } catch (error) {
    if (error.code !== 2)
      throw Error("Bounded real-provider import failed; child output omitted.");
    first = JSON.parse(error.stdout);
  }
  assert.equal(first.status, "interrupted");
  assert.equal(first.counts.inserted, 1);
  const done = await cli(
    "src/features/films/importRunCli.js",
    ["--resume", first.runId, "--max-batches", "1000"],
    environment,
  );
  assert.equal(done.status, "complete");
  assert.equal(done.counts.inserted, manifest.films.length);
  const rows = (await client.query("SELECT * FROM films ORDER BY id")).rows;
  const repeat = await cli(
    "src/features/films/importRunCli.js",
    ["--resume", first.runId],
    {
      ...environment,
      TMDB_API_READ_ACCESS_TOKEN: "not-used-for-completed-run",
    },
  );
  assert.deepEqual(repeat.items, done.items);
  const status = await cli(
    "src/features/films/importRunCli.js",
    ["--status", first.runId],
    { ...environment, TMDB_API_READ_ACCESS_TOKEN: "", MEDIA_STORAGE_DIR: "" },
  );
  assert.deepEqual(status.items, done.items);
  assert.deepEqual(
    (await client.query("SELECT * FROM films ORDER BY id")).rows,
    rows,
  );
  runtime = await startServer({
    config: {
      databaseUrl: url.href,
      frontendUrl: "http://localhost:5173",
      port: 0,
      mediaDirectory: environment.MEDIA_STORAGE_DIR,
    },
    host: "127.0.0.1",
  });
  const actualFetch = globalThis.fetch;
  let upstreamAttempts = 0,
    posterReads = 0;
  globalThis.fetch = (input, options) => {
    if (new URL(input).hostname !== "127.0.0.1") {
      upstreamAttempts++;
      throw Error("Provider offline");
    }
    return actualFetch(input, options);
  };
  try {
    const base = `http://127.0.0.1:${runtime.server.address().port}`;
    const list = await (await fetch(base + "/api/films")).json();
    assert.equal(list.data.length, rows.length);
    for (const film of rows) {
      const detail = await (await fetch(`${base}/api/films/${film.id}`)).json();
      assert.equal(detail.data.title, film.title);
      if (film.poster_media_key) {
        const image = await fetch(base + film.artwork_url);
        assert.equal(image.status, 200);
        assert.ok((await image.arrayBuffer()).byteLength);
        posterReads++;
      }
    }
    assert.equal(upstreamAttempts, 0);
    assert.ok(
      posterReads > 0,
      "Actual provider posters must be retained and served locally.",
    );
  } finally {
    globalThis.fetch = actualFetch;
  }
  evidence = {
    verified: true,
    provider: "actual TMDB discovery/details/releases/posters",
    date: today,
    previewCandidates: preview.checkedCount,
    imported: rows.length,
    posterReads,
    interruptedAndResumed: true,
    completedRerunUnchanged: true,
    retainedApiWithoutProvider: true,
    disposableDatabaseRemoved: true,
  };
} catch (error) {
  console.error(
    error instanceof assert.AssertionError
      ? "Live import run verification assertion failed; details omitted."
      : "Live import run verification failed; inspect token, complete preview, connectivity and isolated target privately.",
  );
  process.exitCode = 1;
} finally {
  await runtime?.shutdown();
  await client?.end();
  try {
    if (created) await admin.query(`DROP DATABASE ${database} WITH (FORCE)`);
  } finally {
    await admin?.end();
    if (directory) await rm(directory, { recursive: true, force: true });
  }
}
if (evidence && !process.exitCode)
  console.log(JSON.stringify(evidence, null, 2));
