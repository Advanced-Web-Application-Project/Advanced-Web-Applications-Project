import { Activity, useState } from "react";
import { useReservation } from "../src/features/bookings/hooks/useReservation.js";
import { afterEach, expect, test } from "vitest";
import { render, screen, cleanup, act } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router";
import { createSessionModel } from "../src/features/session/services/sessionModel.js";
import { SessionContext } from "../src/features/session/SessionContext.js";
import StaffReservation from "../src/features/bookings/components/StaffReservation.jsx";
import ReservationSeatMap from "../src/features/bookings/components/ReservationSeatMap.jsx";
import { getReservationModel } from "../src/features/bookings/services/reservationModel.js";
import { occupancyRows } from "../src/features/screenings/services/occupancyLayout.js";
import { occupancyData } from "./fixtures/occupancyData.js";
import { identity, response, deferred } from "./fixtures/sessionData.js";
import {
  reservationQuote,
  reservationResult,
} from "./fixtures/reservationData.js";
let models = [];
afterEach(() => {
  cleanup();
  models.forEach((m) => m.stop());
  models = [];
});
function ReservationHarness(props) {
  const { draft } = useReservation();
  const [editingStep, setStep] = useState("selection");
  const step = draft?.result
    ? "confirmation"
    : draft?.attempt || draft?.phase === "review"
      ? "review"
      : editingStep;
  return <StaffReservation {...props} step={step} onStep={setStep} />;
}
async function install(read, context = occupancyData()) {
  const calls = [];
  const model = createSessionModel({
    fetchImpl: async (url, o) => {
      if (url.endsWith("/session")) return response(identity());
      calls.push({ url, ...o });
      return read(url, o);
    },
  });
  models.push(model);
  await model.check();
  const draw = (mode = "visible") => (
    <Activity mode={mode}>
      <MemoryRouter>
        <SessionContext.Provider value={model}>
          <ReservationHarness
            data={context}
            origin="/screenings/1?dateFrom=2030-01-15"
            onRefresh={() => {}}
          />
        </SessionContext.Provider>
      </MemoryRouter>
    </Activity>
  );
  const view = render(draw());
  return { calls, model, view, draw };
}
test.each([100, 200])(
  "customer-style selectable map keeps %s seated places plus W1–W10 and staff codes",
  (capacity) => {
    const context = occupancyData(1, capacity);
    render(
      <ReservationSeatMap
        layout={{
          rows: occupancyRows(context.places),
          wheelchairs: context.places.filter((p) => p.is_wheelchair),
        }}
        selectedIds={[6]}
        onToggle={() => {}}
      />,
    );
    expect(screen.getAllByRole("button").length).toBe(capacity + 10);
    expect(
      screen
        .getByRole("button", { name: "Row 1, seat 6, selected" })
        .getAttribute("aria-pressed"),
    ).toBe("true");
    expect(
      screen
        .getByRole("button", { name: "Row 1, seat 1, ceo reserved" })
        .getAttribute("aria-disabled"),
    ).toBe("true");
    expect(
      screen.getByRole("button", { name: "Wheelchair space W10, available" }),
    ).toBeTruthy();
  },
);
test("keyboard selection, categories, email, explicit review and unpaid confirmation", async () => {
  const user = userEvent.setup(),
    context = occupancyData();
  let q;
  const api = await install(async (url, o) => {
    const body = JSON.parse(o.body);
    if (url.endsWith("/quote")) {
      q = reservationQuote(context, body);
      return response(q);
    }
    return response(reservationResult(q));
  }, context);
  await user.click(screen.getByRole("button", { name: "Reserve places" }));
  const seat = screen.getByRole("button", { name: "Row 1, seat 6, available" });
  seat.focus();
  await user.keyboard(" ");
  expect(seat.getAttribute("aria-pressed")).toBe("true");
  await user.keyboard("{ArrowRight}");
  expect(document.activeElement).toBe(
    screen.getByRole("button", { name: "Row 1, seat 7, available" }),
  );
  await user.click(
    screen.getByRole("button", { name: "Wheelchair space W1, available" }),
  );
  await user.click(screen.getByRole("button", { name: "Continue to details" }));
  await user.selectOptions(
    screen.getByLabelText("Ticket for Wheelchair W1"),
    "child",
  );
  await user.type(
    screen.getByLabelText("Customer email address"),
    "guest@example.invalid",
  );
  await user.click(
    screen.getByRole("button", { name: "Review reservation", exact: true }),
  );
  await screen.findByRole("button", { name: "Confirm unpaid reservation" });
  expect(api.calls.length).toBe(1);
  expect(screen.getByText("€18.00")).toBeTruthy();
  expect(screen.getByText(/Places are not secured until/)).toBeTruthy();
  await user.click(
    screen.getByRole("button", { name: "Confirm unpaid reservation" }),
  );
  await screen.findByRole("heading", { name: "Reservation 77" });
  expect(screen.getByRole("status").textContent).toContain("Unpaid");
  expect(api.calls.length).toBe(2);
});
test("sixth place is rejected, and changing a reviewed selection invalidates its quote", async () => {
  const user = userEvent.setup(),
    context = occupancyData();
  const api = await install(
    async (u, o) => response(reservationQuote(context, JSON.parse(o.body))),
    context,
  );
  await user.click(screen.getByRole("button", { name: "Reserve places" }));
  for (const label of [6, 7, 8, 9, 10])
    await user.click(
      screen.getByRole("button", { name: `Row 1, seat ${label}, available` }),
    );
  await user.click(
    screen.getByRole("button", { name: "Wheelchair space W1, available" }),
  );
  expect(screen.getByRole("alert").textContent).toContain("at most five");
  expect(api.calls.length).toBe(0);
  await user.click(screen.getByRole("button", { name: "Continue to details" }));
  await user.type(
    screen.getByLabelText("Customer email address"),
    "guest@example.invalid",
  );
  await user.click(
    screen.getByRole("button", { name: "Review reservation", exact: true }),
  );
  await screen.findByRole("button", { name: "Confirm unpaid reservation" });
  await user.click(screen.getByRole("button", { name: "Edit selection" }));
  expect(
    screen.queryByRole("button", { name: "Confirm unpaid reservation" }),
  ).toBeNull();
});
test("uncertain confirmation survives remount and requires explicit same-request recovery", async () => {
  const user = userEvent.setup(),
    context = occupancyData(),
    pending = deferred();
  let q;
  const api = await install(async (url, o) => {
    if (url.endsWith("/quote")) {
      q = reservationQuote(context, JSON.parse(o.body));
      return response(q);
    }
    return pending.promise;
  }, context);
  await user.click(screen.getByRole("button", { name: "Reserve places" }));
  await user.click(
    screen.getByRole("button", { name: "Row 1, seat 6, available" }),
  );
  await user.click(screen.getByRole("button", { name: "Continue to details" }));
  await user.type(
    screen.getByLabelText("Customer email address"),
    "guest@example.invalid",
  );
  await user.click(
    screen.getByRole("button", { name: "Review reservation", exact: true }),
  );
  await user.click(
    await screen.findByRole("button", { name: "Confirm unpaid reservation" }),
  );
  await act(async () => pending.reject(Error("lost connection")));
  await screen.findByRole("button", { name: "Retry same reservation request" });
  api.view.unmount();
  render(api.draw());
  expect(
    screen.getByRole("button", { name: "Retry same reservation request" }),
  ).toBeTruthy();
  expect(api.calls.length).toBe(2);
  expect(getReservationModel(api.model).getSnapshot().attempt).toBeTruthy();
});

test("an incomplete refreshed inventory withholds selection and confirmation", async () => {
  const context = occupancyData();
  const api = await install(() => response(null), context);
  await act(async () => {
    getReservationModel(api.model).start(context, "/screenings/1");
  });
  const incomplete = {
    ...context,
    availability: {
      ...context.availability,
      inventory_complete: false,
      seated: { total: 100, available: null },
      wheelchair: { total: 10, available: null },
    },
  };
  api.view.rerender(
    <MemoryRouter>
      <SessionContext.Provider value={api.model}>
        <StaffReservation
          data={incomplete}
          origin="/screenings/1"
          onRefresh={() => {}}
        />
      </SessionContext.Provider>
    </MemoryRouter>,
  );
  expect(screen.getByRole("alert").textContent).toContain(
    "Inventory is incomplete",
  );
  expect(
    screen.queryByRole("button", { name: "Review reservation", exact: true }),
  ).toBeNull();
  expect(api.calls.length).toBe(0);
});

test("same review phase never reclaims heading focus after Activity resumes", async () => {
  const user = userEvent.setup(),
    context = occupancyData();
  const api = await install(
    async (url, options) =>
      response(reservationQuote(context, JSON.parse(options.body))),
    context,
  );
  await user.click(screen.getByRole("button", { name: "Reserve places" }));
  await user.click(
    screen.getByRole("button", { name: "Row 1, seat 6, available" }),
  );
  await user.click(screen.getByRole("button", { name: "Continue to details" }));
  await user.type(
    screen.getByLabelText("Customer email address"),
    "guest@example.invalid",
  );
  await user.click(
    screen.getByRole("button", { name: "Review reservation", exact: true }),
  );
  const confirm = await screen.findByRole("button", {
    name: "Confirm unpaid reservation",
  });
  confirm.focus();
  api.view.rerender(api.draw("hidden"));
  api.view.rerender(api.draw());
  expect(document.activeElement.tagName).not.toMatch(/^H[12]$/);
  expect(api.calls).toHaveLength(1);
});
