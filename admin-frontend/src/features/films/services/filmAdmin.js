const MAX_ID = 2147483647;
const MAX_RUNTIME = 1000;

const helsinkiDateTime = new Intl.DateTimeFormat("en-GB", {
  timeZone: "Europe/Helsinki",
  dateStyle: "medium",
  timeStyle: "short",
});

export const isValidFilmId = (value) =>
  Number.isInteger(value) && value > 0 && value <= MAX_ID;

export function validateFilmFormInput({
  title,
  runtimeMinutes,
  description,
  artworkUrl = "",
}) {
  const errors = {};

  const cleanTitle = typeof title === "string" ? title.trim() : "";
  if (!cleanTitle) errors.title = "Film title is required";
  else if (cleanTitle.length > 200)
    errors.title = "Film title must be 200 characters or fewer";

  const rawRunTime =
    typeof runtimeMinutes === "number" || typeof runtimeMinutes === "string"
      ? String(runtimeMinutes).trim()
      : "";
  const minutes = Number(rawRunTime);
  if (!rawRunTime) errors.runtimeMinutes = "Runtime in minutes is required";
  else if (!/^\d+$/.test(rawRunTime) || minutes <= 0 || minutes > MAX_RUNTIME)
    errors.runtimeMinutes = `Runtime must be between 1 and ${MAX_RUNTIME}`;

  const cleanDescription =
    typeof description === "string" ? description.trim() : "";
  if (cleanDescription.length > 2000)
    errors.description = "Description must be 2000 characters or fewer";

  const rawArtWork = typeof artworkUrl === "string" ? artworkUrl.trim() : "";
  let cleanArtWork = null;
  if (rawArtWork) {
    if (rawArtWork.startsWith("/")) {
      if (rawArtWork.startsWith("//") || rawArtWork.includes("\\")) {
        errors.artworkUrl = "Use a relative path or an http URL.";
      } else cleanArtWork = rawArtWork;
    } else {
      try {
        const url = new URL(rawArtWork);
        if (
          !["http:", "https:"].includes(url.protocol) ||
          url.username ||
          url.password
        )
          errors.artworkUrl =
            "Artwork URL must use http or https without credentials";
        else cleanArtWork = url.toString();
      } catch {
        errors.artworkUrl = "Enter a valid http(s) url or a / path.";
      }
    }
  }

  if (Object.keys(errors).length) return { valid: false, errors };
  return {
    valid: true,
    errors: {},
    payload: {
      title: cleanTitle,
      runtimeMinutes: minutes,
      description: cleanDescription || null,
      artworkUrl: cleanArtWork,
    },
  };
}

export function normalizeFilmData(raw) {
  if (!raw || typeof raw !== "object") {
    return null;
  }

  const id = Number(raw.id);
  if (!isValidFilmId(id)) {
    return null;
  }

  const runtimeValidation = raw.runtime_minutes ?? raw.runtimeMinutes ?? null;
  const runtimeMinutes =
    Number.isInteger(runtimeValidation) && runtimeValidation > 0
      ? runtimeValidation
      : null;

  const artworkRaw = raw.artwork_url ?? raw.artworkUrl;
  const artworkUrl =
    typeof artworkRaw === "string" && artworkRaw.trim()
      ? artworkRaw.trim()
      : null;

  const version =
    Number.isInteger(raw.version) && raw.version >= 1 ? raw.version : null;

  const hasMissingRuntime =
    typeof (raw.has_missing_runtime ?? raw.hasMissingRuntime) === "boolean"
      ? (raw.has_missing_runtime ?? raw.hasMissingRuntime)
      : runtimeMinutes === null;

  return {
    id,
    title: typeof raw.title === "string" ? raw.title : "",
    description:
      typeof raw.description === "string" && raw.description.trim()
        ? raw.description
        : "",
    runtimeMinutes,
    artworkUrl,
    hasMissingRuntime,
    metadataSource: raw.metadata_source ?? raw.metadataSource ?? null,
    metadataApiId: raw.metadata_api_id ?? raw.metadataApiId ?? null,
    version,
    updatedAt: raw.updated_at ?? raw.updatedAt ?? null,
    updatedByEmail: raw.updated_by_email ?? raw.updatedByEmail ?? null,
  };
}

export function normalizeFilmList(data) {
  const rawFilms = Array.isArray(data)
    ? data
    : Array.isArray(data?.films)
      ? data.films
      : [];

  return rawFilms.map(normalizeFilmData).filter(Boolean);
}

export function formatFilmTimestamp(value) {
  if (!value) return "Not recorded";
  const parsed = new Date(value);
  return Number.isNaN(parsed.getTime())
    ? String(value)
    : helsinkiDateTime.format(parsed);
}

export function getFilmErrorMessage(error, fallback) {
  if (!error) return fallback;
  if (
    error.code === "INVALID_POSTER" ||
    error.status === 413 ||
    error.status === 415
  )
    return "Choose a valid, non-animated JPEG, PNG or WebP image up to 5 MB and 8 megapixels.";
  if (error.code === "MEDIA_UNAVAILABLE")
    return "Poster storage is unavailable. Your current poster has been kept. Please try again.";
  if (error.code === "POSTER_BUSY")
    return "Poster processing is busy. Please try again.";
  if (error.code === "STALE_FILM_EDIT") {
    return "This film changed while you were editing. Reload the latest data before saving";
  }
  if (error.code === "SCREENING_RUNTIME_CONFLICT") {
    return "Runtime conflicts with active customer allocations or the screening schedule. Review bookings, runtimes and turnaround before retrying.";
  }
  if (error.status === 409) {
    return "A save conflict occurred. Reload the latest film data and review your changes before saving.";
  }
  if (error.status === 404) {
    return "This film was not found.";
  }
  if (error.status === 403) {
    return "Only administrators can create or update films.";
  }
  if (error.status === 401) {
    return "Your session expired. Sign in again and retry.";
  }
  return error.message || fallback;
}

function confirmedFilm(data, { id, version } = {}) {
  const film = normalizeFilmData(data?.film ?? data);
  if (
    !film ||
    film.version === null ||
    !film.title.trim() ||
    (id !== undefined && film.id !== id) ||
    (version !== undefined && film.version !== version)
  ) {
    const error = new Error(
      "The save could not be confirmed. Reload films and check the result before trying again.",
    );
    error.code = "FILM_SAVE_UNCONFIRMED";
    error.status = 0;
    throw error;
  }
  return film;
}

export function createFilmAdminService(model) {
  const toFilmBody = (input, extra = {}) => ({
    title: input.title,
    runtimeMinutes: input.runtimeMinutes,
    runtime_minutes: input.runtimeMinutes,
    description: input.description,
    artworkUrl: input.artworkUrl,
    artwork_url: input.artworkUrl,
    ...extra,
  });

  return {
    async uploadPoster(filmId, file, expectedVersion) {
      if (
        !isValidFilmId(filmId) ||
        !file ||
        !["image/jpeg", "image/png", "image/webp"].includes(file.type) ||
        !file.size ||
        file.size > 5 * 1024 * 1024
      ) {
        throw new Error("Choose a JPEG, PNG or WebP image up to 5 MB.");
      }
      const data = await model.request(`/staff/films/${filmId}/poster`, {
        method: "PUT",
        binaryBody: file,
        filmVersion: expectedVersion,
      });
      return confirmedFilm(data, { id: filmId, version: expectedVersion + 1 });
    },
    listFilms: async (signal) =>
      normalizeFilmList(await model.request("/staff/films", { signal })),
    async getFilm(filmId, signal) {
      if (!isValidFilmId(Number(filmId))) {
        throw new Error("Invalid film ID.");
      }
      const data = await model.request(`/staff/films/${Number(filmId)}`, {
        signal,
      });
      const record = normalizeFilmData(data?.film ?? data);
      if (!record) {
        throw new Error("Invalid film response.");
      }
      return record;
    },
    createFilm: async (input, signal) =>
      confirmedFilm(
        await model.request("/films", {
          method: "POST",
          signal,
          body: toFilmBody(input),
        }),
      ),
    async updateFilm(filmId, { payload, expectedVersion }, signal) {
      if (!isValidFilmId(Number(filmId))) {
        throw new Error("Invalid film ID.");
      }
      const data = await model.request(`/films/${Number(filmId)}`, {
        method: "PUT",
        signal,
        body: toFilmBody(payload, {
          expectedVersion,
          expected_version: expectedVersion,
        }),
      });
      return confirmedFilm(data, {
        id: Number(filmId),
        version: expectedVersion + 1,
      });
    },
  };
}
