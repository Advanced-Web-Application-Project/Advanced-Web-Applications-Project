import { fork } from "node:child_process";
import { fileURLToPath } from "node:url";

export const PROVIDER_PROBES = [
  "https://api.themoviedb.org/3/configuration",
  "https://image.tmdb.org/t/p/w500/verification.jpg",
  "https://www.youtube.com/",
  "https://example.com/",
];

// Verification-process fetch restriction, not a host-wide firewall. It throws
// before transport; it never manufactures a successful provider response.
export function restrictProviderFetch(originalFetch, onDenied = () => {}) {
  return async (input, options) => {
    const url = new URL(input instanceof Request ? input.url : String(input));
    if (!["127.0.0.1", "localhost", "[::1]"].includes(url.hostname)) {
      onDenied(url.hostname);
      throw Error("External provider denied for isolated verification");
    }
    // A permitted local URL must not redirect this worker to a provider.
    return originalFetch(input, { ...options, redirect: "error" });
  };
}

// Only this worker receives private runtime configuration, over IPC. Never put
// database/session credentials in argv, stdout or evidence. No .env is loaded.
export async function startProviderRuntime(options) {
  const child = fork(fileURLToPath(import.meta.url), ["--worker"], {
    env: { NODE_ENV: "test", PATH: process.env.PATH },
    stdio: ["ignore", "ignore", "ignore", "ipc"],
  });
  try {
    const ready = await new Promise((resolve, reject) => {
      const timer = setTimeout(
        () => reject(Error("Verification startup timed out")),
        20000,
      );
      child.once("error", () => {
        clearTimeout(timer);
        reject(Error("Verification worker could not start"));
      });
      child.once("exit", () => {
        clearTimeout(timer);
        reject(Error("Verification runtime exited before ready"));
      });
      child.once("message", (message) => {
        clearTimeout(timer);
        if (message.type !== "ready")
          reject(Error("Verification startup failed"));
        else resolve(message);
      });
      child.send(options);
    });
    return {
      pid: child.pid,
      deniedHosts: ready.deniedHosts,
      server: { address: () => ({ port: ready.port }) },
      shutdown: () =>
        new Promise((resolve, reject) => {
          if (child.exitCode !== null) return resolve();
          const timer = setTimeout(() => {
            child.kill("SIGKILL");
            reject(Error("Verification shutdown timed out"));
          }, 10000);
          child.once("exit", () => {
            clearTimeout(timer);
            resolve();
          });
          child.send({ type: "stop" });
        }),
    };
  } catch (error) {
    child.kill("SIGKILL");
    throw error;
  }
}

if (process.argv[2] === "--worker" && process.send) {
  const deniedHosts = new Set();
  globalThis.fetch = restrictProviderFetch(globalThis.fetch, (host) =>
    deniedHosts.add(host),
  );
  process.once("message", async (options) => {
    try {
      for (const address of PROVIDER_PROBES)
        await fetch(address).catch(() => {});
      const { startServer } = await import("../../src/server.js");
      const runtime = await startServer(options);
      const stop = async () => {
        await runtime.shutdown();
        process.exit(0);
      };
      process.once("disconnect", () => void stop());
      process.once("message", () => void stop());
      process.send({
        type: "ready",
        port: runtime.server.address().port,
        deniedHosts: [...deniedHosts],
      });
    } catch {
      process.send({ type: "failed" }, () => process.exit(1));
    }
  });
}
