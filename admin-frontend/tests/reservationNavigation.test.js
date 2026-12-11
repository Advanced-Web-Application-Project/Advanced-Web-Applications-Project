import test from "node:test";
import assert from "node:assert/strict";
import { safeReturnPath } from "../src/routes/returnPath.js";
import {
  reservationPath,
  reservationResumePath,
  inReservationWorkspace,
} from "../src/features/bookings/services/reservationNavigation.js";
test("reservation routes carry only supported public screening filters", () => {
  for (const step of ["selection", "details", "review", "confirmation"]) {
    const path = reservationPath(41, step, "?cityId=7&dateFrom=2030-01-15");
    assert.equal(safeReturnPath(path), path);
  }
  for (const value of [
    "/screenings/0/reserve",
    "/screenings/41/reserve/selection",
    "/screenings/41/reserve/other",
    "/screenings/41/reserve/review?email=private",
    "/screenings/41/reserve/review?key=private",
    "/screenings/41/reserve/details#proof",
  ])
    assert.equal(safeReturnPath(value), "/screenings");
});
test("pending recovery returns to review, receipt to confirmation, and wizard steps share one workspace", () => {
  const draft = {
    screeningId: 41,
    origin: "/screenings/41/reserve?cityId=7",
    attempt: {},
  };
  assert.equal(
    reservationResumePath(draft),
    "/screenings/41/reserve/review?cityId=7",
  );
  assert.equal(
    reservationResumePath({ ...draft, result: { bookingId: 9 } }),
    "/screenings/41/reserve/confirmation?cityId=7",
  );
  assert.ok(inReservationWorkspace("/screenings/41/reserve/details", draft));
  assert.equal(
    inReservationWorkspace("/screenings/42/reserve/review", draft),
    false,
  );
  assert.equal(inReservationWorkspace("/screenings/41/bookings", draft), false);
});
