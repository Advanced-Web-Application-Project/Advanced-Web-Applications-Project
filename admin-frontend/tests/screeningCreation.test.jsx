import {
  clearScreeningDraft,
  readScreeningDraft,
} from "../src/features/screenings/services/screeningDraft.js";
import { afterEach, expect, test, vi } from "vitest";
import {
  render,
  screen,
  cleanup,
  fireEvent,
  waitFor,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router";
import { SessionContext } from "../src/features/session/SessionContext.js";
import ScreeningForm from "../src/features/screenings/components/ScreeningForm.jsx";
import { identity, deferred } from "./fixtures/sessionData.js";
const cities = [
    { id: 7, name: "Oulu" },
    { id: 8, name: "Tampere" },
  ],
  screens = [
    { id: 11, city_id: 7, capacity: 100 },
    { id: 12, city_id: 8, capacity: 200 },
  ],
  films = [
    { id: 3, title: "Film", runtime_minutes: 60, version: 2 },
    { id: 4, title: "Missing", runtime_minutes: null, version: 1 },
  ];
const normal = "2030-01-15T18:00",
  fold = "2030-10-27T03:30",
  gap = "2030-03-31T03:30";

test("new screening starts in the chosen screen/day and returns to that programme after saving", async () => {
  const api = install({
    contextSearch:
      "?cityId=7&screenId=11&dateFrom=2030-01-15&dateTo=2030-01-15",
  });
  await api.user.click(screen.getByRole("button", { name: "New screening" }));
  expect(
    await screen.findByLabelText("Screen", { exact: true }),
  ).toHaveProperty("value", "11");
  expect(screen.getByLabelText("Screen", { exact: true })).toHaveProperty(
    "value",
    "11",
  );
  expect(screen.getByLabelText("Start in Helsinki")).toHaveProperty(
    "value",
    normal,
  );
  await api.user.selectOptions(
    screen.getByLabelText("Film", { exact: true }),
    "3",
  );
  await api.user.click(
    screen.getByRole("button", { name: "Create screening", exact: true }),
  );
  expect(
    (
      await screen.findByRole("link", { name: "Return to programme" })
    ).getAttribute("href"),
  ).toBe(
    "/screenings?cityId=7&screenId=11&dateFrom=2030-01-15&dateTo=2030-01-15",
  );
  expect(
    api.request.mock.calls.filter(([, options]) => options?.method === "POST"),
  ).toHaveLength(1);
});

test("invalid creation context cannot preselect a foreign city/screen pair", async () => {
  const api = install({
    contextSearch: "?cityId=8&screenId=11&dateFrom=2030-01-15",
  });
  await api.user.click(screen.getByRole("button", { name: "New screening" }));
  expect(
    await screen.findByLabelText("Screen", { exact: true }),
  ).toHaveProperty("value", "");
  expect(screen.getByLabelText("Start in Helsinki")).toHaveProperty(
    "value",
    "",
  );
});
const times = (localStart) => ({
  localStart,
  options:
    localStart === gap
      ? []
      : localStart === fold
        ? [
            {
              occurrence: "first",
              instant: "2030-10-27T00:30:00.000Z",
              label: "EEST (UTC+03:00)",
            },
            {
              occurrence: "second",
              instant: "2030-10-27T01:30:00.000Z",
              label: "EET (UTC+02:00)",
            },
          ]
        : [
            {
              occurrence: null,
              instant: "2030-01-15T16:00:00.000Z",
              label: "EET (UTC+02:00)",
            },
          ],
});
function saved(input) {
  const instant = times(input.localStart).options.find(
    (o) => o.occurrence === (input.occurrence ?? null),
  ).instant;
  return {
    id: 41,
    film_id: input.filmId,
    screen_id: input.screenId,
    city_id: input.cityId,
    film_title: "Film",
    screening_time: instant,
    occupied_until: new Date(Date.parse(instant) + 90 * 60000).toISOString(),
    runtime_minutes: 60,
    turnaround_minutes: 30,
    created_at: "2026-12-09T10:00:00Z",
    created_by_user_id: 1,
  };
}
function install({
  role = "administrator",
  override = () => undefined,
  editing = false,
  history = false,
  contextSearch = "",
} = {}) {
  const session = identity(role),
    snapshot = { status: "authenticated", session };
  const request = vi.fn(async (path, options = {}) => {
    const custom = override(path, options);
    if (custom !== undefined) return custom;
    if (path === "/staff/screenings/41/edit")
      return {
        id: 41,
        version: 3,
        city_id: 7,
        screen_id: 11,
        film_id: 3,
        local_start: normal,
        screening_time: times(normal).options[0].instant,
        occurrence: null,
        has_customer_history: history,
        has_active_allocations: false,
      };
    if (path === "/cities") return cities;
    if (path === "/screens") return screens;
    if (path === "/staff/films") return films;
    if (path.startsWith("/staff/screening-time-options?"))
      return times(new URLSearchParams(path.split("?")[1]).get("localStart"));
    if (path === "/staff/screenings/41")
      return {
        ...saved(options.body),
        version: options.body.expectedVersion + 1,
        updated_by_user_id: 1,
        updated_at: "2026-12-09T10:00:00Z",
      };
    if (path === "/staff/screenings") return saved(options.body);
    throw Error("Unexpected request");
  });
  const model = {
      subscribe: () => () => {},
      getSnapshot: () => snapshot,
      request,
    },
    onCreated = vi.fn();
  const view = () => (
    <SessionContext.Provider value={model}>
      <MemoryRouter>
        <ScreeningForm
          onSaved={onCreated}
          screeningId={editing ? 41 : null}
          contextSearch={contextSearch}
        />
      </MemoryRouter>
    </SessionContext.Provider>
  );
  let rendered = render(view());
  const remount = () => {
    rendered.unmount();
    rendered = render(view());
  };
  return { request, model, onCreated, user: userEvent.setup(), remount };
}
async function fill(user, localStart = normal) {
  await user.click(screen.getByRole("button", { name: "New screening" }));
  await screen.findByLabelText("Screen", { exact: true });
  await user.selectOptions(
    screen.getByLabelText("Screen", { exact: true }),
    "11",
  );
  await user.selectOptions(screen.getByLabelText("Film", { exact: true }), "3");
  fireEvent.change(screen.getByLabelText("Start in Helsinki"), {
    target: { value: localStart },
  });
  await waitFor(() =>
    expect(screen.queryByText("Checking Helsinki time…")).toBeNull(),
  );
}
afterEach(cleanup);
test("cashier has no scheduling action or option requests", () => {
  const { request } = install({ role: "cashier" });
  expect(screen.queryByRole("button")).toBeNull();
  expect(request).not.toHaveBeenCalled();
});
test("normal time has no extra selector; confirmed creation exposes the actual screening", async () => {
  const { request, onCreated, user } = install();
  expect(request).not.toHaveBeenCalled();
  await fill(user);
  expect(screen.queryByLabelText("Time zone")).toBeNull();
  expect(
    screen.getByRole("option", { name: "Missing · Missing runtime" }).disabled,
  ).toBe(true);
  await user.click(
    screen.getByRole("button", { name: "Create screening", exact: true }),
  );
  expect(
    (await screen.findByRole("link", { name: "View screening" })).getAttribute(
      "href",
    ),
  ).toBe("/screenings/41");
  expect(onCreated).toHaveBeenCalledWith(
    expect.objectContaining({ id: 41 }),
    "2030-01-15",
  );
  expect(
    request.mock.calls.filter(([p]) => p === "/staff/screenings")[0][1].body,
  ).toEqual({
    cityId: 7,
    screenId: 11,
    filmId: 3,
    filmVersion: 2,
    localStart: normal,
  });
});
test("repeated hour requires the compact EEST/EET choice and submits the selected occurrence", async () => {
  const { request, user } = install();
  await fill(user, fold);
  await screen.findByLabelText("Time zone");
  await user.click(
    screen.getByRole("button", { name: "Create screening", exact: true }),
  );
  expect((await screen.findByRole("alert")).textContent).toBe(
    "Choose EEST or EET.",
  );
  expect(
    request.mock.calls.filter(([p]) => p === "/staff/screenings"),
  ).toHaveLength(0);
  await user.selectOptions(screen.getByLabelText("Time zone"), "second");
  await user.click(
    screen.getByRole("button", { name: "Create screening", exact: true }),
  );
  await screen.findByRole("link", { name: "View screening" });
  expect(
    request.mock.calls.find(([p]) => p === "/staff/screenings")[1].body
      .occurrence,
  ).toBe("second");
  expect(screen.getByRole("status").textContent).toContain("EET");
});
test("nonexistent spring time is blocked without submitting or clearing input", async () => {
  const { request, user } = install();
  await fill(user, gap);
  expect((await screen.findByRole("alert")).textContent).toContain(
    "does not exist",
  );
  await user.click(
    screen.getByRole("button", { name: "Create screening", exact: true }),
  );
  expect(
    request.mock.calls.filter(([p]) => p === "/staff/screenings"),
  ).toHaveLength(0);
  expect(screen.getByLabelText("Start in Helsinki").value).toBe(gap);
});
test("overlap errors preserve input and another named screen can be selected", async () => {
  const { user } = install({
    override: (path) => {
      if (path === "/staff/screenings")
        return Promise.reject({ code: "SCREENING_OVERLAP" });
    },
  });
  await fill(user);
  await user.click(
    screen.getByRole("button", { name: "Create screening", exact: true }),
  );
  expect((await screen.findByRole("alert")).textContent).toContain(
    "30-minute turnaround",
  );
  expect(screen.getByLabelText("Start in Helsinki").value).toBe(normal);
  expect(screen.getByLabelText("Film", { exact: true }).value).toBe("3");
  await user.selectOptions(
    screen.getByLabelText("Screen", { exact: true }),
    "12",
  );
  expect(screen.getByLabelText("Screen", { exact: true }).value).toBe("12");
});
test("unconfirmed response never shows a fabricated success", async () => {
  const { user, onCreated } = install({
    override: (path) => (path === "/staff/screenings" ? {} : undefined),
  });
  await fill(user);
  await user.click(
    screen.getByRole("button", { name: "Create screening", exact: true }),
  );
  expect((await screen.findByRole("alert")).textContent).toContain(
    "couldn't confirm",
  );
  expect(onCreated).not.toHaveBeenCalled();
  expect(screen.queryByRole("link", { name: "View screening" })).toBeNull();
});
test("an old repeated-hour response cannot replace a newer ordinary time", async () => {
  const old = deferred();
  const { user, request } = install({
    override: (path) =>
      path.includes(encodeURIComponent(fold)) ? old.promise : undefined,
  });
  await user.click(screen.getByRole("button", { name: "New screening" }));
  await screen.findByLabelText("Screen", { exact: true });
  fireEvent.change(screen.getByLabelText("Start in Helsinki"), {
    target: { value: fold },
  });
  await waitFor(() =>
    expect(
      request.mock.calls.some(([p]) => p.includes(encodeURIComponent(fold))),
    ).toBe(true),
  );
  fireEvent.change(screen.getByLabelText("Start in Helsinki"), {
    target: { value: normal },
  });
  await waitFor(() =>
    expect(screen.queryByText("Checking Helsinki time…")).toBeNull(),
  );
  old.resolve(times(fold));
  await waitFor(() => expect(screen.queryByLabelText("Time zone")).toBeNull());
});

test("native datetime input events load the EEST/EET choices", async () => {
  const { user } = install();
  await user.click(screen.getByRole("button", { name: "New screening" }));
  await screen.findByLabelText("Start in Helsinki");
  fireEvent.input(screen.getByLabelText("Start in Helsinki"), {
    target: { value: fold },
  });
  expect(
    await screen.findByRole("option", { name: "EEST (UTC+03:00)" }),
  ).toBeTruthy();
});

test("same-account session recheck remount preserves the unsaved screening draft", async () => {
  const { user, remount } = install();
  await fill(user, fold);
  await user.selectOptions(await screen.findByLabelText("Time zone"), "first");
  remount();
  await screen.findByRole("option", { name: "Film · 60 min" });
  expect(screen.getByLabelText("Screen", { exact: true }).value).toBe("11");
  expect(screen.getByLabelText("Screen", { exact: true }).value).toBe("11");
  expect(screen.getByLabelText("Film", { exact: true }).value).toBe("3");
  expect(screen.getByLabelText("Start in Helsinki").value).toBe(fold);
  expect((await screen.findByLabelText("Time zone")).value).toBe("first");
});

async function openEdit(user) {
  await user.click(screen.getByRole("button", { name: "Edit screening" }));
  await screen.findByRole("option", { name: "Film · 60 min" });
  await waitFor(() =>
    expect(screen.queryByText("Checking Helsinki time…")).toBeNull(),
  );
}
test("editing preloads retained identities and sends explicit revision and autumn occurrence", async () => {
  const { user, request, onCreated } = install({ editing: true });
  await openEdit(user);
  expect(screen.getByLabelText("Screen", { exact: true }).value).toBe("11");
  fireEvent.change(screen.getByLabelText("Start in Helsinki"), {
    target: { value: fold },
  });
  await user.selectOptions(await screen.findByLabelText("Time zone"), "second");
  await user.click(screen.getByRole("button", { name: "Save changes" }));
  await screen.findByRole("link", { name: "View screening" });
  const [, options] = request.mock.calls.find(
    ([p]) => p === "/staff/screenings/41",
  );
  expect(options.method).toBe("PATCH");
  expect(options.body.expectedVersion).toBe(3);
  expect(options.body.occurrence).toBe("second");
  expect(onCreated).toHaveBeenCalledOnce();
});
test("customer history fixes city and screen while expired history allows film/time input", async () => {
  const { user } = install({ editing: true, history: true });
  await openEdit(user);
  expect(screen.getByLabelText("Screen", { exact: true }).disabled).toBe(true);
  expect(screen.getByLabelText("Screen", { exact: true }).disabled).toBe(true);
  expect(screen.getByLabelText("Film", { exact: true }).disabled).toBe(false);
  expect(screen.getByLabelText("Start in Helsinki").disabled).toBe(false);
});
test("stale edit keeps draft and expected revision until explicit reload", async () => {
  let version = 3;
  const { user, request, remount } = install({
    editing: true,
    override: (path) => {
      if (path === "/staff/screenings/41/edit")
        return {
          id: 41,
          version,
          city_id: 7,
          screen_id: 11,
          film_id: 3,
          local_start: normal,
          screening_time: times(normal).options[0].instant,
          occurrence: null,
          has_customer_history: false,
          has_active_allocations: false,
        };
      if (path === "/staff/screenings/41") {
        version = 4;
        return Promise.reject({ code: "STALE_SCREENING_EDIT" });
      }
    },
  });
  await openEdit(user);
  fireEvent.change(screen.getByLabelText("Start in Helsinki"), {
    target: { value: fold },
  });
  await user.selectOptions(await screen.findByLabelText("Time zone"), "first");
  await user.click(screen.getByRole("button", { name: "Save changes" }));
  expect((await screen.findByRole("alert")).textContent).toMatch(/changed/);
  remount();
  await screen.findByRole("option", { name: "Film · 60 min" });
  expect(screen.getByLabelText("Start in Helsinki").value).toBe(fold);
  await user.click(screen.getByRole("button", { name: "Save changes" }));
  await screen.findByRole("alert");
  expect(
    request.mock.calls.filter(([p]) => p === "/staff/screenings/41").at(-1)[1]
      .body.expectedVersion,
  ).toBe(3);
  await user.click(screen.getByRole("button", { name: "Reload screening" }));
  await screen.findByRole("option", { name: "Film · 60 min" });
  expect(screen.getByLabelText("Start in Helsinki").value).toBe(normal);
});
test("active-allocation save failure preserves values without presenting success", async () => {
  const { user, onCreated } = install({
    editing: true,
    override: (path) =>
      path === "/staff/screenings/41"
        ? Promise.reject({ code: "SCREENING_ACTIVE_ALLOCATIONS" })
        : undefined,
  });
  await openEdit(user);
  await user.click(screen.getByRole("button", { name: "Save changes" }));
  expect((await screen.findByRole("alert")).textContent).toMatch(
    /Active customer/,
  );
  expect(screen.getByLabelText("Start in Helsinki").value).toBe(normal);
  expect(onCreated).not.toHaveBeenCalled();
});

test("legacy second-precision starts require a deliberate time choice", async () => {
  const { user, request } = install({
    editing: true,
    override: (path) =>
      path === "/staff/screenings/41/edit"
        ? {
            id: 41,
            version: 3,
            city_id: 7,
            screen_id: 11,
            film_id: 3,
            local_start: normal,
            screening_time: "2030-01-15T16:00:45.000Z",
            occurrence: null,
            has_customer_history: false,
            has_active_allocations: false,
            requires_time_review: true,
          }
        : undefined,
  });
  await openEdit(user);
  expect(screen.getByLabelText("Start in Helsinki").value).toBe("");
  await user.click(screen.getByRole("button", { name: "Save changes" }));
  expect((await screen.findByRole("alert")).textContent).toMatch(
    /start date and time/,
  );
  expect(request.mock.calls.some(([p]) => p === "/staff/screenings/41")).toBe(
    false,
  );
});

test("unconfirmed saves stay blocked across navigation-style remount until explicit review", async () => {
  const { request, user, remount } = install({
    override: (path, options) => {
      if (options.method === "POST")
        return Promise.reject(
          Object.assign(new Error("network"), { status: 0, code: "NETWORK" }),
        );
    },
  });
  await fill(user);
  await user.click(screen.getByRole("button", { name: "Create screening" }));
  await screen.findByText(/The save result is unconfirmed/);
  remount();
  await screen.findByLabelText("Screen", { exact: true });
  expect(
    screen.getByRole("button", { name: "Create screening" }).disabled,
  ).toBe(true);
  expect(
    request.mock.calls.filter(([, o]) => o?.method === "POST"),
  ).toHaveLength(1);
  await user.click(
    screen.getByRole("button", { name: "I reviewed the schedule" }),
  );
  expect(
    screen.getByRole("button", { name: "Create screening" }).disabled,
  ).toBe(false);
});

test("a late save cannot resurrect an explicitly discarded scheduling draft", async () => {
  const pending = deferred();
  let body;
  const { user, model } = install({
    override: (path, options) => {
      if (options.method === "POST") {
        body = options.body;
        return pending.promise;
      }
    },
  });
  await fill(user);
  await user.click(screen.getByRole("button", { name: "Create screening" }));
  clearScreeningDraft(model);
  pending.resolve(saved(body));
  await waitFor(() =>
    expect(
      screen.getByRole("button", { name: "Create screening" }).disabled,
    ).toBe(false),
  );
  expect(readScreeningDraft(model, 1)).toBeNull();
  expect(screen.queryByRole("link", { name: "View screening" })).toBeNull();
});

test("opening a confirmed saved screening clears its completed draft", async () => {
  const { user, model } = install();
  await fill(user);
  await user.click(screen.getByRole("button", { name: "Create screening" }));
  const link = await screen.findByRole("link", { name: "View screening" });
  expect(readScreeningDraft(model, 1).outcome.result.id).toBe(41);
  await user.click(link);
  expect(readScreeningDraft(model, 1)).toBeNull();
});
