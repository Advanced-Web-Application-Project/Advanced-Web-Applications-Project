import { createFilmAdministrationService } from "./filmAdministrationService.js";
import { createFilmAdministrationRepository } from "./filmAdministrationRepository.js";
import { createFilmAdministrationController } from "./filmAdministrationController.js";
export function registerFilmAdministrationRoutes(app, pool, staffAuth) {
  const controller = createFilmAdministrationController(
    createFilmAdministrationService(createFilmAdministrationRepository(pool)),
  );
  app.get("/api/staff/films", ...staffAuth.requireSession, controller.list);
  app.get("/api/staff/films/:id", ...staffAuth.requireSession, controller.get);
  app.post(
    "/api/staff/films",
    ...staffAuth.requireSession,
    staffAuth.requireCsrf,
    controller.create,
  );
  app.put(
    "/api/staff/films/:id",
    ...staffAuth.requireSession,
    staffAuth.requireCsrf,
    controller.update,
  );
}
