import { createFilmsRepository } from "./filmsRepository.js";
import { createFilmsService } from "./filmsService.js";
import { createFilmsController } from "./filmsController.js";

const defaultStaffAuth = {
  requireSession: (_req, _res, next) => next(),
  requireCsrf: (_req, _res, next) => next(),
};

function runMiddlewareChain(middlewares, req, res, next) {
  let index = 0;

  function dispatch(err) {
    if(err)return next(err);
    const mw = middlewares[index++];
    if (!mw) return next();
    return mw(req, res, dispatch);
  }
  return dispatch;
}

export function registerFilmRoutes(app, pool, staffAuth = defaultStaffAuth) {
  const effectiveStaffAuth = staffAuth ?? defaultStaffAuth;
 const controller = createFilmsController(
    createFilmsService(createFilmsRepository(pool)),
  );

  const requireSession =
    staffAuth && typeof staffAuth.requireSession === "function"
      ? (req, res, next) => {
          const chain = Array.isArray(staffAuth.requireSession)
            ? staffAuth.requireSession
            : [staffAuth.requireSession];
          return runMiddlewareChain(chain, req, res, next);
        }
      : (_req, _res, next) => next();

  const requireCsrf =
    staffAuth && typeof staffAuth.requireCsrf === "function"
      ? staffAuth.requireCsrf
      : (_req, _res, next) => next();

  app.get("/api/films", controller.listFilms);
  app.get("/api/films/:id", controller.getFilm);

  app.get("/api/staff/films", requireSession, controller.listStaffFilms);
  app.get("/api/staff/films/:id", requireSession, controller.getStaffFilm);

  app.post("/api/films", requireSession, requireCsrf, controller.createFilm);
  app.put("/api/films/:id", requireSession, requireCsrf, controller.updateFilm);
}
