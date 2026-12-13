import { afterEach, expect, test, vi } from "vitest";
import { act, cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import {
  MemoryRouter,
  useLocation,
  useNavigate,
  useSearchParams,
} from "react-router";
import { createCustomerSessionModel } from "../src/features/account/services/customerSessionModel.js";
import CustomerSessionProvider from "../src/features/account/components/CustomerSessionProvider.jsx";
import MyReservations from "../src/features/bookings/components/MyReservations.jsx";
import { CustomerSessionContext } from "../src/features/account/CustomerSessionContext.js";
import { useNavigationContinuity } from "../src/shared/hooks/useNavigationContinuity.js";
import { ApiError } from "../src/shared/services/apiClient.js";
import { deferred } from "./fixtures/seatData.js";

const identity = (id = 1) => ({
  user: { id, email: `customer${id}@example.invalid` },
  expiresAt: "2030-01-01T12:00:00Z",
  csrfToken: String(id).repeat(43),
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

test("healthy overlapping background checks retain the verified session object without checking flashes", async () => {
  const pending = deferred();
  let count = 0;
  const request = vi.fn(() => (++count === 1 ? identity() : pending.promise));
  const model = createCustomerSessionModel({ request });
  await model.check();
  const first = model.getSnapshot().session,
    states = [];
  model.subscribe(() => states.push(model.getSnapshot().status));
  const checking = model.check({ background: true });
  await model.check({ background: true });
  expect(model.getSnapshot().session).toBe(first);
  expect(model.getSnapshot().status).toBe("authenticated");
  expect(request).toHaveBeenCalledTimes(2);
  pending.resolve(identity());
  await checking;
  expect(model.getSnapshot().session).toBe(first);
  expect(model.getSnapshot().validated).toBe(2);
  expect(states).toEqual(["authenticated"]);
});

for (const status of [0, 401, 503])
  test(`background failure ${status} removes the old identity`, async () => {
    let first = true;
    const model = createCustomerSessionModel({
      request: async () => {
        if (first) {
          first = false;
          return identity();
        }
        throw new ApiError("Unavailable", status);
      },
    });
    await model.check();
    await model.check({ background: true });
    expect(model.getSnapshot().session).toBeNull();
    expect(model.getSnapshot().status).toBe(
      status === 401 ? "anonymous" : status === 503 ? "unavailable" : "error",
    );
  });

test("hard revalidation still blocks private reads, and a late quiet reply cannot overwrite a sign-in", async () => {
  const pending = deferred();
  let count = 0;
  const model = createCustomerSessionModel({
    request: (path) => {
      if (path.endsWith("/login")) return identity(2);
      return ++count === 1 ? identity() : pending.promise;
    },
  });
  await model.check();
  const checking = model.check();
  expect(model.getSnapshot().status).toBe("checking");
  await model.signIn("customer2@example.invalid", "transient");
  pending.resolve(identity());
  await checking;
  expect(model.getSnapshot().session.user.id).toBe(2);
});

test("customer focus and visibility events use the quiet check path", async () => {
  const model = createCustomerSessionModel({ request: async () => identity() });
  const check = vi.spyOn(model, "check");
  render(
    <CustomerSessionProvider model={model}>
      <span>Ready</span>
    </CustomerSessionProvider>,
  );
  await waitFor(() => expect(model.getSnapshot().status).toBe("authenticated"));
  act(() => window.dispatchEvent(new Event("focus")));
  await waitFor(() => expect(check).toHaveBeenCalledWith({ background: true }));
});

test("the absolute session deadline starts a hard check even while a tab is hidden", async () => {
  vi.useFakeTimers();
  vi.spyOn(document, "visibilityState", "get").mockReturnValue("hidden");
  vi.setSystemTime(new Date("2029-01-01T12:00:00Z"));
  const pending = deferred();
  let count = 0;
  const model = createCustomerSessionModel({
    request: () =>
      ++count === 1
        ? {
            ...identity(),
            expiresAt: new Date(Date.now() + 1000).toISOString(),
          }
        : pending.promise.then(() => {
            throw new ApiError("Expired", 401);
          }),
  });
  render(
    <CustomerSessionProvider model={model}>
      <span>Session</span>
    </CustomerSessionProvider>,
  );
  await act(async () => {
    await Promise.resolve();
  });
  expect(model.getSnapshot().status).toBe("authenticated");
  await act(async () => vi.advanceTimersByTimeAsync(1000));
  expect(model.getSnapshot().status).toBe("checking");
  await act(async () => pending.resolve());
  expect(model.getSnapshot().session).toBeNull();
});

test("signed-out booking deep links explain guest receipts and preserve the sign-in return", () => {
  const state = { status: "anonymous", session: null };
  const model = {
    getSnapshot: () => state,
    subscribe: () => () => {},
  };
  render(
    <MemoryRouter initialEntries={["/bookings"]}>
      <CustomerSessionContext.Provider value={model}>
        <MyReservations />
      </CustomerSessionContext.Provider>
    </MemoryRouter>,
  );
  expect(
    screen
      .getByRole("link", { name: "Sign in to view bookings" })
      .getAttribute("href"),
  ).toBe("/account/sign-in?returnTo=%2Fbookings");
  expect(screen.getByText(/Guest purchases stay available/)).toBeTruthy();
});

function NavigationFixture() {
  useNavigationContinuity();
  const navigate = useNavigate(),
    location = useLocation(),
    [params, setParams] = useSearchParams();
  return (
    <main tabIndex={-1}>
      <h1 tabIndex={-1}>{location.pathname}</h1>
      <input
        aria-label="Search"
        value={params.get("q") ?? ""}
        onChange={(event) =>
          setParams({ q: event.target.value }, { replace: true })
        }
      />
      <button data-navigation-key="film-1" onClick={() => navigate("/film")}>
        Film
      </button>
      <button onClick={() => navigate(-1)}>Back</button>
    </main>
  );
}
test("history restores scroll while filters and window focus do not steal input focus", async () => {
  let y = 0;
  vi.spyOn(window, "scrollY", "get").mockImplementation(() => y);
  vi.spyOn(document.documentElement, "scrollHeight", "get").mockReturnValue(
    4000,
  );
  const scroll = vi.fn((options) => {
    y = options.top;
  });
  vi.stubGlobal("scrollTo", scroll);
  const user = userEvent.setup();
  render(
    <MemoryRouter>
      <NavigationFixture />
    </MemoryRouter>,
  );
  expect(scroll).not.toHaveBeenCalled();
  const input = screen.getByRole("textbox", { name: "Search" });
  await user.type(input, "story");
  expect(document.activeElement).toBe(input);
  expect(scroll).not.toHaveBeenCalled();
  y = 700;
  act(() => window.dispatchEvent(new Event("scroll")));
  await user.click(screen.getByRole("button", { name: "Film" }));
  expect(y).toBe(0);
  expect(document.activeElement.tagName).not.toBe("MAIN");
  expect(document.activeElement.tagName).not.toBe("H1");
  await user.click(screen.getByRole("button", { name: "Back" }));
  await waitFor(() => expect(y).toBe(700));
  expect(document.activeElement).toBe(
    screen.getByRole("button", { name: "Film" }),
  );
  const count = scroll.mock.calls.length;
  act(() => window.dispatchEvent(new Event("focus")));
  expect(scroll).toHaveBeenCalledTimes(count);
});
