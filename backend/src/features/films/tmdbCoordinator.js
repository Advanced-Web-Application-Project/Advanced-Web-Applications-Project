import {
  assertConnectedLocalTarget,
  DatabaseCommandError,
} from "../../../scripts/database/connection.js";

export const TMDB_COORDINATOR_LOCK = [5392719, 1691];

export async function identifyTmdbCoordinator(client, kind, id) {
  await client.query("SELECT set_config('application_name',$1,false)", [
    `rio-tmdb:${kind}:${id}`,
  ]);
}
export async function readTmdbCoordinator(client) {
  const row = (
    await client.query(
      `SELECT a.application_name FROM pg_locks l JOIN pg_stat_activity a ON a.pid=l.pid
    WHERE l.locktype='advisory' AND l.classid=$1::oid AND l.objid=$2::oid AND l.objsubid=2 AND l.granted
    AND l.database=(SELECT oid FROM pg_database WHERE datname=current_database()) LIMIT 1`,
      TMDB_COORDINATOR_LOCK,
    )
  ).rows[0];
  const owner = row?.application_name?.match(
    /^rio-tmdb:(import|discovery):([a-f0-9-]{36})$/,
  );
  return {
    active: Boolean(row),
    kind: owner?.[1] ?? null,
    runId: owner?.[2] ?? null,
  };
}

export async function connectLocalTmdb(pool, database) {
  const client = await pool.connect();
  try {
    await assertConnectedLocalTarget(client, database);
    return client;
  } catch (error) {
    client.release();
    throw error;
  }
}

// Ownership and all mutations use this connection; a lost session cannot leave
// another connection writing on behalf of a coordinator that no longer exists.
export async function withTmdbCoordinator(pool, database, run) {
  const client = await connectLocalTmdb(pool, database);
  let locked = false,
    broken = false,
    originalName;
  const onError = () => {
    broken = true;
  };
  client.on("error", onError);
  try {
    locked = (
      await client.query(
        "SELECT pg_try_advisory_lock($1::int,$2::int) AS locked",
        TMDB_COORDINATOR_LOCK,
      )
    ).rows[0].locked;
    if (!locked)
      throw new DatabaseCommandError(
        "Another local TMDB import or discovery is running. Read its status or retry later.",
      );
    originalName = (
      await client.query("SELECT current_setting('application_name') AS name")
    ).rows[0].name;
    return await run(client);
  } finally {
    if (originalName !== undefined)
      await client
        .query("SELECT set_config('application_name',$1,false)", [originalName])
        .catch(() => {
          broken = true;
        });
    if (locked)
      await client
        .query(
          "SELECT pg_advisory_unlock($1::int,$2::int)",
          TMDB_COORDINATOR_LOCK,
        )
        .catch(() => {
          broken = true;
        });
    client.removeListener("error", onError);
    client.release(broken);
  }
}
