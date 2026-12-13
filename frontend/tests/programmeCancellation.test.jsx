import { afterEach, expect, test, vi } from "vitest";
import {
  act,
  cleanup,
  render,
  screen,
  fireEvent,
} from "@testing-library/react";
import { MemoryRouter } from "react-router";
import CheckoutAvailability from "../src/features/bookings/components/CheckoutAvailability.jsx";
import BookingReceipt from "../src/features/bookings/components/BookingReceipt.jsx";
import { reservationStatus } from "../src/features/bookings/services/reservationPresentation.js";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});
const response = (data) => ({
  ok: true,
  status: 200,
  json: async () => ({ success: true, data }),
});
test("guest cancellation check uses only owned bearer read and removes payment controls", async () => {
  vi.useFakeTimers();
  const fetch = vi.fn(async () =>
    response({ bookingId: 8, status: "expired", screeningStatus: "cancelled" }),
  );
  vi.stubGlobal("fetch", fetch);
  render(
    <CheckoutAvailability
      hold={{ bookingId: 8, holdToken: "private-fixture-key" }}
    >
      <button>Pay fixture</button>
    </CheckoutAvailability>,
  );
  await act(async () => vi.advanceTimersByTimeAsync(5001));
  expect(screen.queryByRole("button", { name: "Pay fixture" })).toBeNull();
  expect(screen.getByRole("status").textContent).toMatch(/Screening cancelled/);
  expect(fetch.mock.calls[0][0]).toBe("/api/bookings/8");
  expect(fetch.mock.calls[0][1].headers.Authorization).toBe(
    "Bearer private-fixture-key",
  );
});
test("account checkout status read uses session cookies without a guest bearer", async () => {
  vi.useFakeTimers();
  const fetch = vi.fn(async () =>
    response({ bookingId: 8, status: "expired", screeningStatus: "cancelled" }),
  );
  vi.stubGlobal("fetch", fetch);
  render(
    <CheckoutAvailability session={{ user: { id: 2 } }} hold={{ bookingId: 8 }}>
      <button>Pay fixture</button>
    </CheckoutAvailability>,
  );
  await act(async () => vi.advanceTimersByTimeAsync(5001));
  expect(fetch.mock.calls[0][0]).toBe("/api/customer/purchases/8");
  expect(fetch.mock.calls[0][1].headers.Authorization).toBeUndefined();
  expect(fetch.mock.calls[0][1].credentials).toBe("include");
});
test("failed read hides but does not discard an existing payment component; retry is read-only", async () => {
  vi.useFakeTimers();
  let failed = true;
  const fetch = vi.fn(async () => {
    if (failed) throw Error();
    return response({
      bookingId: 8,
      status: "hold",
      screeningStatus: "active",
    });
  });
  vi.stubGlobal("fetch", fetch);
  render(
    <CheckoutAvailability hold={{ bookingId: 8, holdToken: "key" }}>
      <input aria-label="Existing payment state" defaultValue="retained" />
      <button>Pay fixture</button>
    </CheckoutAvailability>,
  );
  const input = screen.getByLabelText("Existing payment state");
  await act(async () => vi.advanceTimersByTimeAsync(5001));
  expect(screen.queryByRole("button", { name: "Pay fixture" })).toBeNull();
  failed = false;
  await act(async () =>
    fireEvent.click(
      screen.getByRole("button", { name: "Check availability again" }),
    ),
  );
  expect(screen.getByLabelText("Existing payment state")).toBe(input);
  expect(
    fetch.mock.calls.every(([, options]) => options.method === "GET"),
  ).toBe(true);
});
test("cancelled retained receipt suppresses pay even with stale local pay flags", () => {
  const receipt = {
    bookingId: 8,
    kind: "reservation",
    status: "expired",
    screeningStatus: "cancelled",
    canPay: true,
    payment: null,
    totalCents: 1200,
    filmTitle: "Retained",
    cityName: "Oulu",
    screeningTime: "2030-01-15T12:00:00Z",
    expiresAt: "2030-01-14T12:00:00Z",
    asOf: "2030-01-14T10:00:00Z",
    contactEmail: "fixture@example.invalid",
    tickets: [],
  };
  render(
    <MemoryRouter>
      <BookingReceipt receipt={receipt} />
    </MemoryRouter>,
  );
  expect(reservationStatus(receipt)).toBe("cancelled");
  expect(
    screen.getByText(/Screening cancelled — your places were released/),
  ).toBeTruthy();
  expect(screen.queryByRole("button", { name: /pay/i })).toBeNull();
});
