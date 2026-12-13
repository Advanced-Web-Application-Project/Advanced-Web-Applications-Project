import { DatabaseIdError } from "../../utils/databaseId.js";

export function createFilmsController(service) {
  function handle(read, failure) {
    return async (req, res) => {
      try {
        const data = await read(req);
        if (data === undefined)
          return res
            .status(404)
            .json({ success: false, error: "Film not found" });
        res.status(200).json({ success: true, data });
      } catch (error) {
        if (error instanceof DatabaseIdError) {
          return res.status(400).json({ success: false, error: error.message });
        }
        if (error?.status) {
          return res.status(error.status).json({
            success: false,
            error: error.message,
            ...(error.code ? { code: error.code } : {}),
          });
        }
        console.error("Film read failed", error);
        res.status(500).json({ success: false, error: failure });
      }
    };
  }

  function write(action, okStatus, failure) {
    return async (req, res) => {
      try {
        const actor = req.staffActor ?? null;
        const data = await action(req, actor);
        res.status(okStatus).json({ success: true, data });
      } catch (error) {
        if (error instanceof DatabaseIdError) {
          return res.status(400).json({ success: false, error: error.message });
        }
        if (error.status) {
          return res.status(error.status).json({
            success: false,
            error: error.message,
            ...(error.code ? { code: error.code } : {}),
          });
        }
        console.error("Film write failed", error);
        res.status(500).json({ success: false, error: failure });
      }
    };
  }

  return {
    listFilms: handle(
      () => service.listFilms({ includeAudit: false }),
      "There was a inside error while fetching films",
    ),
    getFilm: handle(
      (req) => service.getFilm(req.params.id, { includeAudit: false }),
      " There was an inside error while fetching film",
    ),
    listStaffFilms: handle(
      (req) =>
        service.listStaffFilms
          ? service.listStaffFilms(req.staffActor ?? null, req.query)
          : service.listFilms({ includeAudit: true }),
      "There was an internal error while fetching staff films",
    ),
    getStaffFilm: handle(
      (req) =>
        service.getStaffFilm
          ? service.getStaffFilm(req.params.id, req.staffActor ?? null)
          : service.getFilm(req.params.id, { includeAudit: true }),
      "There was an internal error while fetching staff film",
    ),
    createFilm: write(
      (req, actor) => service.createFilm(req.body, actor),
      201,
      "There was an internal error while creating film",
    ),
    updateFilm: write(
      (req, actor) => service.updateFilm(req.params.id, req.body, actor),
      200,
      "There was an internal error while updating film",
    ),
  };
}
