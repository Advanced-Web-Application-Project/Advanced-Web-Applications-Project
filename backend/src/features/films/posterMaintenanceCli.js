import "dotenv/config";
import { realpath } from "node:fs/promises";
import { isAbsolute, relative, resolve, sep } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import {
  readDatabaseUrl,
  assertIsolatedDevelopment,
} from "../../../scripts/database/connection.js";
import { createDatabasePool } from "../../config/database.js";
import { createPosterStorage, POSTER_KEY } from "./posterStorage.js";
import { createPosterMaintenanceRepository } from "./posterMaintenanceRepository.js";
import { maintainPosters } from "./posterMaintenance.js";
export function parseMaintenanceArgs(args) {
  let action = "inventory",
    apply = false,
    keys = null;
  const seen = new Set();
  for (let i = 0; i < args.length; i++) {
    const flag = args[i];
    if (seen.has(flag)) throw Error("Duplicate maintenance option");
    seen.add(flag);
    if (flag === "--apply") apply = true;
    else if (flag === "--action") {
      action = args[++i];
      if (!["inventory", "refresh", "purge"].includes(action))
        throw Error("Invalid action");
    } else if (flag === "--keys") {
      keys = args[++i]?.split(",");
      if (
        !keys?.length ||
        keys.length > 100 ||
        keys.some((k) => !POSTER_KEY.test(k)) ||
        new Set(keys).size !== keys.length
      )
        throw Error("Invalid media keys");
    } else throw Error("Unknown maintenance option");
  }
  if (action === "inventory" && apply) throw Error("Inventory is read-only");
  return { action, apply, keys };
}
export async function maintenanceConfig(env) {
  const databaseUrl = readDatabaseUrl(env),
    database = assertIsolatedDevelopment(databaseUrl, env.RIO_DATABASE_MODE);
  const directory = env.MEDIA_STORAGE_DIR?.trim();
  if (!directory || !isAbsolute(directory))
    throw Error("Absolute media directory required");
  const canonical = await realpath(directory),
    repositoryRoot = await realpath(
      fileURLToPath(new URL("../../../../", import.meta.url)),
    );
  const within = relative(repositoryRoot, canonical);
  if (
    !within ||
    (!within.startsWith("..") &&
      !isAbsolute(within) &&
      !within.startsWith(".local" + sep))
  )
    throw Error("Maintenance media must be outside the source checkout");
  return { databaseUrl, database, directory: resolve(directory) };
}
export async function runMaintenanceCli(
  args = process.argv.slice(2),
  env = process.env,
) {
  let pool,
    exitCode = 1;
  try {
    const options = parseMaintenanceArgs(args),
      config = await maintenanceConfig(env);
    pool = createDatabasePool(config);
    // Even dry-runs verify the connected server, not just the URL spelling.
    const client = await pool.connect();
    try {
      const { assertConnectedLocalTarget } =
        await import("../../../scripts/database/connection.js");
      await assertConnectedLocalTarget(client, config.database);
    } finally {
      client.release();
    }
    const report = await maintainPosters({
      ...options,
      repository: createPosterMaintenanceRepository(pool, config.database),
      storage: createPosterStorage(config.directory),
      directory: config.directory,
    });
    console.log(JSON.stringify(report, null, 2));
    exitCode = report.results.some((r) =>
      ["failed", "stale", "blocked"].includes(r.status),
    )
      ? 1
      : 0;
  } catch {
    console.error(
      "Poster maintenance failed. Check action, isolated loopback target and absolute media directory outside source. Private configuration is omitted.",
    );
    exitCode = 1;
  } finally {
    try {
      await pool?.end();
    } catch {
      console.error(
        "Poster maintenance cleanup failed; private connection details are omitted.",
      );
      exitCode = 1;
    }
  }
  return exitCode;
}
if (
  process.argv[1] &&
  pathToFileURL(resolve(process.argv[1])).href === import.meta.url
)
  process.exitCode = await runMaintenanceCli();
