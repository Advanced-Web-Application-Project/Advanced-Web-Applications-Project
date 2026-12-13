import { requireStaffPermission } from "../staff/staffAccess.js";
import { StaffAuthError, sendStaffError } from "../staff/staffAuthError.js";
import { createTmdbClient } from "../films/tmdbClient.js";
import { createShowcaseRepository } from "./showcaseRepository.js";
import { createTrailerWorker, filmIdentity } from "./trailerLookup.js";

const poster = (value) =>
  typeof value === "string" &&
  /^\/api\/media\/posters\/(?:tmdb-)?[a-f0-9]{64}\.(?:jpg|png|webp)$/.test(
    value,
  )
    ? value
    : null;
export function registerShowcaseRoutes(app, pool, auth, config) {
  const repository = createShowcaseRepository(pool);
  const client =
    config?.client ??
    (config?.accessToken
      ? createTmdbClient({
          accessToken: config.accessToken,
          timeoutMs: 3000,
          maxRetries: 0,
        })
      : null);
  const worker = createTrailerWorker(repository, client);
  app.locals.closeShowcase = worker.close;
  const admin = (actor) => requireStaffPermission(actor, "films:write");
  app.get("/api/showcase", async (_req, res) => {
    res.set("Cache-Control", "no-store");
    try {
      const state = await repository.read();
      const films = state.films.filter((f) => !f.archived_at);
      res.json({
        success: true,
        data: {
          films: films.map((f) => ({
            id: f.id,
            title: f.title,
            description: f.description,
            runtimeMinutes: f.runtime_minutes,
            artworkUrl: poster(f.artwork_url),
            trailers:
              f.identity_hash === filmIdentity(f) ? (f.trailers ?? []) : [],
          })),
          pending: Boolean(
            client &&
            films.some(
              (f) =>
                !f.checked_at ||
                f.identity_hash !== filmIdentity(f) ||
                !f.next_check_at ||
                new Date(f.next_check_at) <= new Date(),
            ),
          ),
        },
      });
      worker.enqueue(
        films.filter(
          (f) =>
            f.identity_hash !== filmIdentity(f) ||
            !f.next_check_at ||
            new Date(f.next_check_at) <= new Date(),
        ),
      );
    } catch {
      res
        .status(503)
        .json({
          success: false,
          code: "SHOWCASE_UNAVAILABLE",
          error: "The showcase is unavailable.",
        });
    }
  });
  app.get("/api/staff/showcase", ...auth.requireSession, async (req, res) => {
    try {
      admin(req.staffActor);
      const [state, films] = await Promise.all([
        repository.read(),
        repository.choices(),
      ]);
      res
        .set("Cache-Control", "no-store")
        .json({
          success: true,
          data: {
            version: state.version,
            filmIds: state.films.map((f) => f.id),
            films: films.map((f) => ({
              id: f.id,
              title: f.title,
              artworkUrl: poster(f.artwork_url),
            })),
          },
        });
    } catch (error) {
      sendStaffError(res, error);
    }
  });
  app.put(
    "/api/staff/showcase",
    ...auth.requireSession,
    auth.requireCsrf,
    async (req, res) => {
      try {
        admin(req.staffActor);
        const body = req.body;
        if (
          !body ||
          Object.keys(body).some(
            (k) => !["filmIds", "expectedVersion"].includes(k),
          ) ||
          !Array.isArray(body.filmIds) ||
          body.filmIds.length !== 5 ||
          new Set(body.filmIds).size !== 5 ||
          body.filmIds.some(
            (id) => !Number.isInteger(id) || id < 1 || id > 2147483647,
          ) ||
          !Number.isInteger(body.expectedVersion) ||
          body.expectedVersion < 1
        )
          throw new StaffAuthError(
            400,
            "INVALID_SHOWCASE",
            "Choose exactly five different films and a current showcase revision.",
          );
        const data = await repository.save(
          body.filmIds,
          body.expectedVersion,
          req.staffActor,
        );
        res.set("Cache-Control", "no-store").json({ success: true, data });
        repository
          .read()
          .then((state) =>
            worker.enqueue(state.films.filter((f) => !f.archived_at)),
          )
          .catch(() => {});
      } catch (error) {
        sendStaffError(res, error);
      }
    },
  );
}
