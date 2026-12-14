import { afterEach, expect, test, vi } from "vitest";
import { render, screen, cleanup, act } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router";
import { SessionContext } from "../src/features/session/SessionContext.js";
import ScanControls from "../src/features/filmImports/components/ScanControls.jsx";
import {
  scanCommandStore,
  normalizeScanCapability,
} from "../src/features/filmImports/services/scanCommands.js";
import { identity, deferred } from "./fixtures/sessionData.js";
const id = "11111111-1111-1111-1111-111111111111";
const capability = {
  available: true,
  busy: false,
  canResume: false,
  window: { from: "2026-11-15", through: "2027-01-13" },
  maxSeconds: 120,
  maxRequests: 600,
};
function install({ runId, override = () => undefined, caps = {} } = {}) {
  let snapshot = { status: "authenticated", session: identity() };
  const listeners = new Set();
  const request = vi.fn(async (path, options = {}) => {
    const custom = override(path, options);
    if (custom !== undefined) return custom;
    if (options.method === "POST")
      return {
        requestId: options.body.requestId,
        runId: id,
        action: runId ? "resume" : "start",
        state: "running",
      };
    return { ...capability, ...caps };
  });
  const model = {
    getSnapshot: () => snapshot,
    subscribe: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    request,
  };
  const accepted = vi.fn();
  const tree = () => (
    <SessionContext.Provider value={model}>
      <MemoryRouter>
        <ScanControls
          runId={runId}
          context={{ q: "Dune", returnTo: "/screenings" }}
          onAccepted={accepted}
        />
      </MemoryRouter>
    </SessionContext.Provider>
  );
  const view = render(tree());
  return {
    request,
    model,
    accepted,
    user: userEvent.setup(),
    remount: () => view.rerender(tree()),
    changeIdentity: () =>
      act(() => {
        snapshot = {
          status: "authenticated",
          session: identity("administrator", 99),
        };
        for (const listener of listeners) listener();
      }),
  };
}
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});
test("start requires explicit date confirmation; accepted receipt links to the existing review page", async () => {
  const { user, request } = install();
  await user.click(
    await screen.findByRole("button", { name: "Start new scan" }),
  );
  expect(
    request.mock.calls.some(([, options]) => options?.method === "POST"),
  ).toBe(false);
  expect(screen.getByText(/15 Nov 2026 – 13 Jan 2027/)).toBeTruthy();
  expect(screen.getByText(/may keep running if you leave/)).toBeTruthy();
  await user.click(screen.getByRole("button", { name: "Confirm scan" }));
  const link = await screen.findByRole("link", { name: "View scan" });
  expect(link.getAttribute("href")).toContain(id);
  expect(link.getAttribute("href")).toContain("q=Dune");
  const post = request.mock.calls.find(
    ([, options]) => options?.method === "POST",
  );
  expect(post[1].body).toMatchObject({
    from: "2026-11-15",
    through: "2027-01-13",
  });
  expect(post[1].body.requestId).toMatch(/^[a-f0-9-]{36}$/);
});
test("cancel does not submit; only backend-approved runs expose resume", async () => {
  const { user, request } = install({ runId: id, caps: { canResume: true } });
  await user.click(await screen.findByRole("button", { name: "Resume scan" }));
  await user.click(screen.getByRole("button", { name: "Cancel" }));
  expect(
    request.mock.calls.some(([, options]) => options?.method === "POST"),
  ).toBe(false);
  await user.click(screen.getByRole("button", { name: "Resume scan" }));
  await user.click(screen.getByRole("button", { name: "Confirm resume" }));
  await screen.findByRole("link", { name: "View scan" });
  expect(
    request.mock.calls.find(([, options]) => options?.method === "POST")[0],
  ).toBe(`/staff/film-discovery/${id}/resume`);
});
test("unavailable and busy controls never submit", async () => {
  install({ caps: { available: false } });
  await screen.findByText(/Release scans aren’t available here/);
  expect(screen.queryByRole("button", { name: "Start new scan" })).toBeNull();
  cleanup();
  install({ caps: { busy: true } });
  const button = await screen.findByRole("button", { name: "Start new scan" });
  expect(button.disabled).toBe(true);
  expect(screen.queryByRole("button", { name: /refresh/i })).toBeNull();
});
test("uncertain response is reconciled by GET without replay", async () => {
  let requestId;
  const { user, request } = install({
    override: (path, options) => {
      if (options.method === "POST") {
        requestId = options.body.requestId;
        return Promise.reject({ status: 0 });
      }
      if (path.includes("/requests/"))
        return { requestId, runId: id, action: "start", state: "interrupted" };
    },
  });
  await user.click(
    await screen.findByRole("button", { name: "Start new scan" }),
  );
  await user.click(screen.getByRole("button", { name: "Confirm scan" }));
  await user.click(
    await screen.findByRole("button", { name: "Check request" }),
  );
  await screen.findByRole("link", { name: "View scan" });
  expect(
    request.mock.calls.filter(([, options]) => options?.method === "POST"),
  ).toHaveLength(1);
});
test("explicit retry preserves request identity/body after an unrecorded check", async () => {
  let first = true;
  const { user, request } = install({
    override: (path, options) => {
      if (path.includes("/requests/")) return Promise.reject({ status: 404 });
      if (options.method === "POST" && first) {
        first = false;
        return Promise.reject({ status: 503 });
      }
    },
  });
  await user.click(
    await screen.findByRole("button", { name: "Start new scan" }),
  );
  await user.click(screen.getByRole("button", { name: "Confirm scan" }));
  await user.click(
    await screen.findByRole("button", { name: "Check request" }),
  );
  await screen.findByText(/isn’t recorded yet/);
  await user.click(screen.getByRole("button", { name: "Retry same request" }));
  await screen.findByRole("link", { name: "View scan" });
  const posts = request.mock.calls.filter(
    ([, options]) => options?.method === "POST",
  );
  expect(posts[0][1].body).toEqual(posts[1][1].body);
});
test("same-identity store survives unmount but never automatically replays; changed identity clears it", async () => {
  const { model, changeIdentity } = install({
    override: (_path, options) =>
      options.method === "POST" ? Promise.reject({ status: 0 }) : undefined,
  });
  const store = scanCommandStore(model);
  await act(() => store.start(capability.window));
  expect(store.getSnapshot().attempt).toBeTruthy();
  expect(scanCommandStore(model)).toBe(store);
  changeIdentity();
  expect(store.getSnapshot().attempt).toBeNull();
  expect(store.getSnapshot().receipt).toBeNull();
});
test("late accepted response cannot restore a previous identity’s receipt", async () => {
  const pending = deferred();
  const { model, changeIdentity } = install({
    override: (_path, options) =>
      options.method === "POST" ? pending.promise : undefined,
  });
  const store = scanCommandStore(model);
  let promise;
  act(() => {
    promise = store.start(capability.window);
  });
  const requestId = store.getSnapshot().attempt.body.requestId;
  changeIdentity();
  await act(async () => {
    pending.resolve({
      requestId,
      runId: id,
      action: "start",
      state: "running",
    });
    await promise;
  });
  expect(store.getSnapshot().receipt).toBeNull();
});
test("window conflict clears the attempt and requires fresh confirmation", async () => {
  const { user } = install({
    override: (_path, options) =>
      options.method === "POST"
        ? Promise.reject({ status: 409, code: "SCAN_WINDOW_CHANGED" })
        : undefined,
  });
  await user.click(
    await screen.findByRole("button", { name: "Start new scan" }),
  );
  await user.click(screen.getByRole("button", { name: "Confirm scan" }));
  await screen.findByText(/release dates changed/);
  expect(
    screen.queryByRole("button", { name: "Retry same request" }),
  ).toBeNull();
  expect(screen.getByRole("button", { name: "Start new scan" }).disabled).toBe(
    false,
  );
});
test("malformed capability and wrong receipt are treated as unconfirmed", async () => {
  expect(() =>
    normalizeScanCapability({ ...capability, maxRequests: 99999 }),
  ).toThrow();
  const { model } = install({
    override: (_path, options) =>
      options.method === "POST"
        ? { requestId: id, runId: id, action: "start", state: "running" }
        : undefined,
  });
  const store = scanCommandStore(model);
  await act(() => store.start(capability.window));
  expect(store.getSnapshot().attempt).toBeTruthy();
  expect(store.getSnapshot().receipt).toBeNull();
});
