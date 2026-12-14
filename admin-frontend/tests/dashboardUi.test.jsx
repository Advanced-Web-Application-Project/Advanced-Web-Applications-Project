import { afterEach, expect, test, vi } from "vitest";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router";
import App from "../src/App.jsx";
import { createSessionModel } from "../src/features/session/services/sessionModel.js";
import { identity, response, deferred } from "./fixtures/sessionData.js";

const models = [];
afterEach(() => {
  cleanup();
  models.splice(0).forEach((model) => model.stop());
  vi.useRealTimers();
});
const row = (id, time, complete = true) => ({
  id,
  film_id: id,
  film_title: `Programme film ${id}`,
  screen_id: id === 3 ? 1 : id,
  city_id: 7,
  city_name: "Oulu",
  screening_time: `2030-01-15T${time}:00Z`,
  availability: {
    inventory_complete: complete,
    seated: { total: 100, available: complete ? 99 : null },
    wheelchair: { total: 10, available: complete ? 10 : null },
  },
});
const snapshot = (
  rows = [row(1, "08:00"), row(2, "16:00"), row(3, "18:00")],
) => ({
  as_of: "2030-01-15T10:00:00Z",
  truncated: false,
  cities: [{ id: 7, name: "Oulu" }],
  screens: [],
  screenings: rows,
  revenue: { currency: "EUR", total_cents: 1801, complete: true },
  filters: {
    dateFrom: "2030-01-15",
    dateTo: "2030-01-15",
    cityId: null,
    screenId: null,
  },
});
function install({
  role = "administrator",
  read = () => response(snapshot()),
  anonymous = false,
  path = "/dashboard",
} = {}) {
  Object.defineProperty(document, "visibilityState", {
    configurable: true,
    value: "visible",
  });
  const calls = [];
  const model = createSessionModel({
    fetchImpl: async (url, options = {}) => {
      calls.push({ url, method: options.method ?? "GET" });
      if (url.endsWith("/staff/session"))
        return anonymous ? response(null, 401) : response(identity(role));
      if (url === "/api/cities") return response([{ id: 7, name: "Oulu" }]);
      if (url === "/api/staff/screenings") return read();
      return response(null, 404);
    },
  });
  models.push(model);
  render(
    <MemoryRouter initialEntries={[path]}>
      <App model={model} />
    </MemoryRouter>,
  );
  return { model, calls };
}
test("administrator dashboard uses today's server snapshot and scoped quick actions", async () => {
  const api = install();
  await screen.findByRole("heading", { name: "Today’s programme" });
  expect(
    screen.getByText("Screenings today").nextElementSibling.textContent,
  ).toBe("3");
  expect(
    screen.getByText("Still to start").nextElementSibling.textContent,
  ).toBe("2");
  expect(
    screen.getByText("Ticket revenue").nextElementSibling.textContent,
  ).toBe("€18.01");
  expect(screen.queryByText("Screens with screenings")).toBeNull();
  expect(screen.queryByRole("heading", { name: "Programme film 1" })).toBe(
    null,
  );
  expect(
    screen
      .getByRole("link", { name: "Seats for Programme film 2, screen 2" })
      .getAttribute("href"),
  ).toContain("dateFrom=2030-01-15");
  expect(screen.getByRole("link", { name: "Manage films" })).toBeTruthy();
  expect(api.calls.filter((c) => c.method !== "GET")).toEqual([]);
});
test("cashier dashboard exposes its server-scoped programme without administrator actions", async () => {
  const data = snapshot();
  data.filters.cityId = 7;
  install({ role: "cashier", read: () => response(data) });
  await screen.findByRole("heading", { name: "Today’s programme" });
  expect(screen.queryByRole("link", { name: "Manage films" })).toBe(null);
  expect(screen.queryByRole("link", { name: "New screening" })).toBe(null);
  expect(
    screen
      .getByRole("link", { name: "View today’s screenings" })
      .getAttribute("href"),
  ).toContain("cityId=7");
});
test("partial and incomplete inventory snapshots never imply complete or sellable counts", async () => {
  install({
    read: () =>
      response({ ...snapshot([row(2, "16:00", false)]), truncated: true }),
  });
  await screen.findByText(/Partial overview/);
  expect(screen.queryByText("Screenings today")).toBe(null);
  expect(
    screen.getByText("Screenings listed").nextElementSibling.textContent,
  ).toBe("1");
  expect(screen.getByText(/Inventory incomplete/)).toBeTruthy();
  expect(screen.queryByText(/99\/100/)).toBe(null);
});
test("revenue remains a full-scope EUR total when the screening list is truncated", async () => {
  install({
    read: () =>
      response({
        ...snapshot([]),
        truncated: true,
        revenue: { currency: "EUR", total_cents: 987654, complete: true },
      }),
  });
  expect(
    (await screen.findByText("Ticket revenue")).nextElementSibling.textContent,
  ).toBe("€9,876.54");
  expect(screen.getByText(/ticket revenue covers all screenings/)).toBeTruthy();
});
test.each([undefined, { currency: "EUR", total_cents: null, complete: false }])(
  "missing or incomplete revenue is unavailable, never a false zero",
  async (revenue) => {
    install({ read: () => response({ ...snapshot(), revenue }) });
    expect(
      (await screen.findByText("Ticket revenue")).nextElementSibling
        .textContent,
    ).toBe("Unavailable");
  },
);
test("a verified empty total displays zero euros", async () => {
  install({
    read: () =>
      response({
        ...snapshot([]),
        revenue: { currency: "EUR", total_cents: 0, complete: true },
      }),
  });
  expect(
    (await screen.findByText("Ticket revenue")).nextElementSibling.textContent,
  ).toBe("€0.00");
});
test.each([-1, 1.5, Number.MAX_SAFE_INTEGER + 1, "1801"])(
  "malformed revenue %s fails as an error instead of inventing a total",
  async (total_cents) => {
    install({
      read: () =>
        response({
          ...snapshot(),
          revenue: { currency: "EUR", total_cents, complete: true },
        }),
    });
    await screen.findByRole("alert");
    expect(screen.queryByText("Ticket revenue")).toBeNull();
  },
);
test("empty, failed and explicit keyboard retry show truthful overview states", async () => {
  const user = userEvent.setup();
  let attempts = 0;
  install({
    read: () =>
      ++attempts === 1 ? response(null, 503) : response(snapshot([])),
  });
  await screen.findByRole("alert");
  expect(screen.queryByText("Screenings today")).toBe(null);
  screen.getByRole("button", { name: "Try again" }).focus();
  await user.keyboard("{Enter}");
  await screen.findByText(/No screenings are scheduled today/);
  expect(
    screen.getByText("Screenings today").nextElementSibling.textContent,
  ).toBe("0");
});
test("automatic updates keep the overview visible and navigation focus until the new snapshot arrives", async () => {
  vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] });
  const pending = deferred();
  let count = 0;
  install({
    read: () => (++count === 1 ? response(snapshot()) : pending.promise),
  });
  await screen.findByRole("heading", { name: "Today’s programme" });
  const control = screen.getByRole("link", { name: "Browse screenings" });
  control.focus();
  expect(screen.queryByRole("button", { name: /refresh/i })).toBeNull();
  await act(async () => vi.advanceTimersByTimeAsync(30000));
  expect(
    screen.getByText("Screenings today").nextElementSibling.textContent,
  ).toBe("3");
  expect(document.activeElement).toBe(control);
  await act(async () => pending.resolve(response(snapshot([]))));
  await screen.findByText(/No screenings are scheduled today/);
  expect(document.activeElement).toBe(control);
});
test("anonymous dashboard links require sign-in without protected reads", async () => {
  const api = install({ anonymous: true });
  await screen.findByRole("heading", { name: "Sign in to RIO" });
  expect(api.calls.some((c) => c.url === "/api/staff/screenings")).toBe(false);
});
test("authenticated root opens the new dashboard without breaking Screenings", async () => {
  install({ path: "/" });
  await screen.findByRole("heading", { name: "Today’s programme" });
  expect(
    screen
      .getByRole("link", { name: "Browse screenings" })
      .getAttribute("href"),
  ).toBe("/screenings");
});

test("malformed programme dates fail as a recoverable read rather than crashing the page", async () => {
  const data = snapshot();
  data.filters.dateFrom = data.filters.dateTo = "2030-13-99";
  install({ read: () => response(data) });
  await screen.findByRole("alert");
  expect(screen.queryByText("Screenings today")).toBe(null);
  expect(screen.getByRole("button", { name: "Try again" })).toBeTruthy();
});

test("upcoming dashboard posters use retained artwork and recover a missing image", async () => {
  const data = snapshot();
  data.screenings[1].film_artwork_url = `/api/media/posters/${"a".repeat(64)}.webp`;
  install({ read: () => response(data) });
  const poster = await screen.findByRole("img", {
    name: "Programme film 2 poster",
  });
  expect(poster.getAttribute("src")).toBe(data.screenings[1].film_artwork_url);
  expect(
    screen
      .getByRole("img", { name: "Programme film 3 poster" })
      .getAttribute("src"),
  ).toContain("poster-placeholder.svg");
  fireEvent.error(poster);
  expect(poster.getAttribute("src")).toContain("poster-placeholder.svg");
});
