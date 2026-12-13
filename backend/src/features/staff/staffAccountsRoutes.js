import { createStaffAccountsRepository } from "./staffAccountsRepository.js";
import { createStaffAccountsService } from "./staffAccountsService.js";
import { StaffAuthError, sendStaffError } from "./staffAuthError.js";

export function registerStaffAccountRoutes(app, pool, auth) {
  const service = createStaffAccountsService(
    createStaffAccountsRepository(pool),
  );
  const handle = (run) => async (req, res) => {
    try {
      res.json({ success: true, data: await run(req) });
    } catch (error) {
      if (["23505", "23503", "40001", "40P01", "55P03"].includes(error.code))
        error = new StaffAuthError(
          409,
          "STAFF_ACCOUNT_CONFLICT",
          "The account could not be changed. Review current details.",
        );
      sendStaffError(res, error);
    }
  };
  const path = "/api/staff/accounts";
  app.get(
    path,
    ...auth.requireSession,
    handle((r) => service.list(r.query, r.staffActor)),
  );
  app.get(
    path + "/:id",
    ...auth.requireSession,
    handle((r) => service.detail(r.params.id, r.staffActor)),
  );
  app.post(
    path,
    ...auth.requireSession,
    auth.requireCsrf,
    handle((r) => service.create(r.body, r.staffActor)),
  );
  app.put(
    path + "/:id/password",
    ...auth.requireSession,
    auth.requireCsrf,
    handle((r) =>
      service.change(r.params.id, r.body, r.staffActor, "password-reset"),
    ),
  );
  app.post(
    path + "/:id/disable",
    ...auth.requireSession,
    auth.requireCsrf,
    handle((r) =>
      service.change(r.params.id, r.body, r.staffActor, "disabled"),
    ),
  );
}
