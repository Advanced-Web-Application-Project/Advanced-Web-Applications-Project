import {
  assertIsolatedDevelopment,
  DatabaseCommandError,
  readDatabaseUrl,
} from "../../scripts/database/connection.js";
import { loadTmdbConfig } from "./tmdbConfig.js";

export {
  DEFAULT_TMDB_BASE_URL,
  DEFAULT_TMDB_LANGUAGE,
  DEFAULT_TMDB_TIMEOUT_MS,
} from "./tmdbConfig.js";

export function loadTmdbImportConfig(env = process.env) {
  const databaseUrl = readDatabaseUrl(env);
  const dbName = assertIsolatedDevelopment(databaseUrl, env.RIO_DATABASE_MODE);

  try {
    return { databaseUrl, dbName, tmdb: loadTmdbConfig(env) };
  } catch (error) {
    throw new DatabaseCommandError(error.message);
  }
}
