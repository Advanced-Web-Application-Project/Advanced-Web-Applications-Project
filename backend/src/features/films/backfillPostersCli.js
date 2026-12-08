import "dotenv/config";
import { isAbsolute } from "node:path";
import { createDatabasePool } from "../../config/database.js";
import { loadTmdbImportConfig } from "../../config/tmdbImportConfig.js";
import { createTmdbClient } from "./tmdbClient.js";
import { createFilmImportRepository } from "./filmImportRepository.js";
import { createPosterStorage } from "./posterStorage.js";
import { backfillTmdbPosters } from "./tmdbPosterBackfill.js";
import { parseAndValidateTmdbIds } from "./filmImportService.js";

let pool;
try {
  const args = process.argv.slice(2);
  if (args.length && (args.length !== 2 || args[0] !== "--ids")) throw Error();
  const ids = args.length ? parseAndValidateTmdbIds(args[1]) : null;
  const directory = process.env.MEDIA_STORAGE_DIR?.trim();
  if (!directory || !isAbsolute(directory)) throw Error();
  const config = loadTmdbImportConfig(process.env);
  pool = createDatabasePool(config);
  const results = await backfillTmdbPosters({
    repository: createFilmImportRepository(pool, { database: config.dbName }),
    tmdbClient: createTmdbClient(config.tmdb),
    storage: createPosterStorage(directory),
    ids,
  });
  for (const result of results)
    console.log(`film_id=${result.id} poster=${result.status}`);
  if (results.some((r) => r.status === "failed" || r.status === "stale"))
    process.exitCode = 1;
} catch {
  console.error(
    "Poster backfill failed. Check isolated database configuration, TMDB access, absolute MEDIA_STORAGE_DIR and optional --ids list. Private configuration is omitted.",
  );
  process.exitCode = 1;
} finally {
  await pool?.end().catch(() => {
    console.error(
      "Poster backfill cleanup failed; private connection details are omitted.",
    );
    process.exitCode = 1;
  });
}
