import { afterEach, expect, test, vi } from "vitest";
import { act, cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { BrowserRouter } from "react-router";
import { createCustomerSessionModel } from "../src/features/account/services/customerSessionModel.js";
import { ApiError } from "../src/shared/services/apiClient.js";
import CustomerRoutes from "../src/routes/CustomerRoutes.jsx";
import CustomerSessionProvider from "../src/features/account/components/CustomerSessionProvider.jsx";
import {
  response,
  deferred,
  seatData,
  selectionResponse,
} from "./fixtures/seatData.js";
import {
  addDays,
  helsinkiDay,
} from "../src/features/screenings/utils/browseFilters.js";
const tomorrow = addDays(helsinkiDay(), 1);
const shows = [
  {
    id: 111,
    film_id: 31,
    film_title: "Northern Lights",
    city_id: 1,
    city_name: "Oulu",
    screen_id: 11,
    screen_capacity: 100,
    screening_time: `${tomorrow}T16:00:00Z`,
  },
  {
    id: 121,
    film_id: 31,
    film_title: "Northern Lights",
    city_id: 1,
    city_name: "Oulu",
    screen_id: 12,
    screen_capacity: 200,
    screening_time: `${tomorrow}T18:00:00Z`,
  },
  {
    id: 211,
    film_id: 32,
    film_title: "Lake Stories",
    city_id: 2,
    city_name: "Tampere",
    screen_id: 21,
    screen_capacity: 100,
    screening_time: `${tomorrow}T17:00:00Z`,
  },
];
const movies = [
  {
    id: 31,
    title: "Northern Lights",
    description: "A retained story",
    runtime_minutes: 105,
    artwork_url: `/api/media/posters/${"a".repeat(64)}.jpg`,
  },
  { id: 32, title: "Lake Stories", description: null, runtime_minutes: 90 },
  { id: 33, title: "Unscheduled film", description: null },
];
function install(override) {
  const fetch = vi.fn(async (path, options = {}) => {
    const url = new URL(path, "http://localhost");
    const custom = override?.(url, options);
    if (custom !== undefined) return custom;
    if (url.pathname === "/api/cities")
      return response([
        { id: 1, name: "Oulu" },
        { id: 2, name: "Tampere" },
      ]);
    if (url.pathname === "/api/films") return response(movies);
    if (url.pathname.startsWith("/api/films/"))
      return response(
        movies.find(
          (movie) => movie.id === Number(url.pathname.split("/").at(-1)),
        ),
      );
    if (url.pathname === "/api/screenings")
      return response(
        shows.filter(
          (row) =>
            (!url.searchParams.has("cityId") ||
              row.city_id === Number(url.searchParams.get("cityId"))) &&
            (!url.searchParams.has("screenId") ||
              row.screen_id === Number(url.searchParams.get("screenId"))) &&
            (!url.searchParams.has("filmId") ||
              row.film_id === Number(url.searchParams.get("filmId"))),
        ),
      );
    if (url.pathname === "/api/screens")
      return response([
        { id: 11, city_id: 1, capacity: 100 },
        { id: 12, city_id: 1, capacity: 200 },
      ]);
    if (url.pathname === "/api/seats")
      return response(
        seatData(
          Number(url.searchParams.get("screenId")) === 11 ? 100 : 200,
          Number(url.searchParams.get("screenId")),
        ),
      );
    if (url.pathname === "/api/seats/validate")
      return response(selectionResponse(JSON.parse(options.body)));
    if (url.pathname.endsWith("/quote")) return response({});
    throw Error(`Unexpected request ${url.pathname}`);
  });
  vi.stubGlobal("fetch", fetch);
  vi.stubGlobal("scrollTo", vi.fn());
  return fetch;
}
test("the homepage shows all five curated films even when the catalogue search and schedule have no matches", async () => {
  const api = install((url) =>
    url.pathname === "/api/showcase"
      ? response({
          pending: false,
          films: Array.from({ length: 5 }, (_, i) => ({
            id: 33 + i,
            title: i === 0 ? "Unscheduled film" : `Featured ${i + 1}`,
            description: null,
            runtimeMinutes: null,
            artworkUrl: null,
            trailers: [],
          })),
        })
      : undefined,
  );
  const user = userEvent.setup();
  start("/?cityId=1&q=unrelated-search");
  await screen.findByRole("heading", { level: 1, name: "Unscheduled film" });
  expect(
    screen.getAllByRole("button", { name: /^Featured film \d:/ }),
  ).toHaveLength(5);
  await screen.findByRole("heading", { name: "No matching films" });
  await user.click(screen.getByRole("link", { name: "View showtimes" }));
  await screen.findByRole("heading", { name: "Choose a showtime" });
  await screen.findByText(
    "No upcoming showtimes for these dates. Try another city or date.",
  );
  expect(api.mock.calls.some(([, options]) => options?.method === "POST")).toBe(
    false,
  );
});
function start(path = "/", suppliedModel) {
  window.history.replaceState({}, "", path);
  const state = { status: "anonymous", session: null };
  const model = {
    getSnapshot: () => state,
    subscribe: () => () => {},
    check: vi.fn(),
    stop: vi.fn(),
  };
  return render(
    <CustomerSessionProvider model={suppliedModel ?? model}>
      <BrowserRouter>
        <CustomerRoutes />
      </BrowserRouter>
    </CustomerSessionProvider>,
  );
}
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  window.history.replaceState({}, "", "/");
});

test("catalogue shows retained posters and runtime for scheduled films; city/search context survives detail and back", async () => {
  const fetch = install(),
    user = userEvent.setup();
  start();
  await screen.findByRole("heading", { name: "Northern Lights" });
  expect(
    screen.queryByRole("heading", { name: "Unscheduled film" }),
  ).toBeNull();
  expect(
    screen.getByAltText("Northern Lights poster").getAttribute("src"),
  ).toContain("/api/media/posters/");
  expect(screen.getByText("105 min")).toBeTruthy();
  await user.selectOptions(screen.getByLabelText("City"), "1");
  await waitFor(() =>
    expect(screen.queryByRole("heading", { name: "Lake Stories" })).toBeNull(),
  );
  await user.type(screen.getByLabelText("Search films"), "Northern");
  await user.click(
    screen.getByRole("link", { name: /Northern Lights.*View showtimes/ }),
  );
  await screen.findByRole("heading", { level: 1, name: "Northern Lights" });
  expect(
    screen.getAllByRole("link", { name: /^Choose .*seat screen in Oulu/ }),
  ).toHaveLength(2);
  expect(screen.queryByText(/Version|metadata_api_id|Updated/)).toBeNull();
  await user.click(screen.getByRole("link", { name: "← All films" }));
  expect(screen.getByLabelText("City").value).toBe("1");
  expect(screen.getByLabelText("Search films").value).toBe("Northern");
  expect(
    fetch.mock.calls.some(([path]) => String(path).includes("dateFrom=")),
  ).toBe(true);
  expect(
    fetch.mock.calls.every(([path]) => String(path).startsWith("/api/")),
  ).toBe(true);
});

test.each([
  [100, 11],
  [200, 12],
])(
  "showtime opens the exact %i-seat layout; validation and change screening retain film context",
  async (capacity, screenId) => {
    const fetch = install(),
      user = userEvent.setup();
    start(`/films/31?cityId=1&date=${tomorrow}&range=day`);
    await user.click(
      await screen.findByRole("link", {
        name: new RegExp(`^Choose .*${capacity}-seat screen in Oulu`),
      }),
    );
    const seat = await screen.findByRole("button", { name: /^Row 1, seat 2,/ });
    expect(window.location.pathname).toBe("/booking");
    expect(new URLSearchParams(window.location.search).get("screenId")).toBe(
      String(screenId),
    );
    expect(screen.queryByLabelText("2. Screen")).toBeNull();
    expect(document.querySelectorAll(".seat-place")).toHaveLength(
      capacity + 10,
    );
    await user.click(seat);
    await user.click(
      screen.getByRole("button", { name: "Continue to checkout" }),
    );
    await screen.findByRole("heading", { name: "Guest checkout" });
    const validation = fetch.mock.calls.find(
      ([path]) => path === "/api/seats/validate",
    );
    expect(JSON.parse(validation[1].body).screenId).toBe(screenId);
    await user.click(screen.getByRole("button", { name: "Back to seats" }));
    await user.click(screen.getByRole("button", { name: "Change screening" }));
    await screen.findByRole("heading", { level: 1, name: "Northern Lights" });
    expect(window.location.search).toContain("cityId=1");
  },
);

test("failed catalogue reads retry, then empty results guide the customer", async () => {
  let fail = true;
  install((url) =>
    url.pathname === "/api/films" && fail
      ? Promise.reject(Error("private database details"))
      : undefined,
  );
  const user = userEvent.setup();
  start();
  await screen.findByRole("button", { name: "Retry films" });
  expect(document.body.textContent).not.toContain("private database details");
  fail = false;
  await user.click(screen.getByRole("button", { name: "Retry films" }));
  await screen.findByRole("heading", { name: "Northern Lights" });
  await user.type(screen.getByLabelText("Search films"), "no such title");
  await screen.findByRole("heading", { name: "No matching films" });
});

test("late city replies never restore old films", async () => {
  const old = deferred();
  install((url) =>
    url.pathname === "/api/screenings" && !url.searchParams.has("cityId")
      ? old.promise
      : undefined,
  );
  const user = userEvent.setup();
  start();
  await screen.findByRole("option", { name: "Tampere" });
  await user.selectOptions(screen.getByLabelText("City"), "2");
  await screen.findByRole("heading", { name: "Lake Stories" });
  await act(async () => old.resolve(response(shows)));
  expect(screen.queryByRole("heading", { name: "Northern Lights" })).toBeNull();
});

test("direct booking reload revalidates identities and unavailable screenings cannot open seats", async () => {
  install();
  start("/booking?cityId=1&screenId=11&filmId=32&screeningId=111");
  await screen.findByText(/This screening is no longer available/);
  expect(screen.queryByRole("button", { name: /^Row 1, seat 2,/ })).toBeNull();
});

test("root private receipt links still exchange proofs and clear the fragment without opening catalogue", async () => {
  const id = "72b766db-cbc1-4bc4-94ae-304d3c497ecb",
    token = id + "." + "a".repeat(43);
  const fetch = install((url) => {
    if (url.pathname === "/api/tickets/open") return response({ id });
    if (url.pathname === `/api/tickets/${id}`)
      return response({
        state: "paid",
        bookingId: 42,
        tickets: [],
        amountCents: 1200,
        currency: "EUR",
        visit: {
          filmTitle: "Northern Lights",
          cityName: "Oulu",
          capacity: 100,
          startsAt: `${tomorrow}T16:00:00Z`,
        },
      });
  });
  start(`/#ticket=${token}`);
  await screen.findByRole("heading", { name: "Payment confirmed" });
  expect(window.location.hash).toBe("");
  expect(
    fetch.mock.calls.filter(([path]) => String(path).startsWith("/api/films")),
  ).toHaveLength(0);
  expect(window.localStorage.length).toBe(0);
});

test.each([
  ["verify-email", "Activate your RIO account"],
  ["reset-password", "Reset your password"],
])(
  "root %s links retain their account flow and clear the proof",
  async (purpose, heading) => {
    const fetch = install();
    start(`/#${purpose}=${"a".repeat(43)}`);
    await screen.findByRole("heading", { name: heading });
    expect(window.location.hash).toBe("");
    expect(
      screen.queryByRole("heading", { name: "Find your next film." }),
    ).toBeNull();
    expect(
      fetch.mock.calls.filter(([path]) =>
        String(path).startsWith("/api/films"),
      ),
    ).toHaveLength(0);
  },
);

test.each([
  ["payment", "Checking your payment"],
  ["reservationPayment", "Your booking payment"],
])(
  "root %s returns stay outside catalogue and safely return to films",
  async (key, heading) => {
    install();
    const user = userEvent.setup();
    start(`/?${key}=invalid`);
    await screen.findByRole("heading", { name: heading });
    expect(
      screen.queryByRole("heading", { name: "Find your next film." }),
    ).toBeNull();
    await user.click(
      screen.getByRole("button", { name: "Return to screenings" }),
    );
    await screen.findByRole("heading", { name: "Northern Lights" });
    expect(window.location.search).toBe("");
  },
);

function routeAccount() {
  let session = null;
  const user = { id: 8, email: "route-customer@example.invalid" };
  const makeSession = (id = 8) => ({
    user: {
      ...user,
      id,
      email: id === 8 ? user.email : "other@example.invalid",
    },
    expiresAt: "2030-01-01T00:00:00.000Z",
    csrfToken: "a".repeat(43),
  });
  const model = createCustomerSessionModel({
    request: async (path) => {
      if (path === "/customer/login") {
        session = makeSession();
        return session;
      }
      if (path === "/customer/logout") {
        session = null;
        return { signedOut: true };
      }
      if (path === "/customer/session" && session) return session;
      throw new ApiError("Sign in required", 401);
    },
  });
  return {
    model,
    async change(id) {
      session = id ? makeSession(id) : null;
      await act(async () => model.check());
    },
  };
}
function checkoutApi({ dropFirst = false, releaseFails = false } = {}) {
  const creates = [],
    releases = [],
    quotes = [];
  const quote = (items) => ({
    screeningid: 111,
    screenId: 11,
    filmId: 31,
    screeningTime: shows[0].screening_time,
    currency: "EUR",
    asOf: new Date().toISOString(),
    quoteFingerprint: "a".repeat(64),
    tickets: items.map((item) => ({
      ...item,
      amountCharged: item.category === "child" ? 600 : 1200,
    })),
    totalCents: items.reduce(
      (sum, item) => sum + (item.category === "child" ? 600 : 1200),
      0,
    ),
  });
  install((url, options) => {
    if (url.pathname === "/api/bookings/quote") {
      const items = JSON.parse(options.body).seatId;
      quotes.push(items);
      return response(quote(items));
    }
    if (["/api/bookings", "/api/customer/purchases"].includes(url.pathname)) {
      const body = JSON.parse(options.body),
        key = options.headers["Idempotency-Key"];
      creates.push({ body, key });
      if (dropFirst && creates.length === 1)
        return Promise.reject(Error("response lost"));
      const owned = url.pathname.includes("/customer/"),
        createdAt = new Date().toISOString();
      return response(
        {
          ...quote(body.seatId),
          ...(owned
            ? {
                kind: "purchase",
                screeningId: 111,
                filmTitle: "Northern Lights",
                cityName: "Oulu",
                contactEmail: "route-customer@example.invalid",
                createdAt,
                tickets: quote(body.seatId).tickets.map((t) => ({
                  ...t,
                  displayLabel: "2",
                  isWheelchair: false,
                })),
              }
            : {}),
          bookingId: 52,
          status: "hold",
          paymentStatus: "unpaid",
          ...(!owned ? { holdToken: key } : {}),
          expiresAt: new Date(Date.parse(createdAt) + 300000).toISOString(),
        },
        201,
      );
    }
    if (
      ["/api/bookings/52", "/api/customer/purchases/52"].includes(url.pathname)
    ) {
      releases.push(options.headers.Authorization);
      return releaseFails
        ? Promise.reject(Error("release lost"))
        : response({ bookingId: 52, status: "expired", historyRetained: true });
    }
    if (url.pathname === "/api/customer/bookings")
      return response({
        bookings: [],
        nextBefore: null,
        asOf: new Date().toISOString(),
      });
    if (url.pathname === "/api/payments/config")
      return response({ enabled: false });
    if (
      [
        "/api/customer/reservations/quote",
        "/api/customer/purchases/quote",
      ].includes(url.pathname)
    ) {
      quotes.push(JSON.parse(options.body).seatId);
      const items = JSON.parse(options.body).seatId,
        q = quote(items);
      return response({
        ...q,
        screeningId: 111,
        filmTitle: "Northern Lights",
        cityName: "Oulu",
        expiresAt: new Date(
          Date.parse(shows[0].screening_time) - 7200000,
        ).toISOString(),
        tickets: q.tickets.map((t) => ({
          ...t,
          displayLabel: "2",
          isWheelchair: false,
        })),
      });
    }
  });
  return { creates, releases, quotes };
}
async function openCheckout(user, model) {
  start(
    `/booking?cityId=1&screenId=11&filmId=31&screeningId=111&q=Northern`,
    model,
  );
  await user.click(
    await screen.findByRole("button", { name: /^Row 1, seat 2,/ }),
  );
  await user.click(
    await screen.findByRole("button", {
      name: "Continue to checkout",
      exact: true,
    }),
  );
  await screen.findAllByText("€12.00");
  expect(window.location.pathname).toBe("/checkout");
}
async function signInFromCheckout(user) {
  await user.click(screen.getByRole("link", { name: "Sign in to reserve" }));
  await user.type(
    await screen.findByRole("textbox", { name: "Email address", exact: true }),
    "route-customer@example.invalid",
  );
  await user.type(screen.getByLabelText("Password"), "Route-password1!");
  await user.click(
    screen.getByRole("button", { name: "Sign in", exact: true }),
  );
  await screen.findByRole("heading", { name: "Review your visit" });
}
test("checkout draft survives account sign-in, refreshes quote and keeps categories when reserving", async () => {
  const api = checkoutApi(),
    account = routeAccount(),
    user = userEvent.setup();
  await openCheckout(user, account.model);
  await user.selectOptions(
    screen.getByLabelText(/^Ticket for Seat 2/),
    "child",
  );
  await user.type(
    screen.getByLabelText("Email address"),
    "draft@example.invalid",
  );
  await screen.findAllByText("€6.00");
  const before = api.quotes.length;
  await signInFromCheckout(user);
  expect(screen.queryByLabelText("Email address")).toBeNull();
  expect(
    screen.getByText(/Contact: route-customer@example.invalid/),
  ).toBeTruthy();
  expect(screen.getByLabelText(/^Ticket for Seat 2/).value).toBe("child");
  await waitFor(() => expect(api.quotes.length).toBeGreaterThan(before));
  expect(api.creates).toHaveLength(0);
  await user.click(
    screen.getByRole("button", { name: "Reserve now, pay later" }),
  );
  expect((await screen.findByLabelText("Seat 2")).value).toBe("child");
  expect(window.localStorage.length).toBe(0);
  expect(window.sessionStorage.length).toBe(0);
  expect(window.location.href).not.toContain("draft@example.invalid");
});
test("held checkout survives account navigation and browser back without another allocation", async () => {
  const api = checkoutApi(),
    account = routeAccount(),
    user = userEvent.setup();
  await openCheckout(user, account.model);
  await user.type(
    screen.getByLabelText("Email address"),
    "hold@example.invalid",
  );
  await user.click(screen.getByRole("button", { name: "Check out" }));
  await screen.findByRole("heading", { name: "Your checkout hold" });
  await signInFromCheckout(user);
  expect(
    screen.getByRole("button", { name: "Reserve now, pay later" }).disabled,
  ).toBe(true);
  expect(api.creates).toHaveLength(1);
  await user.click(screen.getByRole("link", { name: "Films", exact: true }));
  await screen.findByRole("heading", { name: "Your checkout hold" });
  expect(window.location.pathname).toBe("/checkout");
  await user.click(
    screen.getByRole("button", { name: "Cancel checkout and return to seats" }),
  );
  await screen.findByText("No places selected.");
  expect(api.creates).toHaveLength(1);
  expect(api.releases).toEqual([`Bearer ${api.creates[0].key}`]);
  expect(window.location.search).toContain("q=Northern");
});
test("uncertain hold retries exact request after an account detour; failed release retains recovery", async () => {
  const api = checkoutApi({ dropFirst: true, releaseFails: true }),
    account = routeAccount(),
    user = userEvent.setup();
  await openCheckout(user, account.model);
  await user.type(
    screen.getByLabelText("Email address"),
    "retry@example.invalid",
  );
  await user.click(screen.getByRole("button", { name: "Check out" }));
  await screen.findByRole("button", { name: "Retry checkout" });
  await signInFromCheckout(user);
  await user.click(screen.getByRole("button", { name: "Retry checkout" }));
  await screen.findByRole("heading", { name: "Your checkout hold" });
  expect(api.creates).toHaveLength(2);
  expect(api.creates[0]).toEqual(api.creates[1]);
  await user.click(
    screen.getByRole("button", { name: "Cancel checkout and return to seats" }),
  );
  await screen.findByText(/could not confirm the release/);
  expect(window.location.pathname).toBe("/checkout");
});
test("a fresh checkout URL never restores or submits a lost draft", async () => {
  const api = checkoutApi();
  start(
    `/checkout?cityId=1&screenId=11&filmId=31&screeningId=111&token=private`,
  );
  await screen.findByRole("heading", { name: "Choose your places again" });
  expect(
    screen
      .getByRole("link", { name: "Return to seat selection" })
      .getAttribute("href"),
  ).toBe("/booking?cityId=1&screenId=11&filmId=31&screeningId=111");
  expect(api.creates).toHaveLength(0);
  expect(api.quotes).toHaveLength(0);
});
test("owner reservation remains hidden after session loss and another account cannot adopt it", async () => {
  checkoutApi();
  const account = routeAccount(),
    user = userEvent.setup();
  await account.change(8);
  await openCheckout(user, account.model);
  await user.click(
    screen.getByRole("button", { name: "Reserve now, pay later" }),
  );
  await screen.findByText(/Contact: route-customer@example.invalid/);
  await account.change(null);
  await screen.findByText(/Sign in with the original account/);
  expect(screen.queryByText(/Contact: route-customer/)).toBeNull();
  await account.change(9);
  expect(screen.queryByText(/Contact: route-customer/)).toBeNull();
  expect(
    screen.queryByRole("button", { name: "Confirm reservation" }),
  ).toBeNull();
  await account.change(8);
  await screen.findByText(/Contact: route-customer@example.invalid/);
});
test("routed account modes clear passwords and reject external return destinations", async () => {
  install();
  const account = routeAccount(),
    user = userEvent.setup();
  start("/account/sign-in?returnTo=https%3A%2F%2Fevil.invalid", account.model);
  await user.type(
    await screen.findByLabelText("Password"),
    "secret-not-to-carry",
  );
  await user.click(screen.getByRole("button", { name: "Create an account" }));
  expect(screen.getByLabelText("Password (8 to 128 characters)").value).toBe(
    "",
  );
  expect(
    screen.getByRole("link", { name: "Back to films" }).getAttribute("href"),
  ).toBe("/");
});
test.each(["verify-email", "reset-password"])(
  "dedicated %s email entry clears proofs without a write",
  async (purpose) => {
    const fetch = install();
    start(`/account/${purpose}#${purpose}=${"a".repeat(43)}`);
    await screen.findByRole("button", {
      name:
        purpose === "verify-email" ? "Activate account" : "Save new password",
    });
    expect(window.location.hash).toBe("");
    expect(
      fetch.mock.calls.filter(([, options]) => options?.method === "POST"),
    ).toHaveLength(0);
  },
);

test("dedicated reset route rejects an activation proof without sending it", async () => {
  const fetch = install();
  start(`/account/reset-password#verify-email=${"a".repeat(43)}`);
  await screen.findByText(
    "This link is invalid. Request a new email from Sign in.",
  );
  expect(window.location.hash).toBe("");
  expect(screen.queryByRole("button", { name: "Activate account" })).toBeNull();
  expect(
    fetch.mock.calls.filter(([, options]) => options?.method === "POST"),
  ).toHaveLength(0);
});

test("header sign-in preserves the original destination across account pages", async () => {
  install();
  const user = userEvent.setup();
  start(
    "/account/register?returnTo=%2Fbooking%3FcityId%3D1%26screenId%3D11%26filmId%3D31%26screeningId%3D111",
  );
  await screen.findByRole("heading", { name: "Create your RIO account" });
  expect(
    screen.getByRole("link", { name: "Return to seats" }).getAttribute("href"),
  ).toBe("/booking?cityId=1&screenId=11&filmId=31&screeningId=111");
  await user.click(screen.getByRole("link", { name: "Sign in", exact: true }));
  expect(new URLSearchParams(window.location.search).get("returnTo")).toBe(
    "/booking?cityId=1&screenId=11&filmId=31&screeningId=111",
  );
});

test("an email proof arriving on an already-open account page is consumed", async () => {
  install();
  start("/account/verify-email");
  await screen.findByRole("button", {
    name: "Resend activation email",
    exact: true,
  });
  await act(async () => {
    window.history.pushState(
      window.history.state,
      "",
      `/account/verify-email#verify-email=${"a".repeat(43)}`,
    );
    window.dispatchEvent(new HashChangeEvent("hashchange"));
  });
  await screen.findByRole("button", { name: "Activate account", exact: true });
  expect(window.location.hash).toBe("");
});

test.each(["/bookings", "/reservations"])(
  "%s opens unified owner history without a write",
  async (path) => {
    const api = checkoutApi(),
      account = routeAccount();
    await account.change(8);
    start(path, account.model);
    await screen.findByRole("heading", { name: "My bookings" });
    await screen.findByText(/No bookings yet/);
    expect(api.creates).toHaveLength(0);
    expect(
      screen.getByRole("link", { name: "My bookings" }).getAttribute("href"),
    ).toBe("/bookings");
  },
);
test("owned hold remains mounted while reading My bookings and resumes without another allocation", async () => {
  const api = checkoutApi(),
    account = routeAccount(),
    user = userEvent.setup();
  await account.change(8);
  await openCheckout(user, account.model);
  await user.click(screen.getByRole("button", { name: "Check out" }));
  await screen.findByRole("heading", { name: "Your checkout hold" });
  expect(api.creates).toHaveLength(1);
  expect(api.creates[0].body.clientEmail).toBeUndefined();
  await user.click(screen.getByRole("link", { name: "My bookings" }));
  await screen.findByRole("heading", { name: "My bookings" });
  expect(window.location.pathname).toBe("/bookings");
  await user.click(screen.getByRole("link", { name: "Resume checkout" }));
  await screen.findByRole("heading", { name: "Your checkout hold" });
  expect(api.creates).toHaveLength(1);
});

test("payment return can open a server-confirmed receipt while an existing draft is locked", async () => {
  const api = checkoutApi(),
    account = routeAccount(),
    user = userEvent.setup();
  await openCheckout(user, account.model);
  await user.type(
    screen.getByLabelText("Email address"),
    "hold@example.invalid",
  );
  await user.click(screen.getByRole("button", { name: "Check out" }));
  await screen.findByRole("heading", { name: "Your checkout hold" });
  const prior = globalThis.fetch,
    paymentId = "72b766db-cbc1-4bc4-94ae-304d3c497ecb";
  vi.stubGlobal("fetch", (path, options) =>
    String(path).includes("/api/payments/guest/" + paymentId)
      ? Promise.resolve(
          response({
            id: paymentId,
            bookingId: 71,
            state: "paid",
            amountCents: 1200,
            currency: "EUR",
            confirmation: "unavailable",
            tickets: [{ seatId: 2, label: "2", category: "adult" }],
            visit: {
              filmTitle: "Northern Lights",
              cityName: "Oulu",
              capacity: 100,
              startsAt: shows[0].screening_time,
            },
          }),
        )
      : prior(path, options),
  );
  await act(async () => {
    window.history.pushState({}, "", "/?payment=" + paymentId);
    window.dispatchEvent(new PopStateEvent("popstate"));
  });
  await screen.findByRole("heading", {
    name: "Payment confirmed",
    exact: true,
  });
  expect(window.location.search).toContain(paymentId);
  expect(api.creates).toHaveLength(1);
  expect(screen.queryByRole("button", { name: "Check again" })).toBeNull();
});
