import { createApp } from "./app.js";
import { createDatabasePool } from "./config/database.js";

export async function startServer({
  config,
  pool = createDatabasePool(config),
  host,
}) {
  let server, app;
  try {
    if (config.discovery) {
      if (
        !config.discovery.localOnly ||
        (host && !["127.0.0.1", "::1"].includes(host))
      )
        throw Error("Staff discovery requires a loopback listener");
      host ??= "127.0.0.1";
    }
    await pool.query("SELECT 1");
    app = createApp({
      pool,
      frontendUrl: config.frontendUrl,
      staff: config.staff,
      customer: config.customer,
      payments: config.payments,
      mediaDirectory: config.mediaDirectory,
      showcase: config.showcase,
      discovery: config.discovery,
    });
    server = await new Promise((resolve, reject) => {
      const listener = app.listen(config.port, host);
      listener.once("error", reject);
      listener.once("listening", () => {
        listener.removeListener("error", reject);
        resolve(listener);
      });
    });
  } catch (error) {
    await app?.locals.closeAuth?.();
    await pool.end();
    throw error;
  }

  let shutdownPromise;
  function shutdown() {
    shutdownPromise ??= (async () => {
      const forceClose = setTimeout(() => server.closeAllConnections(), 10000);
      forceClose.unref();
      try {
        await app.locals.closeDiscovery?.();
        await new Promise((resolve, reject) => {
          server.close((error) => (error ? reject(error) : resolve()));
        });
      } finally {
        clearTimeout(forceClose);
        await app.locals.closeAuth?.();
        await pool.end();
      }
    })();
    return shutdownPromise;
  }

  return { server, shutdown };
}
