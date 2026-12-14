// Controlled-provider process fixture. Used only by the disposable scan fault tests.
import pg from "pg";
import { createStaffDiscoveryService } from "../../src/features/films/staffDiscoveryService.js";
import { createStaffActor } from "../../src/features/staff/staffAccess.js";
import { readStaffDiscoveryEnvironment } from "../../src/config/staffDiscoveryConfig.js";
let pool, service;
process.on("message", async (input) => {
  if (input.type !== "run") return;
  try {
    const config = readStaffDiscoveryEnvironment({
      DATABASE_URL: input.databaseUrl,
      RIO_DATABASE_MODE: "isolated-development",
      RIO_ENABLE_STAFF_DISCOVERY: "1",
    });
    pool = new pg.Pool({ connectionString: input.databaseUrl });
    const actor = createStaffActor(
      (
        await pool.query(
          "SELECT id,role,session_version,permitted_city_id FROM users WHERE id=$1",
          [input.actorId],
        )
      ).rows[0],
    );
    let calls = 0;
    const client = {
      async discoverMovies({ page }, options) {
        await options.beforeRequest();
        calls++;
        process.send({ type: "provider", calls });
        if (input.holdSecond && calls === 2)
          await new Promise((_, reject) =>
            options.signal.addEventListener(
              "abort",
              () => reject(new DOMException("Stopped", "AbortError")),
              { once: true },
            ),
          );
        return { page, total_pages: 1, total_results: 0, results: [] };
      },
    };
    service = createStaffDiscoveryService(pool, config, {
      client,
      maxDays: input.holdSecond ? 2 : 1,
    });
    const result = input.runId
      ? await service.resume(input.runId, input.body, actor)
      : await service.start(input.body, actor);
    process.send({ type: "accepted", receipt: result });
    if (!input.holdSecond) {
      let state;
      do {
        await new Promise((r) => setTimeout(r, 20));
        state = (
          await pool.query(
            "SELECT state FROM staff_discovery_commands WHERE request_id=$1",
            [input.body.requestId],
          )
        ).rows[0]?.state;
      } while (["accepted", "running"].includes(state));
      await service.close();
      await pool.end();
      process.send({ type: "finished", state });
      process.disconnect();
    }
  } catch {
    process.send?.({ type: "failed" });
    await service?.close();
    await pool?.end();
    process.disconnect();
  }
});
