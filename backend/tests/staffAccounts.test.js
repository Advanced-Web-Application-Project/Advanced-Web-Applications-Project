import test from "node:test";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { createStaffMvpFixture } from "../scripts/verification/staff-mvp-fixture.js";
import { createStaffAccountsService } from "../src/features/staff/staffAccountsService.js";
import { createStaffAccountsRepository } from "../src/features/staff/staffAccountsRepository.js";
import { createStaffActor } from "../src/features/staff/staffAccess.js";

const key = () => randomBytes(32).toString("base64url");
const origin = "http://127.0.0.1:5174";

test("account management rejects caller-forged identities before repository access", async () => {
  const service = createStaffAccountsService({});
  for (const actor of [undefined, { role: "administrator", userId: 1 }]) {
    await assert.rejects(service.list({}, actor), { code: "STAFF_FORBIDDEN" });
    await assert.rejects(service.create({}, actor), {
      code: "STAFF_FORBIDDEN",
    });
    await assert.rejects(service.change("1", {}, actor, "disabled"), {
      code: "STAFF_FORBIDDEN",
    });
  }
});

test(
  "real staff account HTTP lifecycle and atomic audit",
  { skip: !process.env.TEST_DATABASE_URL, timeout: 180000 },
  async (t) => {
    const fixture = await createStaffMvpFixture({
      databaseUrl: process.env.TEST_DATABASE_URL,
      mode: "isolated-development",
      staffOrigin: origin,
      customerOrigin: "http://127.0.0.1:5173",
    });
    t.after(() => fixture.dispose());
    const { pool, accounts } = fixture;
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
      const response = await fetch(fixture.apiOrigin + "/api" + path, {
        method,
        headers: {
          Origin: requestOrigin,
          ...(session ? { Cookie: session.cookie } : {}),
          ...(csrf && session ? { "X-CSRF-Token": session.csrfToken } : {}),
          ...(body ? { "Content-Type": "application/json" } : {}),
          "X-RIO-Staff": "1",
        },
        ...(body ? { body: JSON.stringify(body) } : {}),
      });
      return {
        status: response.status,
        headers: response.headers,
        ...(await response.json()),
      };
    }
    async function login(email, password, expected = 200) {
      const response = await request("/staff/login", {
        method: "POST",
        body: { email, password },
      });
      assert.equal(response.status, expected);
      return response.status === 200
        ? {
            ...response.data,
            cookie: response.headers
              .getSetCookie()
              .map((v) => v.split(";")[0])
              .join("; "),
          }
        : response;
    }
    const admin = await login(
      accounts.administrator.email,
      accounts.administrator.password,
    );
    const cashier = await login(accounts.oulu.email, accounts.oulu.password);
    const city = fixture.scenarios.find((r) => r.city === "Oulu").city_id;
    const otherCity = fixture.scenarios.find(
      (r) => r.city === "Tampere",
    ).city_id;
    const initialHistory = (
      await pool.query(
        "SELECT (SELECT jsonb_agg(b ORDER BY id) FROM bookings b) bookings, (SELECT jsonb_agg(t ORDER BY id) FROM tickets t) tickets",
      )
    ).rows[0];
    const email = "new.cashier@example.invalid",
      initialPassword = key();
    let account, replacement, live;

    await t.test(
      "session, administrator, origin and CSRF gates cover every endpoint",
      async () => {
        const routes = [
          ["/staff/accounts", "GET"],
          ["/staff/accounts/1", "GET"],
          ["/staff/accounts", "POST"],
          ["/staff/accounts/1/password", "PUT"],
          ["/staff/accounts/1/disable", "POST"],
        ];
        for (const [path, method] of routes) {
          assert.equal(
            (
              await request(path, {
                method,
                body: method === "GET" ? undefined : {},
              })
            ).status,
            401,
          );
          assert.equal(
            (
              await request(path, {
                method,
                session: cashier,
                body: method === "GET" ? undefined : {},
              })
            ).status,
            403,
          );
          assert.equal(
            (
              await request(path, {
                method,
                session: admin,
                requestOrigin: "http://other.invalid",
                body: method === "GET" ? undefined : {},
              })
            ).status,
            403,
          );
          if (method !== "GET")
            assert.equal(
              (
                await request(path, {
                  method,
                  session: admin,
                  csrf: false,
                  body: {},
                })
              ).status,
              403,
            );
        }
      },
    );
    await t.test(
      "strict inputs reject role injection, malformed identity, invalid city/password and customer adoption",
      async () => {
        for (const body of [
          {
            email,
            cityId: city,
            password: initialPassword,
            role: "administrator",
          },
          { email: "bad", cityId: city, password: initialPassword },
          { email, cityId: 2147483647, password: initialPassword },
          { email, cityId: city, password: "short" },
          { email, cityId: String(city), password: initialPassword },
        ])
          assert.equal(
            (
              await request("/staff/accounts", {
                session: admin,
                method: "POST",
                body,
              })
            ).status,
            400,
          );
        await pool.query(
          "INSERT INTO users(email,password_hash) VALUES('customer.collision@example.invalid','untouched')",
        );
        for (const collision of [
          "customer.collision@example.invalid",
          accounts.administrator.email,
        ]) {
          const response = await request("/staff/accounts", {
            session: admin,
            method: "POST",
            body: { email: collision, cityId: city, password: initialPassword },
          });
          assert.equal(response.code, "STAFF_ACCOUNT_EMAIL_IN_USE");
        }
        const customer = (
          await pool.query(
            "SELECT id FROM users WHERE email='customer.collision@example.invalid'",
          )
        ).rows[0];
        assert.equal(
          (await request("/staff/accounts/" + customer.id, { session: admin }))
            .status,
          404,
        );
      },
    );
    await t.test(
      "create, normalized duplicate, customer-free search and city scope",
      async () => {
        const created = await request("/staff/accounts", {
          session: admin,
          method: "POST",
          body: { email, cityId: city, password: initialPassword },
        });
        assert.equal(created.data.result, "created");
        account = created.data.account;
        assert.equal(account.role, "cashier");
        assert.equal(account.cityId, city);
        const repeat = await request("/staff/accounts", {
          session: admin,
          method: "POST",
          body: {
            email: "  NEW.CASHIER@example.invalid  ",
            cityId: city,
            password: key(),
          },
        });
        assert.equal(repeat.data.result, "unchanged");
        assert.deepEqual(repeat.data.account, account);
        assert.equal(
          (
            await request("/staff/accounts", {
              session: admin,
              method: "POST",
              body: { email, cityId: otherCity, password: key() },
            })
          ).status,
          409,
        );
        const list = await request("/staff/accounts?q=new.cashier", {
          session: admin,
        });
        assert.equal(list.headers.get("Cache-Control"), "no-store");
        assert.deepEqual(
          list.data.accounts.map((r) => r.id),
          [account.id],
        );
        assert.equal(
          (
            await request("/staff/accounts?q=customer.collision", {
              session: admin,
            })
          ).data.accounts.length,
          0,
        );
        assert.equal(
          (await request("/staff/accounts?q=%25", { session: admin })).data
            .accounts.length,
          0,
        );
        live = await login(email, initialPassword);
        const shows = await request("/staff/screenings", { session: live });
        assert.equal(shows.status, 200);
        const forbidden = await request(
          "/staff/screenings?cityId=" + otherCity,
          { session: live },
        );
        assert.equal(forbidden.status, 403);
      },
    );
    await t.test(
      "administrator targets are read-only and concurrent resets reject a stale revision",
      async () => {
        for (const [suffix, method, body] of [
          ["password", "PUT", { expectedVersion: 1, password: key() }],
          ["disable", "POST", { expectedVersion: 1 }],
        ]) {
          assert.equal(
            (
              await request(
                `/staff/accounts/${accounts.administrator.id}/${suffix}`,
                { session: admin, method, body },
              )
            ).code,
            "STAFF_ACCOUNT_READ_ONLY",
          );
        }
        const passwords = [key(), key()];
        const results = await Promise.all(
          passwords.map((password) =>
            request(`/staff/accounts/${account.id}/password`, {
              session: admin,
              method: "PUT",
              body: { expectedVersion: account.version, password },
            }),
          ),
        );
        assert.deepEqual(results.map((r) => r.status).sort(), [200, 409]);
        replacement = passwords[results.findIndex((r) => r.status === 200)];
        account = results.find((r) => r.status === 200).data.account;
        assert.equal(
          (await request("/staff/session", { session: live })).status,
          401,
        );
        await login(email, initialPassword, 401);
        live = await login(email, replacement);
      },
    );
    await t.test(
      "disable is stable, reset cannot re-enable, audit and booking history are intact",
      async () => {
        const disabled = await request(
          `/staff/accounts/${account.id}/disable`,
          {
            session: admin,
            method: "POST",
            body: { expectedVersion: account.version },
          },
        );
        assert.equal(disabled.data.account.enabled, false);
        const repeat = await request(`/staff/accounts/${account.id}/disable`, {
          session: admin,
          method: "POST",
          body: { expectedVersion: account.version },
        });
        assert.equal(repeat.data.result, "unchanged");
        assert.deepEqual(repeat.data.account, disabled.data.account);
        assert.equal(
          (await request("/staff/session", { session: live })).status,
          401,
        );
        await login(email, replacement, 401);
        const reset = await request(`/staff/accounts/${account.id}/password`, {
          session: admin,
          method: "PUT",
          body: {
            expectedVersion: disabled.data.account.version,
            password: key(),
          },
        });
        assert.equal(reset.data.account.enabled, false);
        const repeatCreate = await request("/staff/accounts", {
          session: admin,
          method: "POST",
          body: { email, cityId: city, password: key() },
        });
        assert.equal(repeatCreate.data.result, "unchanged");
        assert.equal(repeatCreate.data.account.enabled, false);
        const events = (
          await pool.query(
            "SELECT actor_user_id,target_user_id,action,target_version,occurred_at FROM staff_account_events ORDER BY id",
          )
        ).rows;
        assert.deepEqual(
          events.map((r) => r.action),
          ["cashier-created", "password-reset", "disabled", "password-reset"],
        );
        assert.ok(
          events.every(
            (r) =>
              r.actor_user_id === accounts.administrator.id &&
              r.target_user_id === account.id &&
              r.occurred_at instanceof Date,
          ),
        );
        assert.deepEqual(
          events.map((r) => r.target_version),
          [1, 2, 3, 4],
        );
        assert.deepEqual(
          (
            await pool.query(
              "SELECT (SELECT jsonb_agg(b ORDER BY id) FROM bookings b) bookings, (SELECT jsonb_agg(t ORDER BY id) FROM tickets t) tickets",
            )
          ).rows[0],
          initialHistory,
        );
      },
    );
    await t.test(
      "bounded paging and fresh transactional actor validation",
      async () => {
        await pool.query(
          `INSERT INTO users(email,role,permitted_city_id,password_hash)
      SELECT 'page.' || g || '@example.invalid','cashier',$1,'unsupported-test-only' FROM generate_series(1,51) g`,
          [city],
        );
        const first = await request("/staff/accounts?q=page.", {
          session: admin,
        });
        assert.equal(first.data.accounts.length, 50);
        assert.ok(first.data.nextAfter);
        const next = await request(
          "/staff/accounts?q=page.&after=" + first.data.nextAfter,
          { session: admin },
        );
        assert.equal(next.data.accounts.length, 1);
        assert.equal(next.data.nextAfter, null);
        const row = (
          await pool.query(
            "SELECT *,CURRENT_TIMESTAMP AS as_of FROM users WHERE id=$1",
            [accounts.administrator.id],
          )
        ).rows[0];
        const actor = createStaffActor(row);
        await pool.query("UPDATE users SET is_enabled=false WHERE id=$1", [
          accounts.administrator.id,
        ]);
        const service = createStaffAccountsService(
          createStaffAccountsRepository(pool),
        );
        await assert.rejects(
          service.create(
            { email: "revoked@example.invalid", cityId: city, password: key() },
            actor,
          ),
          { code: "STAFF_AUTH_REQUIRED" },
        );
        assert.equal(
          (
            await pool.query(
              "SELECT id FROM users WHERE email='revoked@example.invalid'",
            )
          ).rowCount,
          0,
        );
      },
    );
  },
);
