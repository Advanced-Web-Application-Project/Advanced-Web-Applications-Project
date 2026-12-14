import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { createStaffMvpFixture } from "../scripts/verification/staff-mvp-fixture.js";
import { seedFilmImportReview } from "../scripts/verification/film-import-review-fixture.js";
import {
  createFilmImportReviewService,
  parseReviewQuery,
} from "../src/features/films/filmImportReviewService.js";
import { createFilmImportReviewRepository } from "../src/features/films/filmImportReviewRepository.js";
import {
  TMDB_COORDINATOR_LOCK,
  identifyTmdbCoordinator,
} from "../src/features/films/tmdbCoordinator.js";

const origin = "http://127.0.0.1:5174";
test("review authorization precedes repository access and validates bounded queries", async () => {
  const service = createFilmImportReviewService({});
  for (const actor of [undefined, { role: "administrator", userId: 1 }]) {
    await assert.rejects(service.list({}, actor), { code: "STAFF_FORBIDDEN" });
    await assert.rejects(service.detail("discovery", randomUUID(), {}, actor), {
      code: "STAFF_FORBIDDEN",
    });
  }
  for (const query of [
    { kind: ["discovery", "import"] },
    { kind: "x" },
    { limit: "51" },
    { limit: "01" },
    { after: "bad" },
    { after: ["x", "y"] },
    { token: "secret" },
    { status: "failed" },
  ])
    assert.throws(() => parseReviewQuery(query, query.kind ?? "discovery"), {
      code: "INVALID_IMPORT_REVIEW",
    });
  for (const query of [
    { status: "failed" },
    { after: "0" },
    { after: "9007199254740992" },
    { limit: "1e1" },
  ])
    assert.throws(() => parseReviewQuery(query, "discovery", true), {
      code: "INVALID_IMPORT_REVIEW",
    });
  assert.deepEqual(
    parseReviewQuery(
      { after: "2", status: "needs-review", limit: "5" },
      "import",
      true,
    ),
    { kind: "import", limit: 5, after: "2", status: "needs-review" },
  );
});
test(
  "real read-only import review HTTP, paging, snapshots and role boundaries",
  { skip: !process.env.TEST_DATABASE_URL, timeout: 180000 },
  async (t) => {
    const fixture = await createStaffMvpFixture({
      databaseUrl: process.env.TEST_DATABASE_URL,
      mode: "isolated-development",
      staffOrigin: origin,
      customerOrigin: "http://127.0.0.1:5173",
    });
    t.after(() => fixture.dispose());
    const { pool } = fixture,
      ids = await seedFilmImportReview(pool, fixture.scenarios[0].filmId);
    async function request(
      path,
      { session, method = "GET", body, requestOrigin = origin } = {},
    ) {
      const response = await fetch(fixture.apiOrigin + "/api" + path, {
        method,
        headers: {
          Origin: requestOrigin,
          ...(session ? { Cookie: session.cookie } : {}),
          ...(body ? { "Content-Type": "application/json" } : {}),
          "X-RIO-Staff": "1",
        },
        ...(body ? { body: JSON.stringify(body) } : {}),
      });
      const value = await response.json().catch(() => ({}));
      return { status: response.status, headers: response.headers, ...value };
    }
    async function login(account) {
      const result = await request("/staff/login", {
        method: "POST",
        body: { email: account.email, password: account.password },
      });
      assert.equal(result.status, 200);
      return {
        ...result.data,
        cookie: result.headers
          .getSetCookie()
          .map((value) => value.split(";")[0])
          .join("; "),
      };
    }
    const admin = await login(fixture.accounts.administrator),
      cashier = await login(fixture.accounts.oulu);
    const prefix = "/staff/film-imports";
    await t.test("session/admin/origin gates and no-store", async () => {
      for (const path of [prefix, `${prefix}/discovery/${ids.incomplete}`]) {
        for (const [session, status] of [
          [undefined, 401],
          [cashier, 403],
          [admin, 200],
        ]) {
          const result = await request(path, { session });
          assert.equal(result.status, status);
          assert.equal(result.headers.get("cache-control"), "no-store");
        }
        assert.equal(
          (
            await request(path, {
              session: admin,
              requestOrigin: "https://other.invalid",
            })
          ).status,
          403,
        );
      }
    });
    await t.test(
      "strict query/identifier and missing-run handling",
      async () => {
        for (const path of [
          prefix + "?kind=discovery&kind=import",
          prefix + "?limit=51",
          prefix + "?token=x",
          prefix + "?after=bad",
          `${prefix}/unknown/${ids.incomplete}`,
          `${prefix}/discovery/not-a-uuid`,
          `${prefix}/discovery/${ids.incomplete}?status=failed`,
          `${prefix}/import/${ids.import}?after=0`,
        ])
          assert.equal(
            (await request(path, { session: admin })).status,
            400,
            path,
          );
        assert.equal(
          (
            await request(`${prefix}/import/${randomUUID()}`, {
              session: admin,
            })
          ).status,
          404,
        );
        assert.equal(
          (await request(prefix, { session: admin, method: "POST", body: {} }))
            .status,
          404,
        );
      },
    );
    await t.test(
      "history cursor retains exact microseconds and tied UUID rows",
      async () => {
        const seen = new Set();
        let after = "";
        do {
          const result = await request(
            prefix +
              "?kind=discovery&limit=3" +
              (after ? "&after=" + after : ""),
            { session: admin },
          );
          assert.equal(result.status, 200);
          for (const run of result.data.runs) {
            assert.ok(!seen.has(run.id));
            seen.add(run.id);
          }
          after = result.data.nextCursor;
        } while (after);
        assert.equal(seen.size, 25);
      },
    );
    await t.test(
      "incomplete/stale/completed counts and safe DTO projections",
      async () => {
        const incomplete = (
          await request(`${prefix}/discovery/${ids.incomplete}`, {
            session: admin,
          })
        ).data;
        assert.equal(incomplete.run.days.complete, 59);
        assert.equal(incomplete.run.days.failed, 1);
        assert.equal(incomplete.run.counts.pending, 31);
        assert.equal(incomplete.run.counts.included, 0);
        assert.equal(
          incomplete.days.find((day) => day.date === "2026-12-22").errorCode,
          "INCOMPLETE_PROVIDER_TRAVERSAL",
        );
        assert.equal(incomplete.items.length, 20);
        assert.equal(incomplete.nextCursor, "20");
        const next = (
          await request(`${prefix}/discovery/${ids.incomplete}?after=20`, {
            session: admin,
          })
        ).data;
        assert.equal(next.items.length, 11);
        assert.equal(next.nextCursor, null);
        const complete = (
          await request(`${prefix}/discovery/${ids.complete}?status=included`, {
            session: admin,
          })
        ).data;
        assert.equal(complete.run.status, "complete");
        assert.equal(complete.run.counts.included, 15);
        assert.equal(complete.items.length, 15);
        assert.ok(complete.items.every((item) => item.status === "included"));
        assert.equal(
          (
            await request(`${prefix}/discovery/${ids.stale}`, {
              session: admin,
            })
          ).data.run.status,
          "stale",
        );
        assert.equal(
          (
            await request(`${prefix}/discovery/${ids.interrupted}`, {
              session: admin,
            })
          ).data.run.status,
          "interrupted",
        );
        const imported = (
          await request(`${prefix}/import/${ids.import}?status=needs-review`, {
            session: admin,
          })
        ).data;
        assert.equal(imported.items.length, 5);
        assert.equal(imported.items[0].reason, "REVIEW_REQUIRED");
        assert.equal(imported.items[0].filmId, null);
        const linked = (
          await request(`${prefix}/import/${ids.import}?status=inserted`, {
            session: admin,
          })
        ).data;
        assert.equal(linked.items[0].filmId, fixture.scenarios[0].filmId);
        const json = JSON.stringify(incomplete) + JSON.stringify(imported);
        for (const value of [
          "target_database",
          "target_oid",
          "same_target",
          "manifestSha256",
          "manifest_sha256",
          "cursor_stamp",
          "application_name",
          fixture.database,
          "a".repeat(64),
        ])
          assert.ok(!json.includes(value), value);
        await pool.query(
          "UPDATE tmdb_import_runs SET target_oid=0 WHERE id=$1",
          [ids.import],
        );
        assert.equal(
          (await request(`${prefix}/import/${ids.import}`, { session: admin }))
            .data.run.status,
          "unavailable",
        );
        const unavailable = (
          await request(`${prefix}/import/${ids.import}`, { session: admin })
        ).data;
        assert.ok(
          unavailable.items.every(
            (item) =>
              item.filmId === null &&
              item.currentTitle === null &&
              item.artworkUrl === null,
          ),
        );
        await pool.query(
          "UPDATE tmdb_import_runs SET target_oid=(SELECT oid FROM pg_database WHERE datname=current_database()) WHERE id=$1",
          [ids.import],
        );
      },
    );
    await t.test(
      "coordinator belongs to the exact run; reads never change checkpoints",
      async () => {
        const client = await pool.connect();
        try {
          await client.query(
            "SELECT pg_advisory_lock($1::int,$2::int)",
            TMDB_COORDINATOR_LOCK,
          );
          await identifyTmdbCoordinator(client, "import", ids.import);
          assert.equal(
            (
              await request(`${prefix}/discovery/${ids.interrupted}`, {
                session: admin,
              })
            ).data.run.status,
            "interrupted",
          );
          const active = (
            await request(`${prefix}/import/${ids.import}`, { session: admin })
          ).data.run;
          assert.equal(active.status, "running");
          assert.equal(active.active, true);
          const before = (
            await pool.query(
              "SELECT row_to_json(r) AS row FROM tmdb_import_runs r WHERE id=$1",
              [ids.import],
            )
          ).rows[0];
          await request(`${prefix}/import/${ids.import}`, { session: admin });
          assert.deepEqual(
            (
              await pool.query(
                "SELECT row_to_json(r) AS row FROM tmdb_import_runs r WHERE id=$1",
                [ids.import],
              )
            ).rows[0],
            before,
          );
        } finally {
          await client.query(
            "SELECT pg_advisory_unlock($1::int,$2::int)",
            TMDB_COORDINATOR_LOCK,
          );
          client.release();
        }
      },
    );
    await t.test(
      "repository uses a consistent read-only snapshot during concurrent checkpoint commits",
      async () => {
        let changed = false,
          statementReadOnly = false;
        const wrappedPool = {
          connect: async () => {
            const client = await pool.connect();
            return {
              release: () => client.release(),
              query: async (sql, args) => {
                const result = await client.query(sql, args);
                if (
                  typeof sql === "string" &&
                  sql.includes("GROUP BY status") &&
                  !changed
                ) {
                  changed = true;
                  statementReadOnly =
                    (await client.query("SHOW transaction_read_only")).rows[0]
                      .transaction_read_only === "on";
                  await pool.query(
                    "UPDATE tmdb_import_items SET status='updated' WHERE run_id=$1 AND tmdb_id=6",
                    [ids.import],
                  );
                }
                return result;
              },
            };
          },
        };
        const result = await createFilmImportReviewRepository(
          wrappedPool,
        ).detail(ids.import, {
          kind: "import",
          limit: 50,
          after: null,
          status: null,
        });
        assert.equal(statementReadOnly, true);
        assert.equal(
          result.items.find((item) => item.tmdbId === "6").status,
          "pending",
        );
        assert.equal(result.run.counts.pending, 5);
        assert.equal(
          (
            await pool.query(
              "SELECT status FROM tmdb_import_items WHERE run_id=$1 AND tmdb_id=6",
              [ids.import],
            )
          ).rows[0].status,
          "updated",
        );
      },
    );
    await t.test(
      "missing schema is safe/unavailable and never auto-created",
      async () => {
        await pool.query(
          "ALTER TABLE tmdb_import_items RENAME TO tmdb_import_items_fixture_hidden",
        );
        try {
          const response = await request(`${prefix}/import/${ids.import}`, {
            session: admin,
          });
          assert.equal(response.status, 503);
          assert.equal(response.code, "IMPORT_REVIEW_UNAVAILABLE");
          assert.equal(
            (
              await pool.query(
                "SELECT to_regclass('public.tmdb_import_items') AS table",
              )
            ).rows[0].table,
            null,
          );
        } finally {
          await pool.query(
            "ALTER TABLE tmdb_import_items_fixture_hidden RENAME TO tmdb_import_items",
          );
        }
      },
    );
    await t.test(
      "revoked session cannot reread catalogue history",
      async () => {
        await pool.query(
          "UPDATE users SET session_version=session_version+1 WHERE id=$1",
          [fixture.accounts.administrator.id],
        );
        assert.equal((await request(prefix, { session: admin })).status, 401);
      },
    );
  },
);
