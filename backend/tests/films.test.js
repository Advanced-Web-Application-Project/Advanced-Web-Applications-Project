import test from "node:test";
import assert from "node:assert/strict";
import express from "express";
import { createFilmsService } from "../src/features/films/filmsService.js";
import { createFilmsController } from "../src/features/films/filmsController.js";
import { registerFilmRoutes } from "../src/features/films/filmsRoutes.js";
import { createStaffActor } from "../src/features/staff/staffAccess.js";
import { DatabaseIdError } from "../src/utils/databaseId.js";

const adminActor = createStaffActor({
  id: 1,
  role: "administrator",
});
const cashierActor = createStaffActor({
  id: 2,
  role: "cashier",
  permitted_city_id: 1,
});

function createMockRepository(overrides = {}) {
  return {
    findFilms: async () => [
      {
        id: 1,
        title: "Test Film",
        runtime_minutes: 110,
        version: 1,
        updated_at: "2026-11-30T10:00:00Z",
        updated_by_user_id: 1,
        updated_by_email: "admin@rio.fi",
      },
      {
        id: 2,
        title: "Legacy Film",
        runtime_minutes: null,
        version: 1,
        updated_by_email: "admin@rio.fi",
      },
    ],
    findFilm: async (id) =>
      id === 1
        ? {
            id: 1,
            title: "Test Film",
            runtime_minutes: 110,
            version: 1,
            updated_at: "2026-11-30T10:00:00Z",
            updated_by_user_id: 1,
            updated_by_email: "admin@rio.fi",
          }
        : undefined,
    createFilm: async (input) => ({
      id: 10,
      title: input.title,
      runtime_minutes: input.runtimeMinutes,
      description: input.description,
      artwork_url: input.artworkUrl,
      version: 1,
      updated_by_email: "admin@rio.fi",
    }),
    updateFilm: async (id, input) => ({
      status: "ok",
      film: {
        id,
        title: input.title,
        runtime_minutes: input.runtimeMinutes,
        version: input.expectedVersion + 1,
        updated_by_email: "admin@rio.fi",
      },
    }),
    ...overrides,
  };
}

test("createFilm rejects unauthenticated (401) and non-administrator (403) requests", async () => {
  const service = createFilmsService(createMockRepository());
  const payload = { title: "Dune", runtimeMinutes: 155 };

  await assert.rejects(
    () => service.createFilm(payload, null),
    (err) => err.status === 401,
  );

  await assert.rejects(
    () => service.createFilm(payload, cashierActor),
    (err) => err.status === 403,
  );
});

test("createFilm validates title, runtime, and artwork URL", async () => {
  const service = createFilmsService(createMockRepository());

  await assert.rejects(
    () => service.createFilm({ title: "   ", runtimeMinutes: 90 }, adminActor),
    (err) => err.status === 400,
  );

  await assert.rejects(
    () => service.createFilm({ title: "Movie", runtimeMinutes: 0 }, adminActor),
    (err) => err.status === 400,
  );

  await assert.rejects(
    () =>
      service.createFilm({ title: "Movie", runtimeMinutes: true }, adminActor),
    (err) => err.status === 400,
  );

  await assert.rejects(
    () =>
      service.createFilm(
        {
          title: "Movie",
          runtimeMinutes: 90,
          artworkUrl: "javascript:alert(1)",
        },
        adminActor,
      ),
    (err) => err.status === 400,
  );

  await assert.rejects(
    () =>
      service.createFilm(
        {
          title: "Movie",
          runtimeMinutes: 90,
          artworkUrl: "//evil.example/a.jpg",
        },
        adminActor,
      ),
    (err) => err.status === 400,
  );

  await assert.rejects(
    () =>
      service.createFilm(
        { title: "t".repeat(201), runtimeMinutes: 90 },
        adminActor,
      ),
    (err) => err.status === 400,
  );

  const created = await service.createFilm(
    {
      title: "  Movie  ",
      runtimeMinutes: 105,
      description: "  Description  ",
      artworkUrl: "/posters/1.jpg",
    },
    adminActor,
  );
  assert.equal(created.title, "Movie");
  assert.equal(created.runtime_minutes, 105);
  assert.equal(created.description, "Description");
  assert.equal(created.has_missing_runtime, false);
  assert.equal(created.updated_by_email, "admin@rio.fi");
});

// [MUUTOS #59] Testataan includeAudit-rajaus julkisessa ja henkilökunnan haussa sekä has_missing_runtime
test("listFilms and getFilm redact audit fields unless includeAudit or staff methods are used", async () => {
  const service = createFilmsService(createMockRepository());

  const publicFilms = await service.listFilms();
  assert.equal(publicFilms[0].version, undefined);
  assert.equal(publicFilms[0].updated_by_email, undefined);
  assert.equal(publicFilms[0].runtime_minutes, undefined);

  const publicFilm = await service.getFilm("1");
  assert.equal(publicFilm.version, undefined);

  const staffFilms = await service.listStaffFilms(adminActor);
  assert.equal(staffFilms[0].version, 1);
  assert.equal(staffFilms[0].updated_by_email, "admin@rio.fi");
  assert.equal(staffFilms[0].has_missing_runtime, false);
  assert.equal(staffFilms[1].has_missing_runtime, true);
});

test("updateFilm returns STALE_FILM_EDIT and SCREENING_RUNTIME_CONFLICT properly", async () => {
  const staleService = createFilmsService(
    createMockRepository({ updateFilm: async () => ({ status: "conflict" }) }),
  );

  await assert.rejects(
    () =>
      staleService.updateFilm(
        "1",
        { title: "Updated", runtimeMinutes: 100, expectedVersion: 1 },
        adminActor,
      ),
    (err) => err.status === 409 && err.code === "STALE_FILM_EDIT",
  );

  const conflictService = createFilmsService(
    createMockRepository({
      updateFilm: async () => ({ status: "screening_conflict" }),
    }),
  );

  await assert.rejects(
    () =>
      conflictService.updateFilm(
        "1",
        { title: "Updated", runtimeMinutes: 140, expectedVersion: 1 },
        adminActor,
      ),
    (err) => err.status === 409 && err.code === "SCREENING_RUNTIME_CONFLICT",
  );
});

test("Express routes handle POST, PUT, and invalid IDs", async () => {
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => {
    req.staffActor = adminActor;
    next();
  });

  const service = createFilmsService(createMockRepository());
  const controller = createFilmsController(service);
  app.get("/api/films", controller.listFilms);
  app.get("/api/films/:id", controller.getFilm);
  app.post("/api/films", controller.createFilm);
  app.put("/api/films/:id", controller.updateFilm);
  app.use((err, _req, res, _next) => {
    const status = err instanceof DatabaseIdError ? 400 : err?.status || 500;
    res.status(status).json({ success: false, message: err.message });
  });

  const server = app.listen(0);
  const { port } = server.address();
  const baseUrl = `http://127.0.0.1:${port}/api/films`;

  try {
    const badIdRes = await fetch(`${baseUrl}/not-an-id`);
    assert.equal(badIdRes.status, 400);

    const createRes = await fetch(baseUrl, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ title: "New Film", runtimeMinutes: 120 }),
    });
    assert.equal(createRes.status, 201);
    const createdJson = await createRes.json();
    assert.equal(createdJson.success, true);

    const updateRes = await fetch(`${baseUrl}/1`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        title: "Updated Film",
        runtimeMinutes: 115,
        expectedVersion: 1,
      }),
    });
    assert.equal(updateRes.status, 200);
    const updatedJson = await updateRes.json();
    assert.equal(updatedJson.data.version, 2);
  } finally {
    server.close();
  }
});

test("registerFilmRoutes mounts routes without throwing", () => {
  const app = express();
  assert.doesNotThrow(() => {
    registerFilmRoutes(app, {});
  });
});

test("runtime and edit version reject coercible non-integers before repository writes", async () => {
  let writes = 0;
  const service = createFilmsService(
    createMockRepository({
      createFilm: async () => {
        writes++;
      },
      updateFilm: async () => {
        writes++;
      },
    }),
  );
  for (const value of [
    [90],
    [],
    {},
    true,
    "1e2",
    "0x64",
    "+90",
    "90.0",
    NaN,
    Infinity,
  ]) {
    await assert.rejects(
      () =>
        service.createFilm(
          { title: "Film", runtimeMinutes: value },
          adminActor,
        ),
      (e) => e.status === 400,
    );
    await assert.rejects(
      () =>
        service.updateFilm(
          "1",
          { title: "Film", runtimeMinutes: 90, expectedVersion: value },
          adminActor,
        ),
      (e) => e.status === 400,
    );
  }
  assert.equal(writes, 0);
});
