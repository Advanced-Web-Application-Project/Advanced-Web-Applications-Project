import { sendStaffError } from "../staff/staffAuthError.js";
import { createProgrammeLifecycleRepository } from "./programmeLifecycleRepository.js";
import { createProgrammeLifecycleService } from "./programmeLifecycleService.js";

export function registerProgrammeLifecycleRoutes(app, pool, auth) {
  const service = createProgrammeLifecycleService(
    createProgrammeLifecycleRepository(pool),
  );
  const handle = (entity, action) => async (req, res) => {
    try {
      const data = action
        ? await service.change(
            entity,
            req.params.id,
            action,
            req.body,
            req.staffActor,
          )
        : await service.read(entity, req.params.id, req.staffActor);
      res.json({ success: true, data });
    } catch (error) {
      sendStaffError(res, error);
    }
  };
  for (const [segment, entity, actions] of [
    ["screenings", "screening", ["remove", "cancel"]],
    ["films", "film", ["archive"]],
  ]) {
    const path = `/api/staff/${segment}/:id`;
    app.get(path + "/lifecycle", ...auth.requireSession, handle(entity));
    for (const action of actions)
      app.post(
        path + "/" + action,
        ...auth.requireSession,
        auth.requireCsrf,
        handle(entity, action),
      );
  }
}
