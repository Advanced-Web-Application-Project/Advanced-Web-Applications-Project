import { afterEach, expect, test, vi } from "vitest";
import { act, cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router";
import { ReservationReceipt } from "../src/features/bookings/components/CustomerReservation.jsx";
import MyReservations from "../src/features/bookings/components/MyReservations.jsx";
import BookingReceipt from "../src/features/bookings/components/BookingReceipt.jsx";
import { CustomerSessionContext } from "../src/features/account/CustomerSessionContext.js";
import { readBookingPage } from "../src/features/bookings/services/customerBookingService.js";
import { response, deferred } from "./fixtures/seatData.js";
const session = {
    user: { id: 1, email: "owner@example.invalid" },
    expiresAt: "2030-01-03T12:00Z",
    csrfToken: "a".repeat(43),
  },
  asOf = "2030-01-01T12:00:00.000Z";
function receipt(id, extra = {}) {
  return {
    bookingId: id,
    kind: "reservation",
    payment: null,
    canPay: true,
    canRelease: false,
    screeningId: 1,
    screenId: 1,
    filmId: 1,
    filmTitle: `Movie ${id}`,
    cityName: "Oulu",
    currency: "EUR",
    screeningTime: "2030-01-02T12:00Z",
    expiresAt: "2030-01-02T10:00Z",
    asOf,
    createdAt: asOf,
    status: "reserved",
    paymentStatus: "unpaid",
    contactEmail: session.user.email,
    totalCents: 1800,
    tickets: [
      {
        seatId: 2,
        displayLabel: "2",
        isWheelchair: false,
        category: "adult",
        amountCharged: 1200,
      },
      {
        seatId: 101,
        displayLabel: "W1",
        isWheelchair: true,
        category: "child",
        amountCharged: 600,
      },
    ],
    ...extra,
  };
}
const page = (reservations, nextBefore = null) => ({
  bookings: reservations,
  nextBefore,
  asOf,
});
const failure = (status, code, error) => ({
  ok: false,
  status,
  json: async () => ({ success: false, code, error }),
});
function setup({
  list = () => response(page([receipt(40)])),
  getReceipt = (id) => response(receipt(id)),
  payment = null,
} = {}) {
  let state = { status: "authenticated", session };
  const listeners = new Set(),
    calls = [];
  const model = {
    getSnapshot: () => state,
    subscribe: (fn) => {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
    check: vi.fn(),
    change(next) {
      state = next;
      for (const fn of listeners) fn();
    },
  };
  const fetch = vi.fn((url, options) => {
    const path = new URL(url, "http://local"),
      match = /\/bookings\/(\d+)$/.exec(path.pathname);
    calls.push({ url, options });
    if (path.pathname.includes("/customer/payments/") && payment)
      return response(payment);
    return match
      ? getReceipt(Number(match[1]), options)
      : list(path.searchParams.get("before"), options);
  });
  vi.stubGlobal("fetch", fetch);
  const view = render(
    <MemoryRouter>
      <CustomerSessionContext.Provider value={model}>
        <MyReservations />
      </CustomerSessionContext.Provider>
    </MemoryRouter>,
  );
  return { model, calls, fetch, ...view };
}
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});
test("loading, empty history and bounded credentialed read", async () => {
  const pending = deferred(),
    { calls } = setup({ list: () => pending.promise });
  expect(screen.getByText("Loading bookings…")).toBeTruthy();
  await act(async () => pending.resolve(response(page([]))));
  expect(screen.getByText(/No bookings yet/)).toBeTruthy();
  expect(
    screen.queryByRole("button", { name: "Load more bookings" }),
  ).toBeNull();
  expect(calls[0].options.method).toBe("GET");
  expect(calls[0].options.credentials).toBe("include");
  expect(calls[0].options.cache).toBe("no-store");
  expect(calls[0].options.body).toBeUndefined();
});
test("list opens the existing owned receipt and restores keyboard focus", async () => {
  const user = userEvent.setup(),
    { calls } = setup();
  const open = await screen.findByRole("button", {
    name: "Open receipt for booking 40",
  });
  await user.click(open);
  await screen.findByRole("heading", { name: "Booking #40" });
  expect(screen.getByText(/Reserved — unpaid. No payment/)).toBeTruthy();
  expect(screen.getByRole("heading", { name: "Booking receipt" })).toBe(
    document.activeElement,
  );
  expect(calls.some((c) => c.url === "/api/customer/bookings/40")).toBe(true);
  expect(calls.every((c) => c.options.method === "GET")).toBe(true);
  await user.click(screen.getByRole("button", { name: "Back to bookings" }));
  expect(screen.queryByRole("heading", { name: "Booking #40" })).toBeNull();
  expect(document.activeElement).toBe(open);
});
test("pagination and the open receipt survive quiet validation while new records appear", async () => {
  const user = userEvent.setup();
  let latest = false;
  const { model } = setup({
    list: (before) =>
      response(
        before
          ? page(Array.from({ length: 5 }, (_, i) => receipt(20 - i)))
          : page(
              Array.from({ length: 20 }, (_, i) =>
                receipt((latest ? 41 : 40) - i),
              ),
              latest ? 22 : 21,
            ),
      ),
  });
  await screen.findByText("Movie 40");
  await user.click(screen.getByRole("button", { name: "Load more bookings" }));
  await screen.findByText("Showing 25 bookings.");
  expect(
    screen.getAllByRole("button", { name: /Open receipt for booking/ }),
  ).toHaveLength(25);
  expect(
    screen.queryByRole("button", { name: "Load more bookings" }),
  ).toBeNull();
  await user.click(
    screen.getByRole("button", { name: "Open receipt for booking 16" }),
  );
  await screen.findByRole("heading", { name: "Booking #16" });
  const back = screen.getByRole("button", { name: "Back to bookings" });
  back.focus();
  latest = true;
  act(() => model.change({ status: "authenticated", session, validated: 1 }));
  await screen.findByText("Movie 41");
  expect(screen.getAllByText(/Movie 16/).length).toBeGreaterThan(0);
  expect(screen.getByRole("heading", { name: "Booking #16" })).toBeTruthy();
  expect(document.activeElement).toBe(back);
  expect(
    screen.getAllByRole("button", { name: /Open receipt for booking/ }),
  ).toHaveLength(25);
  expect(screen.queryByRole("button", { name: "Refresh bookings" })).toBeNull();
});
test("failed page extension retains loaded rows and retries the requested window", async () => {
  const user = userEvent.setup();
  let nextCalls = 0;
  const cursors = [];
  setup({
    list: (before) => {
      cursors.push(before);
      if (!before)
        return response(
          page(
            Array.from({ length: 20 }, (_, i) => receipt(40 - i)),
            21,
          ),
        );
      if (!nextCalls++)
        return failure(503, "UNAVAILABLE", "Temporarily unavailable");
      return response(page([receipt(20)]));
    },
  });
  await screen.findByText("Movie 40");
  await user.click(screen.getByRole("button", { name: "Load more bookings" }));
  await screen.findByText("Temporarily unavailable");
  expect(screen.getByText("Movie 40")).toBeTruthy();
  await user.click(screen.getByRole("button", { name: "Retry bookings" }));
  await screen.findByText("Showing 21 bookings.");
  expect(cursors).toEqual([null, null, "21", null, "21"]);
  expect(
    screen.getAllByRole("button", { name: /Open receipt for booking/ }),
  ).toHaveLength(21);
});

test("quiet reads keep the focused pagination button mounted and prevent duplicate loading", async () => {
  const pending = deferred();
  let count = 0;
  const first = page(
    Array.from({ length: 20 }, (_, i) => receipt(40 - i)),
    21,
  );
  const { model, calls } = setup({
    list: () => (count++ ? pending.promise : response(first)),
  });
  await screen.findByText("Movie 40");
  const more = screen.getByRole("button", { name: "Load more bookings" });
  more.focus();
  act(() => model.change({ status: "authenticated", session, validated: 1 }));
  expect(document.activeElement).toBe(more);
  expect(more.getAttribute("aria-disabled")).toBe("true");
  await userEvent.click(more);
  expect(calls).toHaveLength(2);
  await act(async () => pending.resolve(response(first)));
  expect(more.getAttribute("aria-disabled")).toBe("false");
  expect(document.activeElement).toBe(more);
});
test("initial list failures have an explicit retry without allocating anything", async () => {
  const user = userEvent.setup();
  let count = 0;
  const { calls } = setup({
    list: () =>
      count++
        ? response(page([receipt(40)]))
        : Promise.reject(new TypeError("offline")),
  });
  await screen.findByText("offline");
  await user.click(screen.getByRole("button", { name: "Retry bookings" }));
  await screen.findByText("Movie 40");
  expect(calls.every((c) => c.options.method === "GET")).toBe(true);
});
test("logout hides old list and a late receipt cannot appear for another account", async () => {
  const user = userEvent.setup(),
    pending = deferred(),
    { model } = setup({
      getReceipt: () => pending.promise,
      list: (_before, options) =>
        response(
          page(
            options.headers["X-CSRF-Token"] === session.csrfToken
              ? [receipt(40)]
              : [],
          ),
        ),
    });
  await user.click(
    await screen.findByRole("button", {
      name: "Open receipt for booking 40",
    }),
  );
  act(() => model.change({ status: "anonymous", session: null }));
  expect(screen.queryByText("Movie 40")).toBeNull();
  act(() =>
    model.change({
      status: "authenticated",
      session: {
        ...session,
        user: { id: 2, email: "other@example.invalid" },
        csrfToken: "b".repeat(43),
      },
    }),
  );
  await act(async () => pending.resolve(response(receipt(40))));
  await screen.findByText(/No bookings yet/);
  expect(screen.queryByRole("heading", { name: "Booking #40" })).toBeNull();
  expect(screen.queryByText(/owner@example.invalid/)).toBeNull();
});
test("background checks hide private data then safely revalidate the same account", async () => {
  const { model } = setup();
  await screen.findByText("Movie 40");
  act(() => model.change({ status: "checking", session }));
  expect(screen.queryByText("Movie 40")).toBeNull();
  act(() => model.change({ status: "authenticated", session: { ...session } }));
  await screen.findByText("Movie 40");
});
test("protected 401 asks the session model to revalidate without replaying writes", async () => {
  const { model, calls } = setup({
    list: () => failure(401, "CUSTOMER_AUTH_REQUIRED", "Sign in again"),
  });
  await screen.findByText("Sign in again");
  expect(model.check).toHaveBeenCalledTimes(1);
  expect(calls).toHaveLength(1);
  expect(calls[0].options.method).toBe("GET");
});
test("receipt errors support retry and never show another reference's data", async () => {
  const user = userEvent.setup();
  let count = 0;
  setup({
    getReceipt: () => (count++ ? response(receipt(40)) : response(receipt(99))),
  });
  await user.click(
    await screen.findByRole("button", {
      name: "Open receipt for booking 40",
    }),
  );
  await screen.findByText(/receipt could not be verified/);
  expect(screen.queryByRole("heading", { name: "Booking #99" })).toBeNull();
  await user.click(screen.getByRole("button", { name: "Retry receipt" }));
  await screen.findByRole("heading", { name: "Booking #40" });
});
test("list distinguishes stored paid and expired states and uses server time for elapsed deadlines", async () => {
  vi.useFakeTimers();
  setup({
    list: () =>
      response(
        page([
          receipt(40, { expiresAt: "2030-01-01T12:00:01Z" }),
          receipt(39, { status: "paid", paymentStatus: "paid" }),
          receipt(38, { status: "expired" }),
        ]),
      ),
  });
  await act(async () => {
    await Promise.resolve();
  });
  expect(screen.getByText("Reserved — unpaid")).toBeTruthy();
  expect(screen.getByText("Paid")).toBeTruthy();
  expect(screen.getAllByText("Expired")).toHaveLength(1);
  await act(async () => vi.advanceTimersByTime(2000));
  expect(screen.getAllByText("Expired")).toHaveLength(2);
});
test("malformed, duplicate, unordered and oversized pages fail closed", () => {
  const rows = Array.from({ length: 20 }, (_, i) => receipt(40 - i));
  expect(readBookingPage(page(rows, 21)).bookings).toHaveLength(20);
  for (const bad of [
    page([receipt(1), receipt(2)]),
    page([receipt(2), receipt(2)]),
    page(rows, 22),
    page([receipt(20)], 20),
    page([...rows, receipt(20)]),
    { ...page([]), nextBefore: undefined },
  ])
    expect(() => readBookingPage(bad)).toThrow();
  expect(() => readBookingPage(page([receipt(30)]), 21)).toThrow();
});

test("an initial list reply cannot restore the previous account after a switch", async () => {
  const pending = deferred();
  const { model } = setup({
    list: (_before, options) =>
      options.headers["X-CSRF-Token"] === session.csrfToken
        ? pending.promise
        : response(page([])),
  });
  act(() =>
    model.change({
      status: "authenticated",
      session: {
        ...session,
        user: { id: 2, email: "other@example.invalid" },
        csrfToken: "b".repeat(43),
      },
    }),
  );
  await screen.findByText(/No bookings yet/);
  await act(async () => pending.resolve(response(page([receipt(40)]))));
  expect(screen.queryByText("Movie 40")).toBeNull();
  expect(
    screen.queryByRole("button", { name: "Open receipt for booking 40" }),
  ).toBeNull();
});

test("a reopened receipt does not restart its server-based expiry clock", async () => {
  vi.useFakeTimers();
  const stored = receipt(40, {
    expiresAt: "2030-01-01T12:00:01Z",
    receivedAt: performance.now(),
  });
  const view = render(<ReservationReceipt receipt={stored} />);
  await act(async () => vi.advanceTimersByTime(2000));
  view.unmount();
  render(<ReservationReceipt receipt={stored} />);
  expect(
    screen.getByText(/Expired — your places are no longer reserved/),
  ).toBeTruthy();
});

test("a quiet receipt update uses its new observation time without expiring early", async () => {
  vi.useFakeTimers();
  const first = receipt(40, {
    canPay: false,
    expiresAt: "2030-01-01T12:00:04Z",
    receivedAt: performance.now(),
  });
  const view = render(
    <MemoryRouter>
      <BookingReceipt receipt={first} />
    </MemoryRouter>,
  );
  await act(async () => vi.advanceTimersByTime(2000));
  view.rerender(
    <MemoryRouter>
      <BookingReceipt
        receipt={{
          ...first,
          asOf: "2030-01-01T12:00:02Z",
          receivedAt: performance.now(),
        }}
      />
    </MemoryRouter>,
  );
  await act(async () => vi.advanceTimersByTime(1000));
  expect(
    screen.getByText("Reserved — unpaid. No payment has been taken."),
  ).toBeTruthy();
  await act(async () => vi.advanceTimersByTime(1000));
  expect(
    screen.getByText("Expired — your places are no longer held."),
  ).toBeTruthy();
});

test("mixed bookings show purchase holds and reopen refund status with reads only", async () => {
  const user = userEvent.setup(),
    id = "11111111-1111-4111-8111-111111111111";
  const purchase = receipt(40, {
    kind: "purchase",
    status: "hold",
    canRelease: true,
  });
  const refunded = receipt(38, {
    kind: "purchase",
    status: "expired",
    canPay: false,
    payment: { id, state: "refunded" },
  });
  const { calls } = setup({
    list: () => response(page([purchase, receipt(39), refunded])),
    getReceipt: () => response(refunded),
    payment: {
      id,
      kind: "customer",
      purpose: "purchase",
      purchaseActive: false,
      reservationActive: false,
      bookingId: 38,
      state: "refunded",
      bookingStatus: "expired",
      canPay: false,
      amountCents: 1800,
      currency: "EUR",
      tickets: [],
      expiresAt: refunded.expiresAt,
    },
  });
  await screen.findByText("Checkout hold — unpaid");
  expect(screen.getByText("Reserved — unpaid")).toBeTruthy();
  expect(screen.getByText("Payment: refunded")).toBeTruthy();
  await user.click(
    screen.getByRole("button", { name: "Open receipt for booking 38" }),
  );
  await screen.findByRole("heading", {
    name: "Your payment has been refunded",
  });
  expect(calls.every((c) => c.options.method === "GET")).toBe(true);
  expect(screen.queryByRole("button", { name: "Continue payment" })).toBeNull();
});

test("abandoned checkout cards disappear while paid/refund and pay-later history remain", async () => {
  setup({
    list: () =>
      response(
        page([
          receipt(50, { kind: "purchase", status: "expired" }),
          receipt(49, {
            kind: "purchase",
            status: "paid",
            paymentStatus: "paid",
          }),
          receipt(48, {
            kind: "purchase",
            status: "expired",
            payment: {
              id: "72b766db-cbc1-4bc4-94ae-304d3c497ecb",
              state: "refunded",
            },
          }),
          receipt(47, { status: "expired" }),
        ]),
      ),
  });
  await screen.findByText("Movie 49");
  expect(screen.queryByText("Movie 50")).toBeNull();
  expect(screen.getByText("Movie 48")).toBeTruthy();
  expect(screen.getByText("Movie 47")).toBeTruthy();
  expect(screen.getByText(/Showing 3 bookings/)).toBeTruthy();
});

test("cancelled receipts with payment history keep one working back action", async () => {
  setup({
    list: () =>
      response(
        page([
          receipt(60, { screeningStatus: "cancelled", status: "expired" }),
        ]),
      ),
    getReceipt: () =>
      response(
        receipt(60, {
          screeningStatus: "cancelled",
          status: "expired",
          payment: {
            id: "72b766db-cbc1-4bc4-94ae-304d3c497ecb",
            state: "expired",
          },
        }),
      ),
  });
  const user = userEvent.setup();
  await user.click(
    await screen.findByRole("button", { name: "Open receipt for booking 60" }),
  );
  const back = await screen.findByRole("button", {
    name: "Back to bookings",
    exact: true,
  });
  await user.click(back);
  expect(screen.queryByRole("heading", { name: "Booking receipt" })).toBeNull();
});
