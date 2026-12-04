import test from "node:test";
import assert from "node:assert/strict";
import { createBookingsService } from "../src/features/bookings/bookingsService.js";
import { createCustomerActor } from "../src/features/customer/customerAccess.js";
const actor = createCustomerActor(
  { id: 7, email: "owner@example.invalid" },
  { version: 1, expiresAt: Date.now() + 60000 },
);
test("list rejects forged actors and unsupported/invalid filters before reading records", async () => {
  let calls = 0;
  const service = createBookingsService({
    transaction: () => {
      calls++;
      throw Error("Unexpected transaction");
    },
  });
  await assert.rejects(service.listCustomerReservations({}, { userId: 7 }), {
    code: "CUSTOMER_AUTH_REQUIRED",
  });
  for (const query of [
    { userId: "7" },
    { email: "owner@example.invalid" },
    { limit: "1000" },
    { before: 0 },
    { before: "0" },
    { before: "-1" },
    { before: "2147483648" },
    { before: "1.5" },
    { before: ["1", "2"] },
    { before: { id: 1 } },
  ])
    await assert.rejects(service.listCustomerReservations(query, actor), {
      code: "INVALID_RESERVATION_FILTER",
    });
  assert.equal(calls, 0);
});
test("bounded pages reuse stored receipts and server expiry without repricing or leaking private data", async () => {
  const asOf = new Date("2030-01-02T12:00Z"),
    snapshot = {
      currency: "EUR",
      filmTitle: "Retained title",
      cityName: "Oulu",
      screeningTime: "2030-01-02T15:00Z",
      expiresAt: "2030-01-02T13:00Z",
      asOf: "2030-01-01T12:00Z",
      totalCents: 1357,
      tickets: [
        {
          seatId: 2,
          category: "adult",
          amountCharged: 1357,
          priceId: 9,
          displayLabel: "2",
          isWheelchair: false,
        },
      ],
    };
  const rows = Array.from({ length: 21 }, (_, i) => ({
    id: 30 - i,
    status: i === 0 ? "paid" : "reserved",
    customer_created_at: new Date("2030-01-01T12:00Z"),
    customer_expires_at: new Date(
      i === 1 ? "2030-01-02T11:00Z" : "2030-01-02T13:00Z",
    ),
    customer_quote_snapshot: snapshot,
    customer_request_key_hash: "secret",
  }));
  let params;
  const service = createBookingsService({
    transaction: (run) =>
      run(null, {
        lockCustomerActor: async (current) => current === actor,
        listCustomerReservations: async (...args) => {
          params = args;
          return { asOf, rows };
        },
      }),
  });
  const page = await service.listCustomerReservations({ before: "40" }, actor);
  assert.deepEqual(params, [7, 40]);
  assert.equal(page.reservations.length, 20);
  assert.equal(page.nextBefore, 11);
  assert.equal(page.reservations[0].paymentStatus, "paid");
  assert.equal(page.reservations[1].status, "expired");
  assert.equal(page.reservations[1].totalCents, 1357);
  assert.equal(page.reservations[0].asOf, page.asOf);
  assert.ok(!JSON.stringify(page).includes("secret"));
  assert.ok(!JSON.stringify(page).includes("priceId"));
});
test("list rechecks identity inside its transaction and supports an empty final page", async () => {
  let called = false;
  const denied = createBookingsService({
    transaction: (run) =>
      run(null, {
        lockCustomerActor: async () => false,
        listCustomerReservations: async () => {
          called = true;
        },
      }),
  });
  await assert.rejects(denied.listCustomerReservations({}, actor), {
    code: "CUSTOMER_AUTH_REQUIRED",
  });
  assert.equal(called, false);
  const service = createBookingsService({
    transaction: (run) =>
      run(null, {
        lockCustomerActor: async () => true,
        listCustomerReservations: async () => ({
          asOf: new Date("2030-01-01T00:00Z"),
          rows: [],
        }),
      }),
  });
  assert.deepEqual(
    await service.listCustomerReservations({ before: "1" }, actor),
    { reservations: [], nextBefore: null, asOf: "2030-01-01T00:00:00.000Z" },
  );
});
