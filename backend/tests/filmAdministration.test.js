import test from "node:test";
import assert from "node:assert/strict";
import {
  parseFilmInput,
  createFilmAdministrationService,
} from "../src/features/films/filmAdministrationService.js";
import { createStaffActor } from "../src/features/staff/staffAccess.js";
const valid = { title: " Film ", description: "", runtimeMinutes: 100 };
test("film fields reject malformed data, unknown fields and invalid revisions", () => {
  assert.deepEqual(parseFilmInput(valid), {
    ...valid,
    title: "Film",
    description: null,
  });
  for (const input of [
    null,
    [],
    { ...valid, id: 1 },
    { ...valid, runtimeMinutes: 0 },
    { ...valid, runtimeMinutes: 1.5 },
    { ...valid, runtimeMinutes: "100" },
    { ...valid, runtimeMinutes: 2147483648 },
    { ...valid, title: " " },
    { ...valid, title: "x".repeat(256) },
    { ...valid, description: {} },
    { ...valid, description: "x".repeat(20001) },
    { ...valid, title: "a\0b" },
  ])
    assert.throws(() => parseFilmInput(input));
  assert.equal(
    parseFilmInput({ title: "Optional", runtimeMinutes: 90 }).description,
    null,
  );
  assert.throws(() => parseFilmInput(valid, true));
  assert.equal(
    parseFilmInput({ ...valid, runtimeMinutes: null, expectedVersion: 1 }, true)
      .runtimeMinutes,
    null,
  );
});
test("film administration requires a trusted administrator before repository access", () => {
  const service = createFilmAdministrationService({
    list: () => {
      throw Error("repository touched");
    },
  });
  for (const staffActor of [
    undefined,
    { role: "administrator" },
    createStaffActor({
      id: 2,
      role: "cashier",
      permitted_city_id: 1,
      session_version: 1,
    }),
  ]) {
    assert.throws(() => service.list({ staffActor, query: {} }), {
      code: "STAFF_FORBIDDEN",
    });
    assert.throws(() => service.save({ staffActor, body: valid }, false), {
      code: "STAFF_FORBIDDEN",
    });
  }
});
