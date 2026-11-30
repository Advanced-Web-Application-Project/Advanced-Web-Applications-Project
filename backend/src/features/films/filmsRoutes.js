import { createFilmsRepository } from "./filmsRepository.js";
import { createFilmsService } from "./filmsService.js";
import { createFilmsController } from "./filmsController.js";

export function registerFilmRoutes(app, pool) {
  const controller = createFilmsController(
    createFilmsService(createFilmsRepository(pool)),
  );

  const auth = typeof requireAuth === "function" ? requireAuth : (_req, _res, next) => next()

  app.get("/api/films", controller.listFilms);
  app.get("/api/films/:id", controller.getFilm);
  app.post("/api/films", auth, controller.createFilm)
  app.put("/api/films/:id", auth, controller.updateFilm)
}
