import { afterEach, expect, test, vi } from "vitest";
import { act, cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { BrowserRouter } from "react-router";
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
function start(path = "/") {
  window.history.replaceState({}, "", path);
  const state = { status: "anonymous", session: null };
  const model = {
    getSnapshot: () => state,
    subscribe: () => () => {},
    check: vi.fn(),
    stop: vi.fn(),
  };
  return render(
    <CustomerSessionProvider model={model}>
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
    await user.click(screen.getByRole("button", { name: "Check selection" }));
    await screen.findByRole("region", { name: "Your selection summary" });
    const validation = fetch.mock.calls.find(
      ([path]) => path === "/api/seats/validate",
    );
    expect(JSON.parse(validation[1].body).screenId).toBe(screenId);
    await user.click(
      screen.getAllByRole("button", { name: "Change screening" }).at(-1),
    );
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
  ["reservationPayment", "Your reservation payment"],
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
