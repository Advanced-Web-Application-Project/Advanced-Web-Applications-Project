import { fork } from "node:child_process";
import { once } from "node:events";
import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { setTimeout as sleep } from "node:timers/promises";
import { createStaffMvpFixture } from "../scripts/verification/staff-mvp-fixture.js";
import { startServer } from "../src/server.js";
import { readStaffDiscoveryEnvironment } from "../src/config/staffDiscoveryConfig.js";
import { createStaffDiscoveryService } from "../src/features/films/staffDiscoveryService.js";
import { createTmdbDiscoveryRunRepository } from "../src/features/films/tmdbDiscoveryRunRepository.js";
import { withTmdbCoordinator } from "../src/features/films/tmdbCoordinator.js";
import { createStaffActor } from "../src/features/staff/staffAccess.js";
import { migrateDatabase } from "../scripts/database/migrate.js";
const origin = "http://127.0.0.1:5174";
const mode = "isolated-development";
function deferred() {
  let resolve;
  const promise = new Promise((r) => (resolve = r));
  return { promise, resolve };
}
async function until(read, check) {
  for (let n = 0; n < 150; n++) {
    const value = await read();
    if (check(value)) return value;
    await sleep(20);
  }
  throw Error("Timed out waiting for scan checkpoint");
}
test("scan capability is opt-in and rejects production, remote and alternate-provider configuration", () => {
  assert.equal(readStaffDiscoveryEnvironment({}), null);
  for (const env of [
    { NODE_ENV: "production" },
    { DATABASE_URL: "postgresql://u@remote/rio_test" },
    { RIO_DATABASE_MODE: "shared" },
  ])
    assert.throws(() =>
      readStaffDiscoveryEnvironment({
        RIO_ENABLE_STAFF_DISCOVERY: "1",
        DATABASE_URL: "postgresql://u@127.0.0.1/rio_test",
        RIO_DATABASE_MODE: mode,
        ...env,
      }),
    );
  assert.equal(
    readStaffDiscoveryEnvironment({
      RIO_ENABLE_STAFF_DISCOVERY: "1",
      DATABASE_URL: "postgresql://u@127.0.0.1/rio_test",
      RIO_DATABASE_MODE: mode,
    }).tmdb,
    null,
  );
  assert.equal(
    readStaffDiscoveryEnvironment({
      RIO_ENABLE_STAFF_DISCOVERY: "1",
      DATABASE_URL: "postgresql://u@127.0.0.1/rio_test",
      RIO_DATABASE_MODE: mode,
      TMDB_API_READ_ACCESS_TOKEN: "fixture",
      TMDB_API_BASE_URL: "https://bad.invalid",
    }).tmdb,
    null,
  );
});
test("scan requests reject caller-forged identities before repository access", async () => {
  const service = createStaffDiscoveryService({}, null);
  for (const actor of [undefined, { userId: 1, role: "administrator" }]) {
    await assert.rejects(service.start({}, actor), { code: "STAFF_FORBIDDEN" });
    await assert.rejects(service.capabilities(undefined, actor), {
      code: "STAFF_FORBIDDEN",
    });
  }
  await service.close();
});
test(
  "real local staff scans: admission, idempotency, coordinator, recovery and revocation",
  { skip: !process.env.TEST_DATABASE_URL, timeout: 180000 },
  async (t) => {
    let release = null,
      calls = 0,
      broken = false,
      dependencies = { maxDays: 1 };
    const provider = {
      async discoverMovies({ page }, options) {
        await options.beforeRequest();
        calls++;
        if (release) {
          const pending = release;
          release = null;
          await Promise.race([
            pending.promise,
            new Promise((_, reject) => {
              options.signal.addEventListener(
                "abort",
                () => reject(new DOMException("Aborted", "AbortError")),
                { once: true },
              );
            }),
          ]);
          options.signal.throwIfAborted();
        }
        return {
          page,
          total_pages: 1,
          total_results: broken ? 2 : 0,
          results: broken
            ? [
                {
                  id: 1,
                  title: "Partial provider result",
                  adult: false,
                  video: false,
                },
              ]
            : [],
        };
      },
      async fetchMovieReleaseDates() {
        throw Error("No candidates expected");
      },
    };
    const fixture = await createStaffMvpFixture({
      databaseUrl: process.env.TEST_DATABASE_URL,
      mode,
      staffOrigin: origin,
      customerOrigin: "http://127.0.0.1:5173",
      startRuntime: (options) =>
        startServer({
          ...options,
          config: {
            ...options.config,
            discovery: {
              database: new URL(options.config.databaseUrl).pathname.slice(1),
              localOnly: true,
              testDependencies: { client: provider, ...dependencies },
            },
          },
        }),
    });
    t.after(() => fixture.dispose());
    const { pool } = fixture,
      database = fixture.database;
    const root = "/staff/film-discovery";
    async function request(
      path,
      {
        session,
        method = "GET",
        body,
        csrf = true,
        requestOrigin = origin,
      } = {},
    ) {
      const res = await fetch(fixture.apiOrigin + "/api" + path, {
        method,
        headers: {
          Origin: requestOrigin,
          "X-RIO-Staff": "1",
          ...(session ? { Cookie: session.cookie } : {}),
          ...(session && csrf ? { "X-CSRF-Token": session.csrfToken } : {}),
          ...(body ? { "Content-Type": "application/json" } : {}),
        },
        ...(body ? { body: JSON.stringify(body) } : {}),
      });
      return {
        status: res.status,
        headers: res.headers,
        ...(await res.json()),
      };
    }
    async function login(account) {
      const res = await request("/staff/login", {
        method: "POST",
        body: { email: account.email, password: account.password },
      });
      assert.equal(res.status, 200);
      return {
        ...res.data,
        cookie: res.headers
          .getSetCookie()
          .map((c) => c.split(";")[0])
          .join("; "),
      };
    }
    const admin = await login(fixture.accounts.administrator),
      cashier = await login(fixture.accounts.oulu);
    const capability = (await request(root, { session: admin })).data;
    const body = () => ({
      requestId: randomUUID(),
      from: capability.window.from,
      through: capability.window.through,
    });
    const state = (id) =>
      pool
        .query("SELECT * FROM staff_discovery_commands WHERE request_id=$1", [
          id,
        ])
        .then((r) => r.rows[0]);
    const settled = (id) =>
      until(
        () => state(id),
        (r) => r && !["accepted", "running"].includes(r.state),
      );
    const fingerprint = async () => {
      const result = {};
      for (const table of [
        "films",
        "screenings",
        "bookings",
        "tickets",
        "prices",
      ])
        result[table] = (
          await pool.query(
            `SELECT jsonb_agg(to_jsonb(t) ORDER BY to_jsonb(t)) AS rows FROM ${table} t`,
          )
        ).rows[0].rows;
      return result;
    };
    const catalogueBefore = await fingerprint();
    await t.test(
      "auth, origin, CSRF, unknown inputs and no-store",
      async () => {
        for (const [session, status] of [
          [undefined, 401],
          [cashier, 403],
        ])
          for (const [path, method, input] of [
            [root, "GET"],
            [root, "POST", body()],
            [
              root + "/" + randomUUID() + "/resume",
              "POST",
              { requestId: randomUUID() },
            ],
          ]) {
            const res = await request(path, { session, method, body: input });
            assert.equal(res.status, status);
            assert.equal(res.headers.get("cache-control"), "no-store");
          }
        assert.equal(
          (
            await request(root, {
              session: admin,
              method: "POST",
              body: body(),
              csrf: false,
            })
          ).status,
          403,
        );
        assert.equal(
          (
            await request(root, {
              session: admin,
              method: "POST",
              body: body(),
              requestOrigin: "http://other.invalid",
            })
          ).status,
          403,
        );
        for (const input of [
          { ...body(), database: "rio_test" },
          { ...body(), maxRequests: 100000 },
          { requestId: randomUUID() },
          { ...body(), requestId: "bad" },
        ])
          assert.equal(
            (
              await request(root, {
                session: admin,
                method: "POST",
                body: input,
              })
            ).status,
            400,
          );
        assert.equal(
          (await request(root + "?runId=x&runId=y", { session: admin })).status,
          400,
        );
        assert.equal(calls, 0);
      },
    );
    let first, firstBody;
    await t.test(
      "quick acknowledgement holds one coordinator and deduplicates unknown responses",
      async () => {
        const gate = deferred();
        release = gate;
        firstBody = body();
        const started = Date.now();
        first = await request(root, {
          session: admin,
          method: "POST",
          body: firstBody,
        });
        assert.equal(first.status, 202);
        assert.ok(Date.now() - started < 2500);
        await until(
          async () => calls,
          (n) => n === 1,
        );
        const retry = await request(root, {
          session: admin,
          method: "POST",
          body: firstBody,
        });
        assert.equal(retry.status, 202);
        assert.equal(retry.data.runId, first.data.runId);
        assert.equal(calls, 1);
        const receipt = await request(
          root + "/requests/" + firstBody.requestId,
          { session: admin },
        );
        assert.equal(receipt.data.runId, first.data.runId);
        assert.equal(
          (
            await request(root, {
              session: admin,
              method: "POST",
              body: body(),
            })
          ).status,
          409,
        );
        const secondRuntimeService = createStaffDiscoveryService(
          pool,
          { database, localOnly: true },
          { client: provider, maxDays: 1 },
        );
        const actor = createStaffActor(
          (
            await pool.query(
              "SELECT id,role,session_version,permitted_city_id FROM users WHERE id=$1",
              [fixture.accounts.administrator.id],
            )
          ).rows[0],
        );
        await assert.rejects(secondRuntimeService.start(body(), actor), {
          code: "SCAN_BUSY",
        });
        await secondRuntimeService.close();
        await assert.rejects(
          withTmdbCoordinator(pool, database, async () => {}),
          /Another local TMDB/,
        );
        assert.equal(
          (
            await pool.query(
              "SELECT count(*)::int AS n FROM tmdb_discovery_runs",
            )
          ).rows[0].n,
          1,
        );
        gate.resolve();
        await settled(firstBody.requestId);
        assert.equal(
          (
            await pool.query(
              "SELECT count(*)::int AS n FROM tmdb_discovery_days WHERE run_id=$1 AND status='complete'",
              [first.data.runId],
            )
          ).rows[0].n,
          1,
        );
      },
    );
    await t.test(
      "explicit resume preserves frozen days and audits a new command",
      async () => {
        const requestId = randomUUID();
        const before = calls;
        const response = await request(`${root}/${first.data.runId}/resume`, {
          session: admin,
          method: "POST",
          body: { requestId },
        });
        assert.equal(response.status, 202);
        await settled(requestId);
        assert.equal(calls, before + 1);
        assert.equal(
          (
            await pool.query(
              "SELECT count(*)::int AS n FROM tmdb_discovery_days WHERE run_id=$1 AND status='complete'",
              [first.data.runId],
            )
          ).rows[0].n,
          2,
        );
        const audit = await state(requestId);
        assert.equal(audit.actor_id, fixture.accounts.administrator.id);
        assert.equal(audit.action, "resume");
        assert.ok(audit.started_at && audit.ended_at);
        const beforeRetry = calls;
        await request(root, {
          session: admin,
          method: "POST",
          body: firstBody,
        });
        assert.equal(calls, beforeRetry);
        const changed = {
          ...firstBody,
          from: "2026-01-01",
          through: "2026-01-02",
        };
        assert.equal(
          (
            await request(root, {
              session: admin,
              method: "POST",
              body: changed,
            })
          ).status,
          409,
        );
      },
    );
    await t.test(
      "concurrent same request never creates two scans",
      async () => {
        const input = body();
        const responses = await Promise.all([
          request(root, { session: admin, method: "POST", body: input }),
          request(root, { session: admin, method: "POST", body: input }),
        ]);
        assert.ok(responses.some((r) => r.status === 202));
        assert.ok(responses.every((r) => [202, 409].includes(r.status)));
        await settled(input.requestId);
        const again = await request(root, {
          session: admin,
          method: "POST",
          body: input,
        });
        assert.equal(again.status, 202);
        assert.equal(
          (
            await pool.query(
              "SELECT count(*)::int AS n FROM staff_discovery_commands WHERE request_id=$1",
              [input.requestId],
            )
          ).rows[0].n,
          1,
        );
      },
    );
    await t.test(
      "atomic admission rolls back run and receipt together",
      async () => {
        await pool.query(
          "CREATE FUNCTION reject_scan_command() RETURNS trigger LANGUAGE plpgsql AS $$BEGIN RAISE EXCEPTION 'fixture admission failure';END$$;CREATE TRIGGER reject_scan_command BEFORE INSERT ON staff_discovery_commands FOR EACH ROW EXECUTE FUNCTION reject_scan_command()",
        );
        const before = (
          await pool.query("SELECT count(*)::int AS n FROM tmdb_discovery_runs")
        ).rows[0].n;
        try {
          const response = await request(root, {
            session: admin,
            method: "POST",
            body: body(),
          });
          assert.equal(response.status, 503);
          assert.equal(
            (
              await pool.query(
                "SELECT count(*)::int AS n FROM tmdb_discovery_runs",
              )
            ).rows[0].n,
            before,
          );
        } finally {
          await pool.query(
            "DROP TRIGGER reject_scan_command ON staff_discovery_commands;DROP FUNCTION reject_scan_command()",
          );
        }
      },
    );
    await t.test(
      "inconsistent provider leaves failed date and zero global checks",
      async () => {
        broken = true;
        const input = body();
        const response = await request(root, {
          session: admin,
          method: "POST",
          body: input,
        });
        await settled(input.requestId);
        broken = false;
        const run = await createTmdbDiscoveryRunRepository(pool, {
          database,
        }).read(response.data.runId);
        assert.equal(run.days.failed, 1);
        assert.equal(run.candidates.checked, 0);
        assert.equal(run.status, "failed");
      },
    );
    await t.test(
      "stale, completed and copied-target resumes have no provider calls",
      async () => {
        const before = calls;
        await pool.query(
          "UPDATE tmdb_discovery_runs SET created_at=clock_timestamp()-interval '25 hours' WHERE id=$1",
          [first.data.runId],
        );
        assert.equal(
          (
            await request(`${root}/${first.data.runId}/resume`, {
              session: admin,
              method: "POST",
              body: { requestId: randomUUID() },
            })
          ).status,
          409,
        );
        const repo = createTmdbDiscoveryRunRepository(pool, { database });
        const id = await repo.withCoordinator((s) =>
          s.create({ from: "2026-12-14", through: "2026-12-14" }),
        );
        await pool.query(
          "UPDATE tmdb_discovery_days SET status='complete' WHERE run_id=$1;",
          [id],
        );
        await pool.query(
          "UPDATE tmdb_discovery_runs SET status='complete',completed_at=clock_timestamp() WHERE id=$1",
          [id],
        );
        assert.equal(
          (
            await request(`${root}/${id}/resume`, {
              session: admin,
              method: "POST",
              body: { requestId: randomUUID() },
            })
          ).status,
          409,
        );
        await pool.query(
          "UPDATE tmdb_discovery_runs SET target_oid=0 WHERE id=$1",
          [id],
        );
        assert.equal(
          (
            await request(`${root}/${id}/resume`, {
              session: admin,
              method: "POST",
              body: { requestId: randomUUID() },
            })
          ).status,
          409,
        );
        assert.equal(calls, before);
      },
    );
    await t.test(
      "revocation while a provider response is pending prevents checkpoint publication",
      async () => {
        const gate = deferred();
        release = gate;
        const input = body();
        const response = await request(root, {
          session: admin,
          method: "POST",
          body: input,
        });
        const before = calls;
        await until(
          async () => calls,
          (n) => n > before || release === null,
        );
        await pool.query(
          "UPDATE users SET session_version=session_version+1 WHERE id=$1",
          [fixture.accounts.administrator.id],
        );
        gate.resolve();
        await settled(input.requestId);
        assert.equal(
          (
            await pool.query(
              "SELECT count(*)::int AS n FROM tmdb_discovery_days WHERE run_id=$1 AND status='complete'",
              [response.data.runId],
            )
          ).rows[0].n,
          0,
        );
        assert.equal((await request(root, { session: admin })).status, 401);
      },
    );
    const fresh = await login(fixture.accounts.administrator);
    await t.test(
      "shutdown interrupts accepted work; restart never replays automatically",
      async () => {
        release = deferred();
        const input = body();
        await request(root, { session: fresh, method: "POST", body: input });
        await until(
          async () => release,
          (r) => r === null,
        );
        const before = calls;
        await fixture.restartRuntime();
        await sleep(100);
        assert.equal(calls, before);
        assert.equal((await state(input.requestId)).state, "interrupted");
      },
    );
    await t.test(
      "SIGKILL across real worker processes preserves a committed day and never replays",
      async () => {
        const messages = [];
        const child = fork(
          new URL(
            "../scripts/verification/staff-discovery-process.js",
            import.meta.url,
          ),
          [],
          { stdio: ["ignore", "ignore", "ignore", "ipc"] },
        );
        child.on("message", (message) => messages.push(message));
        const input = body();
        child.send({
          type: "run",
          databaseUrl: fixture.databaseUrl,
          actorId: fixture.accounts.administrator.id,
          body: input,
          holdSecond: true,
        });
        try {
          await until(
            async () => messages,
            (list) => list.some((m) => m.type === "provider" && m.calls === 2),
          );
          const accepted = messages.find((m) => m.type === "accepted");
          assert.ok(accepted);
          assert.equal(
            (
              await request(root, {
                session: fresh,
                method: "POST",
                body: body(),
              })
            ).status,
            409,
          );

          const exit = once(child, "exit");
          child.kill("SIGKILL");
          await exit;
          await sleep(100);
          const interrupted = await request(
            root + "/requests/" + input.requestId,
            { session: fresh },
          );
          assert.equal(interrupted.data.state, "interrupted");
          const daysBefore = (
            await pool.query(
              "SELECT count(*)::int AS n FROM tmdb_discovery_days WHERE run_id=$1 AND status='complete'",
              [accepted.receipt.runId],
            )
          ).rows[0].n;
          assert.equal(daysBefore, 1);
          const resumedMessages = [];
          const resumeChild = fork(
            new URL(
              "../scripts/verification/staff-discovery-process.js",
              import.meta.url,
            ),
            [],
            { stdio: ["ignore", "ignore", "ignore", "ipc"] },
          );
          resumeChild.on("message", (m) => resumedMessages.push(m));
          const resumeId = randomUUID();
          resumeChild.send({
            type: "run",
            databaseUrl: fixture.databaseUrl,
            actorId: fixture.accounts.administrator.id,
            runId: accepted.receipt.runId,
            body: { requestId: resumeId },
          });
          try {
            await until(
              async () => resumedMessages,
              (list) => list.some((m) => m.type === "finished"),
            );
            assert.equal(
              resumedMessages.filter((m) => m.type === "provider").length,
              1,
            );
          } finally {
            if (resumeChild.connected) resumeChild.kill("SIGKILL");
          }
          assert.equal(
            (
              await pool.query(
                "SELECT count(*)::int AS n FROM tmdb_discovery_days WHERE run_id=$1 AND status='complete'",
                [accepted.receipt.runId],
              )
            ).rows[0].n,
            2,
          );
          assert.equal((await state(input.requestId)).state, "interrupted");
        } finally {
          if (child.connected) child.kill("SIGKILL");
        }
      },
    );
    await t.test(
      "lost coordinator connection aborts provider and leaves explicit recoverable receipt",
      async () => {
        release = deferred();
        const input = body();
        const response = await request(root, {
          session: fresh,
          method: "POST",
          body: input,
        });
        await until(
          async () => release,
          (r) => r === null,
        );
        await pool.query(
          "SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE application_name=$1",
          ["rio-tmdb:discovery:" + response.data.runId],
        );
        await sleep(100);
        const saved = await request(root + "/requests/" + input.requestId, {
          session: fresh,
        });
        assert.equal(saved.data.state, "interrupted");
        assert.equal(
          (
            await pool.query(
              "SELECT count(*)::int AS n FROM tmdb_discovery_days WHERE run_id=$1 AND status='complete'",
              [response.data.runId],
            )
          ).rows[0].n,
          0,
        );
        const probe = await request(root, { session: fresh });
        assert.equal(probe.data.busy, false);
      },
    );
    await t.test(
      "bounded request/time stops and midnight reconciliation never auto-continue",
      async () => {
        const actor = createStaffActor(
          (
            await pool.query(
              "SELECT id,role,session_version,permitted_city_id FROM users WHERE id=$1",
              [fixture.accounts.administrator.id],
            )
          ).rows[0],
        );
        let instant = new Date("2026-12-14T10:00:00Z");
        const service = createStaffDiscoveryService(
          pool,
          { database, localOnly: true },
          {
            client: provider,
            limits: { maxRequests: 1, maxSeconds: 10 },
            now: () => instant,
          },
        );
        const cap = await service.capabilities(undefined, actor),
          input = {
            requestId: randomUUID(),
            from: cap.window.from,
            through: cap.window.through,
          };
        const before = calls;
        const accepted = await service.start(input, actor);
        const end = await settled(input.requestId);
        assert.equal(end.outcome, "REQUEST_BUDGET");
        assert.equal(calls, before + 1);
        instant = new Date("2026-12-15T10:00:00Z");
        assert.equal((await service.start(input, actor)).runId, accepted.runId);
        assert.equal(calls, before + 1);
        await assert.rejects(
          service.start({ ...input, requestId: randomUUID() }, actor),
          { code: "SCAN_WINDOW_CHANGED" },
        );
        await service.close();
        const timed = createStaffDiscoveryService(
          pool,
          { database, localOnly: true },
          { client: provider, limits: { maxSeconds: 1 } },
        );
        release = deferred();
        const timedCap = await timed.capabilities(undefined, actor);
        const timedInput = {
          requestId: randomUUID(),
          from: timedCap.window.from,
          through: timedCap.window.through,
        };
        await timed.start(timedInput, actor);
        assert.equal(
          (await settled(timedInput.requestId)).outcome,
          "TIME_BUDGET",
        );
        await timed.close();
      },
    );
    await t.test(
      "missing schema disables controls without adoption; catalogue unchanged",
      async () => {
        await pool.query(
          "ALTER TABLE staff_discovery_commands RENAME TO staff_discovery_commands_fixture_hidden",
        );
        try {
          const response = await request(root, { session: fresh });
          assert.equal(response.status, 200);
          assert.equal(response.data.available, false);
          assert.equal(
            (
              await request(root, {
                session: fresh,
                method: "POST",
                body: body(),
              })
            ).status,
            503,
          );
        } finally {
          await pool.query(
            "ALTER TABLE staff_discovery_commands_fixture_hidden RENAME TO staff_discovery_commands",
          );
        }
        assert.deepEqual(await fingerprint(), catalogueBefore);
        assert.deepEqual(
          (await migrateDatabase({ databaseUrl: fixture.databaseUrl, mode }))
            .applied,
          [],
        );
      },
    );
  },
);

test("enabled staff discovery refuses a non-loopback HTTP listener before connecting", async () => {
  let connected = false,
    closed = false;
  const pool = {
    query: async () => {
      connected = true;
    },
    end: async () => {
      closed = true;
    },
  };
  await assert.rejects(
    startServer({
      config: { discovery: { localOnly: true } },
      host: "0.0.0.0",
      pool,
    }),
    /loopback listener/,
  );
  assert.equal(connected, false);
  assert.equal(closed, true);
});
