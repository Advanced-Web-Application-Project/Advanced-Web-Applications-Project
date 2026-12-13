import test from "node:test";
import assert from "node:assert/strict";
import {
  screeningDay,
  programmeDates,
  programmeScreenName,
  groupProgrammeByFilm,
  screenProgrammePath,
  validateScreenDates,
} from "../src/features/screenings/services/screeningProgramme.js";

test("all programme days use Helsinki dates across midnight and both repeated clock hours", () => {
  const rows = [
    { id: 1, film_id: 1, screen_id: 3, screening_time: "2030-07-15T21:30:00Z" },
    { id: 2, film_id: 1, screen_id: 3, screening_time: "2030-10-27T00:30:00Z" },
    { id: 3, film_id: 1, screen_id: 3, screening_time: "2030-10-27T01:30:00Z" },
  ];
  assert.equal(screeningDay(rows[0].screening_time), "2030-07-16");
  assert.deepEqual(programmeDates(rows), [
    { day: "2030-07-16", count: 1, films: 1 },
    { day: "2030-10-27", count: 2, films: 1 },
  ]);
  assert.throws(() => validateScreenDates(rows, 4));
});
test("screen names are numbered within each city without changing database IDs", () => {
  const data = {
    cities: [
      { id: 1, name: "Oulu" },
      { id: 2, name: "Tampere" },
    ],
    screens: [
      { id: 4, city_id: 2, capacity: 200 },
      { id: 1, city_id: 1, capacity: 100 },
      { id: 3, city_id: 2, capacity: 100 },
      { id: 2, city_id: 1, capacity: 200 },
    ],
  };
  assert.equal(programmeScreenName(data.screens[2], data), "TAMPERE 1");
  assert.equal(programmeScreenName(data.screens[0], data), "TAMPERE 2");
  assert.equal(programmeScreenName(data.screens[1], data), "OULU 1");
  assert.equal(
    screenProgrammePath(data.screens[2], new URLSearchParams(), "2030-01-15"),
    "/screenings?cityId=2&screenId=3&dateFrom=2030-01-15&dateTo=2030-01-15",
  );
});
test("film cards group by retained film ID, keep every showtime and sort instants", () => {
  const rows = [
    {
      id: 3,
      film_id: 1,
      film_title: "Same title",
      screening_time: "2030-01-15T20:00:00Z",
    },
    {
      id: 1,
      film_id: 1,
      film_title: "Same title",
      screening_time: "2030-01-15T10:00:00Z",
    },
    {
      id: 2,
      film_id: 2,
      film_title: "Same title",
      screening_time: "2030-01-15T12:00:00Z",
    },
  ];
  const groups = groupProgrammeByFilm(rows);
  assert.deepEqual(
    groups.map((g) => g.screenings.map((r) => r.id)),
    [[1, 3], [2]],
  );
  assert.equal(rows[0].id, 3);
});
