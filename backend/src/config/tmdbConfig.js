export const DEFAULT_TMDB_BASE_URL = "https://api.themoviedb.org/3";
export const DEFAULT_TMDB_LANGUAGE = "en-US";
export const DEFAULT_TMDB_TIMEOUT_MS = 8000;

export class TmdbConfigError extends Error {}

// Provider-only configuration: a read-only preview needs no database credentials.
export function loadTmdbConfig(env = process.env) {
  const accessToken = env.TMDB_API_READ_ACCESS_TOKEN?.trim();
  if (!accessToken) {
    throw new TmdbConfigError(
      "TMDB_API_READ_ACCESS_TOKEN is required in the server/local environment.",
    );
  }
  let timeoutMs = DEFAULT_TMDB_TIMEOUT_MS;
  if (env.TMDB_TIMEOUT_MS !== undefined && String(env.TMDB_TIMEOUT_MS).trim()) {
    timeoutMs = Number(env.TMDB_TIMEOUT_MS);
    if (!Number.isInteger(timeoutMs) || timeoutMs < 1000 || timeoutMs > 30000) {
      throw new TmdbConfigError(
        "TMDB_TIMEOUT_MS must be an integer between 1000 and 30000.",
      );
    }
  }
  if (
    env.TMDB_API_BASE_URL &&
    env.TMDB_API_BASE_URL !== DEFAULT_TMDB_BASE_URL
  ) {
    throw new TmdbConfigError(
      "TMDB_API_BASE_URL overrides are not supported by this CLI.",
    );
  }
  return {
    accessToken,
    baseUrl: DEFAULT_TMDB_BASE_URL,
    language: DEFAULT_TMDB_LANGUAGE,
    timeoutMs,
  };
}
