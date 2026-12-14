import { afterEach, expect, test, vi } from "vitest";
import {
  render,
  screen,
  cleanup,
  fireEvent,
  waitFor,
  act,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Routes, Route, useLocation } from "react-router";
import { SessionContext } from "../src/features/session/SessionContext.js";
import FilmImportsPage from "../src/pages/FilmImportsPage.jsx";
import { safeReturnPath } from "../src/routes/returnPath.js";
import {
  normalizeImportReview,
  reviewPath,
  readReviewLocation,
} from "../src/features/filmImports/services/importReview.js";
import { identity, deferred } from "./fixtures/sessionData.js";
const id = "12345678-1234-1234-1234-123456789abc";
const stamp = "2026-12-14T10:00:00Z";
const run = (overrides = {}) => ({
  id,
  window: { from: "2026-11-15", through: "2027-01-13" },
  status: "failed",
  phase: "enumerating",
  active: false,
  total: 2,
  counts: { pending: 2, included: 0, excluded: 0 },
  days: { total: 60, complete: 59, failed: 1 },
  createdAt: stamp,
  updatedAt: stamp,
  ...overrides,
});
const item = (n, status = "pending") => ({
  tmdbId: String(n),
  title: `Review film ${n}`,
  status,
  reason: null,
  filmId: null,
  currentTitle: null,
  artworkUrl: null,
  archived: false,
});
const detail = (overrides = {}) => ({
  kind: "discovery",
  run: run(),
  days: [
    {
      date: "2026-12-22",
      status: "failed",
      errorCode: "INCOMPLETE_PROVIDER_TRAVERSAL",
    },
  ],
  items: [item(1), item(2)],
  nextCursor: null,
  filter: null,
  asOf: stamp,
  ...overrides,
});
function Where() {
  const location = useLocation();
  return (
    <output aria-label="Current route">
      {location.pathname + location.search}
    </output>
  );
}
function install({
  path = "/films/imports",
  role = "administrator",
  override = () => undefined,
} = {}) {
  const snapshot = { status: "authenticated", session: identity(role) };
  const request = vi.fn(async (url, options) => {
    if (url.startsWith("/staff/film-discovery"))
      return {
        available: false,
        busy: false,
        canResume: false,
        window: { from: "2026-11-15", through: "2027-01-13" },
        maxSeconds: 120,
        maxRequests: 600,
      };
    const custom = override(url, options);
    if (custom !== undefined) return custom;
    if (url.includes("/discovery/")) return detail();
    return { kind: "discovery", runs: [run()], nextCursor: null, asOf: stamp };
  });
  const model = {
    getSnapshot: () => snapshot,
    subscribe: () => () => {},
    request,
  };
  render(
    <SessionContext.Provider value={model}>
      <MemoryRouter initialEntries={[path]}>
        <Where />
        <Routes>
          <Route path="/films/imports" element={<FilmImportsPage />} />
          <Route
            path="/films/imports/:kind/:runId"
            element={<FilmImportsPage />}
          />
          <Route path="/films" element={<h1>Films destination</h1>} />
          <Route path="/screenings" element={<h1>Scheduling destination</h1>} />
        </Routes>
      </MemoryRouter>
    </SessionContext.Provider>,
  );
  return { request, user: userEvent.setup() };
}
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});
test("review return routes preserve catalogue/scheduling context with strict query allowlists", () => {
  const returnTo = "/screenings/new?screenId=1",
    context = {
      q: "Dune",
      view: "archive",
      returnTo,
      kind: "import",
      cursor: "YXNk",
    };
  const path = reviewPath(`/films/imports/import/${id}`, context, {
    status: "needs-review",
    after: "2",
  });
  expect(safeReturnPath(path)).toBe(path);
  expect(
    readReviewLocation(
      `/films/imports/import/${id}`,
      path.slice(path.indexOf("?")),
    ),
  ).toMatchObject({
    q: "Dune",
    view: "archive",
    returnTo,
    status: "needs-review",
    after: "2",
  });
  for (const path of [
    "/films/imports?kind=import&kind=discovery",
    "/films/imports?token=secret",
    `/films/imports/discovery/${id}?status=failed`,
    `/films/imports/import/${id}?after=0`,
    `/films/imports/import/${id}?returnTo=https://bad.invalid`,
    `/films/imports/import/${id}?returnTo=/films/imports`,
    "/films/imports?kind=bad",
    "/films/imports/discovery/not-an-id",
  ])
    expect(safeReturnPath(path)).toBe("/screenings");
});
test("cashier and invalid routes never request import data", () => {
  const { request } = install({ role: "cashier" });
  expect(screen.getByRole("heading", { name: "Access denied" })).toBeTruthy();
  expect(request).not.toHaveBeenCalled();
  cleanup();
  const invalid = install({ path: "/films/imports?secret=x" });
  expect(
    screen.getByRole("heading", { name: "Import page not found" }),
  ).toBeTruthy();
  expect(invalid.request).not.toHaveBeenCalled();
});
test("history has review navigation without routine refresh/start controls", async () => {
  const { user } = install();
  await screen.findByText("Dates scanned");
  expect(
    screen.queryByRole("button", { name: /refresh|start|import/i }),
  ).toBeNull();
  await user.click(screen.getByRole("link", { name: /Review scan/ }));
  await screen.findByText("Review film 1");
  expect(screen.getByLabelText("Current route").textContent).toContain(id);
  expect(document.activeElement?.tagName).not.toMatch(/^H[12]$/);
});
test("incomplete scan explains failed dates and unverified candidates without an import action", async () => {
  install({ path: `/films/imports/discovery/${id}` });
  await screen.findByText("Review film 1");
  expect(screen.getByText("59 / 60")).toBeTruthy();
  expect(
    screen.getByText(
      "This scan is incomplete. Its results cannot be imported.",
    ),
  ).toBeTruthy();
  expect(screen.getByText(/provider returned incomplete results/)).toBeTruthy();
  expect(
    screen.queryByRole("button", { name: /import|resume|refresh/i }),
  ).toBeNull();
});
test.each([
  ["stale", "This scan has expired."],
  ["interrupted", "This run is no longer active."],
  ["unavailable", "This record belongs to a different catalogue snapshot"],
  ["complete", "All saved dates and films were checked."],
])("%s status is explicit", async (status, message) => {
  install({
    path: `/films/imports/discovery/${id}`,
    override: () =>
      detail({
        run: run({
          status,
          phase: status === "complete" ? "complete" : "enumerating",
        }),
      }),
  });
  await screen.findByText((text) => text.startsWith(message));
});
test("empty history and schema unavailability are honest and errors can retry", async () => {
  let first = true;
  install({
    override: () =>
      first
        ? ((first = false),
          Promise.reject({ code: "IMPORT_REVIEW_UNAVAILABLE" }))
        : { kind: "discovery", runs: [], nextCursor: null, asOf: stamp },
  });
  await screen.findByText("Film import history isn’t available yet.");
  fireEvent.click(screen.getByRole("button", { name: "Try again" }));
  await screen.findByText("No saved release scans yet.");
});
test("history and result pages use bounded cursors and preserve context", async () => {
  const { user, request } = install({
    path: "/films/imports?q=Dune&returnTo=%2Fscreenings",
    override: (url) =>
      url.includes("/discovery/")
        ? detail({ nextCursor: "20" })
        : {
            kind: "discovery",
            runs: [run()],
            nextCursor: "Y3Vyc29y",
            asOf: stamp,
          },
  });
  await user.click(await screen.findByRole("link", { name: "Older runs" }));
  await waitFor(() =>
    expect(request).toHaveBeenCalledWith(
      "/staff/film-imports?kind=discovery&after=Y3Vyc29y",
      expect.anything(),
    ),
  );
  await user.click(screen.getByRole("link", { name: /Review scan/ }));
  await user.click(await screen.findByRole("link", { name: "Next results" }));
  await waitFor(() =>
    expect(request).toHaveBeenCalledWith(
      `/staff/film-imports/discovery/${id}?after=20`,
      expect.anything(),
    ),
  );
  await user.selectOptions(screen.getByLabelText("Show results"), "included");
  await waitFor(() =>
    expect(request).toHaveBeenCalledWith(
      `/staff/film-imports/discovery/${id}?status=included`,
      expect.anything(),
    ),
  );
  expect(
    screen.getByRole("link", { name: "Back to Films" }).getAttribute("href"),
  ).toContain("q=Dune");
  expect(
    screen
      .getByRole("link", { name: "Return to scheduling" })
      .getAttribute("href"),
  ).toBe("/screenings");
});
test("import outcomes explain manual review and distinguish current catalogue records", async () => {
  const imported = {
    ...run({
      status: "complete",
      phase: null,
      days: null,
      total: 2,
      counts: {
        pending: 0,
        failed: 0,
        inserted: 1,
        updated: 0,
        skipped: 0,
        "needs-review": 1,
      },
    }),
  };
  install({
    path: `/films/imports/import/${id}`,
    override: () =>
      detail({
        kind: "import",
        run: imported,
        days: [],
        items: [
          item(1, "needs-review"),
          {
            ...item(2, "inserted"),
            filmId: 7,
            currentTitle: "Staff title",
            archived: true,
          },
        ],
      }),
  });
  await screen.findByText(/possible match needs review/);
  expect(screen.getByText("Current title: Staff title")).toBeTruthy();
  expect(screen.getByText("Archived in the catalogue")).toBeTruthy();
  expect(
    screen
      .getByRole("link", { name: /View existing film/ })
      .getAttribute("href"),
  ).toBe("/films/7/edit");
});
test("quiet active polling keeps loaded results and focus on a failed reread", async () => {
  let tick;
  vi.spyOn(globalThis, "setInterval").mockImplementation((callback, ms) => {
    if (ms === 30000) tick = callback;
    return 1;
  });
  vi.spyOn(globalThis, "clearInterval").mockImplementation(() => {});
  const pending = deferred();
  let count = 0;
  const { request } = install({
    path: `/films/imports/discovery/${id}`,
    override: () =>
      ++count === 1
        ? detail({ run: run({ status: "running", active: true }) })
        : pending.promise,
  });
  await screen.findByText("Review film 1");
  const select = screen.getByLabelText("Show results");
  select.focus();
  await waitFor(() => expect(tick).toBeTypeOf("function"));
  await act(async () => tick());
  expect(screen.getByText("Review film 1")).toBeTruthy();
  expect(document.activeElement).toBe(select);
  await act(async () => pending.reject(Error("Controlled failure")));
  await screen.findByText("Showing the last loaded results.");
  expect(screen.getByText("Review film 1")).toBeTruthy();
  expect(document.activeElement).toBe(select);
  expect(
    request.mock.calls.filter(
      ([url]) => !url.startsWith("/staff/film-discovery"),
    ),
  ).toHaveLength(2);
});
test("malformed and wrong-record responses do not render protected results", async () => {
  expect(() =>
    normalizeImportReview(detail({ run: run({ total: 999 }) })),
  ).toThrow();
  install({
    path: `/films/imports/discovery/${id}`,
    override: () =>
      detail({ run: run({ id: "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa" }) }),
  });
  await screen.findByText(
    "Couldn’t load film import history. Please try again.",
  );
  expect(screen.queryByText("Review film 1")).toBeNull();
});

test("forbidden reread clears previously loaded review results immediately", async () => {
  let tick;
  vi.spyOn(globalThis, "setInterval").mockImplementation((callback, ms) => {
    if (ms === 30000) tick = callback;
    return 1;
  });
  vi.spyOn(globalThis, "clearInterval").mockImplementation(() => {});
  let first = true;
  install({
    path: `/films/imports/discovery/${id}`,
    override: () =>
      first
        ? ((first = false),
          detail({ run: run({ status: "running", active: true }) }))
        : Promise.reject({ status: 403 }),
  });
  await screen.findByText("Review film 1");
  await waitFor(() => expect(tick).toBeTypeOf("function"));
  await act(async () => tick());
  await screen.findByText("You no longer have permission to review imports.");
  expect(screen.queryByText("Review film 1")).toBeNull();
});
