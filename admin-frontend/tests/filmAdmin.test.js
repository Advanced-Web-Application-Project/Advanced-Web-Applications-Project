import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  createFilmAdminService,
  formatFilmTimestamp,
  getFilmErrorMessage,
  isValidFilmId,
  normalizeFilmData,
  normalizeFilmList,
  validateFilmFormInput,
} from "../src/features/films/services/filmAdmin.js";

describe("filmAdmin validation and normalization", () => {
  it("validates film IDs properly", () => {
    assert.equal(isValidFilmId(1), true);
    assert.equal(isValidFilmId(0), false);
    assert.equal(isValidFilmId(-5), false);
    assert.equal(isValidFilmId("1"), false);
  });

  it("validates required and optional fields", () => {
    const invalid = validateFilmFormInput({
      title: "   ",
      runtimeMinutes: "0",
      description: "",
      artworkUrl: "ftp://example.com/poster.jpg",
    });
    assert.equal(invalid.valid, false);
    assert.ok(invalid.errors.title);
    assert.ok(invalid.errors.runtimeMinutes);
    assert.ok(invalid.errors.artworkUrl);

    const valid = validateFilmFormInput({
      title: "  Arrival  ",
      runtimeMinutes: "116",
      description: "  Linguist contacts aliens.  ",
      artworkUrl: "/posters/arrival.jpg",
    });
    assert.equal(valid.valid, true);
    assert.deepEqual(valid.payload, {
      title: "Arrival",
      runtimeMinutes: 116,
      description: "Linguist contacts aliens.",
      artworkUrl: "/posters/arrival.jpg",
    });
  });

  it("normalizes films and flags missing runtime", () => {
    const film = normalizeFilmData({
      id: "12",
      title: "Dune",
      runtime_minutes: null,
      has_missing_runtime: true,
      version: 3,
    });
    assert.equal(film.id, 12);
    assert.equal(film.hasMissingRuntime, true);
    assert.equal(film.version, 3);

    const list = normalizeFilmList({
      films: [{ id: 12, title: "Dune" }, null],
    });
    assert.equal(list.length, 1);
  });

  it("maps conflict and auth errors cleanly", () => {
    assert.match(
      getFilmErrorMessage({ code: "STALE_FILM_EDIT", status: 409 }, "Fallback"),
      /changed while you were editing/i,
    );
    assert.match(
      getFilmErrorMessage(
        { code: "SCREENING_RUNTIME_CONFLICT", status: 409 },
        "Fallback",
      ),
      /active customer allocations|screening schedule/i,
    );
    assert.equal(formatFilmTimestamp(""), "Not recorded");
  });
});

describe("createFilmAdminService", () => {
  it("sends expectedVersion on update and normalizes responses", async () => {
    const calls = [];
    const mockModel = {
      async request(path, options = {}) {
        calls.push({ path, options });
        if (options.method === "PUT") {
          return {
            film: {
              id: 7,
              title: "Updated Film",
              runtime_minutes: 125,
              version: 2,
            },
          };
        }
        return [
          { id: 7, title: "Original Film", runtime_minutes: 120, version: 1 },
        ];
      },
    };

    const service = createFilmAdminService(mockModel);
    const list = await service.listFilms();
    assert.equal(list.length, 1);

    const updated = await service.updateFilm(7, {
      payload: {
        title: "Updated Film",
        runtimeMinutes: 125,
        description: null,
        artworkUrl: null,
      },
      expectedVersion: 1,
    });

    assert.equal(updated.version, 2);
    assert.equal(calls[1].path, "/films/7");
    assert.equal(calls[1].options.method, "PUT");
    assert.equal(calls[1].options.body.expectedVersion, 1);
    assert.equal(calls[1].options.body.runtime_minutes, 125);
  });

  it("keeps missing runtime null without inventing a default duration", () => {
    const missing = normalizeFilmData({
      id: 21,
      title: "Archive Film",
      runtime_minutes: null,
      version: 1,
    });
    assert.equal(missing.runtimeMinutes, null);
    assert.equal(missing.hasMissingRuntime, true);

    const badUrl = validateFilmFormInput({
      title: "Valid Title",
      runtimeMinutes: "90",
      description: "x".repeat(2001),
      artworkUrl: "//evil.example/poster.jpg",
    });
    assert.equal(badUrl.valid, false);
    assert.ok(badUrl.errors.description);
    assert.ok(badUrl.errors.artworkUrl);

    const credUrl = validateFilmFormInput({
      title: "t".repeat(201),
      runtimeMinutes: "1001",
      artworkUrl: "https://user:pass@example.com/poster.jpg",
    });
    assert.equal(credUrl.valid, false);
    assert.ok(credUrl.errors.title);
    assert.ok(credUrl.errors.runtimeMinutes);
    assert.ok(credUrl.errors.artworkUrl);
  });
});

describe("unconfirmed film writes", () => {
  it("rejects malformed or missing server versions instead of inventing a saved film", async () => {
    for (const response of [
      null,
      {},
      { id: 7, title: "Film" },
      { id: 7, title: "Film", version: 0 },
    ]) {
      const service = createFilmAdminService({ request: async () => response });
      await assert.rejects(
        () => service.createFilm({ title: "Film", runtimeMinutes: 90 }),
        (e) => e.code === "FILM_SAVE_UNCONFIRMED",
      );
      await assert.rejects(
        () =>
          service.updateFilm(7, {
            payload: { title: "Film", runtimeMinutes: 90 },
            expectedVersion: 1,
          }),
        (e) => e.code === "FILM_SAVE_UNCONFIRMED",
      );
    }
  });
  it("rejects array runtimes consistently with the backend", () => {
    assert.equal(
      validateFilmFormInput({ title: "Film", runtimeMinutes: [90] }).valid,
      false,
    );
  });
});

it("does not accept an update response for a different film or revision", async () => {
  for (const response of [
    { id: 8, title: "Wrong film", version: 2 },
    { id: 7, title: "Old revision", version: 1 },
  ]) {
    const service = createFilmAdminService({ request: async () => response });
    await assert.rejects(
      () =>
        service.updateFilm(7, {
          payload: { title: "Film", runtimeMinutes: 90 },
          expectedVersion: 1,
        }),
      (e) => e.code === "FILM_SAVE_UNCONFIRMED",
    );
  }
});

it("uploads a poster with the real film version through the session transport", async () => {
  const file = { type: "image/png", size: 123 };
  let captured;
  const service = createFilmAdminService({
    request: async (path, options) => {
      captured = { path, options };
      return {
        id: 7,
        title: "Film",
        runtime_minutes: 90,
        version: 4,
        artwork_url: "/api/media/posters/" + "a".repeat(64) + ".jpg",
      };
    },
  });
  const result = await service.uploadPoster(7, file, 3);
  assert.equal(result.version, 4);
  assert.equal(captured.path, "/staff/films/7/poster");
  assert.equal(captured.options.binaryBody, file);
  assert.equal(captured.options.filmVersion, 3);
  await assert.rejects(() =>
    service.uploadPoster(7, { type: "image/svg+xml", size: 123 }, 3),
  );
});
