import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import sharp from "sharp";
import { createPosterStorage } from "../src/features/films/posterStorage.js";
import {
  restrictProviderFetch,
  PROVIDER_PROBES,
  startProviderRuntime,
} from "../scripts/verification/provider-runtime.js";
import { startMvpGateway } from "../scripts/verification/staff-mvp-gateway.js";
import { createStaffMvpFixture } from "../scripts/verification/staff-mvp-fixture.js";
import {
  prepareProviderFixture,
  verifyProviderWorkflow,
  verifyProviderReplacement,
} from "../scripts/verification/provider-workflow.js";

test("verification fetch denies providers before transport and preserves local transport", async () => {
  const calls = [],
    denied = [];
  const transport = restrictProviderFetch(
    async (...args) => {
      calls.push(args);
      return "local response";
    },
    (host) => denied.push(host),
  );
  for (const address of PROVIDER_PROBES)
    await assert.rejects(transport(address), /External provider denied/);
  await assert.rejects(
    transport(new Request("https://example.com/")),
    /denied/,
  );
  assert.equal(calls.length, 0);
  assert.equal(denied.length, 5);
  assert.equal(
    await transport("http://127.0.0.1:3000/api/films"),
    "local response",
  );
  assert.equal(calls.length, 1);
  assert.equal(calls[0][1].redirect, "error");
});

test("provider gateway applies policy to actual app responses and bounds sanitized reports", async (t) => {
  const directory = await mkdtemp(join(tmpdir(), "rio-test-provider-gateway-"));
  await writeFile(
    join(directory, "index.html"),
    "<!doctype html><title>Fixture app</title>",
  );
  const evidence = [];
  const gateway = await startMvpGateway({
    directory,
    getApiOrigin: () => null,
    blockProviders: true,
    onRequest: (row) => evidence.push(row),
  });
  t.after(async () => {
    await gateway.close();
    await rm(directory, { recursive: true, force: true });
  });
  const response = await fetch(gateway.origin);
  assert.match(
    response.headers.get("content-security-policy"),
    /connect-src 'self'/,
  );
  assert.equal(response.headers.get("cache-control"), "no-store");
  assert.match(await response.text(), /Fixture app/);
  assert.match(
    await (await fetch(gateway.origin + "/__provider-probe")).text(),
    /script src="\/__provider-probe.js"/,
  );
  assert.match(
    await (await fetch(gateway.origin + "/__provider-probe.js")).text(),
    /securitypolicyviolation/,
  );
  for (const body of [
    {
      host: "api.themoviedb.org",
      directive: "connect-src",
      privateField: "must never enter evidence",
    },
    { host: "unapproved.example", directive: "connect-src" },
  ])
    await fetch(gateway.origin + "/__provider-report", {
      method: "POST",
      body: JSON.stringify(body),
    });
  assert.deepEqual(evidence, [
    {
      providerDenied: true,
      host: "api.themoviedb.org",
      directive: "connect-src",
    },
  ]);
  assert.equal(
    (
      await fetch(gateway.origin + "/__provider-report", {
        method: "POST",
        body: "x".repeat(2049),
      })
    ).status,
    413,
  );
});

test(
  "provider-independent media, reservations and full backend process replacement",
  {
    skip: !process.env.TEST_DATABASE_URL,
    timeout: 60000,
  },
  async (t) => {
    const mediaDirectory = await mkdtemp(
      join(tmpdir(), "rio-test-provider-media-"),
    );
    let fixture;
    t.after(async () => {
      try {
        await fixture?.dispose();
      } finally {
        await rm(mediaDirectory, { recursive: true, force: true });
      }
    });
    const staffOrigin = "http://127.0.0.1:5174";
    fixture = await createStaffMvpFixture({
      databaseUrl: process.env.TEST_DATABASE_URL,
      mode: "isolated-development",
      staffOrigin,
      customerOrigin: "http://127.0.0.1:5173",
      mediaDirectory,
      startRuntime: startProviderRuntime,
    });
    let sourcePath = process.env.RIO_TEST_POSTER_FILE;
    if (!sourcePath) {
      // Hermetic integration fixture only, not a live/retained TMDB download.
      const directory = join(mediaDirectory, "synthetic-provider-cache");
      const storage = createPosterStorage(directory);
      const bytes = await sharp({
        create: { width: 40, height: 60, channels: 3, background: "#1c3550" },
      })
        .png()
        .toBuffer();
      const key = await storage.storeProviderOriginal(
        bytes,
        "https://image.tmdb.org/t/p/w500/synthetic-verification.png",
      );
      sourcePath = join(directory, "posters", key);
    }
    const sample = await prepareProviderFixture(
      fixture,
      sourcePath,
      mediaDirectory,
    );
    const report = await verifyProviderWorkflow(fixture, staffOrigin, sample);
    assert.equal(report.imagesIdenticalAfterReplacement, true);
    assert.equal(report.sessionAndIdempotentRetrySurvived, true);
    assert.equal(
      (await verifyProviderReplacement(fixture))
        .imagesIdenticalAfterReplacement,
      true,
    );
  },
);
