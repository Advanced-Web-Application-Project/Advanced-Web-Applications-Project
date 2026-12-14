import { afterEach, expect, test, vi } from "vitest";
import { act, cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { Activity } from "react";
import { MemoryRouter } from "react-router";
import { SessionContext } from "../src/features/session/SessionContext.js";
import ShowcasePage from "../src/pages/ShowcasePage.jsx";
import { identity, deferred } from "./fixtures/sessionData.js";
const films = Array.from({ length: 6 }, (_, i) => ({
  id: i + 1,
  title: `Film ${i + 1}`,
  artworkUrl: null,
}));
function setup({ role = "administrator", save, initial } = {}) {
  const snapshot = { status: "authenticated", session: identity(role) };
  let current = initial ?? { version: 1, filmIds: [], films };
  const request = vi.fn(async (_path, options = {}) => {
    if (options.method === "PUT") {
      if (save) return save(options);
      current = {
        ...current,
        version: current.version + 1,
        filmIds: options.body.filmIds,
      };
      return { version: current.version, filmIds: current.filmIds };
    }
    return current;
  });
  const model = {
    getSnapshot: () => snapshot,
    subscribe: () => () => {},
    request,
  };
  const tree = (visible) => (
    <MemoryRouter>
      <SessionContext.Provider value={model}>
        <Activity mode={visible ? "visible" : "hidden"}>
          <ShowcasePage />
        </Activity>
      </SessionContext.Provider>
    </MemoryRouter>
  );
  const view = render(tree(true));
  return {
    request,
    hide: () => view.rerender(tree(false)),
    show: () => view.rerender(tree(true)),
    user: userEvent.setup(),
  };
}
afterEach(cleanup);
test("an archived selected film can be removed and replaced without trailer maintenance", async () => {
  const { user } = setup({
    initial: { version: 3, filmIds: [1, 2, 3, 4, 5], films: films.slice(1) },
  });
  await user.click(
    await screen.findByRole("button", { name: "Remove unavailable film" }),
  );
  await user.click(screen.getByRole("checkbox", { name: "Film 6" }));
  expect(screen.getByRole("button", { name: "Save five films" }).disabled).toBe(
    false,
  );
  expect(screen.getByText("5 of 5 selected")).toBeTruthy();
});
test("staff select exactly five movies; no trailer URL/source controls or accidental sixth choice", async () => {
  const { user, request } = setup();
  const save = await screen.findByRole("button", { name: "Save five films" });
  expect(save.disabled).toBe(true);
  for (let i = 1; i <= 5; i++)
    await user.click(
      screen.getByRole("checkbox", { name: `Film ${i}`, exact: true }),
    );
  expect(screen.getByRole("checkbox", { name: "Film 6" }).disabled).toBe(true);
  expect(screen.queryByLabelText(/trailer.*url|source/i)).toBeNull();
  await user.click(save);
  await screen.findByText("Showcase saved. Trailers are found automatically.");
  expect(
    request.mock.calls.filter(([, o]) => o?.method === "PUT"),
  ).toHaveLength(1);
  expect(
    request.mock.calls.find(([, o]) => o?.method === "PUT")[1].body,
  ).toEqual({ filmIds: [1, 2, 3, 4, 5], expectedVersion: 1 });
});
test("unknown save blocks replay until an explicit review; search retains selected movies", async () => {
  const { user, request } = setup({
    save: () => Promise.reject(Error("lost reply")),
  });
  await screen.findByRole("checkbox", { name: "Film 1" });
  for (let i = 1; i <= 5; i++)
    await user.click(
      screen.getByRole("checkbox", { name: `Film ${i}`, exact: true }),
    );
  await user.type(
    screen.getByRole("searchbox", { name: "Find a film" }),
    "Film 6",
  );
  expect(screen.getByText("5 of 5 selected")).toBeTruthy();
  await user.click(screen.getByRole("button", { name: "Save five films" }));
  await screen.findByRole("alert");
  expect(screen.getByRole("button", { name: "Save five films" }).disabled).toBe(
    true,
  );
  await user.click(
    screen.getByRole("button", { name: "Review current selection" }),
  );
  await screen.findByText("0 of 5 selected");
  expect(
    request.mock.calls.filter(([, o]) => o?.method === "PUT"),
  ).toHaveLength(1);
});
test("same-session suspension preserves selection and cannot duplicate an in-flight save", async () => {
  const pending = deferred(),
    { user, hide, show, request } = setup({ save: () => pending.promise });
  await screen.findByRole("checkbox", { name: "Film 1" });
  for (let i = 1; i <= 5; i++)
    await user.click(
      screen.getByRole("checkbox", { name: `Film ${i}`, exact: true }),
    );
  hide();
  show();
  await screen.findByText("5 of 5 selected");
  await user.click(screen.getByRole("button", { name: "Save five films" }));
  expect(
    request.mock.calls.filter(([, o]) => o?.method === "PUT"),
  ).toHaveLength(1);
  await act(async () =>
    pending.resolve({ version: 2, filmIds: [1, 2, 3, 4, 5] }),
  );
  await screen.findByText("Showcase saved. Trailers are found automatically.");
});
test("cashier cannot read or edit showcase configuration", () => {
  const { request } = setup({ role: "cashier" });
  expect(screen.getByRole("heading", { name: "Access denied" })).toBeTruthy();
  expect(request).not.toHaveBeenCalled();
});

test("selected poster cards leave available films and removal keeps focus in the selected section", async () => {
  const { user } = setup();
  const choice = await screen.findByRole("checkbox", {
    name: "Film 1",
    exact: true,
  });
  await user.click(choice);
  expect(
    screen.queryByRole("checkbox", { name: "Film 1", exact: true }),
  ).toBeNull();
  const selected = screen.getByRole("region", {
    name: "Selected homepage films",
  });
  expect(within(selected).getByText("Film 1", { exact: true })).toBeTruthy();
  const remove = within(selected).getByRole("button", {
    name: "Remove Film 1",
  });
  expect(document.activeElement).toBe(remove);
  expect(
    within(selected).getByRole("img", { name: "Film 1 poster" }),
  ).toBeTruthy();
  expect(
    selected.contains(screen.getByRole("button", { name: "Save five films" })),
  ).toBe(true);
  await user.keyboard("{Enter}");
  const restored = screen.getByRole("checkbox", {
    name: "Film 1",
    exact: true,
  });
  expect(restored).toBeTruthy();
  expect(document.activeElement).toBe(within(selected).getByRole("status"));
  expect(within(selected).queryByText("Film 1", { exact: true })).toBeNull();
});

test("removing a poster keeps the next selected remove button focused without visiting available films", async () => {
  const { user } = setup({
    initial: { version: 1, filmIds: [1, 2, 3, 4, 5], films },
  });
  const remove = await screen.findByRole("button", { name: "Remove Film 3" });
  await user.click(remove);
  expect(document.activeElement).toBe(
    screen.getByRole("button", { name: "Remove Film 4" }),
  );
  expect(
    screen.getByRole("checkbox", { name: "Film 3", exact: true }),
  ).toBeTruthy();
  expect(screen.getByRole("button", { name: "Save five films" }).disabled).toBe(
    true,
  );
});
