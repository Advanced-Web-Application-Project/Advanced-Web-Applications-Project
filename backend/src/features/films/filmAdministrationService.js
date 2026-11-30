import { requireStaffPermission } from "../staff/staffAccess.js";
import { parseDatabaseId } from "../../utils/databaseId.js";

export class FilmAdministrationError extends Error {
  constructor(status, code, message) {
    super(message);
    Object.assign(this, { status, code });
  }
}
const invalid = (message) =>
  new FilmAdministrationError(400, "INVALID_FILM", message);
export function parseFilmInput(body, editing = false) {
  const allowed = [
    "title",
    "description",
    "runtimeMinutes",
    ...(editing ? ["expectedVersion"] : []),
  ];
  if (
    !body ||
    typeof body !== "object" ||
    Array.isArray(body) ||
    Object.keys(body).some((key) => !allowed.includes(key))
  )
    throw invalid(
      "Only title, description, runtimeMinutes and the edit revision are accepted.",
    );
  if (
    typeof body.title !== "string" ||
    !body.title.trim() ||
    [...body.title.trim()].length > 255 ||
    body.title.includes("\0")
  )
    throw invalid("Enter a title of 1–255 characters.");
  const description = body.description ?? "";
  if (
    typeof description !== "string" ||
    description.length > 20000 ||
    description.includes("\0")
  )
    throw invalid("Description must be text of at most 20,000 characters.");
  // Existing missing runtimes may remain unknown while text is corrected.
  if (
    !(editing && body.runtimeMinutes === null) &&
    (!Number.isInteger(body.runtimeMinutes) ||
      body.runtimeMinutes <= 0 ||
      body.runtimeMinutes > 2147483647)
  )
    throw invalid("Runtime must be a positive whole number of minutes.");
  if (
    editing &&
    (!Number.isInteger(body.expectedVersion) ||
      body.expectedVersion < 1 ||
      body.expectedVersion > 2147483647)
  )
    throw invalid("Reload the film to obtain its current edit revision.");
  return {
    ...body,
    title: body.title.trim(),
    description: description.trim() || null,
  };
}
export function createFilmAdministrationService(repository) {
  const actor = (req) => requireStaffPermission(req?.staffActor, "films:write");
  return {
    list(req) {
      actor(req);
      const q = req.query?.q ?? "";
      if (
        typeof q !== "string" ||
        q.length > 255 ||
        q.includes("\0") ||
        Object.keys(req.query ?? {}).some(
          (key) => !["q", "after"].includes(key),
        )
      )
        throw invalid("Search must be text of at most 255 characters.");
      const after =
        req.query?.after === undefined ? 0 : parseDatabaseId(req.query.after);
      return repository.list(q.trim(), after);
    },
    async get(req) {
      actor(req);
      const film = await repository.get(parseDatabaseId(req.params.id));
      if (!film)
        throw new FilmAdministrationError(
          404,
          "FILM_NOT_FOUND",
          "Film not found.",
        );
      return film;
    },
    save(req, editing) {
      const staff = actor(req);
      const id = editing ? parseDatabaseId(req.params.id) : null;
      const input = parseFilmInput(req.body, editing);
      return repository.save(id, input, staff);
    },
  };
}
