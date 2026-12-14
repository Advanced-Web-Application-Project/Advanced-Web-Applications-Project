import { createFilmImportReviewRepository } from "./filmImportReviewRepository.js";
import { createFilmImportReviewService } from "./filmImportReviewService.js";
import { sendStaffError } from "../staff/staffAuthError.js";

export function registerFilmImportReviewRoutes(app, pool, auth) {
  const service = createFilmImportReviewService(
    createFilmImportReviewRepository(pool),
  );
  const handle = (run) => async (req, res) => {
    res.set("Cache-Control", "no-store");
    try {
      res.json({ success: true, data: await run(req) });
    } catch (error) {
      sendStaffError(res, error);
    }
  };
  app.get(
    "/api/staff/film-imports",
    ...auth.requireSession,
    handle((req) => service.list(req.query, req.staffActor)),
  );
  app.get(
    "/api/staff/film-imports/:kind/:id",
    ...auth.requireSession,
    handle((req) =>
      service.detail(req.params.kind, req.params.id, req.query, req.staffActor),
    ),
  );
}
