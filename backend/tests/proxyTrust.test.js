import test from "node:test";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { readEnvironment } from "../src/config/environment.js";
import { createApp } from "../src/app.js";

const input = () => ({
  DATABASE_URL: "postgresql://127.0.0.1/rio_test",
  FRONTEND_URL: "https://customer.example.invalid",
  STAFF_FRONTEND_URL: "https://staff.example.invalid",
  STAFF_SESSION_SECRET: randomBytes(32).toString("base64url"),
  NODE_ENV: "production",
});
test("proxy CIDRs are explicit and bounded; legacy hop mode remains compatible", () => {
  const base = input();
  assert.deepEqual(
    readEnvironment({
      ...base,
      STAFF_TRUST_PROXY_CIDRS: "127.0.0.1/32, 10.20.0.10, ::1/128",
    }).staff.trustProxyCidrs,
    ["127.0.0.1/32", "10.20.0.10", "::1/128"],
  );
  assert.equal(
    readEnvironment({ ...base, STAFF_TRUST_PROXY_HOPS: "1" }).staff
      .trustProxyHops,
    1,
  );
  for (const value of [
    "",
    " ",
    "true",
    "loopback",
    "uniquelocal",
    "0.0.0.0/0",
    "::/0",
    "10.0.0.1/33",
    "::1/129",
    "host.invalid",
    "10.0.0.1,,10.0.0.2",
    "10.0.0.1/1/2",
    Array(33).fill("127.0.0.1").join(","),
  ]) {
    assert.throws(
      () => readEnvironment({ ...base, STAFF_TRUST_PROXY_CIDRS: value }),
      /STAFF_TRUST_PROXY_CIDRS/,
    );
  }
  assert.throws(
    () =>
      readEnvironment({
        ...base,
        STAFF_TRUST_PROXY_CIDRS: "127.0.0.1",
        STAFF_TRUST_PROXY_HOPS: "1",
      }),
    /STAFF_TRUST_PROXY_CIDRS/,
  );
});

test("real HTTP follows verified proxy chains and ignores spoofed forwarding from other peers", async (t) => {
  const origin = "https://staff.example.invalid";
  for (const trusted of [true, false]) {
    const config = readEnvironment({
      ...input(),
      STAFF_TRUST_PROXY_CIDRS: trusted
        ? "127.0.0.1/32,10.20.0.10/32"
        : "10.20.0.10/32",
    });
    const app = createApp({
      pool: {},
      frontendUrl: config.frontendUrl,
      staff: config.staff,
    });
    // Only this test app exposes the effective transport identity; no production diagnostic route.
    app.get("/__test/network", (req, res) =>
      res.json({ ip: req.ip, secure: req.secure }),
    );
    const server = app.listen(0, "127.0.0.1");
    await new Promise((resolve) => server.once("listening", resolve));
    t.after(async () => {
      await new Promise((resolve) => server.close(resolve));
      await app.locals.closeStaffAuth();
    });
    const base = `http://127.0.0.1:${server.address().port}`;
    const effective = [];
    for (const client of ["198.51.100.10", "198.51.100.11"]) {
      const headers = {
        Origin: origin,
        "X-Forwarded-Proto": "https",
        "X-Forwarded-For": `203.0.113.99, ${client}, 10.20.0.10`,
      };
      const response = await fetch(base + "/__test/network", { headers });
      const actual = await response.json();
      assert.equal(actual.secure, trusted);
      if (trusted) assert.equal(actual.ip, client);
      else assert.match(actual.ip, /127\.0\.0\.1$/);
      effective.push(actual.ip);
      const session = await fetch(base + "/api/staff/session", { headers });
      assert.equal(session.status, trusted ? 401 : 403);
      assert.equal(
        (await session.json()).code,
        trusted ? "STAFF_AUTH_REQUIRED" : "STAFF_HTTPS_REQUIRED",
      );
    }
    assert.equal(effective[0] === effective[1], !trusted);
    const wrongOrigin = await fetch(base + "/api/staff/session", {
      headers: {
        Origin: "https://other.example.invalid",
        "X-Forwarded-Proto": "https",
      },
    });
    assert.equal(wrongOrigin.status, 403);
  }
});
