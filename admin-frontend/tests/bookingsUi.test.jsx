import { afterEach, expect, test } from "vitest";
import { render, screen, cleanup, act } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { SessionContext } from "../src/features/session/SessionContext.js";
import { createSessionModel } from "../src/features/session/services/sessionModel.js";
import StaffBookings from "../src/features/bookings/components/StaffBookings.jsx";
import { validateStaffBookings } from "../src/features/bookings/services/staffBookings.js";
import { identity, response, deferred } from "./fixtures/sessionData.js";
const row = {
  reference: 7,
  booking_type: "customer",
  status: "hold",
  expires_at: "2000-01-01T00:00:00Z",
  blocks_places: false,
  deadline_elapsed: true,
  total_cents: 1801,
  place_count: 2,
};
const data = (id = 1) => ({
  screening_id: id,
  as_of: "2030-01-15T10:00:00Z",
  currency: "EUR",
  bookings: [{ ...row }],
  next_after: null,
});
let models = [];
afterEach(() => {
  cleanup();
  models.forEach((m) => m.stop());
  models = [];
});
async function install(read) {
  const model = createSessionModel({
    fetchImpl: async (url, o) =>
      url.endsWith("/staff/session") ? response(identity()) : read(url, o),
  });
  models.push(model);
  await model.check();
  const view = render(
    <SessionContext.Provider value={model}>
      <StaffBookings key={1} screeningId={1} />
    </SessionContext.Provider>,
  );
  return { view, model };
}
test("booking history exposes stored details, unknown categories and expired deadlines", async () => {
  const user = userEvent.setup();
  await install(async (url) => {
    const d = data();
    if (url.endsWith("/7"))
      Object.assign(d.bookings[0], {
        contact_email: "guest@example.invalid",
        tickets: [
          {
            seat_id: 2,
            display_label: "2",
            is_wheelchair: false,
            category: "adult",
            amount_charged: 1201,
          },
          {
            seat_id: 101,
            display_label: "W1",
            is_wheelchair: true,
            category: null,
            amount_charged: 600,
          },
        ],
      });
    return response(d);
  });
  await screen.findByText("Booking 7");
  expect(screen.getByText(/Expired \(deadline elapsed\)/)).toBeTruthy();
  await user.click(
    screen.getByRole("button", { name: "View details for booking 7" }),
  );
  await screen.findByText("guest@example.invalid");
  expect(screen.getByText(/Wheelchair W1.*Category not recorded/)).toBeTruthy();
  expect(screen.getByText("€18.01")).toBeTruthy();
  expect(screen.getByText("No")).toBeTruthy();
  await user.click(
    screen.getByRole("button", { name: "Hide details for booking 7" }),
  );
  expect(screen.queryByText("guest@example.invalid")).toBeNull();
});
test("booking list retries failures and rejects late data after screening changes", async () => {
  const old = deferred();
  const { view, model } = await install(async (url) =>
    url.includes("/1/") ? old.promise : response({ ...data(2), bookings: [] }),
  );
  view.rerender(
    <SessionContext.Provider value={model}>
      <StaffBookings key={2} screeningId={2} />
    </SessionContext.Provider>,
  );
  await screen.findByText("No bookings on this page.");
  await act(async () => old.resolve(response(data())));
  expect(screen.queryByText("Booking 7")).toBeNull();
});
test("booking detail handles unavailable references and retry", async () => {
  const user = userEvent.setup();
  let failed = true;
  await install(async (url) =>
    url.endsWith("/7") && failed
      ? response(null, 404)
      : response(
          url.endsWith("/7")
            ? {
                ...data(),
                bookings: [
                  {
                    ...row,
                    contact_email: null,
                    tickets: [
                      {
                        seat_id: 1,
                        display_label: "1",
                        is_wheelchair: false,
                        category: null,
                        amount_charged: 1801,
                      },
                    ],
                    place_count: 1,
                  },
                ],
              }
            : data(),
        ),
  );
  await user.click(
    await screen.findByRole("button", { name: "View details for booking 7" }),
  );
  await screen.findByRole("alert");
  failed = false;
  await user.click(screen.getByRole("button", { name: "Try again" }));
  await screen.findByText("Not recorded");
});
test("invalid identity, totals and cursors are withheld", () => {
  expect(() => validateStaffBookings(data(), 2)).toThrow();
  const bad = data();
  bad.bookings[0].total_cents = -1;
  expect(() => validateStaffBookings(bad, 1)).toThrow();
  expect(() =>
    validateStaffBookings({ ...data(), next_after: 7 }, 1),
  ).toThrow();
});

test("list retry and bounded next/previous navigation retain screening scope", async () => {
  const user = userEvent.setup();
  let failed = true;
  const calls = [];
  await install(async (url) => {
    calls.push(url);
    if (failed) return response(null, 503);
    return response(
      url.includes("?after=100")
        ? { ...data(), bookings: [] }
        : {
            ...data(),
            bookings: Array.from({ length: 100 }, (_, i) => ({
              ...row,
              reference: i + 1,
            })),
            next_after: 100,
          },
    );
  });
  await screen.findByRole("alert");
  failed = false;
  await user.click(screen.getByRole("button", { name: "Try again" }));
  await screen.findByText("Booking 100");
  await user.click(screen.getByRole("button", { name: "Next bookings" }));
  await screen.findByText("No bookings on this page.");
  expect(calls.at(-1)).toBe("/api/staff/screenings/1/bookings?after=100");
  await user.click(screen.getByRole("button", { name: "Previous bookings" }));
  await screen.findByText("Booking 100");
});
test("closing a detail aborts its read and never restores a late contact", async () => {
  const user = userEvent.setup(),
    pending = deferred();
  let detailSignal;
  await install(async (url, options) => {
    if (url.endsWith("/7")) {
      detailSignal = options.signal;
      return pending.promise;
    }
    return response(data());
  });
  await user.click(
    await screen.findByRole("button", { name: "View details for booking 7" }),
  );
  await user.click(
    screen.getByRole("button", { name: "Hide details for booking 7" }),
  );
  expect(detailSignal.aborted).toBe(true);
  await act(async () =>
    pending.resolve(
      response({
        ...data(),
        bookings: [
          {
            ...row,
            contact_email: "late@example.invalid",
            place_count: 0,
            total_cents: null,
            tickets: [],
          },
        ],
      }),
    ),
  );
  expect(screen.queryByText("late@example.invalid")).toBeNull();
});
