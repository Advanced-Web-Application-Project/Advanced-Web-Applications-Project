import http from "node:http";
import { readFile } from "node:fs/promises";
import { resolve, extname, sep } from "node:path";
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
}) {
  const root = resolve(directory);
  await readFile(resolve(root, "index.html"));
  const server = http.createServer(async (req, res) => {
    res.setHeader("Cache-Control", "no-store");
    const path = new URL(req.url, "http://127.0.0.1").pathname;
    if (path.startsWith("/api/")) {
      const origin = getApiOrigin();
      if (!origin) {
        res.writeHead(503);
        res.end();
        return;
      }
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
          res.writeHead(response.statusCode, {
            ...response.headers,
            "cache-control": "no-store",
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
    close: () =>
      new Promise((resolve) => {
        server.closeAllConnections();
        server.close(resolve);
      }),
  };
}
