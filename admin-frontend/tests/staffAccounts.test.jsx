import { Activity } from "react";
import { afterEach, expect, test, vi } from "vitest";
import {
  render,
  screen,
  cleanup,
  fireEvent,
  waitFor,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Routes, Route } from "react-router";
import { SessionContext } from "../src/features/session/SessionContext.js";
import StaffAccountsPage from "../src/pages/StaffAccountsPage.jsx";
import { safeReturnPath } from "../src/routes/returnPath.js";
import { identity, deferred } from "./fixtures/sessionData.js";

const account = {
  id: 8,
  email: "cashier@example.invalid",
  role: "cashier",
  cityId: 7,
  cityName: "Oulu",
  enabled: true,
  version: 3,
  provisionedAt: null,
  credentialsChangedAt: "2026-12-13T10:00:00Z",
  disabledAt: null,
};
const password = "a disposable test password";
function install({
  path = "/staff-accounts",
  role = "administrator",
  override = () => undefined,
} = {}) {
  const snapshot = { status: "authenticated", session: identity(role) };
  const request = vi.fn(async (url, options = {}) => {
    const custom = override(url, options);
    if (custom !== undefined) return custom;
    if (url === "/cities")
      return [
        { id: 7, name: "Oulu" },
        { id: 9, name: "Tampere" },
      ];
    if (url.startsWith("/staff/accounts?"))
      return { accounts: [account], nextAfter: null };
    if (url === "/staff/accounts/8") return { account };
    throw Error("Unexpected request");
  });
  const model = {
    getSnapshot: () => snapshot,
    subscribe: () => () => {},
    request,
  };
  const tree = (visible = true) => (
    <SessionContext.Provider value={model}>
      <MemoryRouter initialEntries={[path]}>
        <Activity mode={visible ? "visible" : "hidden"}>
          <Routes>
            <Route path="/staff-accounts" element={<StaffAccountsPage />} />
            <Route
              path="/staff-accounts/new"
              element={<StaffAccountsPage create />}
            />
            <Route
              path="/staff-accounts/:accountId"
              element={<StaffAccountsPage />}
            />
          </Routes>
        </Activity>
      </MemoryRouter>
    </SessionContext.Provider>
  );
  const view = render(tree());
  return {
    request,
    user: userEvent.setup(),
    hide: () => view.rerender(tree(false)),
    show: () => view.rerender(tree(true)),
  };
}
afterEach(cleanup);
async function fillPasswords(user) {
  await user.type(screen.getByLabelText("New password"), password);
  await user.type(screen.getByLabelText("Confirm password"), password);
}

test("account return routes are allowlisted without secrets or open redirects", () => {
  for (const path of [
    "/staff-accounts",
    "/staff-accounts/new",
    "/staff-accounts/8",
    "/staff-accounts?q=cashier&after=8",
  ])
    expect(safeReturnPath(path)).toBe(path);
  for (const path of [
    "/staff-accounts/2147483648",
    "/staff-accounts?password=secret",
    "/staff-accounts/new?q=x",
    "/staff-accounts?q=a&q=b",
    "//elsewhere.invalid/staff-accounts",
    "/staff-accounts?after=0",
  ])
    expect(safeReturnPath(path)).toBe("/screenings");
});
test("cashiers are denied before account requests", () => {
  const { request } = install({ role: "cashier" });
  expect(screen.getByRole("heading", { name: "Access denied" })).toBeTruthy();
  expect(request).not.toHaveBeenCalled();
});
test("list searches email, shows status and keeps routine refresh out", async () => {
  const { user, request } = install();
  await screen.findByText(account.email);
  expect(screen.getByText("Cashier · Oulu")).toBeTruthy();
  expect(screen.queryByRole("button", { name: /refresh/i })).toBeNull();
  await user.type(screen.getByLabelText("Search by email"), "tampere");
  await user.click(screen.getByRole("button", { name: "Search accounts" }));
  await waitFor(() =>
    expect(request).toHaveBeenCalledWith(
      "/staff/accounts?q=tampere",
      expect.anything(),
    ),
  );
});
test("load error retries and empty results have a useful message", async () => {
  let first = true;
  install({
    override: (url) =>
      url.startsWith("/staff/accounts?")
        ? first
          ? ((first = false), Promise.reject(Error()))
          : { accounts: [], nextAfter: null }
        : undefined,
  });
  await screen.findByText("Couldn’t load staff accounts.");
  fireEvent.click(screen.getByRole("button", { name: "Try again" }));
  await screen.findByText("No staff accounts match this search.");
});
test("new cashier validates confirmation and clears passwords before a pending write", async () => {
  const pending = deferred();
  const { user, request } = install({
    path: "/staff-accounts/new",
    override: (url, options) =>
      options.method === "POST" ? pending.promise : undefined,
  });
  await screen.findByLabelText("City");
  await user.type(
    screen.getByLabelText("Email address"),
    "new@example.invalid",
  );
  await user.selectOptions(screen.getByLabelText("City"), "7");
  await user.type(screen.getByLabelText("New password"), password);
  await user.type(
    screen.getByLabelText("Confirm password"),
    "mismatched value",
  );
  await user.click(screen.getByRole("button", { name: "Create cashier" }));
  expect(screen.getByRole("alert").textContent).toMatch(/matching passwords/);
  await fillPasswords(user);
  await user.click(screen.getByRole("button", { name: "Create cashier" }));
  expect(screen.getByLabelText("New password").value).toBe("");
  expect(screen.getByLabelText("Confirm password").value).toBe("");
  expect(request).toHaveBeenCalledWith(
    "/staff/accounts",
    expect.objectContaining({
      method: "POST",
      body: { email: "new@example.invalid", cityId: 7, password },
    }),
  );
  pending.reject(Object.assign(Error(), { status: 0 }));
  await screen.findByRole("link", { name: "Review matching accounts" });
  expect(screen.getByRole("button", { name: "Create cashier" }).disabled).toBe(
    true,
  );
  expect(screen.getByLabelText("Email address").value).toBe(
    "new@example.invalid",
  );
  expect(screen.getByLabelText("Email address").disabled).toBe(true);
  expect(screen.getByLabelText("City").disabled).toBe(true);
});
test("session suspension clears password fields while retaining non-secret form fields", async () => {
  const { user, hide, show } = install({ path: "/staff-accounts/new" });
  await screen.findByLabelText("City");
  await user.type(
    screen.getByLabelText("Email address"),
    "draft@example.invalid",
  );
  await fillPasswords(user);
  hide();
  show();
  await waitFor(() =>
    expect(screen.getByLabelText("New password").value).toBe(""),
  );
  expect(screen.getByLabelText("Confirm password").value).toBe("");
  expect(screen.getByLabelText("Email address").value).toBe(
    "draft@example.invalid",
  );
});
test("conflicts clear secrets, freeze resubmission and require a successful review", async () => {
  let version = 3;
  const { user, request } = install({
    path: "/staff-accounts/8",
    override: (url, options) =>
      options.method === "PUT"
        ? Promise.reject(Object.assign(Error(), { status: 409 }))
        : url === "/staff/accounts/8"
          ? { account: { ...account, version } }
          : undefined,
  });
  await screen.findByText(account.email);
  await user.click(screen.getByRole("button", { name: "Replace password" }));
  await fillPasswords(user);
  await user.click(screen.getByRole("button", { name: "Save new password" }));
  await screen.findByRole("button", { name: "Review current account" });
  expect(screen.getByLabelText("New password").value).toBe("");
  expect(
    screen.getByRole("button", { name: "Save new password" }).disabled,
  ).toBe(true);
  expect(request).toHaveBeenCalledWith(
    "/staff/accounts/8/password",
    expect.objectContaining({ body: { expectedVersion: 3, password } }),
  );
  version = 4;
  await user.click(
    screen.getByRole("button", { name: "Review current account" }),
  );
  await screen.findByRole("button", { name: "Replace password" });
  expect(screen.queryByLabelText("New password")).toBeNull();
});
test("disable requires confirmation, respects administrator read-only and shows retained disabled state", async () => {
  const { user, request } = install({
    path: "/staff-accounts/8",
    override: (url, options) =>
      options.method === "POST"
        ? {
            account: { ...account, enabled: false, version: 4 },
            result: "disabled",
          }
        : undefined,
  });
  await screen.findByText(account.email);
  await user.click(screen.getByRole("button", { name: "Disable cashier" }));
  expect(
    request.mock.calls.filter(([, options]) => options.method === "POST"),
  ).toHaveLength(0);
  await user.click(screen.getByRole("button", { name: "Confirm disable" }));
  await screen.findByText(
    "This cashier cannot sign in. Replacing their password will not enable their account.",
  );
  expect(screen.queryByRole("button", { name: "Disable cashier" })).toBeNull();
  cleanup();
  install({
    path: "/staff-accounts/8",
    override: (url) =>
      url === "/staff/accounts/8"
        ? {
            account: {
              ...account,
              role: "administrator",
              cityId: null,
              cityName: null,
            },
          }
        : undefined,
  });
  await screen.findByText("Administrator accounts are read-only here.");
  expect(screen.queryByRole("button", { name: "Replace password" })).toBeNull();
});
