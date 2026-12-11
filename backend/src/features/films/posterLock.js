// All publishers lock before creating media and keep this common lock until
// reference commit. Low-volume poster operations are serialized so sidecar
// provenance updates cannot lose a concurrently selected source URL.
export const POSTER_LOCK = [5392719, 59];
export async function lockPosterPublication(client) {
  await client.query("SELECT pg_advisory_xact_lock($1,$2)", POSTER_LOCK);
}
