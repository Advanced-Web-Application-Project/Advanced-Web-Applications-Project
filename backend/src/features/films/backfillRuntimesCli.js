import "dotenv/config";
import { createDatabasePool } from "../../config/database.js";
import { loadTmdbImportConfig } from "../../config/tmdbImportConfig.js";
import { createTmdbClient } from "./tmdbClient.js";
import { createFilmImportRepository } from "./filmImportRepository.js";
import { backfillTmdbRuntimes } from "./tmdbRuntimeBackfill.js";
import { parseAndValidateTmdbIds } from "./filmImportService.js";

let pool;
try {
  const args = process.argv.slice(2);
  if (args.length && (args.length !== 2 || args[0] !== "--ids")) throw Error();
  const ids = args.length ? parseAndValidateTmdbIds(args[1]) : null;
  const config = loadTmdbImportConfig(process.env);
  pool = createDatabasePool(config);
  const results = await backfillTmdbRuntimes({
    repository: createFilmImportRepository(pool, { database: config.dbName }),
    tmdbClient: createTmdbClient(config.tmdb),
    ids,
  });
  for (const result of results)
    console.log(
      `film_id=${result.id} runtime=${result.status}${result.status === "stored" ? ` minutes=${result.runtimeMinutes}` : ""}`,
    );
  if (results.some((r) => r.status === "failed" || r.status === "stale"))
    process.exitCode = 1;
} catch {
  console.error(
    "Runtime backfill failed. Check isolated database configuration, TMDB access and optional --ids list. Private configuration is omitted.",
  );
  process.exitCode = 1;
} finally {
  await pool?.end().catch(() => {
    process.exitCode = 1;
  });
}
