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
import { MemoryRouter } from "react-router";
import { SessionContext } from "../src/features/session/SessionContext.js";
import ProgrammeLifecycle from "../src/features/programme/ProgrammeLifecycle.jsx";
import { identity, deferred } from "./fixtures/sessionData.js";

const original = {
  id: 8,
  version: 3,
  title: "A retained film",
  entity: "screening",
  state: "active",
  action: "cancel",
  blockers: [],
  unpaid_count: 2,
  screen_name: "OULU 1",
  starts_at: "2030-01-15T12:00:00Z",
};
function install({ data = original, write, read } = {}) {
  const snapshot = { status: "authenticated", session: identity() };
  const request = vi.fn(async (url, options) =>
    options.method === "POST"
      ? write?.(url, options)
      : read
        ? read(url, options)
        : data,
  );
  const model = {
    getSnapshot: () => snapshot,
    subscribe: () => () => {},
    request,
  };
  const changed = vi.fn();
  const tree = (visible = true) => (
    <SessionContext.Provider value={model}>
      <MemoryRouter>
        <Activity mode={visible ? "visible" : "hidden"}>
          <ProgrammeLifecycle entity={data.entity} id={8} onChanged={changed} />
        </Activity>
      </MemoryRouter>
    </SessionContext.Provider>
  );
  const view = render(tree());
  return {
    request,
    changed,
    user: userEvent.setup(),
    hide: () => view.rerender(tree(false)),
    show: () => view.rerender(tree(true)),
  };
}
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});
test("confirmation shows reviewed show, screen and impact before an explicit single write", async () => {
  const pending = deferred();
  const { user, request, changed } = install({ write: () => pending.promise });
  await user.click(
    await screen.findByRole("button", { name: "Cancel screening" }),
  );
  expect(screen.getByText(/releases 2 unpaid booking/)).toBeTruthy();
  expect(screen.getByText(/OULU 1/)).toBeTruthy();
  expect(request.mock.calls.filter(([, o]) => o.method)).toHaveLength(0);
  await user.type(
    screen.getByLabelText("Staff reason (optional)"),
    "Staff review",
  );
  await user.click(
    screen.getByRole("button", { name: "Confirm cancellation" }),
  );
  expect(request).toHaveBeenCalledWith(
    "/staff/screenings/8/cancel",
    expect.objectContaining({
      method: "POST",
      body: { expectedVersion: 3, reason: "Staff review" },
    }),
  );
  pending.resolve({
    ...original,
    version: 4,
    state: "cancelled",
    action: null,
  });
  await screen.findByText(/Screening cancelled. Unpaid places/);
  expect(changed).toHaveBeenCalledTimes(1);
  expect(screen.queryByRole("button", { name: "Cancel screening" })).toBeNull();
});
test("financial and film blockers provide links and no unavailable action", async () => {
  install({
    data: {
      ...original,
      action: null,
      blockers: [{ message: "Paid bookings must be resolved." }],
    },
  });
  await screen.findByText("Paid bookings must be resolved.");
  expect(
    screen.getByRole("link", { name: "View bookings" }).getAttribute("href"),
  ).toBe("/screenings/8/bookings");
  expect(screen.queryByRole("button", { name: "Cancel screening" })).toBeNull();
  cleanup();
  install({
    data: {
      ...original,
      entity: "film",
      action: null,
      blockers: [
        {
          message: "Resolve this screening.",
          screeningId: 7,
          starts_at: original.starts_at,
        },
      ],
    },
  });
  const link = await screen.findByRole("link", { name: /Screening 7/ });
  expect(link.getAttribute("href")).toBe("/screenings/7");
});
test.each([409, 0])(
  "conflict/unknown response %s freezes submit and retains reason until explicit review",
  async (status) => {
    let version = 3;
    const { user, request } = install({
      read: () => ({ ...original, version }),
      write: () => Promise.reject(Object.assign(Error(), { status })),
    });
    await user.click(
      await screen.findByRole("button", { name: "Cancel screening" }),
    );
    await user.type(
      screen.getByLabelText("Staff reason (optional)"),
      "Keep draft",
    );
    await user.click(
      screen.getByRole("button", { name: "Confirm cancellation" }),
    );
    await screen.findByRole("button", { name: "Review current details" });
    expect(
      screen.getByRole("button", { name: "Confirm cancellation" }).disabled,
    ).toBe(true);
    expect(screen.getByLabelText("Staff reason (optional)").value).toBe(
      "Keep draft",
    );
    version = 4;
    await user.click(
      screen.getByRole("button", { name: "Review current details" }),
    );
    await user.click(
      await screen.findByRole("button", { name: "Cancel screening" }),
    );
    await user.click(
      screen.getByRole("button", { name: "Confirm cancellation" }),
    );
    expect(
      request.mock.calls
        .filter(([, o]) => o.method)
        .map(([, o]) => o.body.expectedVersion),
    ).toEqual([3, 4]);
  },
);
test("wrong target success response is unconfirmed and never announces completion", async () => {
  const { user } = install({
    write: () => ({ ...original, id: 99, state: "cancelled", action: null }),
  });
  await user.click(
    await screen.findByRole("button", { name: "Cancel screening" }),
  );
  await user.click(
    screen.getByRole("button", { name: "Confirm cancellation" }),
  );
  await screen.findByRole("button", { name: "Review current details" });
  expect(screen.queryByText(/Screening cancelled. Unpaid places/)).toBeNull();
});
test("same-session suspension retains reason and returns to a safe explicit action", async () => {
  const { user, hide, show, request } = install();
  await user.click(
    await screen.findByRole("button", { name: "Cancel screening" }),
  );
  await user.type(
    screen.getByLabelText("Staff reason (optional)"),
    "Review later",
  );
  hide();
  show();
  expect((await screen.findByLabelText("Staff reason (optional)")).value).toBe(
    "Review later",
  );
  expect(request.mock.calls.filter(([, o]) => o.method)).toHaveLength(0);
});
test("read errors retry, while normal view has no refresh control", async () => {
  let fail = true;
  install({
    read: () => (fail ? ((fail = false), Promise.reject(Error())) : original),
  });
  await screen.findByText("Couldn’t check available actions.");
  fireEvent.click(screen.getByRole("button", { name: "Try again" }));
  await waitFor(() =>
    expect(
      screen.getByRole("button", { name: "Cancel screening" }),
    ).toBeTruthy(),
  );
  expect(screen.queryByRole("button", { name: /refresh/i })).toBeNull();
});
