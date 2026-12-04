import { StrictMode } from "react";
import { afterEach, expect, test, vi } from "vitest";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import CustomerLinkFlow from "../src/features/account/components/CustomerLinkFlow.jsx";
import CustomerAccount from "../src/features/account/components/CustomerAccount.jsx";
import CustomerSessionProvider from "../src/features/account/components/CustomerSessionProvider.jsx";
import { createCustomerSessionModel } from "../src/features/account/services/customerSessionModel.js";
import { ApiError } from "../src/shared/services/apiClient.js";

afterEach(() => {
  cleanup();
  window.history.replaceState(null, "", "/");
  vi.restoreAllMocks();
});
const anonymous = () => {
  throw new ApiError("Sign in required", 401);
};
function setup(request, { strict = false } = {}) {
  const model = createCustomerSessionModel({ request });
  const ui = (
    <CustomerSessionProvider model={model}>
      <CustomerLinkFlow />
      <CustomerAccount />
    </CustomerSessionProvider>
  );
  render(strict ? <StrictMode>{ui}</StrictMode> : ui);
  return model;
}
test("activation proof leaves history and waits for explicit confirmation in StrictMode", async () => {
  const token = "a".repeat(43),
    complete = vi.fn(async () => ({ verified: true }));
  window.history.replaceState(null, "", `/#verify-email=${token}`);
  setup(
    (path, options) =>
      path.endsWith("/complete") ? complete(options) : anonymous(),
    { strict: true },
  );
  const action = await screen.findByRole("button", {
    name: "Activate account",
  });
  expect(window.location.hash).toBe("");
  expect(complete).not.toHaveBeenCalled();
  await userEvent.click(action);
  expect(
    await screen.findByText("Your email is verified. You can now sign in."),
  ).toBeTruthy();
  expect(complete).toHaveBeenCalledTimes(1);
  expect(complete.mock.calls[0][0].body).toEqual({ token });
  expect(complete.mock.calls[0][0].headers["X-RIO-Customer"]).toBe("1");
  expect(window.localStorage.length).toBe(0);
  expect(window.sessionStorage.length).toBe(0);
});
test("invalid links never call completion; ordinary anchors are preserved", async () => {
  window.history.replaceState(null, "", "/#verify-email=invalid");
  const request = vi.fn(anonymous);
  setup(request);
  expect((await screen.findByRole("alert")).textContent).toContain(
    "This link is invalid",
  );
  expect(window.location.hash).toBe("");
  expect(
    request.mock.calls.every(([path]) => path === "/customer/session"),
  ).toBe(true);
  cleanup();
  window.history.replaceState(null, "", "/#cinemas");
  setup(anonymous);
  expect(window.location.hash).toBe("#cinemas");
});
test("reset validates confirmation, clears passwords and never automatically signs in", async () => {
  window.history.replaceState(null, "", `/#reset-password=${"b".repeat(43)}`);
  const request = vi.fn(async (path) =>
    path.endsWith("/complete") ? { passwordReset: true } : anonymous(),
  );
  setup(request);
  const user = userEvent.setup();
  await user.type(
    await screen.findByLabelText("New password (8 to 128 characters)"),
    "B2@ghijk",
  );
  const confirmation = screen.getByLabelText("Confirm new password");
  await user.type(confirmation, "different password");
  await user.click(screen.getByRole("button", { name: "Save new password" }));
  expect((await screen.findByRole("alert")).textContent).toBe(
    "Passwords do not match.",
  );
  expect(request.mock.calls.some(([path]) => path.endsWith("/complete"))).toBe(
    false,
  );
  await user.clear(confirmation);
  await user.type(confirmation, "B2@ghijk");
  await user.click(screen.getByRole("button", { name: "Save new password" }));
  expect(
    await screen.findByText(
      "Password changed. Sign in with your new password.",
    ),
  ).toBeTruthy();
  expect(screen.queryByLabelText("Confirm new password")).toBe(null);
  expect(request.mock.calls.some(([path]) => path.endsWith("/login"))).toBe(
    false,
  );
});
test("expired links explain recovery without replaying a write", async () => {
  window.history.replaceState(null, "", `/#verify-email=${"c".repeat(43)}`);
  const complete = vi.fn(async () => {
    throw new ApiError("expired", 400);
  });
  setup((path) => (path.endsWith("/complete") ? complete() : anonymous()));
  await userEvent.click(
    await screen.findByRole("button", { name: "Activate account" }),
  );
  expect((await screen.findByRole("alert")).textContent).toContain(
    "expired or already used",
  );
  expect(complete).toHaveBeenCalledTimes(1);
});
test("forgotten password requests only email and provides a neutral inbox message", async () => {
  const request = vi.fn(async (path) =>
    path.endsWith("/request") ? { requested: true } : anonymous(),
  );
  setup(request);
  const user = userEvent.setup();
  await user.click(screen.getByRole("button", { name: "Sign in" }));
  await user.click(
    await screen.findByRole("button", { name: "Forgot password?" }),
  );
  expect(screen.queryByLabelText("Password")).toBe(null);
  await user.type(
    screen.getByLabelText("Email address"),
    "customer@example.invalid",
  );
  await user.click(screen.getByRole("button", { name: "Send reset link" }));
  expect(
    await screen.findByText(/If an eligible account matches/),
  ).toBeTruthy();
  expect(
    request.mock.calls.find(([path]) => path.endsWith("/request"))[1].body,
  ).toEqual({ email: "customer@example.invalid" });
});
test("a late session response cannot restore a prior identity after sign-in", async () => {
  let finish;
  const old = new Promise((resolve) => {
    finish = resolve;
  });
  const identity = (id) => ({
    user: { id, email: `person${id}@example.invalid` },
    expiresAt: "2030-01-01T00:00:00Z",
    csrfToken: "a".repeat(43),
  });
  const model = createCustomerSessionModel({
    request: async (path) => (path.endsWith("/session") ? old : identity(2)),
  });
  const checking = model.check();
  await model.signIn("person2@example.invalid", "private password");
  finish(identity(1));
  await checking;
  expect(model.getSnapshot().session.user.id).toBe(2);
});
test("unknown sign-out hides identity until a fresh server check", async () => {
  const model = createCustomerSessionModel({
    request: async (path) =>
      path.endsWith("/session")
        ? {
            user: { id: 1, email: "person@example.invalid" },
            expiresAt: "2030-01-01T00:00:00Z",
            csrfToken: "a".repeat(43),
          }
        : Promise.reject(new Error("unreachable")),
  });
  await model.check();
  await expect(model.signOut()).rejects.toThrow();
  expect(model.getSnapshot().session).toBe(null);
  expect(model.getSnapshot().status).toBe("error");
  await model.check();
  expect(model.getSnapshot().status).toBe("authenticated");
});
test("a late activation response cannot overwrite a newly opened link", async () => {
  window.history.replaceState(null, "", `/#verify-email=${"d".repeat(43)}`);
  let finish;
  const pending = new Promise((resolve) => {
    finish = resolve;
  });
  setup((path) => (path.endsWith("/complete") ? pending : anonymous()));
  await userEvent.click(
    await screen.findByRole("button", { name: "Activate account" }),
  );
  window.location.hash = `reset-password=${"e".repeat(43)}`;
  await screen.findByLabelText("Confirm new password");
  finish({ verified: true });
  await waitFor(() =>
    expect(
      screen.queryByText("Your email is verified. You can now sign in."),
    ).toBe(null),
  );
  expect(
    screen.getByRole("button", { name: "Save new password" }).disabled,
  ).toBe(false);
});

test("registration and reset show the minimal requirements and reject missing symbols before requests", async () => {
  const request = vi.fn(anonymous);
  setup(request);
  const user = userEvent.setup();
  await user.click(
    screen.getByRole("button", { name: "Sign in", exact: true }),
  );
  await user.click(
    await screen.findByRole("button", { name: "Create an account" }),
  );
  await user.type(
    screen.getByLabelText("Email address"),
    "policy@example.invalid",
  );
  await user.type(
    screen.getByLabelText("Password (8 to 128 characters)"),
    "Abcdef12",
  );
  await user.type(screen.getByLabelText("Confirm password"), "Abcdef12");
  await user.click(screen.getByRole("button", { name: "Create account" }));
  expect((await screen.findByRole("alert")).textContent).toContain(
    "an uppercase letter, a number and a symbol",
  );
  expect(
    request.mock.calls.every(([path]) => path === "/customer/session"),
  ).toBe(true);
  cleanup();
  window.history.replaceState(null, "", `/#reset-password=${"f".repeat(43)}`);
  setup(request);
  await user.type(
    await screen.findByLabelText("New password (8 to 128 characters)"),
    "Abcdef12",
  );
  await user.type(screen.getByLabelText("Confirm new password"), "Abcdef12");
  await user.click(screen.getByRole("button", { name: "Save new password" }));
  expect((await screen.findByRole("alert")).textContent).toContain(
    "an uppercase letter, a number and a symbol",
  );
  expect(
    request.mock.calls.every(([path]) => path === "/customer/session"),
  ).toBe(true);
});

test("current-password rejection preserves the reset link and allows a different password", async () => {
  const token = "g".repeat(43);
  window.history.replaceState(null, "", `/#reset-password=${token}`);
  const completions = [];
  setup(async (path, options) => {
    if (!path.endsWith("/complete")) return anonymous();
    completions.push(options.body);
    if (completions.length === 1)
      throw new ApiError("Use a different password", 400, "PASSWORD_UNCHANGED");
    return { passwordReset: true };
  });
  const user = userEvent.setup(),
    password = await screen.findByLabelText(
      "New password (8 to 128 characters)",
    );
  const confirmation = screen.getByLabelText("Confirm new password");
  await user.type(password, "A1!bcdef");
  await user.type(confirmation, "A1!bcdef");
  await user.click(screen.getByRole("button", { name: "Save new password" }));
  expect((await screen.findByRole("alert")).textContent).toBe(
    "Choose a password different from your current password.",
  );
  expect(password.value).toBe("");
  expect(confirmation.value).toBe("");
  expect(document.activeElement).toBe(password);
  await user.type(password, "B2@ghijk");
  await user.type(confirmation, "B2@ghijk");
  await user.click(screen.getByRole("button", { name: "Save new password" }));
  expect(
    await screen.findByText(
      "Password changed. Sign in with your new password.",
    ),
  ).toBeTruthy();
  expect(completions.map((body) => body.token)).toEqual([token, token]);
});
