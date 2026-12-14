import { assertIsolatedDevelopment } from "../../scripts/database/connection.js";
import { loadTmdbConfig } from "./tmdbConfig.js";

export function readStaffDiscoveryEnvironment(env = process.env) {
  if (![undefined, "", "0", "1"].includes(env.RIO_ENABLE_STAFF_DISCOVERY))
    throw Error("RIO_ENABLE_STAFF_DISCOVERY must be 0 or 1");
  if (env.RIO_ENABLE_STAFF_DISCOVERY !== "1") return null;
  if (env.NODE_ENV === "production")
    throw Error(
      "Staff discovery is available only in isolated local development",
    );
  const database = assertIsolatedDevelopment(
    env.DATABASE_URL,
    env.RIO_DATABASE_MODE,
  );
  let tmdb = null;
  try {
    tmdb = loadTmdbConfig(env);
  } catch {
    /* Optional capability; catalogue reads remain available. */
  }
  return { database, tmdb, localOnly: true };
}
