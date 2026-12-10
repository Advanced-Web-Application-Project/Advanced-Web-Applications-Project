import test from "node:test";
import assert from "node:assert/strict";
import {
  helsinkiDay,
  addDays,
  readBrowseFilters,
  upcomingScreenings,
} from "../src/features/screenings/utils/browseFilters.js";

test("Helsinki days and calendar increments handle midnight and both clock changes", () => {
  assert.equal(helsinkiDay(new Date("2030-01-15T22:30:00Z")), "2030-01-16");
  assert.equal(addDays("2030-03-30", 1), "2030-03-31");
  assert.equal(addDays("2030-10-26", 1), "2030-10-27");
  assert.equal(addDays("2032-02-28", 1), "2032-02-29");
});
test("bad query values safely default; repeated clock-hour screenings retain distinct IDs", () => {
  const defaults = readBrowseFilters(
    new URLSearchParams("cityId=-1&date=2030-02-30"),
    "2030-01-01",
  );
  assert.equal(defaults.cityId, null);
  assert.equal(defaults.dateFrom, "2030-01-01");
  assert.equal(defaults.dateTo, "2030-01-07");
  const rows = [
    { id: 2, city_id: 1, screening_time: "2030-10-27T01:30:00Z" },
    { id: 1, city_id: 1, screening_time: "2030-10-27T00:30:00Z" },
    { id: 3, city_id: 2, screening_time: "2030-10-27T01:30:00Z" },
  ];
  assert.deepEqual(
    upcomingScreenings(
      rows,
      { cityId: 1, dateFrom: "2030-10-27", dateTo: "2030-10-27" },
      Date.parse("2030-10-26T00:00:00Z"),
    ).map((r) => r.id),
    [1, 2],
  );
});
