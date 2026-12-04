import { isValidCustomerPassword } from "../src/features/customer/customerPassword.js";
import test from "node:test";
import assert from "node:assert/strict";
import { startSmtpFixture } from "./helpers/smtpFixture.js";
import { readCustomerMailEnvironment } from "../src/config/customerMailConfig.js";
import { createHash, randomBytes } from "node:crypto";
import { readEnvironment } from "../src/config/environment.js";
import { createCustomerAuthService } from "../src/features/customer/customerAuthService.js";
import { createCustomerAuthRepository } from "../src/features/customer/customerAuthRepository.js";
import { createApp } from "../src/app.js";
import { startServer } from "../src/server.js";
import {
  hashStaffPassword,
  STAFF_PASSWORD_PATTERN,
  verifyStaffPassword,
} from "../src/features/staff/staffPassword.js";
import { migrateDatabase } from "../scripts/database/migrate.js";
import {
  assertConnectedLocalTarget,
  assertIsolatedDevelopment,
  createClient,
} from "../scripts/database/connection.js";

const key = () => randomBytes(32).toString("base64url");
const base = {
  DATABASE_URL: "postgresql://test:private-password@127.0.0.1/rio_test",
  FRONTEND_URL: "http://127.0.0.1:5173",
};

test("customer auth config enables secure loopback cookies and rejects unsafe production transport", () => {
  const secret = key();
  const config = readEnvironment({
    ...base,
    CUSTOMER_SESSION_SECRET: secret,
  });
  assert.equal(config.customer.origin, base.FRONTEND_URL);
  assert.equal(config.customer.secureCookies, false);
  assert.throws(() =>
    readEnvironment({
      ...base,
      CUSTOMER_SESSION_SECRET: "not-a-secret",
    }),
  );
  assert.throws(() =>
    readEnvironment({
      ...base,
      CUSTOMER_SESSION_SECRET: secret,
      FRONTEND_URL: "http://customer.example.invalid",
    }),
  );
  const secure = readEnvironment({
    ...base,
    CUSTOMER_SESSION_SECRET: secret,
    FRONTEND_URL: "https://customer.example.invalid",
    NODE_ENV: "production",
    CUSTOMER_TRUST_PROXY_HOPS: "1",
  });
  assert.equal(secure.customer.secureCookies, true);
  assert.equal(secure.customer.trustProxyHops, 1);
});

test("staff and customer cookies cannot disagree about the trusted proxy boundary", () => {
  const pool = { query: async () => ({ rows: [] }) };
  assert.throws(
    () =>
      createApp({
        pool,
        frontendUrl: base.FRONTEND_URL,
        staff: { trustProxyHops: 0 },
        customer: { trustProxyHops: 1 },
      }),
    /same trusted proxy boundary/,
  );
});

test("customer login hides unknown accounts and throttles before password work", async () => {
  let throttled = false;
  const repository = {
    consumeAttempt: async () => !throttled,
    pruneAttempts: async () => {},
    canonicalEmail: async (email) => email,
    credentials: async () => undefined,
  };
  const service = createCustomerAuthService(repository, { secret: key() });
  await assert.rejects(
    service.login(
      { email: "unknown@example.invalid", password: key() },
      "127.0.0.1",
    ),
    (error) =>
      error.status === 401 &&
      error.code === "INVALID_CREDENTIALS" &&
      error.message === "Email or password is incorrect.",
  );
  throttled = true;
  await assert.rejects(
    service.login(
      { email: "unknown@example.invalid", password: key() },
      "127.0.0.1",
    ),
    (error) => error.status === 429 && error.code === "LOGIN_THROTTLED",
  );
});

test("customer repository scopes credential and session queries to enabled customer identities", async () => {
  const queries = [];
  const repository = createCustomerAuthRepository({
    query: async (sql, parameters) => {
      queries.push({ sql, parameters });
      return { rows: [{ id: 8, login_email: "customer@example.invalid" }] };
    },
  });
  await repository.credentials("customer@example.invalid");
  await repository.current(8, 3, 1234);
  await repository.register("new@example.invalid", "encoded-password");
  assert.match(queries[0].sql, /role='customer'/);
  assert.match(queries[0].sql, /permitted_city_id IS NULL/);
  assert.match(queries[1].sql, /role='customer'/);
  assert.match(queries[1].sql, /is_enabled/);
  assert.match(queries[1].sql, /session_version=\$2/);
  assert.deepEqual(queries[1].parameters, [8, 3, 1234]);
  assert.match(queries[2].sql, /INSERT INTO users\(role,email,password_hash\)/);
  assert.match(queries[2].sql, /VALUES\('customer'/);
  assert.deepEqual(queries[2].parameters, [
    "new@example.invalid",
    "encoded-password",
  ]);
});

test("customer registration hashes valid passwords and enforces the password policy", async () => {
  const attempts = [];
  let created;
  const repository = {
    consumeAttempt: async (bucket, limit) => {
      attempts.push({ bucket, limit });
      return true;
    },
    pruneAttempts: async () => {},
    canonicalEmail: async (email) => email.toLowerCase(),
    register: async (email, passwordHash) => {
      created = { email, passwordHash };
      return {
        id: 15,
        login_email: email,
        session_version: 1,
        now_ms: 1000,
      };
    },
  };
  const service = createCustomerAuthService(
    repository,
    { secret: key() },
    {
      mailer: { sendLink: async () => {} },
      accountRepository: {
        issue: async (email) => ({ email }),
        revoke: async () => {},
      },
    },
  );
  const session = await service.register(
    {
      email: "New@Example.Invalid",
      password: "A1!bcdef",
    },
    "127.0.0.1",
  );
  assert.equal(created.email, "new@example.invalid");
  assert.ok(await verifyStaffPassword("A1!bcdef", created.passwordHash));
  assert.equal(STAFF_PASSWORD_PATTERN.test(created.passwordHash), true);
  assert.deepEqual(session, { verificationRequired: true });
  assert.equal(attempts[0].limit, 10);
  assert.equal(attempts[1].limit, 3);
  assert.ok(
    attempts.every(({ bucket }) => !bucket.includes("example.invalid")),
  );
  await service.register(
    { email: "max@example.invalid", password: "A1!" + "p".repeat(125) },
    "127.0.0.1",
  );
  assert.equal(created.email, "max@example.invalid");
  assert.equal(STAFF_PASSWORD_PATTERN.test(created.passwordHash), true);
  await assert.rejects(
    service.register(
      { email: "short@example.invalid", password: "A1!bcde" },
      "127.0.0.1",
    ),
    (error) => error.status === 400 && error.code === "INVALID_REGISTRATION",
  );
  await assert.rejects(
    service.register(
      { email: "long@example.invalid", password: "A1!" + "p".repeat(126) },
      "127.0.0.1",
    ),
    (error) => error.status === 400 && error.code === "INVALID_REGISTRATION",
  );
});

test("SMTP configuration rejects partial credentials and requires TLS outside local development", () => {
  assert.equal(readCustomerMailEnvironment({}), null);
  const base = {
    CUSTOMER_SMTP_HOST: "smtp.example.invalid",
    CUSTOMER_MAIL_FROM: "rio@example.invalid",
  };
  assert.equal(readCustomerMailEnvironment(base).requireTLS, true);
  assert.equal(
    readCustomerMailEnvironment({ ...base, CUSTOMER_SMTP_HOST: "127.0.0.1" })
      .requireTLS,
    false,
  );
  for (const overrides of [
    { CUSTOMER_SMTP_USER: "user" },
    { CUSTOMER_SMTP_HOST: "smtp://user:private@example.invalid" },
    { CUSTOMER_MAIL_FROM: "bad\r\nBcc: x@example.invalid" },
    { CUSTOMER_SMTP_PORT: "0" },
    { CUSTOMER_SMTP_SECURE: "yes" },
  ])
    assert.throws(() => readCustomerMailEnvironment({ ...base, ...overrides }));
});

test(
  "HTTP accounts require activation and SMTP reset proofs are atomic and revoke sessions",
  { skip: !process.env.TEST_DATABASE_URL, timeout: 90000 },
  async (t) => {
    const databaseUrl = process.env.TEST_DATABASE_URL,
      source = assertIsolatedDevelopment(databaseUrl, "isolated-development"),
      admin = createClient(databaseUrl);
    await admin.connect();
    await assertConnectedLocalTarget(admin, source);
    const name = `rio_test_customer_${process.pid}_${randomBytes(3).toString("hex")}`,
      url = new URL(databaseUrl);
    url.pathname = `/${name}`;
    let client, runtime, smtp;
    t.after(async () => {
      await runtime?.shutdown();
      await smtp?.close();
      await client?.end();
      await admin.query(`DROP DATABASE IF EXISTS ${name} WITH (FORCE)`);
      await admin.end();
    });
    await admin.query(`CREATE DATABASE ${name}`);
    await migrateDatabase({
      databaseUrl: url.href,
      mode: "isolated-development",
    });
    client = createClient(url.href);
    await client.connect();
    smtp = await startSmtpFixture();
    const origin = base.FRONTEND_URL,
      secret = key(),
      password = "A1!bcdef",
      email = "customer@example.invalid";
    const config = {
      ...readEnvironment({
        DATABASE_URL: url.href,
        FRONTEND_URL: origin,
        CUSTOMER_SESSION_SECRET: secret,
        STAFF_SESSION_SECRET: key(),
        STAFF_FRONTEND_URL: "http://127.0.0.1:5174",
      }),
      port: 0,
    };
    config.customer.mail = smtp.config;
    runtime = await startServer({ config, host: "127.0.0.1" });
    const server = `http://127.0.0.1:${runtime.server.address().port}`;
    async function request(
      path,
      {
        method = "GET",
        body,
        cookie,
        headers = {},
        requestOrigin = origin,
      } = {},
    ) {
      const response = await fetch(server + "/api" + path, {
        method,
        headers: {
          ...(requestOrigin === null ? {} : { Origin: requestOrigin }),
          ...(body === undefined
            ? {}
            : { "Content-Type": "application/json", "X-RIO-Customer": "1" }),
          ...(cookie ? { Cookie: cookie } : {}),
          ...headers,
        },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      });
      return {
        status: response.status,
        body: await response.json(),
        headers: response.headers,
        cookie: response.headers.get("set-cookie")?.split(";")[0],
      };
    }
    const post = (path, body, options = {}) =>
      request("/customer/" + path, { method: "POST", body, ...options });
    const login = () => post("login", { email, password });
    const hash = (token) =>
      createHash("sha256").update(token).digest("base64url");
    let proof, signed, userId;
    await t.test(
      "registration creates only an unverified customer and cannot inject a role or establish a session",
      async () => {
        assert.equal(
          (await post("register", { email, password, role: "administrator" }))
            .status,
          400,
        );
        const registration = await post("register", { email, password });
        assert.equal(registration.status, 201);
        assert.deepEqual(registration.body.data, {
          verificationRequired: true,
        });
        assert.equal(registration.cookie, undefined);
        const stored = (
          await client.query(
            "SELECT id,role,password_hash,customer_email_verified_at FROM users WHERE login_email=$1",
            [email],
          )
        ).rows[0];
        userId = stored.id;
        assert.equal(stored.role, "customer");
        assert.equal(stored.customer_email_verified_at, null);
        assert.ok(STAFF_PASSWORD_PATTERN.test(stored.password_hash));
        assert.equal((await login()).status, 401);
        assert.equal((await request("/customer/session")).status, 401);
        proof = await smtp.proof(0, "verify-email");
        assert.equal(
          (
            await client.query(
              "SELECT token_hash FROM customer_account_tokens WHERE user_id=$1",
              [userId],
            )
          ).rows[0].token_hash,
          hash(proof),
        );
        const originalProof = proof;
        const unknown = await post("verification/request", {
          email: "absent@example.invalid",
        });
        const resend = await post("verification/request", { email });
        assert.equal(resend.status, 202);
        assert.deepEqual(resend.body, unknown.body);
        proof = await smtp.proof(1, "verify-email");
        assert.equal(
          (await post("verification/complete", { token: originalProof }))
            .status,
          400,
        );
        await client.query(
          "UPDATE customer_account_tokens SET created_at=clock_timestamp()-interval '2 days',expires_at=clock_timestamp()-interval '1 minute' WHERE token_hash=$1",
          [hash(proof)],
        );
        assert.equal(
          (await post("verification/complete", { token: proof })).status,
          400,
        );
        assert.equal(
          (await post("verification/request", { email })).status,
          202,
        );
        proof = await smtp.proof(2, "verify-email");
        assert.equal(
          (await post("verification/complete", { token: key() })).status,
          400,
        );
        assert.equal(
          (await post("verification/request", { email: "x".repeat(6000) }))
            .status,
          413,
        );
        assert.equal(
          (await post("register", { email: email.toUpperCase(), password }))
            .status,
          409,
        );
        assert.equal(
          (
            await post(
              "verification/complete",
              { token: proof },
              { requestOrigin: "https://attacker.invalid" },
            )
          ).status,
          403,
        );
        assert.equal(
          (
            await post(
              "verification/complete",
              { token: proof },
              { headers: { "X-RIO-Customer": "" } },
            )
          ).status,
          403,
        );
        assert.equal(
          (
            await post("password-reset/complete", {
              token: proof,
              password: "A1!" + key(),
            })
          ).status,
          400,
        );
      },
    );
    await t.test(
      "activation is single-use; login, session recovery, CSRF and logout preserve cookie boundaries",
      async () => {
        assert.equal(
          (await post("verification/complete", { token: proof })).status,
          200,
        );
        assert.equal(
          (await post("verification/complete", { token: proof })).status,
          400,
        );
        signed = await login();
        assert.equal(signed.status, 200);
        assert.deepEqual(signed.body.data.user, { id: userId, email });
        assert.match(signed.headers.get("set-cookie"), /HttpOnly/i);
        assert.match(signed.headers.get("set-cookie"), /SameSite=Lax/i);
        assert.equal(signed.headers.get("cache-control"), "no-store");
        assert.equal(
          (await request("/customer/session", { cookie: signed.cookie }))
            .status,
          200,
        );
        assert.equal(
          (
            await request("/customer/session", {
              cookie: signed.cookie,
              requestOrigin: null,
            })
          ).status,
          403,
        );
        assert.equal(
          (
            await request("/staff/session", {
              cookie: signed.cookie,
              requestOrigin: config.staff.origin,
            })
          ).status,
          401,
        );
        const staffEmail = "admin@example.invalid",
          staffPassword = key();
        await client.query(
          "INSERT INTO users(role,email,password_hash) VALUES('administrator',$1,$2)",
          [staffEmail, await hashStaffPassword(staffPassword)],
        );
        assert.equal(
          (await post("login", { email: staffEmail, password: staffPassword }))
            .status,
          401,
        );
        const staff = await request("/staff/login", {
          method: "POST",
          requestOrigin: config.staff.origin,
          headers: { "X-RIO-Staff": "1" },
          body: { email: staffEmail, password: staffPassword },
        });
        assert.equal(staff.status, 200);
        assert.equal(
          (await request("/customer/session", { cookie: staff.cookie })).status,
          401,
        );
        assert.equal(
          (
            await request("/staff/session", {
              cookie: staff.cookie,
              requestOrigin: config.staff.origin,
            })
          ).status,
          200,
        );
        assert.equal(
          (
            await post("logout", undefined, {
              cookie: signed.cookie,
              headers: { "X-CSRF-Token": "wrong" },
            })
          ).status,
          403,
        );
        assert.equal(
          (
            await post("logout", undefined, {
              cookie: signed.cookie,
              headers: { "X-CSRF-Token": signed.body.data.csrfToken },
            })
          ).status,
          200,
        );
        assert.equal(
          (await request("/customer/session", { cookie: signed.cookie }))
            .status,
          401,
        );
        signed = await login();
        assert.equal(signed.status, 200);
        const expiring = await login();
        await client.query(
          "UPDATE customer_sessions SET sess=jsonb_set(jsonb_set(sess::jsonb,'{customer,issuedAt}',to_jsonb($1::bigint-28800000)),'{customer,expiresAt}',to_jsonb($1::bigint))",
          [Date.now() - 3600000],
        );
        assert.equal(
          (await request("/customer/session", { cookie: expiring.cookie }))
            .status,
          401,
        );
        await client.query("DELETE FROM customer_login_attempts");
        signed = await login();
        assert.equal(signed.status, 200);
      },
    );
    await t.test(
      "resets have neutral request replies, purpose separation and replacement/expiry protection",
      async () => {
        await client.query("DELETE FROM customer_login_attempts");
        const resetIndex = smtp.messages.length;
        const known = await post("password-reset/request", { email }),
          unknown = await post("password-reset/request", {
            email: "unknown@example.invalid",
          });
        assert.equal(known.status, 202);
        assert.deepEqual(known.body, unknown.body);
        const first = await smtp.proof(resetIndex, "reset-password");
        assert.equal(
          (await post("password-reset/request", { email })).status,
          202,
        );
        proof = await smtp.proof(resetIndex + 1, "reset-password");
        assert.equal(
          (
            await post("password-reset/complete", {
              token: first,
              password: "A1!" + key(),
            })
          ).status,
          400,
        );
        assert.equal(
          (await post("verification/complete", { token: proof })).status,
          400,
        );
        await client.query(
          "UPDATE customer_account_tokens SET created_at=clock_timestamp()-interval '1 day',expires_at=clock_timestamp()-interval '1 minute' WHERE token_hash=$1",
          [hash(proof)],
        );
        assert.equal(
          (
            await post("password-reset/complete", {
              token: proof,
              password: "A1!" + key(),
            })
          ).status,
          400,
        );
        assert.equal(
          (await post("password-reset/request", { email })).status,
          202,
        );
        proof = await smtp.proof(resetIndex + 2, "reset-password");
        const limited = await post("password-reset/request", { email });
        assert.equal(limited.status, 429);
        assert.equal(limited.headers.get("retry-after"), "900");
      },
    );
    await t.test(
      "current password is rejected without changing credentials, consuming the link or signing out",
      async () => {
        const before = (
          await client.query(
            "SELECT password_hash,session_version FROM users WHERE id=$1",
            [userId],
          )
        ).rows[0];
        const reused = await post(
          "password-reset/complete",
          { token: proof, password },
          { cookie: signed.cookie },
        );
        assert.equal(reused.status, 400);
        assert.equal(reused.body.code, "PASSWORD_UNCHANGED");
        assert.deepEqual(
          (
            await client.query(
              "SELECT password_hash,session_version FROM users WHERE id=$1",
              [userId],
            )
          ).rows[0],
          before,
        );
        assert.deepEqual(
          (
            await client.query(
              "SELECT consumed_at,revoked_at FROM customer_account_tokens WHERE token_hash=$1",
              [hash(proof)],
            )
          ).rows[0],
          { consumed_at: null, revoked_at: null },
        );
        assert.equal(
          (await request("/customer/session", { cookie: signed.cookie }))
            .status,
          200,
        );
      },
    );
    await t.test(
      "concurrent reset consumes one proof and invalidates every pre-reset session",
      async () => {
        const newPassword = "B2@ghijk",
          results = await Promise.all([
            post("password-reset/complete", {
              token: proof,
              password: newPassword,
            }),
            post("password-reset/complete", {
              token: proof,
              password: newPassword,
            }),
          ]);
        assert.deepEqual(results.map((r) => r.status).sort(), [200, 400]);
        assert.equal(
          (await request("/customer/session", { cookie: signed.cookie }))
            .status,
          401,
        );
        await client.query("DELETE FROM customer_login_attempts");
        assert.equal((await login()).status, 401);
        signed = await post("login", { email, password: newPassword });
        assert.equal(signed.status, 200);
        assert.equal(
          (
            await post("password-reset/complete", {
              token: proof,
              password: "A1!" + key(),
            })
          ).status,
          400,
        );
        await client.query("UPDATE users SET is_enabled=false WHERE id=$1", [
          userId,
        ]);
        assert.equal(
          (await request("/customer/session", { cookie: signed.cookie }))
            .status,
          401,
        );
      },
    );
    await t.test(
      "SMTP rejection keeps an inactive account and invalidates the unconfirmed proof",
      async () => {
        await client.query("DELETE FROM customer_login_attempts");
        smtp.reject(true);
        assert.equal(
          (
            await post("register", {
              email: "mailfailed@example.invalid",
              password: "A1!" + key(),
            })
          ).status,
          201,
        );
        await runtime.shutdown();
        const records = (
          await client.query(
            "SELECT u.customer_email_verified_at,t.revoked_at FROM users u JOIN customer_account_tokens t ON t.user_id=u.id WHERE u.login_email='mailfailed@example.invalid'",
          )
        ).rows;
        assert.equal(records.length, 1);
        assert.equal(records[0].customer_email_verified_at, null);
        assert.ok(records[0].revoked_at);
      },
    );
  },
);

test("customer policy is eight characters plus uppercase, number and symbol, without a lowercase requirement", () => {
  for (const value of [
    "A1!bcdef",
    "A1!BCDEF",
    "A1!🙂abcd",
    "A1!" + "p".repeat(125),
  ])
    assert.equal(isValidCustomerPassword(value), true);
  for (const value of [
    null,
    "A1!bcde",
    "a1!bcdef",
    "Ab!cdefg",
    "A1bcdefg",
    "A1 bcdef",
    "A1!" + "p".repeat(126),
  ])
    assert.equal(isValidCustomerPassword(value), false);
});

test("registration and reset reject missing requirements before hashing or consuming a proof", async () => {
  let writes = 0,
    eligibilityChecks = 0;
  const service = createCustomerAuthService(
    {
      consumeAttempt: async () => true,
      pruneAttempts: async () => {},
      canonicalEmail: async (email) => email,
      register: async () => {
        writes++;
      },
    },
    { secret: key() },
    {
      mailer: { sendLink: async () => {} },
      accountRepository: {
        passwordResetCredentials: async () => {
          eligibilityChecks++;
          return true;
        },
        complete: async () => {
          writes++;
        },
      },
    },
  );
  for (const password of [
    "A1!bcde",
    "a1!bcdef",
    "Ab!cdefg",
    "A1bcdefg",
    "A1 bcdef",
  ]) {
    await assert.rejects(
      service.register(
        { email: "policy@example.invalid", password },
        "127.0.0.1",
      ),
      (e) => e.status === 400 && e.code === "INVALID_REGISTRATION",
    );
    await assert.rejects(
      service.resetPassword({ token: key(), password }, "127.0.0.1"),
      (e) => e.status === 400 && e.code === "INVALID_PASSWORD",
    );
  }
  assert.equal(writes, 0);
  assert.equal(eligibilityChecks, 0);
});
