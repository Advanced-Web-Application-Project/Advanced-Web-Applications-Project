import test from "node:test";
import assert from "node:assert/strict";
import { createApiClient } from "../src/shared/services/apiClient.js";

test("poster bytes keep session/CSRF/version and cannot be sent through arbitrary routes", async () => {
  let captured;
  const request = createApiClient("/api", {
    getCsrfToken: () => "fixture-csrf",
    fetchImpl: async (url, options) => {
      captured = { url, options };
      return new Response(JSON.stringify({ success: true, data: { id: 7 } }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    },
  });
  const bytes = new Blob(["fixture"], { type: "image/png" });
  await request("/staff/films/7/poster", {
    method: "PUT",
    binaryBody: bytes,
    filmVersion: 2,
  });
  assert.equal(captured.options.body, bytes);
  assert.equal(captured.options.credentials, "include");
  assert.equal(captured.options.headers["X-CSRF-Token"], "fixture-csrf");
  assert.equal(captured.options.headers["X-Film-Version"], "2");
  assert.equal(captured.options.headers["Content-Type"], "image/png");
  await assert.rejects(() =>
    request("/staff/reservations", {
      method: "PUT",
      binaryBody: bytes,
      filmVersion: 2,
    }),
  );
});
