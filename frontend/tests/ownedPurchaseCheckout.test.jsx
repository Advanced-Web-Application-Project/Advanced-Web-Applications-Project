import { afterEach, expect, test, vi } from "vitest";
import { act, cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import CheckoutOptions from "../src/features/bookings/components/CheckoutOptions.jsx";
import { CustomerSessionContext } from "../src/features/account/CustomerSessionContext.js";
import { readBookingPage } from "../src/features/bookings/services/customerBookingService.js";
import { response } from "./fixtures/seatData.js";
const session = {
  user: { id: 1, email: "owner@example.invalid" },
  expiresAt: "2030-01-03T12:00Z",
  csrfToken: "a".repeat(43),
};
function setup({ authenticated = true, create, failQuote = false } = {}) {
  const starts = new Date(Date.now() + 60000).toISOString();
  const context = {
    city: { id: 1, name: "Oulu" },
    screen: { id: 11, capacity: 100 },
    film: { id: 31, title: "Hope" },
    screening: { id: 111, screen_id: 11, screening_time: starts },
    showtime: "Soon",
    selected: [
      { id: 2, display_label: "2", row_label: "A", is_wheelchair: false },
    ],
  };
  let state = authenticated
    ? { status: "authenticated", session }
    : { status: "anonymous", session: null };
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
  const quote = (body) => ({
    screeningId: 111,
    screenId: 11,
    filmId: 31,
    filmTitle: "Hope",
    cityName: "Oulu",
    screeningTime: starts,
    currency: "EUR",
    asOf: new Date().toISOString(),
    quoteFingerprint: "a".repeat(64),
    tickets: body.seatId.map((t) => ({
      ...t,
      displayLabel: "2",
      isWheelchair: false,
      amountCharged: t.category === "child" ? 600 : 1200,
    })),
    totalCents: body.seatId.reduce(
      (s, t) => s + (t.category === "child" ? 600 : 1200),
      0,
    ),
  });
  const hold = (body, key, owned) => {
    const createdAt = new Date().toISOString();
    return {
      ...quote(body),
      kind: owned ? "purchase" : undefined,
      bookingId: 71,
      screeningid: 111,
      status: "hold",
      paymentStatus: "unpaid",
      contactEmail: session.user.email,
      createdAt,
      expiresAt: new Date(Date.parse(createdAt) + 300000).toISOString(),
      ...(owned ? {} : { holdToken: key }),
    };
  };
  vi.stubGlobal(
    "fetch",
    vi.fn(async (path, options = {}) => {
      const body = options.body ? JSON.parse(options.body) : null;
      calls.push({ path, body, options });
      if (path === "/api/payments/config") return response({ enabled: false });
      if (path.endsWith("/quote")) {
        if (failQuote)
          return {
            ok: false,
            status: 401,
            json: async () => ({
              success: false,
              code: "CUSTOMER_AUTH_REQUIRED",
              error: "Sign in again",
            }),
          };
        const q = quote(body);
        return response(
          path.includes("/customer/") ? q : { ...q, screeningid: 111 },
        );
      }
      if (options.method === "DELETE")
        return response({
          bookingId: 71,
          status: "expired",
          historyRetained: true,
        });
      if (options.method === "POST")
        return create
          ? create(body, options, hold, path)
          : response(
              hold(
                body,
                options.headers["Idempotency-Key"],
                path.includes("/customer/"),
              ),
            );
      throw Error("Unexpected request " + path);
    }),
  );
  render(
    <CustomerSessionContext.Provider value={model}>
      <CheckoutOptions context={context} onBack={vi.fn()} />
    </CustomerSessionContext.Provider>,
  );
  return { calls, model, context };
}
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});
test("signed-in checkout allocates owned purchase without client contact and keeps categories", async () => {
  const user = userEvent.setup(),
    { calls } = setup();
  await screen.findByText("Account checkout");
  await user.selectOptions(screen.getByRole("combobox"), "child");
  await screen.findAllByText("€6.00");
  await user.click(
    screen.getByRole("button", { name: "Start five-minute checkout" }),
  );
  await screen.findByText("Your checkout hold");
  const writes = calls.filter((c) => c.path === "/api/customer/purchases");
  expect(writes).toHaveLength(1);
  expect(writes[0].body.clientEmail).toBeUndefined();
  expect(writes[0].body.userId).toBeUndefined();
  expect(writes[0].body.seatId[0].category).toBe("child");
  expect(writes[0].options.headers["X-CSRF-Token"]).toBe(session.csrfToken);
  expect(calls.some((c) => c.path === "/api/bookings")).toBe(false);
  expect(screen.queryByRole("textbox", { name: "Email address" })).toBeNull();
});
test("unallocated guest draft switches to account quote on sign-in without allocating", async () => {
  const user = userEvent.setup(),
    { calls, model } = setup({ authenticated: false });
  await screen.findByText("Guest checkout");
  await user.selectOptions(screen.getByRole("combobox"), "child");
  act(() => model.change({ status: "authenticated", session }));
  await screen.findByText("Account checkout");
  await screen.findAllByText("€6.00");
  expect(screen.getByRole("combobox").value).toBe("child");
  await waitFor(() =>
    expect(calls.some((c) => c.path === "/api/customer/purchases/quote")).toBe(
      true,
    ),
  );
  expect(
    calls.filter(
      (c) => c.options.method === "POST" && !c.path.endsWith("/quote"),
    ),
  ).toHaveLength(0);
});
test("uncertain owned attempt survives logout and account switching; original account retries identical key/body", async () => {
  let count = 0;
  const user = userEvent.setup(),
    { calls, model } = setup({
      create: (body, options, hold) => {
        if (!count++) throw Error("response lost");
        return response(hold(body, options.headers["Idempotency-Key"], true));
      },
    });
  await screen.findAllByText("€12.00");
  await user.click(
    screen.getByRole("button", { name: "Start five-minute checkout" }),
  );
  await screen.findByRole("button", { name: "Retry checkout" });
  act(() => model.change({ status: "anonymous", session: null }));
  expect(screen.queryByText(/owner@example.invalid/)).toBeNull();
  act(() =>
    model.change({
      status: "authenticated",
      session: { ...session, user: { id: 2, email: "other@example.invalid" } },
    }),
  );
  expect(screen.queryByRole("button", { name: "Retry checkout" })).toBeNull();
  act(() =>
    model.change({
      status: "authenticated",
      session: { ...session, csrfToken: "b".repeat(43) },
    }),
  );
  await user.click(
    await screen.findByRole("button", { name: "Retry checkout" }),
  );
  await screen.findByText("Your checkout hold");
  const writes = calls.filter((c) => c.path === "/api/customer/purchases");
  expect(writes).toHaveLength(2);
  expect(writes[0].body).toEqual(writes[1].body);
  expect(writes[0].options.headers["Idempotency-Key"]).toBe(
    writes[1].options.headers["Idempotency-Key"],
  );
  expect(calls.some((c) => c.path === "/api/bookings")).toBe(false);
});
test("guest hold stays guest-owned after sign-in and releases through bearer API", async () => {
  const user = userEvent.setup(),
    { calls, model } = setup({ authenticated: false });
  await screen.findAllByText("€12.00");
  await user.type(
    screen.getByRole("textbox", { name: "Email address" }),
    "guest@example.invalid",
  );
  await user.click(
    screen.getByRole("button", { name: "Start five-minute checkout" }),
  );
  await screen.findByText("Your checkout hold");
  act(() => model.change({ status: "authenticated", session }));
  await user.click(
    screen.getByRole("button", { name: "Cancel checkout and return to seats" }),
  );
  expect(
    calls.some(
      (c) =>
        c.path === "/api/bookings/71" &&
        c.options.method === "DELETE" &&
        c.options.headers.Authorization.startsWith("Bearer "),
    ),
  ).toBe(true);
  expect(calls.some((c) => c.path.startsWith("/api/customer/purchases"))).toBe(
    false,
  );
});
test("purchase response validation accepts large bookings/deadlines after showtime but rejects forged page types", () => {
  const asOf = "2030-01-01T12:00Z",
    row = {
      kind: "purchase",
      bookingId: 1,
      filmTitle: "Soon",
      cityName: "Oulu",
      currency: "EUR",
      screeningTime: "2030-01-01T12:01Z",
      createdAt: asOf,
      expiresAt: "2030-01-01T12:05Z",
      asOf,
      status: "hold",
      paymentStatus: "unpaid",
      contactEmail: session.user.email,
      totalCents: 7200,
      tickets: Array.from({ length: 6 }, (_, i) => ({
        seatId: i + 1,
        displayLabel: String(i + 1),
        isWheelchair: false,
        category: "adult",
        amountCharged: 1200,
      })),
      payment: null,
      canPay: true,
      canRelease: true,
    };
  expect(
    readBookingPage({ bookings: [row], nextBefore: null, asOf }).bookings,
  ).toHaveLength(1);
  for (const extra of [
    { kind: "guest" },
    { status: "reserved" },
    { payment: { id: "bad", state: "paid" } },
    { canPay: "yes" },
  ])
    expect(() =>
      readBookingPage({
        bookings: [{ ...row, ...extra }],
        nextBefore: null,
        asOf,
      }),
    ).toThrow();
});

test("owned quote authorization failure rechecks identity without starting another checkout", async () => {
  const { model, calls } = setup({ failQuote: true });
  await screen.findByText("Sign in again");
  expect(model.check).toHaveBeenCalledTimes(1);
  expect(
    calls.some(
      (c) => c.path === "/api/customer/purchases" || c.path === "/api/bookings",
    ),
  ).toBe(false);
});
