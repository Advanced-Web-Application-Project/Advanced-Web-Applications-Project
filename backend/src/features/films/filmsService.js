import { parseDatabaseId } from "../../utils/databaseId.js";
import { requireStaffPermission } from "../staff/staffAccess.js";

function assertAdministrator(actor) {
  if (!actor) {
    const error = new Error("Authentication required");
    error.status = 401;
    throw error;
  }

  const isDisabled = actor.isEnabled === false || actor.is_enabled === false;
  if (isDisabled) {
    const error = new Error("Administrator permission required");
    error.status = 403;
    throw error;
  }

  requireStaffPermission(actor, "films:write");
}

function parseStrictPositiveInteger(value, message, max = 2147483647) {
  if (
    (typeof value !== "number" && typeof value !== "string") ||
    (typeof value === "string" && !/^\d+$/.test(value.trim()))
  ) {
    const error = new Error(message);
    error.status = 400;
    throw error;
  }

  const parsed = Number(value);
  if (!Number.isInteger(parsed) || parsed <= 0 || parsed > max) {
    const error = new Error(message);
    error.status = 400;
    throw error;
  }
  return parsed;
}

function formatFilm(film, { includeAudit = false } = {}) {
  if (!film || typeof film !== "object") return film;

  const formatted = { ...film };

  if (!includeAudit) {
    delete formatted.archived_at;
    delete formatted.runtimeMinutes;
    delete formatted.has_missing_runtime;
    delete formatted.version;
    delete formatted.updated_at;
    delete formatted.updated_by_user_id;
    delete formatted.updated_by_email;
    delete formatted.poster_source_url;
    delete formatted.poster_media_key;
    return formatted;
  }

  const runtime = film.runtime_minutes ?? film.runtimeMinutes ?? null;
  formatted.has_missing_runtime = runtime === null || runtime === undefined;
  delete formatted.poster_source_url;
  delete formatted.poster_media_key;
  return formatted;
}

function validateFilmInput(payload, { requireExpectedVersion = false } = {}) {
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) {
    const error = new Error("Invalid film payload");
    error.status = 400;
    throw error;
  }

  if (
    ["archived_at", "archivedAt", "lifecycle_status", "lifecycleStatus"].some(
      (key) => Object.hasOwn(payload, key),
    )
  ) {
    const error = new Error("Use the explicit archive action");
    error.status = 400;
    throw error;
  }
  const title = typeof payload.title === "string" ? payload.title.trim() : "";
  if (!title || title.length > 200) {
    const error = new Error(
      "Film title is required and must be at most 200 characters",
    );
    error.status = 400;
    throw error;
  }

  const runtimeMinutes = parseStrictPositiveInteger(
    payload.runtimeMinutes ?? payload.runtime_minutes,
    "Film runtime must be between 1 and 1000",
    1000,
  );

  let description = null;
  if (payload.description !== undefined && payload.description !== null) {
    if (typeof payload.description !== "string") {
      const error = new Error("Description must be a string");
      error.status = 400;
      throw error;
    }
    const trimmed = payload.description.trim();
    if (trimmed.length > 2000) {
      const error = new Error("Description must be 2000 characters or fewer");
      error.status = 400;
      throw error;
    }
    description = trimmed.length > 0 ? trimmed : null;
  }

  let artworkUrl = null;
  const rawArtwork = payload.artworkUrl ?? payload.artwork_url;
  if (rawArtwork !== undefined && rawArtwork !== null) {
    if (typeof rawArtwork !== "string") {
      const error = new Error("Artwork URL must be a string");
      error.status = 400;
      throw error;
    }

    const trimmed = rawArtwork.trim();
    if (trimmed.length > 0) {
      let isSafeUrl =
        trimmed.startsWith("/") &&
        !trimmed.startsWith("//") &&
        !trimmed.includes("\\");
      if (!isSafeUrl && !trimmed.startsWith("/")) {
        try {
          const parsed = new URL(trimmed);
          isSafeUrl =
            (parsed.protocol === "https:" || parsed.protocol === "http:") &&
            Boolean(parsed.hostname) &&
            !parsed.username &&
            !parsed.password;
        } catch {
          isSafeUrl = false;
        }
      }
      if (!isSafeUrl) {
        const error = new Error("invalid artwork URL");
        error.status = 400;
        throw error;
      }
      artworkUrl = trimmed;
    }
  }

  let expectedVersion = null;
  if (requireExpectedVersion) {
    expectedVersion = parseStrictPositiveInteger(
      payload.expectedVersion ?? payload.expected_version,
      "valid expected version is required",
    );
  }
  return { title, runtimeMinutes, description, artworkUrl, expectedVersion };
}

export function createFilmsService(repository) {
  return {
    async listFilms({ includeAudit = false } = {}) {
      const films = await repository.findFilms({ includeAudit });
      return Array.isArray(films)
        ? films.map((film) => formatFilm(film, { includeAudit }))
        : films;
    },

    async getFilm(id, { includeAudit = false } = {}) {
      const filmId = parseDatabaseId(id);
      const film = await repository.findFilm(filmId, { includeAudit });
      if (film === undefined) return undefined;
      return formatFilm(film, { includeAudit });
    },

    async listStaffFilms(actor, query = {}) {
      assertAdministrator(actor);
      if (
        Object.keys(query).some((key) => key !== "view") ||
        (query.view !== undefined && query.view !== "archive")
      ) {
        const error = new Error("Choose the active catalogue or archive");
        error.status = 400;
        throw error;
      }
      const films = await repository.findFilms({
        includeAudit: true,
        archived: query.view === "archive",
      });
      return Array.isArray(films)
        ? films.map((film) => formatFilm(film, { includeAudit: true }))
        : films;
    },

    async getStaffFilm(id, actor) {
      assertAdministrator(actor);
      const filmId = parseDatabaseId(id);
      const film = await repository.findFilm(filmId, { includeAudit: true });
      if (film === undefined) return undefined;
      return formatFilm(film, { includeAudit: true });
    },

    async createFilm(payload, actor) {
      assertAdministrator(actor);
      const input = validateFilmInput(payload, {
        requireExpectedVersion: false,
      });
      const created = await repository.createFilm({ ...input, actor });
      return formatFilm(created, { includeAudit: true });
    },

    async updateFilm(id, payload, actor) {
      assertAdministrator(actor);
      const filmId = parseDatabaseId(id);
      const input = validateFilmInput(payload, {
        requireExpectedVersion: true,
      });
      const result = await repository.updateFilm(filmId, { ...input, actor });

      if (result.status === "not_found") {
        const error = new Error("Film not found");
        error.status = 404;
        throw error;
      }

      if (result.status === "conflict") {
        const error = new Error("Film was modified by another update");
        error.status = 409;
        error.code = "STALE_FILM_EDIT";
        throw error;
      }

      if (result.status === "screening_conflict") {
        const error = new Error(
          "Runtime conflicts with active customer allocations or the screening schedule. Review bookings, runtimes and turnaround before retrying.",
        );
        error.code = "SCREENING_RUNTIME_CONFLICT";
        error.status = 409;
        throw error;
      }

      return formatFilm(result.film, { includeAudit: true });
    },
  };
}
