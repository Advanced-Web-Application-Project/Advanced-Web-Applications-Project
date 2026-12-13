import { afterEach, beforeEach, expect, test, vi } from "vitest";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router";
import { occupancyData } from "./fixtures/occupancyData.js";
import App from "../src/App.jsx";
import { createSessionModel } from "../src/features/session/services/sessionModel.js";
import { identity, response, deferred } from "./fixtures/sessionData.js";

let models = [];
beforeEach(() => {
  document.documentElement.scrollTop = 0;
  Object.defineProperty(document, "visibilityState", {
    configurable: true,
    value: "visible",
  });
});
afterEach(() => {
  cleanup();
  for (const model of models) model.stop();
  models = [];
  vi.restoreAllMocks();
  vi.useRealTimers();
});
function install({
  extraRead,
  initial = null,
  current,
  login,
  logout,
  path = "/screenings",
} = {}) {
  let session = initial;
  const calls = [];
  const fetch = vi.fn(async (url, options = {}) => {
    calls.push({ url, options });
    if (url === "/api/staff/session")
      return current
        ? current()
        : session
          ? response(session)
          : response(null, 401);
    if (url === "/api/staff/login") {
      const data = login
        ? await login(JSON.parse(options.body))
        : response(identity());
      if (data.ok) session = (await data.json()).data;
      return data;
    }
    if (url === "/api/staff/logout") {
      if (logout) return logout();
      session = null;
      return response({ signedOut: true });
    }
    if (extraRead) {
      const result = await extraRead(url, options);
      if (result) return result;
    }
    if (url.includes("/bookings"))
      return response({
        screening_id: 1,
        as_of: "2030-01-15T10:00:00Z",
        currency: "EUR",
        bookings: [],
        next_after: null,
      });
    if (
      url.startsWith("/api/staff/screenings") ||
      url.startsWith("/api/staff/screening-programme")
    )
      return response({
        as_of: new Date().toISOString(),
        screenings: [],
        cities: [],
        screens: [],
        filters: {
          dateFrom: "2026-11-24",
          dateTo: "2026-11-24",
          cityId: null,
          screenId: null,
        },
      });
    if (url === "/api/cities")
      return response([
        { id: 7, name: "Oulu" },
        { id: 8, name: "Tampere" },
      ]);
    throw Error("Unexpected fixture request");
  });
  const model = createSessionModel({ fetchImpl: fetch });
  models.push(model);
  render(
    <MemoryRouter initialEntries={[path]}>
      <App model={model} />
    </MemoryRouter>,
  );
  return {
    model,
    calls,
    fetch,
    setSession: (value) => {
      session = value;
    },
  };
}
const password = () => crypto.randomUUID() + crypto.randomUUID();

test("native poster chooser retains the edit and file only after the same session revalidates", async () => {
  const user = userEvent.setup(),
    pending = deferred();
  let rechecking = false,
    uploads = 0;
  const film = {
    id: 1,
    title: "Retained film",
    runtime_minutes: 90,
    description: "Fixture",
    artwork_url: null,
    version: 1,
  };
  const api = install({
    path: "/films/1/edit",
    current: () => (rechecking ? pending.promise : response(identity())),
    extraRead: (url, options) => {
      if (url === "/api/staff/films/1") return response(film);
      if (url === "/api/staff/films/1/poster") {
        uploads++;
        expect(options.body).toBe(file);
        return response({
          ...film,
          artwork_url: "/api/media/posters/" + "a".repeat(64) + ".jpg",
          version: 2,
        });
      }
    },
  });
  await screen.findByLabelText("Title");
  const title = screen.getByLabelText("Title"),
    input = screen.getByLabelText("Poster image");
  await user.clear(title);
  await user.type(title, "Unsaved draft");
  const file = new File(["fixture image"], "fixture.png", {
    type: "image/png",
  });
  await act(async () => window.dispatchEvent(new Event("blur")));
  expect(screen.queryByRole("navigation")).toBe(null);
  fireEvent.change(input, { target: { files: [file] } });
  await expect(
    api.model.request("/staff/films/1/poster", { method: "PUT", body: file }),
  ).rejects.toMatchObject({ code: "STAFF_AUTH_REQUIRED" });
  expect(uploads).toBe(0);
  rechecking = true;
  await act(async () => window.dispatchEvent(new Event("focus")));
  expect(screen.queryByRole("navigation")).toBe(null);
  await act(async () => pending.resolve(response(identity())));
  expect((await screen.findByLabelText("Title")).value).toBe("Unsaved draft");
  expect(screen.getByLabelText("Poster image")).toBe(input);
  expect(input.files[0]).toBe(file);
  await user.click(screen.getByRole("button", { name: "Upload poster" }));
  expect(uploads).toBe(1);
});

test.each(["expired", "failed", "changed session"])(
  "revalidation discards the film draft on %s",
  async (outcome) => {
    const user = userEvent.setup();
    const api = install({
      initial: identity(),
      path: "/films/new",
      extraRead: (url) => (url === "/api/staff/films" ? response([]) : null),
    });
    const title = await screen.findByLabelText("Title");
    await user.type(title, "Private unsaved draft");
    await act(async () => window.dispatchEvent(new Event("blur")));
    if (outcome === "expired") api.setSession(null);
    else if (outcome === "changed session")
      api.setSession({ ...identity(), csrfToken: "b".repeat(43) });
    else {
      api.fetch.mockImplementationOnce(async () => {
        throw Error("Session service unavailable");
      });
    }
    await act(async () => window.dispatchEvent(new Event("focus")));
    if (outcome === "changed session")
      expect((await screen.findByLabelText("Title")).value).toBe("");
    else {
      await screen.findByRole("heading", {
        name:
          outcome === "expired"
            ? "Sign in to RIO"
            : "Couldn’t check your session",
      });
      expect(screen.queryByLabelText("Title")).toBe(null);
    }
  },
);
async function signIn(user) {
  await screen.findByRole("heading", { name: "Sign in to RIO" });
  await user.type(
    screen.getByLabelText("Email address"),
    "staff@example.invalid",
  );
  await user.type(screen.getByLabelText("Password"), password());
  await user.click(
    screen.getByRole("button", { name: "Sign in", exact: true }),
  );
}

test("bootstrap shows no private content or data request before current-session resolves", async () => {
  const slow = deferred();
  const api = install({ current: () => slow.promise });
  expect(
    screen.getByRole("heading", { name: "Checking your session…" }),
  ).toBeTruthy();
  expect(screen.queryByRole("navigation")).toBe(null);
  expect(api.calls.length).toBe(1);
  await act(async () => slow.resolve(response(null, 401)));
  await screen.findByRole("heading", { name: "Sign in to RIO" });
  expect(api.calls.length).toBe(1);
});
test("form validates, announces submitting and clears the password before the response", async () => {
  const slow = deferred(),
    user = userEvent.setup();
  const api = install({ login: () => slow.promise });
  await screen.findByRole("heading", { name: "Sign in to RIO" });
  await user.click(
    screen.getByRole("button", { name: "Sign in", exact: true }),
  );
  expect(document.activeElement).toBe(screen.getByLabelText("Email address"));
  await user.type(
    screen.getByLabelText("Email address"),
    "staff@example.invalid",
  );
  await user.click(
    screen.getByRole("button", { name: "Sign in", exact: true }),
  );
  expect(document.activeElement).toBe(screen.getByLabelText("Password"));
  await user.type(screen.getByLabelText("Password"), password());
  await user.click(
    screen.getByRole("button", { name: "Sign in", exact: true }),
  );
  expect(screen.getByLabelText("Password").value.length).toBe(0);
  expect(screen.getByRole("button", { name: "Signing in…" }).disabled).toBe(
    true,
  );
  await act(async () => slow.resolve(response(null, 401)));
  expect((await screen.findByRole("alert")).textContent).toContain(
    "Email or password is incorrect",
  );
  expect(api.calls.filter((c) => c.url.endsWith("/login")).length).toBe(1);
});
test.each([
  ["administrator", null, "All cities"],
  ["cashier", 7, "Oulu"],
  ["cashier", 8, "Tampere"],
])(
  "server identity response controls %s scope %s",
  async (role, cityId, label) => {
    const user = userEvent.setup();
    install({ login: () => response(identity(role, 1, cityId)) });
    await signIn(user);
    await screen.findByRole("heading", { name: "Screenings" });
    await within(document.querySelector(".scope")).findByText(label);
    expect(
      screen.getByRole("navigation", { name: "Staff navigation" }).textContent,
    ).toContain("Screenings");
    // FIX: Films navigation link is shown for administrators only.
    expect(Boolean(screen.queryByRole("link", { name: "Films" }))).toBe(
      role === "administrator",
    );
    expect(Boolean(screen.queryByRole("link", { name: "Prices" }))).toBe(
      role === "administrator",
    );
    expect(
      screen.getByRole("region", { name: "Screening management" }),
    ).toBeTruthy();
    expect(localStorage.length).toBe(0);
    expect(sessionStorage.length).toBe(0);
  },
);
test("throttle response disables resubmission without retaining password", async () => {
  const user = userEvent.setup();
  install({
    login: () => ({
      ...response(null, 429),
      headers: new Headers({ "Retry-After": "900" }),
    }),
  });
  await signIn(user);
  await screen.findByText(
    "Too many sign-in attempts. Please wait before trying again.",
  );
  expect(
    screen.getByRole("button", { name: "Sign in", exact: true }).disabled,
  ).toBe(true);
  expect(screen.getByLabelText("Password").value.length).toBe(0);
});
test("unknown sign-in outcome is reconciled with GET rather than replaying credentials", async () => {
  const user = userEvent.setup();
  let checks = 0;
  const api = install({
    current: () =>
      ++checks === 1 ? response(null, 401) : response(identity()),
    login: () => {
      throw Error("reply lost after commit");
    },
  });
  await signIn(user);
  await user.click(
    await screen.findByRole("button", { name: "Check sign-in status" }),
  );
  await screen.findByRole("heading", { name: "Screenings" });
  expect(api.calls.filter((c) => c.url.endsWith("/login")).length).toBe(1);
});
test("logout clears private content before its response and supports explicit failure retry", async () => {
  const pending = deferred(),
    user = userEvent.setup();
  let calls = 0;
  install({
    initial: identity(),
    logout: () =>
      ++calls === 1 ? pending.promise : response({ signedOut: true }),
  });
  await screen.findByRole("heading", { name: "Screenings" });
  await user.click(screen.getByRole("button", { name: "Sign out" }));
  expect(screen.queryByRole("navigation")).toBe(null);
  await act(async () => pending.reject(Error("offline")));
  await user.click(
    await screen.findByRole("button", { name: "Retry sign-out" }),
  );
  await screen.findByRole("heading", { name: "Sign in to RIO" });
  expect(calls).toBe(2);
});
test("blur hides/clears staff data; focus rechecks and cannot reuse a different account scope", async () => {
  const api = install({ initial: identity("cashier", 1, 7) });
  await screen.findByText("Oulu");
  await act(async () => window.dispatchEvent(new Event("blur")));
  expect(document.documentElement.classList.contains("staff-suspended")).toBe(
    true,
  );
  expect(screen.queryByRole("navigation")).toBe(null);
  api.setSession(identity("cashier", 2, 8));
  await act(async () => window.dispatchEvent(new Event("focus")));
  await screen.findByText("Tampere");
  expect(screen.queryByText("Oulu")).toBe(null);
  expect(document.documentElement.classList.contains("staff-suspended")).toBe(
    false,
  );
});
test("revoked session and page-cache restore return to sign-in without stale staff content", async () => {
  const api = install({ initial: identity() });
  await screen.findByRole("heading", { name: "Screenings" });
  api.setSession(null);
  await act(async () => window.dispatchEvent(new Event("pagehide")));
  expect(screen.queryByRole("navigation")).toBe(null);
  await act(async () => window.dispatchEvent(new Event("pageshow")));
  await screen.findByRole("heading", { name: "Sign in to RIO" });
  expect(screen.queryByText("Administrator")).toBe(null);
});
test("403 access denial is distinct from expired sign-in and supports rechecking", async () => {
  let checks = 0;
  const user = userEvent.setup();
  install({
    current: () => (++checks === 1 ? response(null, 403) : response(null, 401)),
  });
  await screen.findByRole("heading", { name: "Staff access denied" });
  expect(screen.queryByLabelText("Password")).toBe(null);
  await user.click(screen.getByRole("button", { name: "Try again" }));
  await screen.findByRole("heading", { name: "Sign in to RIO" });
});
test("network bootstrap failure has retry and no private content", async () => {
  let count = 0;
  const user = userEvent.setup();
  install({
    current: () => {
      if (++count === 1) throw Error("offline");
      return response(identity());
    },
  });
  await user.click(await screen.findByRole("button", { name: "Try again" }));
  await screen.findByRole("heading", { name: "Screenings" });
});
test("unknown protected route is accessible only after bootstrap and has working return navigation", async () => {
  const user = userEvent.setup();
  install({ initial: identity(), path: "/missing" });
  await screen.findByRole("heading", { name: "Page not found" });
  await user.click(screen.getByRole("link", { name: "Back to Screenings" }));
  await screen.findByRole("heading", { name: "Screenings" });
});
test("external return URL is discarded after sign-in", async () => {
  const user = userEvent.setup();
  install({ path: "/sign-in?returnTo=https%3A%2F%2Fattacker.invalid" });
  await signIn(user);
  await screen.findByRole("heading", { name: "Screenings" });
  expect(screen.queryByRole("heading", { name: "Page not found" })).toBe(null);
});

test("periodic server expiry clears staff content and returns to sign-in", async () => {
  vi.useFakeTimers();
  let checks = 0;
  await act(async () => {
    install({
      current: () =>
        ++checks === 1 ? response(identity()) : response(null, 401),
    });
  });
  expect(screen.getByRole("heading", { name: "Screenings" })).toBeTruthy();
  await act(async () => {
    await vi.advanceTimersByTimeAsync(60000);
  });
  expect(screen.getByRole("heading", { name: "Sign in to RIO" })).toBeTruthy();
  expect(screen.queryByRole("navigation")).toBe(null);
  expect(screen.getByText("Your session ended. Sign in again.")).toBeTruthy();
});

test("cross-tab notifications contain no credentials and always reload the real server identity", async () => {
  const previous = window.BroadcastChannel,
    channels = [];
  class Channel {
    constructor() {
      channels.push(this);
      this.sent = [];
    }
    postMessage(value) {
      this.sent.push(value);
    }
    close() {}
  }
  Object.defineProperty(window, "BroadcastChannel", {
    configurable: true,
    writable: true,
    value: Channel,
  });
  try {
    const api = install({ initial: identity() });
    await screen.findByRole("heading", { name: "Screenings" });
    await within(document.querySelector(".scope")).findByText("All cities");
    api.setSession(identity("cashier", 2, 8));
    await act(async () =>
      channels[0].onmessage({
        data: { type: "session-changed", user: { role: "administrator" } },
      }),
    );
    await screen.findByText("Tampere");
    expect(screen.queryByText("Administrator")).toBe(null);
    const user = userEvent.setup();
    await user.click(screen.getByRole("button", { name: "Sign out" }));
    await screen.findByRole("heading", { name: "Sign in to RIO" });
    expect(channels[0].sent).toEqual([{ type: "session-changed" }]);
  } finally {
    Object.defineProperty(window, "BroadcastChannel", {
      configurable: true,
      writable: true,
      value: previous,
    });
  }
});

test("disabled staff service explains setup and can recheck without rendering private content", async () => {
  let checks = 0;
  const user = userEvent.setup();
  const api = install({
    current: () =>
      ++checks === 1
        ? response(null, 503, "STAFF_UNAVAILABLE")
        : response(null, 401),
  });
  await screen.findByRole("heading", { name: "Staff sign-in isn’t available" });
  expect(
    screen.getByText(
      "Staff access hasn’t been enabled yet. Contact the person who manages RIO.",
    ),
  ).toBeTruthy();
  expect(screen.queryByRole("navigation")).toBe(null);
  expect(api.calls.length).toBe(1);
  await user.click(screen.getByRole("button", { name: "Try again" }));
  await screen.findByRole("heading", { name: "Sign in to RIO" });
});

test.each([
  ["/prices", "Prices"],
  ["/screenings/1?dateFrom=2030-01-15&cityId=7", "Screening details"],
])("sign-in recovery keeps the delivered route %s", async (path, heading) => {
  const user = userEvent.setup();
  install({
    path,
    extraRead: async (url) => {
      if (url === "/api/staff/prices")
        return response([
          { id: 1, category: "adult", amount_cents: 1201, version: 3 },
        ]);
      if (url === "/api/staff/screenings/1") return response(occupancyData());
    },
  });
  await signIn(user);
  await screen.findByRole("heading", { name: heading, exact: true });
  expect(
    screen.getByRole("link", { name: "Prices", exact: true }),
  ).toBeTruthy();
  if (path.startsWith("/screenings/")) {
    await screen.findByRole("heading", { name: "Film 1" });
    expect(
      screen
        .getByRole("link", { name: "Back to screenings" })
        .getAttribute("href"),
    ).toBe("/screenings?dateFrom=2030-01-15&cityId=7");
  } else {
    expect((await screen.findByLabelText(/adult ticket price/i)).value).toBe(
      "12.01",
    );
  }
});

test("dedicated screening pages deny cashiers and reject malformed IDs without scheduling reads", async () => {
  const api = install({
    initial: identity("cashier"),
    path: "/screenings/41/edit",
  });
  await screen.findByRole("heading", { name: "Access denied" });
  expect(
    api.calls.some((c) =>
      /\/edit$|screening-time-options|staff\/films/.test(c.url),
    ),
  ).toBe(false);
});

test("dedicated create page preserves draft and filters through Back, reopening and same-session recheck", async () => {
  const user = userEvent.setup();
  const api = install({
    initial: identity(),
    path: "/screenings/new?cityId=7&dateFrom=2030-01-15&dateTo=2030-01-15",
    extraRead: (url) => {
      if (url === "/api/screens")
        return response([{ id: 11, city_id: 7, capacity: 100 }]);
      if (url === "/api/staff/films")
        return response([
          { id: 3, title: "Film", runtime_minutes: 60, version: 2 },
        ]);
    },
  });
  await screen.findByLabelText("Screen", { exact: true });
  await user.selectOptions(
    screen.getByLabelText("Screen", { exact: true }),
    "11",
  );
  await user.selectOptions(screen.getByLabelText("Film", { exact: true }), "3");
  await act(async () => {
    await api.model.check();
  });
  expect(await screen.findByLabelText("Film", { exact: true })).toHaveProperty(
    "value",
    "3",
  );
  const back = screen.getByRole("link", { name: "Back to screenings" });
  expect(back.getAttribute("href")).toBe(
    "/screenings?cityId=7&dateFrom=2030-01-15&dateTo=2030-01-15",
  );
  await user.click(back);
  expect(screen.queryByRole("form", { name: "Create screening" })).toBeNull();
  await user.click(
    await screen.findByRole("link", { name: "Add screening", exact: true }),
  );
  expect(await screen.findByLabelText("Film", { exact: true })).toHaveProperty(
    "value",
    "3",
  );
  await user.click(screen.getByRole("button", { name: "Discard draft" }));
  await user.click(
    await screen.findByRole("link", { name: "Add screening", exact: true }),
  );
  expect(await screen.findByLabelText("Film", { exact: true })).toHaveProperty(
    "value",
    "",
  );
  expect(
    api.calls.filter((c) => ["POST", "PATCH"].includes(c.options.method)),
  ).toHaveLength(0);
});

test("invalid scheduling route does not fetch edit choices", async () => {
  const api = install({
    initial: identity(),
    path: "/screenings/2147483648/edit",
  });
  await screen.findByRole("heading", { name: "Invalid screening address" });
  expect(api.calls.some((c) => c.url.endsWith("/edit"))).toBe(false);
});

test("Add screening retains URL context while the programme response is still pending", async () => {
  const pending = deferred();
  install({
    initial: identity(),
    path: "/screenings?cityId=7&dateFrom=2030-01-15",
    extraRead: (url) =>
      url.startsWith("/api/staff/screening-programme")
        ? pending.promise
        : undefined,
  });
  const link = await screen.findByRole("link", {
    name: "Add screening",
    exact: true,
  });
  expect(link.getAttribute("href")).toBe(
    "/screenings/new?cityId=7&dateFrom=2030-01-15",
  );
});

test("sign-in returns to a dedicated film creation page with its validated scheduling destination", async () => {
  const user = userEvent.setup();
  const target = "/screenings/41/edit?cityId=7&dateFrom=2030-01-15";
  const api = install({
    path: "/films/new?" + new URLSearchParams({ returnTo: target }),
  });
  await signIn(user);
  await screen.findByRole("heading", { name: "Create film", exact: true });
  expect(
    screen
      .getByRole("link", { name: "Return to scheduling" })
      .getAttribute("href"),
  ).toBe(target);
  expect(
    api.calls.some(
      (c) => c.options.method === "POST" && c.url === "/api/films",
    ),
  ).toBe(false);
});

test("the minute session check preserves the visible film list and active input", async () => {
  vi.useFakeTimers();
  const pending = deferred();
  let checks = 0;
  const api = install({
    initial: identity(),
    path: "/films",
    current: () => (++checks === 1 ? response(identity()) : pending.promise),
    extraRead: (url) =>
      url === "/api/staff/films"
        ? response([
            {
              id: 1,
              title: "Retained film",
              runtime_minutes: 90,
              description: "Fixture",
              version: 1,
            },
          ])
        : null,
  });
  await act(async () => {});
  const search = screen.getByLabelText("Search films"),
    list = screen.getByRole("list", { name: "Films list" });
  search.focus();
  await act(async () => {
    await vi.advanceTimersByTimeAsync(60000);
  });
  expect(checks).toBe(2);
  expect(api.model.getSnapshot().status).toBe("authenticated");
  expect(screen.getByRole("list", { name: "Films list" })).toBe(list);
  expect(document.activeElement).toBe(search);
  expect(screen.queryByText("Checking your session…")).toBe(null);
  await act(async () => pending.resolve(response(identity())));
  expect(screen.getByRole("list", { name: "Films list" })).toBe(list);
  expect(document.activeElement).toBe(search);
});

test("hard revalidation keeps workspace height, same-session DOM and existing input focus", async () => {
  install({
    initial: identity(),
    path: "/films",
    extraRead: (url) => (url === "/api/staff/films" ? response([]) : null),
  });
  const input = await screen.findByLabelText("Search films");
  const heading = screen.getByRole("heading", { name: "Films" });
  expect(document.activeElement).not.toBe(heading);
  const box = document.querySelector(".workspace").parentElement;
  vi.spyOn(box, "getBoundingClientRect").mockReturnValue({ height: 2400 });
  input.focus();
  await act(async () => window.dispatchEvent(new Event("blur")));
  expect(box.style.minHeight).toBe("2400px");
  expect(screen.queryByRole("navigation")).toBe(null);
  await act(async () => window.dispatchEvent(new Event("focus")));
  expect(await screen.findByLabelText("Search films")).toBe(input);
  expect(box.style.minHeight).toBe("");
  expect(document.activeElement).toBe(input);
});

test("tab visibility recovery restores the saved viewport if the hidden document was clamped", async () => {
  install({
    initial: identity(),
    path: "/films",
    extraRead: (url) => (url === "/api/staff/films" ? response([]) : null),
  });
  const input = await screen.findByLabelText("Search films");
  const box = document.querySelector(".workspace").parentElement;
  vi.spyOn(box, "getBoundingClientRect").mockReturnValue({ height: 3000 });
  Object.defineProperty(document, "scrollingElement", {
    configurable: true,
    value: document.documentElement,
  });
  input.focus();
  document.documentElement.scrollTop = 1600;
  await act(async () => window.dispatchEvent(new Event("blur")));
  Object.defineProperty(document, "visibilityState", {
    configurable: true,
    value: "hidden",
  });
  await act(async () => document.dispatchEvent(new Event("visibilitychange")));
  // Browsers may adjust their background viewport independently of React layout.
  document.documentElement.scrollTop = 0;
  Object.defineProperty(document, "visibilityState", {
    configurable: true,
    value: "visible",
  });
  await act(async () => document.dispatchEvent(new Event("visibilitychange")));
  await act(async () => window.dispatchEvent(new Event("focus")));
  expect(await screen.findByLabelText("Search films")).toBe(input);
  expect(document.documentElement.scrollTop).toBe(1600);
  document.documentElement.scrollTop = 0;
});

test("a changed session discards the previous viewport and focus target", async () => {
  const api = install({
    initial: identity(),
    path: "/films",
    extraRead: (url) => (url === "/api/staff/films" ? response([]) : null),
  });
  const input = await screen.findByLabelText("Search films");
  Object.defineProperty(document, "scrollingElement", {
    configurable: true,
    value: document.documentElement,
  });
  input.focus();
  document.documentElement.scrollTop = 1600;
  await act(async () => window.dispatchEvent(new Event("blur")));
  document.documentElement.scrollTop = 0;
  api.setSession({ ...identity(), csrfToken: "b".repeat(43) });
  await act(async () => window.dispatchEvent(new Event("focus")));
  expect(await screen.findByLabelText("Search films")).not.toBe(input);
  expect(document.documentElement.scrollTop).toBe(0);
});
