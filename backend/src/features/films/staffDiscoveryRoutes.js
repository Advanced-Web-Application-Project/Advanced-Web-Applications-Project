import { createStaffDiscoveryService } from "./staffDiscoveryService.js";
import { StaffAuthError, sendStaffError } from "../staff/staffAuthError.js";
export function registerStaffDiscoveryRoutes(app, pool, auth, config) {
  const service = createStaffDiscoveryService(
    pool,
    config,
    config?.testDependencies,
  );
  app.locals.closeDiscovery = service.close;
  const handle =
    (run, status = 200, allowRunId = false) =>
    async (req, res) => {
      res.set("Cache-Control", "no-store");
      try {
        if (
          Object.keys(req.query).some(
            (key) => !allowRunId || key !== "runId",
          ) ||
          Object.values(req.query).some((value) => typeof value !== "string") ||
          (req.method !== "GET" && Object.keys(req.query).length)
        )
          throw new StaffAuthError(
            400,
            "INVALID_SCAN_REQUEST",
            "Invalid scan request.",
          );
        res.status(status).json({ success: true, data: await run(req) });
      } catch (error) {
        sendStaffError(res, error);
      }
    };
  const path = "/api/staff/film-discovery";
  app.get(
    path,
    ...auth.requireSession,
    handle(
      (req) => service.capabilities(req.query.runId, req.staffActor),
      200,
      true,
    ),
  );
  app.get(
    path + "/requests/:id",
    ...auth.requireSession,
    handle((req) => service.getReceipt(req.params.id, req.staffActor)),
  );
  app.post(
    path,
    ...auth.requireSession,
    auth.requireCsrf,
    handle((req) => service.start(req.body, req.staffActor), 202),
  );
  app.post(
    path + "/:id/resume",
    ...auth.requireSession,
    auth.requireCsrf,
    handle(
      (req) => service.resume(req.params.id, req.body, req.staffActor),
      202,
    ),
  );
}
