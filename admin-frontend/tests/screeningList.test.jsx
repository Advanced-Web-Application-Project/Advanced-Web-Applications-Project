import { afterEach, expect, test, vi } from "vitest";
import { render, screen, cleanup, act, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router";
import { SessionContext } from "../src/features/session/SessionContext.js";
import { createSessionModel } from "../src/features/session/services/sessionModel.js";
import StaffScreeningList from "../src/features/screenings/components/StaffScreeningList.jsx";
import { identity, response, deferred } from "./fixtures/sessionData.js";
const models = [];
const dayPath =
  "/screenings?cityId=7&screenId=11&dateFrom=2030-01-15&dateTo=2030-01-15";
const row = (id = 1, start = "2030-01-15T16:00:00Z", status = "scheduled") => ({
  id,
  film_id: 1,
  film_title: "Northern Lights",
  screen_id: 11,
  city_id: 7,
  film_artwork_url: "/api/media/posters/" + "a".repeat(64) + ".jpg",
  screening_time: start,
  runtime_minutes: 90,
  status,
  ends_at: new Date(Date.parse(start) + 90 * 60000).toISOString(),
  occupied_until: new Date(Date.parse(start) + 120 * 60000).toISOString(),
});
function listing(rows = [row()], role = "administrator") {
  return {
    as_of: "2030-01-15T10:00:00Z",
    screenings: rows,
    cities: [
      { id: 7, name: "Oulu" },
      ...(role === "administrator" ? [{ id: 8, name: "Tampere" }] : []),
    ],
    screens: [
      { id: 11, city_id: 7, capacity: 100, wheelchair_capacity: 10 },
      { id: 12, city_id: 7, capacity: 200, wheelchair_capacity: 10 },
      ...(role === "administrator"
        ? [
            { id: 21, city_id: 8, capacity: 100, wheelchair_capacity: 10 },
            { id: 22, city_id: 8, capacity: 200, wheelchair_capacity: 10 },
          ]
        : []),
    ],
  };
}
afterEach(() => {
  cleanup();
  models.splice(0).forEach((model) => model.stop());
  vi.useRealTimers();
});
async function install({
  rows,
  role = "administrator",
  path = "/screenings",
  read,
} = {}) {
  const calls = [];
  const model = createSessionModel({
    fetchImpl: async (url, options) => {
      if (url.endsWith("/staff/session")) return response(identity(role));
      calls.push({ url, options });
      return read ? read(url, options) : response(listing(rows, role));
    },
  });
  models.push(model);
  await model.check();
  render(
    <MemoryRouter initialEntries={[path]}>
      <SessionContext.Provider value={model}>
        <StaffScreeningList />
      </SessionContext.Provider>
    </MemoryRouter>,
  );
  return { calls, model };
}
test("administrator starts with four screens, programme/archive navigation and no filter form", async () => {
  await install();
  await screen.findByRole("heading", { name: "Choose a screen" });
  expect(
    within(
      screen.getByRole("list", { name: "Available screens" }),
    ).getAllByRole("link"),
  ).toHaveLength(4);
  for (const name of ["OULU 1", "OULU 2", "TAMPERE 1", "TAMPERE 2"])
    expect(screen.getByRole("heading", { name })).toBeTruthy();
  expect(
    screen
      .getByRole("link", { name: "Programme", exact: true })
      .getAttribute("aria-current"),
  ).toBe("page");
  expect(screen.queryByRole("button", { name: "Apply filters" })).toBeNull();
});
test("keyboard flow reaches every upcoming date and a chronological poster programme", async () => {
  const user = userEvent.setup();
  await install({
    rows: [
      row(2, "2030-01-15T20:00:00Z"),
      row(),
      row(3, "2030-03-01T16:00:00Z"),
    ],
  });
  const link = await screen.findByRole("link", {
    name: "Open OULU 1 programme",
  });
  link.focus();
  await user.keyboard("{Enter}");
  await screen.findByRole("list", { name: "Scheduled dates" });
  expect(
    screen.getByRole("link", { name: /Friday, 1 March 2030/ }),
  ).toBeTruthy();
  screen.getByRole("link", { name: /Tuesday, 15 January 2030/ }).focus();
  await user.keyboard("{Enter}");
  const programme = await screen.findByRole("list", { name: "Day programme" });
  expect(
    within(programme)
      .getAllByRole("listitem")
      .map((item) => item.querySelector("time").dateTime),
  ).toEqual([
    row().screening_time,
    row(2, "2030-01-15T20:00:00Z").screening_time,
  ]);
  expect(screen.getAllByRole("img")).toHaveLength(2);
  expect(
    screen.getAllByRole("link", { name: "Seats", exact: true }),
  ).toHaveLength(2);
});
test("past programmes live in Archive and remain reachable with their records", async () => {
  const user = userEvent.setup();
  await install({
    rows: [row(), row(2, "2030-01-10T18:00:00Z", "archived")],
    path: "/screenings?cityId=7&screenId=11",
  });
  await screen.findByRole("list", { name: "Scheduled dates" });
  expect(
    screen.queryByRole("link", { name: /Thursday, 10 January/ }),
  ).toBeNull();
  await user.click(screen.getByRole("link", { name: "Archive", exact: true }));
  await user.click(
    await screen.findByRole("link", { name: /Thursday, 10 January/ }),
  );
  await screen.findByText("Archived", { exact: true });
  expect(screen.queryByRole("link", { name: "Edit screening" })).toBeNull();
  expect(
    screen
      .getByRole("link", { name: "Bookings", exact: true })
      .getAttribute("href"),
  ).toContain("view=archive");
  expect(
    screen.queryByRole("link", { name: "Add screening", exact: true }),
  ).toBeNull();
});
test("cashier sees only its two screens and operational actions", async () => {
  await install({ role: "cashier", path: dayPath });
  await screen.findByRole("list", { name: "Day programme" });
  expect(screen.getByRole("link", { name: "Seats", exact: true })).toBeTruthy();
  expect(screen.queryByRole("link", { name: "Edit screening" })).toBeNull();
  expect(
    screen.queryByRole("link", { name: "Add screening", exact: true }),
  ).toBeNull();
});
test("missing runtime and artwork remain explicit without guessed archive or descriptions", async () => {
  await install({
    path: dayPath,
    rows: [
      {
        ...row(),
        status: "runtime_missing",
        ends_at: null,
        occupied_until: null,
        runtime_minutes: null,
        film_artwork_url: null,
        description: "Hidden synopsis",
      },
    ],
  });
  const image = await screen.findByRole("img");
  expect(image.getAttribute("src")).toContain("poster-placeholder.svg");
  expect(screen.getByText("Runtime needed")).toBeTruthy();
  expect(screen.queryByText("Hidden synopsis")).toBeNull();
});
test("day creation links preserve screen and date context even while reads are pending", async () => {
  await install({ path: dayPath, read: () => new Promise(() => {}) });
  expect(
    screen
      .getByRole("link", { name: "Add screening", exact: true })
      .getAttribute("href"),
  ).toBe(dayPath.replace("/screenings?", "/screenings/new?"));
});
test("unavailable/foreign scope shows an error without exposing any programme", async () => {
  await install({
    path: dayPath,
    role: "cashier",
    read: () => response(null, 403),
  });
  await screen.findByRole("alert");
  expect(screen.queryByRole("img")).toBeNull();
  expect(screen.getByText(/don’t have access/)).toBeTruthy();
});
test("an invalid date/view/duplicate parameter never requests programme data", async () => {
  const api = await install({
    path: "/screenings?screenId=11&dateFrom=2030-02-30",
  });
  await screen.findByRole("alert");
  expect(api.calls).toHaveLength(0);
});
test("error retry is keyboard accessible and never claims an empty programme", async () => {
  let count = 0;
  const user = userEvent.setup();
  await install({
    path: dayPath,
    read: () => (++count === 1 ? response(null, 503) : response(listing([]))),
  });
  await screen.findByRole("alert");
  expect(screen.queryByText("This date is ready to programme")).toBeNull();
  screen.getByRole("button", { name: "Try again" }).focus();
  await user.keyboard("{Enter}");
  await screen.findByText("This date is ready to programme");
});
test("automatic archive refresh moves a finished show without remounting navigation or writing", async () => {
  vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] });
  let count = 0;
  const user = userEvent.setup();
  const api = await install({
    path: dayPath,
    read: () =>
      response(
        listing([row(1, undefined, ++count === 1 ? "scheduled" : "archived")]),
      ),
  });
  await screen.findByRole("list", { name: "Day programme" });
  const nav = screen.getByRole("navigation", { name: "Programme or archive" });
  expect(screen.queryByRole("button", { name: /refresh/i })).toBeNull();
  await act(async () => vi.advanceTimersByTimeAsync(30000));
  await screen.findByText("This date is ready to programme");
  expect(screen.getByRole("navigation", { name: "Programme or archive" })).toBe(
    nav,
  );
  await user.click(screen.getByRole("link", { name: "Archive", exact: true }));
  await user.click(
    await screen.findByRole("link", { name: /Tuesday, 15 January 2030/ }),
  );
  await screen.findByText("Archived", { exact: true });
  expect(
    api.calls.every(
      (call) => !call.options.method || call.options.method === "GET",
    ),
  ).toBe(true);
});
test("late responses for a previous screen are aborted and cannot restore its rows", async () => {
  vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] });
  const user = userEvent.setup(),
    pending = deferred();
  let count = 0;
  const api = await install({
    path: dayPath,
    read: () => (++count === 1 ? response(listing()) : pending.promise),
  });
  await screen.findByText("Northern Lights");
  await act(async () => vi.advanceTimersByTimeAsync(30000));
  await user.click(
    screen.getByRole("link", { name: "All screens", exact: true }),
  );
  await act(async () => pending.resolve(response(listing([]))));
  await screen.findByRole("heading", { name: "Choose a screen" });
  expect(api.calls[1].options.signal.aborted).toBe(true);
  expect(screen.queryByText("Northern Lights")).toBeNull();
});
