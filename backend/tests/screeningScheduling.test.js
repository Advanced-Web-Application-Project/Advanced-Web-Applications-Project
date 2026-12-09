import test from "node:test";
import assert from "node:assert/strict";
import {
  helsinkiInstants,
  parseScreeningCreation,
  createScreeningSchedulingService,
} from "../src/features/screenings/screeningSchedulingService.js";
import { createStaffActor } from "../src/features/staff/staffAccess.js";
const input = {
  cityId: 1,
  screenId: 1,
  filmId: 1,
  filmVersion: 1,
  localStart: "2030-01-15T18:00",
};
test("Helsinki input round-trips winter/summer and rejects invalid calendar normalization", () => {
  assert.deepEqual(helsinkiInstants(input.localStart), [
    "2030-01-15T16:00:00.000Z",
  ]);
  assert.deepEqual(helsinkiInstants("2030-07-15T18:00"), [
    "2030-07-15T15:00:00.000Z",
  ]);
  for (const time of [
    null,
    [],
    "2030-02-29T18:00",
    "2030-01-15T24:00",
    "2030-01-15T18:00Z",
    "2030-01-15T18:00:01",
    "2030-13-15T18:00",
  ])
    assert.throws(() => helsinkiInstants(time));
});
test("spring gaps are impossible; autumn folds require an explicit occurrence", () => {
  assert.deepEqual(helsinkiInstants("2030-03-31T03:30"), []);
  const fold = { ...input, localStart: "2030-10-27T03:30" };
  assert.deepEqual(helsinkiInstants(fold.localStart), [
    "2030-10-27T00:30:00.000Z",
    "2030-10-27T01:30:00.000Z",
  ]);
  assert.throws(
    () => parseScreeningCreation(fold),
    (e) => e.code === "AMBIGUOUS_SCREENING_TIME",
  );
  assert.equal(
    parseScreeningCreation({ ...fold, occurrence: "first" }).startsAt,
    "2030-10-27T00:30:00.000Z",
  );
  assert.equal(
    parseScreeningCreation({ ...fold, occurrence: "second" }).startsAt,
    "2030-10-27T01:30:00.000Z",
  );
  assert.throws(
    () => parseScreeningCreation({ ...input, localStart: "2030-03-31T03:30" }),
    (e) => e.code === "NONEXISTENT_SCREENING_TIME",
  );
  assert.throws(() =>
    parseScreeningCreation({ ...input, occurrence: "first" }),
  );
});
test("creation rejects forged actor/time/duration fields and non-integer identities", () => {
  for (const extra of [
    { actor: 1 },
    { runtimeMinutes: 10 },
    { startsAt: "2030-01-01T00:00:00Z" },
    { filmId: "1" },
    { filmVersion: true },
    { screenId: 1.5 },
    { cityId: 2147483648 },
  ])
    assert.throws(() => parseScreeningCreation({ ...input, ...extra }));
});
test("only trusted administrator actors reach creation or timezone choices", async () => {
  const service = createScreeningSchedulingService({
    create: async (body) => body,
  });
  for (const actor of [
    undefined,
    { role: "administrator" },
    createStaffActor({
      id: 1,
      role: "cashier",
      permitted_city_id: 1,
      session_version: 1,
    }),
  ]) {
    await assert.rejects(
      service.create(input, actor),
      (e) => e.code === "STAFF_FORBIDDEN",
    );
    assert.throws(() =>
      service.timeOptions({ localStart: input.localStart }, actor),
    );
  }
  const admin = createStaffActor({
    id: 1,
    role: "administrator",
    permitted_city_id: null,
    session_version: 1,
  });
  const choices = service.timeOptions(
    { localStart: "2030-10-27T03:30" },
    admin,
  );
  assert.deepEqual(
    choices.options.map((o) => o.label),
    ["EEST (UTC+03:00)", "EET (UTC+02:00)"],
  );
  assert.deepEqual(
    service
      .timeOptions({ localStart: input.localStart }, admin)
      .options.map((o) => o.occurrence),
    [null],
  );
  assert.throws(() =>
    service.timeOptions({ localStart: input.localStart, zone: "UTC" }, admin),
  );
});
