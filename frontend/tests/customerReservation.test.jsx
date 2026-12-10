import { afterEach, expect, test, vi } from "vitest";
import { act, cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import CustomerReservation, {
  CustomerReceiptLookup,
} from "../src/features/bookings/components/CustomerReservation.jsx";
import CheckoutOptions from "../src/features/bookings/components/CheckoutOptions.jsx";
import { CustomerSessionContext } from "../src/features/account/CustomerSessionContext.js";
import { readReceipt } from "../src/features/bookings/services/customerReservationService.js";
import { response, deferred } from "./fixtures/seatData.js";
const session = {
  user: { id: 1, email: "verified@example.invalid" },
  csrfToken: "a".repeat(43),
  expiresAt: "2030-01-01T12:00Z",
};
const context = {
  city: { id: 1, name: "Oulu" },
  screen: { id: 1, capacity: 100 },
  film: { id: 1, title: "Hope" },
  screening: { id: 1 },
  showtime: "Tomorrow",
  selected: [
    { id: 2, display_label: "2" },
    { id: 101, display_label: "W1", is_wheelchair: true },
  ],
};
const price = (body) => ({
  screeningId: 1,
  screenId: 1,
  filmId: 1,
  filmTitle: "Hope",
  cityName: "Oulu",
  currency: "EUR",
  screeningTime: "2030-01-02T12:00Z",
  expiresAt: "2030-01-02T10:00Z",
  asOf: new Date().toISOString(),
  quoteFingerprint: (body.seatId.some((t) => t.category === "child")
    ? "b"
    : "a"
  ).repeat(64),
  tickets: body.seatId.map((t) => ({
    ...t,
    displayLabel: t.seatId === 101 ? "W1" : "2",
    isWheelchair: t.seatId === 101,
    amountCharged: t.category === "child" ? 600 : 1200,
  })),
  totalCents: body.seatId.reduce(
    (sum, t) => sum + (t.category === "child" ? 600 : 1200),
    0,
  ),
});
const receipt = (q) => ({
  ...q,
  bookingId: 41,
  status: "reserved",
  paymentStatus: "unpaid",
  contactEmail: session.user.email,
});
function setup(Component = CustomerReservation, create, extra = {}) {
  let state = { status: "authenticated", session };
  const listeners = new Set();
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
  const calls = [];
  const fetch = vi.fn(async (path, options) => {
    const body = options.body ? JSON.parse(options.body) : null;
    calls.push({ path, body, options });
    if (path.endsWith("/quote")) return response(price(body));
    if (options.method === "POST")
      return create ? create(body, options) : response(receipt(price(body)));
    return response(
      receipt(price({ seatId: [{ seatId: 2, category: "adult" }] })),
    );
  });
  vi.stubGlobal("fetch", fetch);
  render(
    <CustomerSessionContext.Provider value={model}>
      <Component context={context} onBack={vi.fn()} {...extra} />
    </CustomerSessionContext.Provider>,
  );
  return { model, calls, fetch };
}
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});
test("reviews server quote and verified email, then confirms an explicitly unpaid receipt", async () => {
  const user = userEvent.setup(),
    { calls } = setup();
  await screen.findByText("€24.00");
  await user.selectOptions(
    screen.getByRole("combobox", { name: "Wheelchair W1" }),
    "child",
  );
  await screen.findByText("€18.00");
  await user.click(
    screen.getByRole("button", { name: "Confirm unpaid reservation" }),
  );
  await screen.findByText("Reservation #41");
  expect(screen.getByText(/Reserved — unpaid/)).toBeTruthy();
  const request = calls.find((c) => c.path === "/api/customer/reservations");
  expect(request.options.credentials).toBe("include");
  expect(request.options.headers["X-CSRF-Token"]).toBe(session.csrfToken);
  expect(request.body.clientEmail).toBeUndefined();
  expect(request.body.userId).toBeUndefined();
  expect(request.options.headers["Idempotency-Key"]).toMatch(
    /^[A-Za-z0-9_-]{43}$/,
  );
});
test("uncertain outcome locks inputs and retries exactly the same private request", async () => {
  let count = 0;
  const user = userEvent.setup(),
    { calls } = setup(CustomerReservation, (body) => {
      if (!count++) throw new TypeError("network");
      return response(receipt(price(body)));
    });
  await screen.findByText("€24.00");
  await user.click(
    screen.getByRole("button", { name: "Confirm unpaid reservation" }),
  );
  await screen.findByRole("button", { name: "Retry same reservation" });
  expect(
    screen.getByRole("combobox", { name: "Seat 2" }).matches(":disabled"),
  ).toBe(true);
  expect(screen.queryByRole("button", { name: "Back to seats" })).toBeNull();
  await user.click(
    screen.getByRole("button", { name: "Retry same reservation" }),
  );
  await screen.findByText("Reservation #41");
  const writes = calls.filter((c) => c.path === "/api/customer/reservations");
  expect(writes[0].body).toEqual(writes[1].body);
  expect(writes[0].options.headers).toEqual(writes[1].options.headers);
});
test("a changed quote returns to explicit review before another confirmation", async () => {
  const user = userEvent.setup();
  setup(CustomerReservation, () => ({
    ok: false,
    status: 409,
    json: async () => ({
      success: false,
      code: "QUOTE_CHANGED",
      error: "Review a new quote.",
    }),
  }));
  await screen.findByText("€24.00");
  await user.click(
    screen.getByRole("button", { name: "Confirm unpaid reservation" }),
  );
  await screen.findByText("Review a new quote.");
  await waitFor(() =>
    expect(
      screen.getByRole("button", { name: "Confirm unpaid reservation" })
        .disabled,
    ).toBe(false),
  );
  expect(
    screen.getByRole("combobox", { name: "Seat 2" }).matches(":disabled"),
  ).toBe(false);
});
test("session checks hide protected data and a different account cannot see a late receipt", async () => {
  const pending = deferred(),
    user = userEvent.setup(),
    { model } = setup(CheckoutOptions, () => pending.promise);
  await user.click(
    screen.getByRole("button", { name: "Reserve now, pay later" }),
  );
  await screen.findByText("€24.00");
  await user.click(
    screen.getByRole("button", { name: "Confirm unpaid reservation" }),
  );
  act(() => model.change({ status: "checking", session }));
  expect(screen.queryByText(/verified account email/)).toBeNull();
  act(() =>
    model.change({
      status: "authenticated",
      session: { ...session, user: { id: 2, email: "other@example.invalid" } },
    }),
  );
  await act(async () =>
    pending.resolve(
      response(
        receipt(
          price({
            seatId: [
              { seatId: 2, category: "adult" },
              { seatId: 101, category: "adult" },
            ],
          }),
        ),
      ),
    ),
  );
  expect(screen.queryByText("Reservation #41")).toBeNull();
  expect(screen.getByText(/Sign in with the original account/)).toBeTruthy();
  expect(screen.queryByText(/other@example.invalid/)).toBeNull();
});
test("receipt recovery after a fresh render requires a reference and uses credentialed owner lookup", async () => {
  const user = userEvent.setup(),
    { calls } = setup(CustomerReceiptLookup);
  await user.type(screen.getByLabelText("Reservation reference"), "41");
  await user.click(screen.getByRole("button", { name: "Retrieve receipt" }));
  await screen.findByText("Reservation #41");
  expect(calls[0].path).toBe("/api/customer/reservations/41");
  expect(calls[0].options.credentials).toBe("include");
});
test("mismatched receipts and malformed totals fail closed", () => {
  const data = receipt(price({ seatId: [{ seatId: 2, category: "adult" }] }));
  expect(() => readReceipt(data, "42")).toThrow();
  expect(() => readReceipt({ ...data, totalCents: 1 }, "41")).toThrow();
  expect(() => readReceipt({ ...data, paymentStatus: "paid" }, "41")).toThrow();
});

test("uncertain retry survives session loss for the original account, without exposing private receipt data", async () => {
  let writes = 0;
  const user = userEvent.setup(),
    { model, calls } = setup(CheckoutOptions, (body) => {
      if (!writes++) throw new TypeError("network");
      return response(receipt(price(body)));
    });
  await user.click(
    screen.getByRole("button", { name: "Reserve now, pay later" }),
  );
  await screen.findByText("€24.00");
  await user.click(
    screen.getByRole("button", { name: "Confirm unpaid reservation" }),
  );
  await screen.findByRole("button", { name: "Retry same reservation" });
  act(() => model.change({ status: "anonymous", session: null }));
  expect(screen.queryByText(/verified@example.invalid/)).toBeNull();
  expect(
    screen.queryByRole("button", { name: "Retry same reservation" }),
  ).toBeNull();
  act(() =>
    model.change({
      status: "authenticated",
      session: {
        ...session,
        csrfToken: "c".repeat(43),
        expiresAt: "2030-01-03T12:00Z",
      },
    }),
  );
  await user.click(
    screen.getByRole("button", { name: "Retry same reservation" }),
  );
  await screen.findByText("Reservation #41");
  const requests = calls.filter((c) => c.path === "/api/customer/reservations");
  expect(requests[0].body).toEqual(requests[1].body);
  expect(requests[0].options.headers["Idempotency-Key"]).toBe(
    requests[1].options.headers["Idempotency-Key"],
  );
  expect(requests[1].options.headers["X-CSRF-Token"]).toBe("c".repeat(43));
});
test("receipt reference input survives a background session check", async () => {
  const user = userEvent.setup(),
    { model } = setup(CustomerReceiptLookup);
  await user.type(screen.getByLabelText("Reservation reference"), "41");
  act(() => model.change({ status: "checking", session }));
  expect(screen.queryByText("Reservation #41")).toBeNull();
  act(() => model.change({ status: "authenticated", session }));
  expect(screen.getByLabelText("Reservation reference").value).toBe("41");
});

test("only an acknowledged reservation notifies the account list to refresh", async () => {
  const user = userEvent.setup(),
    onReserved = vi.fn();
  setup(CustomerReservation, undefined, { onReserved });
  await screen.findByText("€24.00");
  expect(onReserved).not.toHaveBeenCalled();
  await user.click(
    screen.getByRole("button", { name: "Confirm unpaid reservation" }),
  );
  await screen.findByText("Reservation #41");
  expect(onReserved).toHaveBeenCalledTimes(1);
});

test("returning to a new read context hides the old quote error while revalidating", async () => {
  const pending = deferred();
  let count = 0;
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => {
      if (++count === 1) throw Error("Old quote unavailable");
      return pending.promise;
    }),
  );
  const state = { status: "authenticated", session };
  const model = {
    getSnapshot: () => state,
    subscribe: () => () => {},
    check: vi.fn(),
  };
  const ui = (ctx) => (
    <CustomerSessionContext.Provider value={model}>
      <CustomerReservation context={ctx} onBack={vi.fn()} />
    </CustomerSessionContext.Provider>
  );
  const view = render(ui(context));
  await screen.findByRole("alert");
  view.rerender(ui({ ...context }));
  expect(screen.queryByRole("alert")).toBeNull();
  expect(screen.getByText("Checking availability and prices…")).toBeTruthy();
  await act(async () =>
    pending.resolve(
      response(
        price({
          seatId: [
            { seatId: 2, category: "adult" },
            { seatId: 101, category: "adult" },
          ],
        }),
      ),
    ),
  );
  await screen.findByText("€24.00");
});
