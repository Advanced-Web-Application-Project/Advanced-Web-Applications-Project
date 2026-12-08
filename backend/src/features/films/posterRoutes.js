import express from "express";
import { DatabaseIdError, parseDatabaseId } from "../../utils/databaseId.js";
import { requireStaffPermission } from "../staff/staffAccess.js";
import {
  createPosterStorage,
  posterError,
  POSTER_KEY,
  POSTER_MAX_BYTES,
  POSTER_TYPES,
} from "./posterStorage.js";

export function registerPosterRoutes(
  app,
  repository,
  { requireSession, requireCsrf },
  directory,
) {
  const storage = createPosterStorage(directory);
  function fail(res, error) {
    const status =
      error instanceof DatabaseIdError
        ? 400
        : (error.status ?? (error.code === "ENOENT" ? 404 : 503));
    res
      .set("Cache-Control", "no-store")
      .status(status)
      .json({
        success: false,
        code: error.status
          ? error.code
          : status === 404
            ? "POSTER_NOT_FOUND"
            : status === 400
              ? "INVALID_POSTER"
              : "MEDIA_UNAVAILABLE",
        error:
          error instanceof DatabaseIdError || error.status
            ? error.message
            : status === 404
              ? "Poster not found."
              : "Poster storage is unavailable. Please try again.",
      });
  }
  app.get("/api/media/posters/:key", async (req, res) => {
    try {
      if (
        !POSTER_KEY.test(req.params.key) ||
        !(await repository.hasPoster(req.params.key))
      )
        throw posterError(404, "POSTER_NOT_FOUND", "Poster not found.");
      if (!storage)
        throw posterError(
          503,
          "MEDIA_UNAVAILABLE",
          "Poster storage is not configured.",
        );
      const bytes = await storage.read(req.params.key);
      res
        .set({
          "Content-Type": req.params.key.endsWith(".png")
            ? "image/png"
            : req.params.key.endsWith(".webp")
              ? "image/webp"
              : "image/jpeg",
          "X-Content-Type-Options": "nosniff",
          "Content-Security-Policy": "default-src 'none'; sandbox",
          "Cache-Control": "public, max-age=86400, immutable",
        })
        .send(bytes);
    } catch (error) {
      fail(res, error);
    }
  });
  app.put(
    "/api/staff/films/:id/poster",
    ...requireSession,
    requireCsrf,
    (req, res, next) => {
      try {
        requireStaffPermission(req.staffActor, "films:write");
        if (!storage)
          throw posterError(
            503,
            "MEDIA_UNAVAILABLE",
            "Poster storage is not configured.",
          );
        req.posterFilmId = parseDatabaseId(req.params.id);
        const value = req.get("X-Film-Version");
        if (!value || !/^[1-9]\d*$/.test(value) || Number(value) > 2147483647)
          throw posterError(
            400,
            "INVALID_FILM_VERSION",
            "Reload the film before replacing its poster.",
          );
        req.posterVersion = Number(value);
        if (!POSTER_TYPES.includes(req.get("Content-Type")?.split(";")[0]))
          throw posterError(
            415,
            "INVALID_POSTER",
            "Choose a JPEG, PNG or WebP image.",
          );
        next();
      } catch (error) {
        fail(res, error);
      }
    },
    express.raw({ type: POSTER_TYPES, limit: POSTER_MAX_BYTES }),
    async (req, res) => {
      try {
        const key = await storage.store(
          req.body,
          req.get("Content-Type").split(";")[0],
        );
        const result = await repository.updatePoster(req.posterFilmId, {
          key,
          expectedVersion: req.posterVersion,
          actor: req.staffActor,
        });
        if (result.status === "not_found")
          throw posterError(404, "FILM_NOT_FOUND", "Film not found.");
        if (result.status === "conflict")
          throw posterError(
            409,
            "STALE_FILM_EDIT",
            "This film changed while you were editing. Reload before replacing its poster.",
          );
        // Reuse the staff film projection; storage paths/source references stay private.
        const { poster_media_key, poster_source_url, ...film } = result.film;
        res.set("Cache-Control", "no-store").json({
          success: true,
          data: {
            ...film,
            has_missing_runtime: film.runtime_minutes === null,
          },
        });
      } catch (error) {
        fail(res, error);
      }
    },
  );
}
