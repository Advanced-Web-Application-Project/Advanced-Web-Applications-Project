import test from "node:test";
import assert from "node:assert/strict";
import {
  safeReturnTo,
  seatReturn,
  accountPath,
} from "../src/features/bookings/services/bookingNavigation.js";
test("account returns only allow supported internal pages and public context", () => {
  for (const value of [
    "https://evil.invalid/checkout",
    "//evil.invalid/checkout",
    "/\\evil.invalid",
    "/checkout#secret",
    "/account/sign-in",
    "/%2f%2fevil.invalid",
    null,
  ])
    assert.equal(safeReturnTo(value), "/");
  assert.equal(
    safeReturnTo("/checkout?cityId=1&ticket=private&csrf=private&q=Film"),
    "/checkout?cityId=1&q=Film",
  );
  assert.equal(
    accountPath("sign-in", "/checkout?cityId=1"),
    "/account/sign-in?returnTo=%2Fcheckout%3FcityId%3D1",
  );
});
test("reload returns only complete bounded booking identity, never selected places or credentials", () => {
  assert.equal(
    seatReturn(
      "?cityId=1&screenId=11&filmId=31&screeningId=111&seatId=3&token=private",
    ),
    "/booking?cityId=1&screenId=11&filmId=31&screeningId=111",
  );
  for (const query of [
    "?cityId=1",
    "?cityId=1&cityId=2&screenId=11&filmId=31&screeningId=111",
    "?cityId=1&screenId=2147483648&filmId=31&screeningId=111",
  ])
    assert.equal(seatReturn(query), "/");
});
