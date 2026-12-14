import { afterEach, expect, test } from "vitest";
import { render, screen, cleanup, act } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Routes, Route, Link, useNavigate } from "react-router";
import { createSessionModel } from "../src/features/session/services/sessionModel.js";
import { SessionContext } from "../src/features/session/SessionContext.js";
import StaffReservationPage from "../src/pages/StaffReservationPage.jsx";
import ReservationRecoveryNotice from "../src/features/bookings/components/ReservationRecoveryNotice.jsx";
import { getReservationModel } from "../src/features/bookings/services/reservationModel.js";
import { occupancyData } from "./fixtures/occupancyData.js";
import { identity, response, deferred } from "./fixtures/sessionData.js";
import {
  reservationQuote,
  reservationResult,
} from "./fixtures/reservationData.js";
const models = [];
afterEach(() => {
  cleanup();
  models.splice(0).forEach((m) => m.stop());
});
function History() {
  const navigate = useNavigate();
  return <button onClick={() => navigate(-1)}>Browser Back</button>;
}
async function install({
  path = "/screenings/1/reserve?cityId=7&dateFrom=2030-01-15",
  request = () => undefined,
  initialPhase = null,
} = {}) {
  const context = occupancyData(),
    calls = [];
  context.screening.film_artwork_url = `/api/media/posters/${"a".repeat(64)}.jpg`;
  let quote;
  const model = createSessionModel({
    fetchImpl: async (url, o = {}) => {
      if (url.endsWith("/session")) return response(identity());
      calls.push({ url, ...o });
      const custom = request(url, o);
      if (custom !== undefined) return custom;
      if (url.endsWith("/quote")) {
        quote = reservationQuote(context, JSON.parse(o.body));
        return response(quote);
      }
      if (url === "/api/staff/reservations")
        return response(reservationResult(quote));
      if (url === "/api/staff/screenings/1") return response(context);
      throw Error("Unexpected request " + url);
    },
  });
  models.push(model);
  await model.check();
  if (initialPhase) {
    const reservation = getReservationModel(model);
    reservation.start(context, "/screenings/1/reserve?cityId=7");
    reservation.update({
      items: [{ seatId: 6, category: "adult" }],
      email: "guest@example.invalid",
    });
    await reservation.review();
    if (initialPhase === "pending") await reservation.confirm();
  }
  render(
    <SessionContext.Provider value={model}>
      <MemoryRouter initialEntries={[path]}>
        <ReservationRecoveryNotice />
        <History />
        <Routes>
          <Route
            path="/screenings/:screeningId/reserve/*"
            element={<StaffReservationPage />}
          />
          <Route
            path="/screenings/:screeningId"
            element={
              <>
                <h1>Seats destination</h1>
                <Link to="/screenings/1/reserve/review?cityId=7">
                  Resume request
                </Link>
              </>
            }
          />
          <Route
            path="/screenings/:screeningId/bookings"
            element={<h1>Bookings destination</h1>}
          />
        </Routes>
      </MemoryRouter>
    </SessionContext.Provider>,
  );
  return { calls, model, context, user: userEvent.setup() };
}
async function selectAndDetails(user) {
  await user.click(
    await screen.findByRole("button", { name: "Reserve places", exact: true }),
  );
  await user.click(
    screen.getByRole("button", { name: "Row 1, seat 6, available" }),
  );
  await user.click(screen.getByRole("button", { name: "Continue to details" }));
  await screen.findByLabelText("Customer email address");
}
test("route stages isolate map/contact/review, require explicit confirm and preserve server result", async () => {
  const { user, calls } = await install();
  await selectAndDetails(user);
  expect(
    screen.getByRole("img", { name: "Film 1 poster" }).getAttribute("src"),
  ).toBe(`/api/media/posters/${"a".repeat(64)}.jpg`);
  expect(screen.queryByRole("group", { name: "Auditorium places" })).toBeNull();
  await user.type(
    screen.getByLabelText("Customer email address"),
    "guest@example.invalid",
  );
  await user.click(
    screen.getByRole("button", { name: "Review reservation", exact: true }),
  );
  await screen.findByRole("button", { name: "Confirm unpaid reservation" });
  expect(screen.getByRole("img", { name: "Film 1 poster" })).toBeTruthy();
  expect(calls.filter((c) => c.url === "/api/staff/reservations")).toHaveLength(
    0,
  );
  expect(screen.queryByLabelText("Customer email address")).toBeNull();
  await user.click(
    screen.getByRole("button", { name: "Confirm unpaid reservation" }),
  );
  await screen.findByRole("heading", {
    name: "Reservation confirmed",
    exact: true,
  });
  expect(screen.getByText(/Unpaid — no payment/)).toBeTruthy();
  expect(screen.getByRole("img", { name: "Film 1 poster" })).toBeTruthy();
  expect(calls.filter((c) => c.url === "/api/staff/reservations")).toHaveLength(
    1,
  );
  await user.click(
    screen.getByRole("button", {
      name: "View screening bookings",
      exact: true,
    }),
  );
  await screen.findByRole("heading", { name: "Bookings destination" });
});
test("browser Back returns to editable details and invalidates the previous quote without writing", async () => {
  const { user, calls, model } = await install();
  await selectAndDetails(user);
  await user.type(
    screen.getByLabelText("Customer email address"),
    "kept@example.invalid",
  );
  await user.click(
    screen.getByRole("button", { name: "Review reservation", exact: true }),
  );
  await screen.findByRole("button", { name: "Confirm unpaid reservation" });
  await user.click(screen.getByRole("button", { name: "Browser Back" }));
  expect(await screen.findByLabelText("Customer email address")).toHaveProperty(
    "value",
    "kept@example.invalid",
  );
  expect(getReservationModel(model).getSnapshot().quote).toBeNull();
  expect(calls.filter((c) => c.url === "/api/staff/reservations")).toHaveLength(
    0,
  );
});
test.each(["review", "confirmation", "details"])(
  "direct/reloaded %s without a draft never submits or fabricates a receipt",
  async (step) => {
    const { calls } = await install({ path: "/screenings/1/reserve/" + step });
    await screen.findByText(/This tab doesn’t have a reservation draft/);
    expect(
      screen.queryByRole("button", { name: "Confirm unpaid reservation" }),
    ).toBeNull();
    expect(calls.every((c) => !c.method || c.method === "GET")).toBe(true);
  },
);
test("unconfirmed allocation stays frozen across Seats navigation and only explicit retry repeats its exact request", async () => {
  let quote,
    attempts = 0;
  const { user, calls, context } = await install({
    request: (url, o) => {
      if (url.endsWith("/quote")) {
        quote = reservationQuote(occupancyData(), JSON.parse(o.body));
        return response(quote);
      }
      if (url === "/api/staff/reservations") {
        attempts++;
        return attempts === 1
          ? Promise.reject(Error("lost connection"))
          : response(reservationResult(quote));
      }
    },
  });
  await selectAndDetails(user);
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
  await screen.findByRole("button", { name: "Retry same reservation request" });
  await user.click(screen.getByRole("link", { name: "Back to Seats" }));
  await screen.findByRole("heading", { name: "Seats destination" });
  expect(
    screen.getByRole("complementary", { name: "Pending reservation" }),
  ).toBeTruthy();
  expect(attempts).toBe(1);
  await user.click(
    screen.getByRole("link", {
      name: "Recover reservation request",
      exact: true,
    }),
  );
  await screen.findByRole("button", { name: "Retry same reservation request" });
  expect(
    screen.queryByRole("complementary", { name: "Pending reservation" }),
  ).toBeNull();
  expect(attempts).toBe(1);
  await user.click(
    screen.getByRole("button", { name: "Retry same reservation request" }),
  );
  await screen.findByRole("heading", {
    name: "Reservation confirmed",
    exact: true,
  });
  const writes = calls.filter((c) => c.url === "/api/staff/reservations");
  expect(writes[1].body).toBe(writes[0].body);
  expect(writes[1].headers["Idempotency-Key"]).toBe(
    writes[0].headers["Idempotency-Key"],
  );
  expect(context.screening.id).toBe(1);
});
test("leaving while quote is pending cannot navigate back or confirm automatically", async () => {
  const pending = deferred();
  const { user, context, calls } = await install({
    request: (url) => (url.endsWith("/quote") ? pending.promise : undefined),
  });
  await selectAndDetails(user);
  await user.type(
    screen.getByLabelText("Customer email address"),
    "guest@example.invalid",
  );
  await user.click(
    screen.getByRole("button", { name: "Review reservation", exact: true }),
  );
  await user.click(screen.getByRole("link", { name: "Back to Seats" }));
  await act(async () =>
    pending.resolve(
      response(
        reservationQuote(context, {
          seatId: [{ seatId: 6, category: "adult" }],
        }),
      ),
    ),
  );
  expect(
    screen.getByRole("heading", { name: "Seats destination" }),
  ).toBeTruthy();
  expect(calls.filter((c) => c.url === "/api/staff/reservations")).toHaveLength(
    0,
  );
});
test("definitive rejection removes confirm and requires an explicit new review", async () => {
  const { user, model } = await install({
    request: (url) =>
      url === "/api/staff/reservations"
        ? response(null, 409, "QUOTE_CHANGED")
        : undefined,
  });
  await selectAndDetails(user);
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
  await screen.findByLabelText("Customer email address");
  expect(getReservationModel(model).getSnapshot().attempt).toBeNull();
  expect(
    screen.queryByRole("button", { name: "Confirm unpaid reservation" }),
  ).toBeNull();
});

test("Back during a pending quote cancels it and leaves an editable selection", async () => {
  const pending = deferred();
  const { user, context, model } = await install({
    request: (url) => (url.endsWith("/quote") ? pending.promise : undefined),
  });
  await selectAndDetails(user);
  await user.type(
    screen.getByLabelText("Customer email address"),
    "guest@example.invalid",
  );
  await user.click(
    screen.getByRole("button", { name: "Review reservation", exact: true }),
  );
  await user.click(screen.getByRole("button", { name: "Browser Back" }));
  await screen.findByRole("button", { name: "Continue to details" });
  expect(getReservationModel(model).getSnapshot().phase).toBe("edit");
  await act(async () =>
    pending.resolve(
      response(
        reservationQuote(context, {
          seatId: [{ seatId: 6, category: "adult" }],
        }),
      ),
    ),
  );
  expect(getReservationModel(model).getSnapshot().quote).toBeNull();
  expect(
    screen
      .getByRole("button", { name: "Row 1, seat 6, selected" })
      .getAttribute("aria-disabled"),
  ).toBe("false");
});
