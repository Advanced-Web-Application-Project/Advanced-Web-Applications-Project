import test from "node:test";
import assert from "node:assert/strict";
import { bookingConfirmationText } from "../src/features/tickets/bookingConfirmationText.js";
const snapshot = {
  bookingId: 42,
  film_title: "A film\nwith a long title",
  city_name: "Oulu",
  capacity: 100,
  starts_at: "2026-12-14T12:00:00Z",
  tickets: [
    { seatId: 2, label: "2", category: "adult" },
    { seatId: 101, label: "W1", category: "child", wheelchair: true },
  ],
};
test("confirmation contains retained visit, Helsinki time, places, categories and total without becoming an admission ticket", () => {
  const body = bookingConfirmationText({
    snapshot,
    amountCents: 1800,
    link: "https://rio.example/#ticket=private",
    guest: true,
  });
  for (const value of [
    "Booking reference: 42",
    "Film: A film with a long title",
    "Oulu · 100-seat screen",
    "14 December 2026",
    "14:00 (Helsinki time)",
    "Seat 2 · Adult",
    "Wheelchair W1 · Child",
    "€18.00",
    "not an admission ticket",
    "https://rio.example/#ticket=private",
    "Keep this link private",
  ])
    assert.ok(body.includes(value), value);
});
test("account confirmation retains owner sign-in and formats summer time", () => {
  const body = bookingConfirmationText({
    snapshot: { ...snapshot, starts_at: "2026-06-14T12:00:00Z" },
    amountCents: 1800,
    link: "https://rio.example/?reservationPayment=reference",
    guest: false,
  });
  assert.match(body, /15:00 \(Helsinki time\)/);
  assert.match(body, /Sign in to the RIO account/);
  assert.doesNotMatch(body, /Keep this link private/);
});
