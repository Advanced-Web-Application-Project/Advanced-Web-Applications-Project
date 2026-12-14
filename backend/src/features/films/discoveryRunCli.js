import { realpathSync } from "node:fs";
import { pathToFileURL } from "node:url";
import dotenv from "dotenv";
import { createDatabasePool } from "../../config/database.js";
import { loadTmdbConfig, TmdbConfigError } from "../../config/tmdbConfig.js";
import {
  readDatabaseUrl,
  assertIsolatedDevelopment,
  DatabaseCommandError,
} from "../../../scripts/database/connection.js";
import { createTmdbClient } from "./tmdbClient.js";
import {
  discoveryLimits,
  DiscoveryInputError,
} from "./tmdbReleaseDiscovery.js";
import {
  discoveryRunWindow,
  DiscoveryRunError,
} from "./tmdbDiscoveryRunContract.js";
import { createTmdbDiscoveryRunRepository } from "./tmdbDiscoveryRunRepository.js";
import {
  executeDiscoveryRun,
  exportDiscoveryPreview,
} from "./tmdbDiscoveryRunService.js";

export function parseDiscoveryRunArgs(argv) {
  if (argv.length === 1 && ["--help", "-h"].includes(argv[0]))
    return { help: true };
  const values = {},
    flags = {
      "--from": "from",
      "--through": "through",
      "--resume": "resume",
      "--status": "status",
      "--export": "export",
      "--max-pages": "maxPages",
      "--max-candidates": "maxCandidates",
      "--max-requests": "maxRequests",
      "--max-seconds": "maxSeconds",
      "--max-days": "maxDays",
      "--max-checks": "maxChecks",
    };
  for (let i = 0; i < argv.length; i++) {
    const [flag, inline, ...extra] = argv[i].split("="),
      key = flags[flag],
      value = inline ?? argv[++i];
    if (
      !key ||
      extra.length ||
      Object.hasOwn(values, key) ||
      !value ||
      value.startsWith("--")
    )
      throw new DiscoveryRunError("INVALID_DISCOVERY_RUN_OPTIONS");
    if (key.startsWith("max")) {
      if (!/^[1-9]\d*$/.test(value))
        throw new DiscoveryRunError("INVALID_DISCOVERY_RUN_OPTIONS");
      values[key] = Number(value);
    } else values[key] = value;
  }
  const actions = ["resume", "status", "export"].filter(
    (k) => values[k] !== undefined,
  );
  if (actions.length > 1)
    throw new DiscoveryRunError("INVALID_DISCOVERY_RUN_OPTIONS");
  const mode = actions[0] ?? "start",
    id = values[mode];
  if (
    mode !== "start" &&
    (!/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(id) ||
      values.from !== undefined ||
      values.through !== undefined)
  )
    throw new DiscoveryRunError("INVALID_DISCOVERY_RUN_OPTIONS");
  if (["status", "export"].includes(mode) && Object.keys(values).length !== 1)
    throw new DiscoveryRunError("INVALID_DISCOVERY_RUN_OPTIONS");
  const limits = discoveryLimits(values),
    maxDays = values.maxDays ?? 60,
    maxChecks = values.maxChecks ?? 10000;
  if (maxDays < 1 || maxDays > 60 || maxChecks < 1 || maxChecks > 10000)
    throw new DiscoveryRunError("INVALID_DISCOVERY_RUN_OPTIONS");
  if (mode === "start") discoveryRunWindow(values);
  return {
    mode,
    id,
    from: values.from,
    through: values.through,
    limits,
    maxDays,
    maxChecks,
  };
}
export async function runDiscoveryRunCli(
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
  let pool,
    exit = 1;
  try {
    const args = parseDiscoveryRunArgs(argv);
    if (args.help) {
      write(
        "Usage: npm run films:discover:run -- [--from YYYY-MM-DD --through YYYY-MM-DD] [limits]\n       npm run films:discover:run -- --resume RUN_ID [limits]\n       npm run films:discover:run -- --status RUN_ID\n       npm run films:discover:run -- --export RUN_ID\nLimits: --max-pages 1..500 --max-candidates 1..10000 (per day), --max-requests 1..11000 --max-seconds 1..1800 (per invocation), --max-days 1..60 --max-checks 1..10000.\nDefaults: past30 dates including Helsinki today + next30; 50 pages/500 candidates per day, 600 requests/120 seconds. Maximum 10000 global candidates, 16 MB, 24-hour freshness. Explicit isolated local database required; no film/media writes or scheduler. Status/export need no provider token. JSON stdout/progress stderr. Exit 0 complete, 2 unfinished/stale, 1 failure, 130 cancelled.",
      );
      return 0;
    }
    const databaseUrl = readDatabaseUrl(environment),
      database = assertIsolatedDevelopment(
        databaseUrl,
        environment.RIO_DATABASE_MODE,
      );
    const client = ["status", "export"].includes(args.mode)
      ? null
      : makeClient(loadTmdbConfig(environment));
    signal?.throwIfAborted();
    pool = makePool({ databaseUrl });
    const repository = createTmdbDiscoveryRunRepository(pool, { database });
    const result =
      args.mode === "export"
        ? await exportDiscoveryPreview(repository, args.id)
        : args.mode === "status"
          ? await repository.read(args.id)
          : await executeDiscoveryRun({
              ...args,
              repository,
              client,
              runId: args.mode === "resume" ? args.id : undefined,
              signal,
              onProgress: (p) =>
                writeError(
                  `TMDB discovery run ${p.runId}: ${p.phase}; days ${p.days?.complete ?? 0}/${p.days?.total ?? "?"}, candidates checked ${p.candidates?.checked ?? 0}.`,
                ),
            });
    write(JSON.stringify(result, null, 2));
    exit = result.cancelled
      ? 130
      : result.status === "complete"
        ? 0
        : result.status === "failed"
          ? 1
          : 2;
  } catch (error) {
    writeError(
      `TMDB discovery run failed: ${error instanceof DiscoveryInputError || error instanceof DatabaseCommandError || error instanceof TmdbConfigError ? error.message : "Provider or database operation failed; details omitted. Inspect the saved run before retrying."}`,
    );
    exit = signal?.aborted
      ? 130
      : ["STALE_DISCOVERY_RUN", "INCOMPLETE_DISCOVERY_RUN"].includes(
            error?.code,
          )
        ? 2
        : 1;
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
  const controller = new AbortController(),
    cancel = () => controller.abort();
  process.once("SIGINT", cancel);
  process.once("SIGTERM", cancel);
  try {
    process.exitCode = await runDiscoveryRunCli(process.argv.slice(2), {
      signal: controller.signal,
    });
  } finally {
    process.removeListener("SIGINT", cancel);
    process.removeListener("SIGTERM", cancel);
  }
}
