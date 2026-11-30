import { FilmAdministrationError } from "./filmAdministrationService.js";
import { StaffAuthError } from "../staff/staffAuthError.js";
import { DatabaseIdError } from "../../utils/databaseId.js";
export function createFilmAdministrationController(service) {
  const handle =
    (operation, status = 200) =>
    async (req, res) => {
      res.set("Cache-Control", "no-store");
      try {
        res.status(status).json({ success: true, data: await operation(req) });
      } catch (error) {
        if (
          error instanceof FilmAdministrationError ||
          error instanceof StaffAuthError ||
          error instanceof DatabaseIdError
        )
          return res.status(error.status ?? 400).json({
            success: false,
            code: error.code ?? "INVALID_FILM_ID",
            error: error.message,
          });
        if (error?.code === "P0014")
          return res.status(409).json({
            success: false,
            code: "FILM_RUNTIME_SCHEDULED",
            error:
              "Runtime cannot change while this film has future screenings. Scheduling safeguards must be completed before changing it. Text can still be edited.",
          });
        if (["40P01", "55P03", "40001"].includes(error?.code))
          return res.status(409).json({
            success: false,
            code: "FILM_CONFLICT",
            error:
              "Film operation conflicted. Reload and review before retrying.",
          });
        console.error("Film administration operation failed");
        res.status(500).json({
          success: false,
          code: "FILM_OPERATION_FAILED",
          error:
            "The operation could not be confirmed. Reload films and review before trying again.",
        });
      }
    };
  return {
    list: handle((req) => service.list(req)),
    get: handle((req) => service.get(req)),
    create: handle((req) => service.save(req, false), 201),
    update: handle((req) => service.save(req, true)),
  };
}
