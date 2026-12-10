import http from "node:http";
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { resolve, extname, sep } from "node:path";
import { PROVIDER_CSP, handleProviderProbe } from "./provider-browser.js";
const mime = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".webp": "image/webp",
  ".woff2": "font/woff2",
};
// Verification-only gateway for built independent apps. No cookie/header/body
// logging, fixture credentials route, provider simulation or application rules.
export async function startMvpGateway({
  directory,
  getApiOrigin,
  onRequest = () => {},
  blockProviders = false,
}) {
  let failedReadPath = null;
  let armed = false,
    droppedFingerprint = null;
  const fault = { droppedCommittedResponses: 0, matchedRetries: 0 };
  const root = resolve(directory);
  await readFile(resolve(root, "index.html"));
  const server = http.createServer(async (req, res) => {
    res.setHeader("Cache-Control", "no-store");
    if (blockProviders) {
      res.setHeader("Content-Security-Policy", PROVIDER_CSP);
      if (await handleProviderProbe(req, res, onRequest)) return;
    }
    const path = new URL(req.url, "http://127.0.0.1").pathname;
    if (req.method === "GET" && path === failedReadPath) {
      failedReadPath = null;
      fault.failedReads = (fault.failedReads ?? 0) + 1;
      onRequest({
        method: req.method,
        path,
        status: 503,
        injectedReadFailure: true,
      });
      res.writeHead(503, { "Content-Type": "application/json" });
      res.end(
        JSON.stringify({
          success: false,
          code: "VERIFICATION_READ_FAILURE",
          error: "Deliberate local verification read failure.",
        }),
      );
      return;
    }
    if (path.startsWith("/api/")) {
      const origin = getApiOrigin();
      if (!origin) {
        res.writeHead(503);
        res.end();
        return;
      }
      const reservation =
        req.method === "POST" && path === "/api/staff/reservations";
      const fingerprint =
        reservation && (armed || droppedFingerprint)
          ? createHash("sha256").update(
              String(req.headers["idempotency-key"] ?? ""),
            )
          : null;
      if (fingerprint) req.on("data", (chunk) => fingerprint.update(chunk));
      const upstream = new URL(req.url, origin);
      const proxy = http.request(
        {
          hostname: upstream.hostname,
          port: upstream.port,
          path: upstream.pathname + upstream.search,
          method: req.method,
          headers: req.headers,
        },
        (response) => {
          const digest = fingerprint?.digest("hex");
          if (reservation && response.statusCode === 201 && armed) {
            armed = false;
            droppedFingerprint = digest;
            const chunks = [];
            response.on("data", (chunk) => chunks.push(chunk));
            response.once("end", () => {
              fault.droppedCommittedResponses++;
              onRequest({
                method: req.method,
                path,
                status: 201,
                responseDropped: true,
              });
              // Send only the beginning of the actual committed JSON. Unlike a
              // pre-header socket close, this cannot be hidden by a browser's
              // transport retry. The app receives an unverified success body.
              res.writeHead(201, {
                "Content-Type": "application/json",
                "Cache-Control": "no-store",
              });
              res.end(Buffer.concat(chunks).subarray(0, 16));
            });
            return;
          }
          if (
            reservation &&
            response.statusCode === 201 &&
            droppedFingerprint === digest
          )
            fault.matchedRetries++;
          res.writeHead(response.statusCode, {
            ...response.headers,
            "cache-control": "no-store",
            ...(blockProviders
              ? { "content-security-policy": PROVIDER_CSP }
              : {}),
          });
          response.pipe(res);
          response.once("end", () =>
            onRequest({
              method: req.method,
              path,
              status: response.statusCode,
            }),
          );
        },
      );
      proxy.on("error", () => {
        if (!res.headersSent) res.writeHead(502);
        res.end();
      });
      req.once("aborted", () => proxy.destroy());
      req.pipe(proxy);
      return;
    }
    if (req.method !== "GET" && req.method !== "HEAD") {
      res.writeHead(405);
      res.end();
      return;
    }
    try {
      const relative = decodeURIComponent(path).replace(/^\/+/, ""),
        file = resolve(root, relative);
      if (file !== root && !file.startsWith(root + sep))
        throw Error("Outside build");
      const target = extname(file) ? file : resolve(root, "index.html");
      const bytes = await readFile(target);
      res.setHeader(
        "Content-Type",
        mime[extname(target)] ?? "application/octet-stream",
      );
      res.end(req.method === "HEAD" ? undefined : bytes);
    } catch {
      res.writeHead(404);
      res.end();
    }
  });
  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });
  return {
    origin: `http://127.0.0.1:${server.address().port}`,
    // Explicit fixture-only fault. Forward the real mutation; drop its committed
    // response, never invent a provider/API success or change application rules.
    dropNextReservationResponse: () => {
      armed = true;
    },
    failNextRead: (path) => {
      if (!/^\/api\/staff\/screenings(?:\/[1-9]\d*)?$/.test(path))
        throw Error("Unsupported verification read");
      failedReadPath = path;
    },
    faultEvidence: () => ({ ...fault }),
    close: () =>
      new Promise((resolve) => {
        server.closeAllConnections();
        server.close(resolve);
      }),
  };
}
