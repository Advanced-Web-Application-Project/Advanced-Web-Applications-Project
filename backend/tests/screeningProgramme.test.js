import test from "node:test";
import assert from "node:assert/strict";
import { screeningPhase } from "../src/features/screenings/screeningProgramme.js";
import { createStaffScreeningsService } from "../src/features/screenings/staffScreeningsService.js";
import { createStaffActor } from "../src/features/staff/staffAccess.js";

test("programme lifecycle uses exact start/end/turnaround boundaries across midnight", () => {
  const row = {
    screening_time: "2030-01-15T21:30:00Z",
    ends_at: "2030-01-15T23:30:00Z",
    occupied_until: "2030-01-16T00:00:00Z",
  };
  for (const [at, expected] of [
    ["2030-01-15T21:29:59.999Z", "scheduled"],
    [row.screening_time, "showing"],
    ["2030-01-15T23:29:59.999Z", "showing"],
    [row.ends_at, "turnaround"],
    ["2030-01-15T23:59:59.999Z", "turnaround"],
    [row.occupied_until, "archived"],
  ])
    assert.equal(screeningPhase(row, at), expected);
  assert.equal(
    screeningPhase({ ...row, ends_at: null }, "2040-01-01"),
    "runtime_missing",
  );
});

test("programme requires real staff authority and keeps city scope at the repository boundary", async () => {
  let args;
  const service = createStaffScreeningsService(
    {
      programme: async (...values) => {
        args = values;
        return {};
      },
    },
    {
      findScreen: async (id) =>
        id === 999 ? null : { city_id: id === 2 ? 2 : 1 },
    },
  );
  const actor = createStaffActor({
    id: 1,
    role: "cashier",
    permitted_city_id: 1,
  });
  await assert.rejects(service.programme({}, { role: "administrator" }), {
    code: "STAFF_FORBIDDEN",
  });
  for (const query of [{ cityId: "2" }, { screenId: "2" }])
    await assert.rejects(service.programme(query, actor), { status: 403 });
  await assert.rejects(service.programme({ screenId: "999" }, actor), {
    status: 404,
  });
  for (const query of [
    { screenId: ["1", "2"] },
    { dateFrom: "2030-01-01" },
    { view: "archive" },
    { "screenId[]": "1" },
  ])
    await assert.rejects(service.programme(query, actor), { status: 400 });
  await service.programme({ screenId: "1" }, actor);
  assert.deepEqual(args, [{ cityId: 1, screenId: 1 }, 1]);
});
