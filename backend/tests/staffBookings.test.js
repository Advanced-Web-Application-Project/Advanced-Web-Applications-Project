import test from "node:test";
import assert from "node:assert/strict";
import { createStaffBookingsService } from "../src/features/bookings/staffBookingsService.js";
import { createStaffActor } from "../src/features/staff/staffAccess.js";
test("booking reads require branded actors, strict IDs/filters and repository city scope", async () => {
  let args;
  const service = createStaffBookingsService({
    readStaffBookings: async (...a) => {
      args = a;
      return { bookings: [{ reference: 7 }] };
    },
  });
  await assert.rejects(
    service.read("1", undefined, {}, { role: "administrator" }),
    { code: "STAFF_FORBIDDEN" },
  );
  const cashier = createStaffActor({
    id: 1,
    role: "cashier",
    permitted_city_id: 2,
  });
  await service.read("1", "7", {}, cashier);
  assert.deepEqual(args, [1, 2, 7, null]);
  for (const [s, b, q] of [
    ["0", undefined, {}],
    ["2147483648", undefined, {}],
    ["1", "x", {}],
    ["1", undefined, { cityId: "2" }],
    ["1", undefined, { after: ["1", "2"] }],
    ["1", "7", { after: "1" }],
  ])
    await assert.rejects(service.read(s, b, q, cashier), { status: 400 });
  const denied = createStaffBookingsService({
    readStaffBookings: async () => null,
  });
  await assert.rejects(denied.read("1", "7", {}, cashier), { status: 404 });
});
