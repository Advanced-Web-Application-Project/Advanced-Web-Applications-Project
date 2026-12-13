import { realpathSync } from "node:fs";
import { isAbsolute } from "node:path";
import { pathToFileURL } from "node:url";
import dotenv from "dotenv";
import { createDatabasePool } from "../../config/database.js";
import { loadTmdbConfig, TmdbConfigError } from "../../config/tmdbConfig.js";
import {
  assertIsolatedDevelopment,
  readDatabaseUrl,
  DatabaseCommandError,
} from "../../../scripts/database/connection.js";
import { createPosterStorage } from "./posterStorage.js";
import { createTmdbClient } from "./tmdbClient.js";
import {
  ImportRunInputError,
  parseImportRunArgs,
  readImportPreview,
} from "./tmdbImportManifest.js";
import { createTmdbImportRunRepository } from "./tmdbImportRunRepository.js";
import { executeTmdbImportRun } from "./tmdbImportRunService.js";

export async function runImportRunCli(
  argv,
  {
    environment = process.env,
    signal,
    write = console.log,
    writeError = console.error,
    makePool = createDatabasePool,
    makeClient = createTmdbClient,
  } = {},
) {
  let pool;
  let exit = 1;
  try {
    const args = parseImportRunArgs(argv);
    if (args.help) {
      write(
        "Usage: npm run films:sync -- --preview FILE [--batch-size 1..10] [--max-batches 1..1000]\n       npm run films:sync -- --resume RUN_ID [--max-batches 1..1000]\n       npm run films:sync -- --status RUN_ID\nLocal isolated database only. Complete previews only; no scheduler. Defaults: 10 films/batch, 10 batches/invocation. Resume uses the saved worklist. JSON stdout; progress stderr. Exit 0 complete without review, 2 unfinished/review, 1 failure, 130 cancelled. Status needs no provider token or media directory.",
      );
      return 0;
    }
    const manifest =
      args.mode === "preview" ? await readImportPreview(args.value) : null;
    const databaseUrl = readDatabaseUrl(environment);
    const database = assertIsolatedDevelopment(
      databaseUrl,
      environment.RIO_DATABASE_MODE,
    );
    let tmdbClient, posterStorage;
    if (args.mode !== "status") {
      const directory = environment.MEDIA_STORAGE_DIR?.trim();
      if (!directory || !isAbsolute(directory))
        throw new ImportRunInputError(
          "MEDIA_STORAGE_DIR must name an absolute managed media directory.",
        );
      tmdbClient = makeClient(loadTmdbConfig(environment));
      posterStorage = createPosterStorage(directory);
    }
    signal?.throwIfAborted();
    pool = makePool({ databaseUrl });
    const repository = createTmdbImportRunRepository(pool, { database });
    const result =
      args.mode === "status"
        ? await repository.status(args.value)
        : await executeTmdbImportRun({
            repository,
            manifest,
            runId: args.mode === "resume" ? args.value : undefined,
            batchSize: args.batchSize,
            maxBatches: args.maxBatches,
            tmdbClient,
            posterStorage,
            signal,
            onProgress: (progress) =>
              writeError(
                `TMDB import run ${progress.runId}; use --status or --resume with this ID.`,
              ),
          });
    write(JSON.stringify(result, null, 2));
    exit = result.cancelled
      ? 130
      : result.status === "failed"
        ? 1
        : result.status === "complete" && !result.counts["needs-review"]
          ? 0
          : 2;
  } catch (error) {
    writeError(
      `TMDB import run failed: ${error instanceof ImportRunInputError || error instanceof DatabaseCommandError || error instanceof TmdbConfigError ? error.message : "Provider, media or database operation failed; details omitted. Inspect the saved run before retrying."}`,
    );
    exit = signal?.aborted ? 130 : 1;
  } finally {
    if (pool)
      try {
        await pool.end();
      } catch {
        writeError("Database cleanup failed; details omitted.");
        exit = 1;
      }
  }
  return exit;
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href
) {
  dotenv.config({
    quiet: true,
    path: process.env.DOTENV_CONFIG_PATH ?? ".env",
  });
  const controller = new AbortController();
  const cancel = () => controller.abort();
  process.once("SIGINT", cancel);
  process.once("SIGTERM", cancel);
  try {
    process.exitCode = await runImportRunCli(process.argv.slice(2), {
      signal: controller.signal,
    });
  } finally {
    process.removeListener("SIGINT", cancel);
    process.removeListener("SIGTERM", cancel);
  }
}
