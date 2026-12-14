import { createHash } from "node:crypto";
import { requireStaffPermission } from "../staff/staffAccess.js";
import { StaffAuthError } from "../staff/staffAuthError.js";
import {
  connectLocalTmdb,
  withTmdbCoordinator,
  readTmdbCoordinator,
  identifyTmdbCoordinator,
} from "./tmdbCoordinator.js";
import { createTmdbDiscoveryRunRepository } from "./tmdbDiscoveryRunRepository.js";
import { executeDiscoveryRun } from "./tmdbDiscoveryRunService.js";
import {
  discoveryRunWindow,
  assertDiscoveryRunFresh,
} from "./tmdbDiscoveryRunContract.js";
import { createTmdbClient } from "./tmdbClient.js";
import { reviewUuid } from "./filmImportReviewService.js";

const fail = (status, code, message) => {
  throw new StaffAuthError(status, code, message);
};
const invalid = () =>
  fail(400, "INVALID_SCAN_REQUEST", "Review the release scan request.");
const unavailable = () =>
  fail(503, "SCAN_UNAVAILABLE", "Release scans are not available here.");
const hash = (value) =>
  createHash("sha256").update(JSON.stringify(value)).digest("hex");
export async function authorizeScanActor(client, actor) {
  const row = (
    await client.query(
      "SELECT id FROM public.users WHERE id=$1 AND role='administrator' AND permitted_city_id IS NULL AND is_enabled AND session_version=$2 FOR SHARE",
      [actor.userId, actor.sessionVersion],
    )
  ).rows[0];
  if (!row)
    fail(
      403,
      "STAFF_FORBIDDEN",
      "Your permission to run this scan has changed.",
    );
}
function receipt(row, owner) {
  const live =
    owner?.active && owner.kind === "discovery" && owner.runId === row.run_id;
  return {
    requestId: row.request_id,
    runId: row.run_id,
    action: row.action,
    state:
      ["accepted", "running"].includes(row.state) && !live
        ? "interrupted"
        : row.state,
    acceptedAt: row.accepted_at.toISOString(),
  };
}
export function createStaffDiscoveryService(
  pool,
  config,
  {
    client: injectedClient,
    limits,
    maxDays,
    maxChecks,
    now = () => new Date(),
  } = {},
) {
  const tasks = new Set();
  let closing = false;
  const provider =
    injectedClient ?? (config?.tmdb ? createTmdbClient(config.tmdb) : null);
  async function localRead(read) {
    if (!config?.localOnly || !provider || closing) unavailable();
    const client = await connectLocalTmdb(pool, config.database);
    try {
      // Probe the additive feature schema without creating/adopting anything.
      await client.query(
        "SELECT actor_id,request_id,state FROM public.staff_discovery_commands LIMIT 0",
      );
      return await read(client);
    } catch (error) {
      if (["42P01", "42703"].includes(error.code)) unavailable();
      throw error;
    } finally {
      client.release();
    }
  }
  async function find(client, actor, requestId) {
    return (
      await client.query(
        "SELECT * FROM staff_discovery_commands WHERE actor_id=$1 AND request_id=$2",
        [actor.userId, requestId],
      )
    ).rows[0];
  }
  async function capabilities(runId, actor) {
    requireStaffPermission(actor, "films:write");
    if (runId !== undefined && !reviewUuid.test(runId)) invalid();
    const window = discoveryRunWindow({ now: now() });
    try {
      return await localRead(async (client) => {
        const owner = await readTmdbCoordinator(client);
        let canResume = false;
        if (runId) {
          const repository = createTmdbDiscoveryRunRepository(pool, {
            database: config.database,
          });
          const run = await repository
            .read(runId, { now: now() })
            .catch(() => null);
          canResume =
            !!run &&
            ["interrupted", "failed", "pending"].includes(run.status) &&
            !owner.active;
        }
        return {
          available: true,
          busy: owner.active,
          window,
          maxSeconds: 120,
          maxRequests: 600,
          canResume,
        };
      });
    } catch (error) {
      if (error instanceof StaffAuthError && error.status !== 503) throw error;
      return {
        available: false,
        busy: false,
        window,
        maxSeconds: 120,
        maxRequests: 600,
        canResume: false,
      };
    }
  }
  async function getReceipt(requestId, actor) {
    requireStaffPermission(actor, "films:write");
    if (!reviewUuid.test(requestId)) invalid();
    return localRead(async (client) => {
      const row = await find(client, actor, requestId);
      if (!row)
        fail(
          404,
          "SCAN_REQUEST_NOT_FOUND",
          "This scan request was not found. Check again before starting another scan.",
        );
      return receipt(row, await readTmdbCoordinator(client));
    });
  }
  async function submit(action, runId, body, actor) {
    requireStaffPermission(actor, "films:write");
    if (runId !== null && !reviewUuid.test(runId)) invalid();
    const fields =
      action === "start" ? ["requestId", "from", "through"] : ["requestId"];
    if (
      !body ||
      typeof body !== "object" ||
      Array.isArray(body) ||
      Object.keys(body).length !== fields.length ||
      fields.some((key) => !Object.hasOwn(body, key)) ||
      !reviewUuid.test(body.requestId)
    )
      invalid();
    let window;
    if (action === "start") {
      try {
        window = discoveryRunWindow({ from: body.from, through: body.through });
      } catch {
        invalid();
      }
    }
    const digest = hash([
      action,
      runId,
      action === "start" ? [window.from, window.through] : null,
    ]);
    const existing = await localRead(async (client) => {
      const row = await find(client, actor, body.requestId);
      if (!row) return null;
      if (row.input_sha256 !== digest)
        fail(
          409,
          "SCAN_REQUEST_CONFLICT",
          "This request identity was used for a different scan.",
        );
      return receipt(row, await readTmdbCoordinator(client));
    });
    if (existing) return existing;
    const controller = new AbortController();
    let resolveAdmission, rejectAdmission;
    const admission = new Promise((resolve, reject) => {
      resolveAdmission = resolve;
      rejectAdmission = reject;
    });
    const entry = { controller, promise: null };
    tasks.add(entry);
    entry.promise = (async () => {
      let accepted = false;
      try {
        await withTmdbCoordinator(pool, config.database, async (client) => {
          if (closing) unavailable();
          // Retry under the coordinator: a parallel identical request may have committed.
          const duplicate = await find(client, actor, body.requestId);
          if (duplicate) {
            if (duplicate.input_sha256 !== digest)
              fail(
                409,
                "SCAN_REQUEST_CONFLICT",
                "This request identity was used for a different scan.",
              );
            resolveAdmission(
              receipt(duplicate, await readTmdbCoordinator(client)),
            );
            return;
          }
          if (action === "start") {
            const proposed = discoveryRunWindow({ now: now() });
            if (
              window.from !== proposed.from ||
              window.through !== proposed.through
            )
              fail(
                409,
                "SCAN_WINDOW_CHANGED",
                "The release dates changed. Review the new scan window.",
              );
          }
          const repository = createTmdbDiscoveryRunRepository(pool, {
            database: config.database,
            ownedClient: client,
            authorize: (connection) => authorizeScanActor(connection, actor),
          });
          await repository.withCoordinator(async (session) => {
            let id = runId;
            await client.query("BEGIN");
            try {
              await client.query("SET LOCAL lock_timeout='5s'");
              await client.query("SET LOCAL statement_timeout='10s'");
              await authorizeScanActor(client, actor);
              if (action === "start") id = await session.create(window, true);
              else {
                const run = await session.getRun(id);
                assertDiscoveryRunFresh(run.createdAt, now());
                const state = await session.status(id, now());
                if (state.status === "complete")
                  fail(409, "SCAN_COMPLETE", "This scan is already finished.");
              }
              // Only orphaned web command receipts for this run are reconciled.
              await client.query(
                "UPDATE staff_discovery_commands SET state='interrupted',ended_at=clock_timestamp(),outcome='OWNER_LOST' WHERE run_id=$1 AND state IN ('accepted','running')",
                [id],
              );
              await client.query(
                "INSERT INTO staff_discovery_commands(actor_id,request_id,run_id,actor_version,action,input_sha256,state,started_at) VALUES($1,$2,$3,$4,$5,$6,'running',clock_timestamp())",
                [
                  actor.userId,
                  body.requestId,
                  id,
                  actor.sessionVersion,
                  action,
                  digest,
                ],
              );
              await identifyTmdbCoordinator(client, "discovery", id);
              await client.query("COMMIT");
            } catch (error) {
              await client.query("ROLLBACK").catch(() => {});
              throw error;
            }
            accepted = true;
            const row = await find(client, actor, body.requestId);
            resolveAdmission(
              receipt(row, { active: true, kind: "discovery", runId: id }),
            );
            const connectionLost = () => controller.abort();
            client.on("error", connectionLost);
            try {
              const result = await executeDiscoveryRun({
                repository: { withCoordinator: (run) => run(session) },
                client: provider,
                runId: id,
                signal: controller.signal,
                limits,
                maxDays,
                maxChecks,
                now,
              });
              await client.query(
                "UPDATE staff_discovery_commands SET state=$3,ended_at=clock_timestamp(),outcome=$4 WHERE actor_id=$1 AND request_id=$2",
                [
                  actor.userId,
                  body.requestId,
                  ["complete", "failed"].includes(result.status)
                    ? result.status
                    : "interrupted",
                  result.errorCode ?? null,
                ],
              );
            } catch {
              await session
                .mark(id, "interrupted", "STAFF_SCAN_STOPPED")
                .catch(() => {});
              await client
                .query(
                  "UPDATE staff_discovery_commands SET state='interrupted',ended_at=clock_timestamp(),outcome='STAFF_SCAN_STOPPED' WHERE actor_id=$1 AND request_id=$2",
                  [actor.userId, body.requestId],
                )
                .catch(() => {});
            } finally {
              client.removeListener("error", connectionLost);
            }
          });
        });
      } catch (error) {
        if (accepted)
          rejectAdmission(
            new StaffAuthError(
              503,
              "SCAN_UNAVAILABLE",
              "The scan request could not be confirmed. Check its saved status.",
            ),
          );
        if (!accepted) {
          // A competing identical request may have committed before lock refusal.
          try {
            const saved = await localRead(async (client) => {
              const row = await find(client, actor, body.requestId);
              if (!row) return null;
              if (row.input_sha256 !== digest)
                fail(
                  409,
                  "SCAN_REQUEST_CONFLICT",
                  "This request identity was used for a different scan.",
                );
              return receipt(row, await readTmdbCoordinator(client));
            });
            if (saved) {
              resolveAdmission(saved);
              return;
            }
          } catch (savedError) {
            rejectAdmission(savedError);
            return;
          }
          if (error instanceof StaffAuthError) rejectAdmission(error);
          else if (error.message?.startsWith("Another local TMDB"))
            rejectAdmission(
              new StaffAuthError(
                409,
                "SCAN_BUSY",
                "Another catalogue task is running.",
              ),
            );
          else if (
            [
              "STALE_DISCOVERY_RUN",
              "FUTURE_DISCOVERY_RUN",
              "DISCOVERY_TARGET_OR_VERSION_MISMATCH",
            ].includes(error.code)
          )
            rejectAdmission(
              new StaffAuthError(
                409,
                "SCAN_NOT_RESUMABLE",
                "This scan cannot be resumed. Review its saved state.",
              ),
            );
          else
            rejectAdmission(
              new StaffAuthError(
                503,
                "SCAN_UNAVAILABLE",
                "The scan request could not be confirmed. Check its status before trying again.",
              ),
            );
        }
      } finally {
        tasks.delete(entry);
      }
    })();
    return admission;
  }
  return {
    capabilities,
    getReceipt,
    start: (body, actor) => submit("start", null, body, actor),
    resume: (id, body, actor) => submit("resume", id, body, actor),
    async close() {
      closing = true;
      for (const task of tasks) task.controller.abort();
      await Promise.allSettled([...tasks].map((task) => task.promise));
    },
  };
}
