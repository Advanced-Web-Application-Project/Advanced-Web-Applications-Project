import { registerPosterRoutes } from "./posterRoutes.js";
import { createFilmsRepository } from "./filmsRepository.js";
import { createFilmsService } from "./filmsService.js";
import { createFilmsController } from "./filmsController.js";

const defaultStaffAuth = {
  requireSession: [(_req, _res, next) => next()],
  requireCsrf: (_req, _res, next) => next(),
};

export function registerFilmRoutes(
  app,
  pool,
  staffAuth = defaultStaffAuth,
  mediaDirectory = null,
) {
  const effectiveStaffAuth = staffAuth ?? defaultStaffAuth;
  const repository = createFilmsRepository(pool);
  const controller = createFilmsController(createFilmsService(repository));

  const requireSession = Array.isArray(effectiveStaffAuth.requireSession)
    ? effectiveStaffAuth.requireSession
    : [
        typeof effectiveStaffAuth.requireSession === "function"
          ? effectiveStaffAuth.requireSession
          : (_req, _res, next) => next(),
      ];

  const requireCsrf =
    typeof effectiveStaffAuth.requireCsrf === "function"
      ? effectiveStaffAuth.requireCsrf
      : (_req, _res, next) => next();

  registerPosterRoutes(
    app,
    repository,
    { requireSession, requireCsrf },
    mediaDirectory,
  );

  app.get("/api/films", controller.listFilms);
  app.get("/api/films/:id", controller.getFilm);

  app.get("/api/staff/films", ...requireSession, controller.listStaffFilms);
  app.get("/api/staff/films/:id", ...requireSession, controller.getStaffFilm);

  app.post("/api/films", ...requireSession, requireCsrf, controller.createFilm);
  app.put(
    "/api/films/:id",
    ...requireSession,
    requireCsrf,
    controller.updateFilm,
  );
}
