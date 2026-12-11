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
import { MemoryRouter, Routes, Route } from "react-router";
import { SessionContext } from "../src/features/session/SessionContext.js";
import FilmsPage from "../src/pages/FilmsPage.jsx";
import FilmEditorPage from "../src/pages/FilmEditorPage.jsx";
import { getFilmDrafts } from "../src/features/films/services/filmDraft.js";
import { identity, deferred } from "./fixtures/sessionData.js";
const original = {
  id: 3,
  title: "Film",
  runtime_minutes: 90,
  version: 2,
  artwork_url: null,
};
function install({
  path = "/films/3/edit",
  override = () => undefined,
  role = "administrator",
} = {}) {
  const snapshot = { status: "authenticated", session: identity(role) };
  const request = vi.fn(async (url, options = {}) => {
    const custom = override(url, options);
    if (custom !== undefined) return custom;
    if (url === "/staff/films") return [original];
    if (url === "/staff/films/3") return original;
    throw Error("Unexpected request " + url);
  });
  const model = {
    getSnapshot: () => snapshot,
    subscribe: () => () => {},
    request,
  };
  render(
    <SessionContext.Provider value={model}>
      <MemoryRouter initialEntries={[path]}>
        <Routes>
          <Route path="/films" element={<FilmsPage />} />
          <Route path="/films/new" element={<FilmEditorPage />} />
          <Route path="/films/:filmId/edit" element={<FilmEditorPage />} />
          <Route
            path="/screenings/new"
            element={<h1>Scheduling destination</h1>}
          />
        </Routes>
      </MemoryRouter>
    </SessionContext.Provider>,
  );
  return { model, request, user: userEvent.setup() };
}
afterEach(cleanup);
test("Back and reopen retain unsaved text, original revision and selected poster without upload", async () => {
  const file = new File(["fixture"], "selected.png", { type: "image/png" });
  const { user, request } = install({
    path: "/films/3/edit?q=Film&returnTo=%2Fscreenings%2Fnew%3FcityId%3D7",
  });
  await user.clear(await screen.findByLabelText("Title"));
  await user.type(screen.getByLabelText("Title"), "Unsaved");
  fireEvent.change(screen.getByLabelText("Poster image"), {
    target: { files: [file] },
  });
  await user.click(screen.getByRole("link", { name: "Back to films" }));
  expect(await screen.findByLabelText("Search films")).toHaveProperty(
    "value",
    "Film",
  );
  expect(screen.queryByLabelText("Title")).toBeNull();
  await user.click(await screen.findByRole("link", { name: "Edit film" }));
  expect(await screen.findByLabelText("Title")).toHaveProperty(
    "value",
    "Unsaved",
  );
  expect(screen.getByText("Selected poster: selected.png")).toBeTruthy();
  expect(request.mock.calls.filter(([, o]) => o.method)).toHaveLength(0);
  expect(
    screen
      .getByRole("link", { name: "Return to scheduling" })
      .getAttribute("href"),
  ).toBe("/screenings/new?cityId=7");
});
test("creation navigates to the confirmed film; no poster or duplicate create is automatic", async () => {
  const { user, request } = install({
    path: "/films/new",
    override: (url, o) =>
      o.method === "POST" ? { ...original, version: 1 } : undefined,
  });
  await user.type(await screen.findByLabelText("Title"), "Film");
  await user.type(screen.getByLabelText("Runtime (minutes)"), "90");
  await user.click(
    screen.getByRole("button", { name: "Create film", exact: true }),
  );
  await screen.findByRole("heading", { name: "Edit film", exact: true });
  expect(await screen.findByLabelText("Poster image")).toBeTruthy();
  expect(request.mock.calls.filter(([, o]) => o.method)).toHaveLength(1);
});
test("an unconfirmed create stays blocked after Back/reopen and never matches records by title", async () => {
  const { user, request } = install({
    path: "/films/new",
    override: (url, o) =>
      o.method === "POST" ? { id: 3, title: "Film" } : undefined,
  });
  await user.type(await screen.findByLabelText("Title"), "Film");
  await user.type(screen.getByLabelText("Runtime (minutes)"), "90");
  await user.click(
    screen.getByRole("button", { name: "Create film", exact: true }),
  );
  await screen.findByText(/save could not be confirmed/);
  await user.click(screen.getByRole("link", { name: "Back to films" }));
  await user.click(await screen.findByRole("link", { name: "New film" }));
  expect(await screen.findByLabelText("Title")).toHaveProperty("value", "Film");
  expect(
    screen.getByRole("button", { name: "Create film", exact: true }).disabled,
  ).toBe(true);
  expect(
    request.mock.calls.filter(([, o]) => o.method === "POST"),
  ).toHaveLength(1);
});
test("explicit reload after a stale save keeps the poster while replacing metadata for review", async () => {
  let reads = 0;
  const { user, request } = install({
    override: (url, o) => {
      if (url === "/staff/films/3")
        return {
          ...original,
          version: ++reads === 1 ? 2 : 4,
          title: reads === 1 ? "Film" : "Current",
        };
      if (o.method === "PUT")
        return Promise.reject(
          Object.assign(new Error("stale"), {
            status: 409,
            code: "STALE_FILM_EDIT",
          }),
        );
    },
  });
  await screen.findByLabelText("Title");
  fireEvent.change(screen.getByLabelText("Poster image"), {
    target: { files: [new File(["f"], "kept.png", { type: "image/png" })] },
  });
  await user.clear(screen.getByLabelText("Title"));
  await user.type(screen.getByLabelText("Title"), "Mine");
  await user.click(screen.getByRole("button", { name: "Save changes" }));
  await screen.findByText(/changed while you were editing/);
  expect(
    request.mock.calls.find(([, o]) => o.method === "PUT")[1].body
      .expectedVersion,
  ).toBe(2);
  await user.click(screen.getByRole("button", { name: "Reload latest film" }));
  await waitFor(() =>
    expect(screen.getByLabelText("Title").value).toBe("Current"),
  );
  expect(screen.getByText("Selected poster: kept.png")).toBeTruthy();
});
test("late successful writes cannot recreate a discarded film draft", async () => {
  const pending = deferred();
  const { user, model } = install({
    override: (url, o) => (o.method === "PUT" ? pending.promise : undefined),
  });
  await screen.findByLabelText("Title");
  await user.click(screen.getByRole("button", { name: "Save changes" }));
  await user.click(screen.getByRole("link", { name: "Back to films" }));
  act(() => getFilmDrafts(model).remove(3));
  await act(async () => pending.resolve({ ...original, version: 3 }));
  expect(getFilmDrafts(model).get(3)).toBeUndefined();
});
test.each(["/films/new", "/films/3/edit"])(
  "cashiers cannot load film editor %s",
  async (path) => {
    const { request } = install({ path, role: "cashier" });
    await screen.findByRole("heading", { name: "Access denied" });
    expect(request).not.toHaveBeenCalled();
  },
);
test("invalid and missing film IDs do not expose another film or a creation form", async () => {
  const { request } = install({ path: "/films/2147483648/edit" });
  await screen.findByRole("heading", { name: "Invalid film address" });
  expect(request).not.toHaveBeenCalled();
});

test("a truncated successful response blocks duplicate creation across navigation", async () => {
  const { user, request } = install({
    path: "/films/new",
    override: (url, o) =>
      o.method === "POST"
        ? Promise.reject(
            Object.assign(new Error("Unexpected response"), {
              status: 201,
              code: "INVALID_RESPONSE",
            }),
          )
        : undefined,
  });
  await user.type(await screen.findByLabelText("Title"), "Film");
  await user.type(screen.getByLabelText("Runtime (minutes)"), "90");
  await user.click(
    screen.getByRole("button", { name: "Create film", exact: true }),
  );
  await screen.findByText(/Review the saved film before another save/);
  await user.click(screen.getByRole("link", { name: "Back to films" }));
  await user.click(await screen.findByRole("link", { name: "New film" }));
  expect(
    await screen.findByRole("button", { name: "Create film", exact: true }),
  ).toHaveProperty("disabled", true);
  expect(
    request.mock.calls.filter(([, o]) => o.method === "POST"),
  ).toHaveLength(1);
});
test("a missing edit record never offers creation while retrying its read", async () => {
  const pending = deferred();
  let count = 0;
  const { user } = install({
    override: (url) =>
      url === "/staff/films/3"
        ? ++count === 1
          ? Promise.reject(Object.assign(new Error("missing"), { status: 404 }))
          : pending.promise
        : undefined,
  });
  await screen.findByText("This film was not found.");
  await user.click(screen.getByRole("button", { name: "Retry" }));
  expect(
    screen.queryByRole("button", { name: "Create film", exact: true }),
  ).toBeNull();
  await act(async () =>
    pending.reject(Object.assign(new Error("missing"), { status: 404 })),
  );
  await screen.findByText("This film was not found.");
});
