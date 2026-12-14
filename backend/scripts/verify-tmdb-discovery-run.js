import dotenv from "dotenv";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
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
import {
  discoveryRunWindow,
  windowDates,
} from "../src/features/films/tmdbDiscoveryRunContract.js";
import { validateImportPreview } from "../src/features/films/tmdbImportManifest.js";
import { startServer } from "../src/server.js";

dotenv.config({ quiet: true, path: process.env.DOTENV_CONFIG_PATH ?? ".env" });
const cwd = fileURLToPath(new URL("../", import.meta.url));
let admin,
  client,
  runtime,
  directory,
  database,
  created = false,
  evidence,
  child;
const flags = process.argv.slice(2);
const keepFailed = flags.includes("--keep-failed"),
  sampleOnly = flags.includes("--sample-only");
const cancel = () => child?.kill("SIGTERM");
process.once("SIGINT", cancel);
process.once("SIGTERM", cancel);
try {
  const config = loadTmdbImportConfig();
  assert.ok(
    flags.length === new Set(flags).size &&
      flags.every((f) => ["--keep-failed", "--sample-only"].includes(f)),
    "Use --sample-only for separate two-day integration or --keep-failed for a private diagnostic fixture.",
  );
  const initial = discoveryRunWindow(),
    initialDates = windowDates(initial);
  const window = sampleOnly
      ? discoveryRunWindow({
          from: initialDates[initialDates.length - 31],
          through: initialDates[initialDates.length - 30],
        })
      : initial,
    dates = windowDates(window);
  directory = await mkdtemp(join(tmpdir(), "rio discovery live "));
  admin = createClient(config.databaseUrl);
  await admin.connect();
  await assertConnectedLocalTarget(admin, config.dbName);
  database = `rio_test_discovery_live_${randomUUID().replaceAll("-", "")}`;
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
  const env = {
    ...process.env,
    DATABASE_URL: url.href,
    RIO_DATABASE_MODE: "isolated-development",
    MEDIA_STORAGE_DIR: join(directory, "media"),
  };
  const cli = (script, args, extra = {}) =>
    new Promise((resolve, reject) => {
      child = spawn(process.execPath, [script, ...args], {
        cwd,
        env: { ...env, ...extra },
        stdio: ["ignore", "pipe", "pipe"],
      });
      let output = "",
        bytes = 0;
      const timer = setTimeout(() => child.kill("SIGTERM"), 1900000);
      child.stdout.on("data", (data) => {
        bytes += data.length;
        if (bytes > 20 * 1024 * 1024) child.kill("SIGTERM");
        else output += data;
      });
      child.stderr.on("data", (data) => process.stderr.write(data));
      child.on("error", () => {
        clearTimeout(timer);
        reject(Error("Verification child failed"));
      });
      child.on("close", (code) => {
        clearTimeout(timer);
        child = null;
        try {
          resolve({ code, data: output ? JSON.parse(output) : null });
        } catch {
          reject(Error("Verification JSON failed"));
        }
      });
    });
  const script = "src/features/films/discoveryRunCli.js";
  const first = await cli(script, [
    "--from",
    window.from,
    "--through",
    window.through,
    "--max-days",
    "1",
    "--max-candidates",
    "10000",
    "--max-pages",
    "500",
  ]);
  assert.equal(first.code, 2);
  assert.equal(first.data.days.complete, 1);
  assert.equal(first.data.candidates.checked, 0);
  console.error(
    `Actual provider verification database=${database} discovery=${first.data.runId}; frozen ${window.from} through ${window.through}.`,
  );
  let state = first;
  for (let i = 0; i < 8 && state.data?.status !== "complete"; i++) {
    state = await cli(script, [
      "--resume",
      first.data.runId,
      "--max-pages",
      "500",
      "--max-candidates",
      "10000",
      "--max-requests",
      "11000",
      "--max-seconds",
      "1800",
    ]);
    console.error(
      JSON.stringify({
        status: state.data?.status,
        errorCode: state.data?.errorCode,
        phase: state.data?.phase,
        days: state.data?.days,
        candidates: state.data?.candidates,
      }),
    );
    if (!state.data || !["complete", "interrupted"].includes(state.data.status))
      break;
  }
  assert.equal(state.code, 0);
  assert.equal(state.data.status, "complete");
  assert.equal(state.data.days.complete, dates.length);
  const exported = await cli(script, ["--export", first.data.runId], {
    TMDB_API_READ_ACCESS_TOKEN: "",
  });
  assert.equal(exported.code, 0);
  validateImportPreview(exported.data);
  assert.equal(exported.data.days.length, dates.length);
  const replay = await cli(script, ["--resume", first.data.runId], {
    TMDB_API_READ_ACCESS_TOKEN: "unused-for-complete-run",
  });
  assert.equal(replay.code, 0);
  assert.equal(replay.data.requestAttempts, state.data.requestAttempts);
  assert.equal(
    (await client.query("SELECT count(*)::int AS n FROM films")).rows[0].n,
    0,
  );
  // A separate complete two-day preview proves compatibility with the actual
  // importer without importing the entire worldwide catalogue as a side effect.
  const near = initialDates[initialDates.length - 31],
    next = initialDates[initialDates.length - 30];
  const small = sampleOnly
    ? state
    : await cli(script, [
        "--from",
        near,
        "--through",
        next,
        "--max-candidates",
        "10000",
        "--max-pages",
        "500",
        "--max-seconds",
        "1800",
      ]);
  assert.equal(small.code, 0);
  const sample = await cli(script, ["--export", small.data.runId], {
    TMDB_API_READ_ACCESS_TOKEN: "",
  });
  assert.equal(sample.code, 0);
  assert.ok(
    sample.data.films.length > 0 && sample.data.films.length <= 60,
    "Two-day import fixture must contain1–60eligible films.",
  );
  const path = join(directory, "preview.json");
  await writeFile(path, JSON.stringify(sample.data), { mode: 0o600 });
  const imported = await cli("src/features/films/importRunCli.js", [
    "--preview",
    path,
    "--batch-size",
    "10",
    "--max-batches",
    "10",
  ]);
  assert.equal(imported.code, 0);
  assert.equal(imported.data.counts.inserted, sample.data.films.length);
  const rows = (await client.query("SELECT * FROM films ORDER BY id")).rows;
  const rerun = await cli(
    "src/features/films/importRunCli.js",
    ["--resume", imported.data.runId],
    { TMDB_API_READ_ACCESS_TOKEN: "unused-for-completed-run" },
  );
  assert.equal(rerun.code, 0);
  assert.deepEqual(
    (await client.query("SELECT * FROM films ORDER BY id")).rows,
    rows,
  );
  runtime = await startServer({
    config: {
      databaseUrl: url.href,
      frontendUrl: "http://localhost:5173",
      port: 0,
      mediaDirectory: env.MEDIA_STORAGE_DIR,
    },
    host: "127.0.0.1",
  });
  const actualFetch = globalThis.fetch;
  let blocked = 0,
    posterReads = 0;
  globalThis.fetch = (input, options) => {
    if (new URL(input).hostname !== "127.0.0.1") {
      blocked++;
      throw Error("Provider offline");
    }
    return actualFetch(input, options);
  };
  try {
    const base = `http://127.0.0.1:${runtime.server.address().port}`,
      list = await (await fetch(base + "/api/films")).json();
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
    assert.equal(blocked, 0);
    assert.ok(posterReads > 0);
  } finally {
    globalThis.fetch = actualFetch;
  }
  evidence = {
    verified: true,
    provider: "actual TMDB",
    scope: sampleOnly ? "two-day-integration" : "sixty-day-discovery",
    window,
    days: dates.length,
    candidates: exported.data.candidatesSeen,
    qualified: exported.data.films.length,
    excluded: exported.data.excluded.length,
    overlapCount: exported.data.overlapCount,
    requestAttempts: exported.data.requestAttempts,
    interruptedAndResumed: true,
    completedResumeMadeNoRequests: true,
    discoveryWroteNoFilms: true,
    sampleWindow: sample.data.window,
    imported: rows.length,
    posterReads,
    stableImportResume: true,
    retainedApiWithoutProvider: true,
    disposableDatabaseRemoved: true,
  };
} catch {
  console.error(
    "Actual discovery verification failed; saved run progress/errors above distinguish provider incompleteness from successful traversal. No synthetic success substituted.",
  );
  process.exitCode = 1;
} finally {
  await runtime?.shutdown();
  await client?.end();
  try {
    if (created && !(keepFailed && process.exitCode))
      await admin.query(`DROP DATABASE ${database} WITH (FORCE)`);
    else if (created)
      console.error(
        `Retained disposable diagnostic database=${database} directory=${directory}; remove after verification.`,
      );
  } finally {
    await admin?.end();
    if (directory && !(keepFailed && process.exitCode))
      await rm(directory, { recursive: true, force: true });
  }
  process.removeListener("SIGINT", cancel);
  process.removeListener("SIGTERM", cancel);
}
if (evidence && !process.exitCode)
  console.log(JSON.stringify(evidence, null, 2));
