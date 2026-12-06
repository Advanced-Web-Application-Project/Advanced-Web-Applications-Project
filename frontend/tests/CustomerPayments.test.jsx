import userEvent from "@testing-library/user-event";
import { afterEach, expect, test, vi } from "vitest";
import {
  act,
  cleanup,
  render,
  screen,
  fireEvent,
  waitFor,
} from "@testing-library/react";
import { CustomerSessionContext } from "../src/features/account/CustomerSessionContext.js";
import CustomerPaymentReceipt from "../src/features/payments/components/CustomerPaymentReceipt.jsx";
import ReservationPaymentButton from "../src/features/payments/components/ReservationPaymentButton.jsx";
import {
  readReservationPayment,
  beginReservationPayment,
  paymentConfiguration,
} from "../src/features/payments/services/paymentService.js";
vi.mock(
  "../src/features/payments/services/paymentService.js",
  async (original) => ({
    ...(await original()),
    readReservationPayment: vi.fn(),
    beginReservationPayment: vi.fn(),
    resumeReservationPayment: vi.fn(),
    paymentConfiguration: vi.fn(),
  }),
);
const id = "72b766db-cbc1-4bc4-94ae-304d3c497ecb",
  session = {
    user: { id: 1, email: "owner@example.invalid" },
    expiresAt: "2030-01-03T12:00Z",
    csrfToken: "a".repeat(43),
  };
function model(initial = { status: "authenticated", session }) {
  let state = initial;
  const listeners = new Set();
  return {
    getSnapshot: () => state,
    subscribe: (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    check: vi.fn(),
    set: (s) => {
      state = s;
      listeners.forEach((l) => l());
    },
  };
}
const receipt = (state = "pending", extra = {}) => ({
  id,
  kind: "customer",
  bookingId: 42,
  state,
  amountCents: 1800,
  currency: "EUR",
  canPay: state === "pending",
  reservationActive: state === "pending",
  tickets: [{ seatId: 2, label: "2", category: "adult" }],
  visit: {
    filmTitle: "Private film",
    cityName: "Oulu",
    capacity: 100,
    startsAt: "2030-01-02T12:00Z",
  },
  ...extra,
});
function wrap(m, component) {
  return render(
    <CustomerSessionContext.Provider value={m}>
      {component}
    </CustomerSessionContext.Provider>,
  );
}
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});
test("return receipt requires authentication before any private read", async () => {
  const m = model({ status: "anonymous", session: null });
  wrap(m, <CustomerPaymentReceipt id={id} onBack={() => {}} />);
  expect(screen.getByText(/Sign in to the account that owns/)).toBeTruthy();
  expect(readReservationPayment).not.toHaveBeenCalled();
  readReservationPayment.mockResolvedValue(receipt("paid"));
  await act(async () => m.set({ status: "authenticated", session }));
  await screen.findByRole("heading", { name: "Payment confirmed" });
  expect(readReservationPayment).toHaveBeenCalledWith(
    id,
    session,
    expect.any(AbortSignal),
  );
});
test("account switch and logout hide old payment details and ignore late reads", async () => {
  let finish;
  readReservationPayment
    .mockImplementationOnce(
      () =>
        new Promise((r) => {
          finish = r;
        }),
    )
    .mockRejectedValue(Error("Payment not found"));
  const m = model();
  wrap(m, <CustomerPaymentReceipt id={id} onBack={() => {}} />);
  await waitFor(() => expect(readReservationPayment).toHaveBeenCalledOnce());
  await act(async () =>
    m.set({
      status: "authenticated",
      session: { ...session, user: { id: 2, email: "other@example.invalid" } },
    }),
  );
  await act(async () => finish(receipt("paid")));
  await screen.findByRole("alert");
  expect(screen.queryByText("Private film")).toBeNull();
  expect(
    screen.queryByRole("heading", { name: "Payment confirmed" }),
  ).toBeNull();
  await act(async () => m.set({ status: "anonymous", session: null }));
  expect(screen.queryByRole("alert")).toBeNull();
});
test("server-confirmed account payment refreshes reservations once", async () => {
  readReservationPayment.mockResolvedValue(receipt("paid"));
  const paid = vi.fn();
  wrap(
    model(),
    <CustomerPaymentReceipt id={id} onBack={() => {}} onPaid={paid} />,
  );
  await screen.findByRole("heading", { name: "Payment confirmed" });
  await waitFor(() => expect(paid).toHaveBeenCalledOnce());
  fireEvent.click(screen.getByRole("button", { name: "Check again" }));
  await waitFor(() => expect(readReservationPayment).toHaveBeenCalledTimes(2));
  expect(paid).toHaveBeenCalledOnce();
});
test("expired provider checkout retains an active reservation and offers a new attempt", async () => {
  readReservationPayment.mockResolvedValue(
    receipt("expired", { canPay: true, reservationActive: true }),
  );
  wrap(model(), <CustomerPaymentReceipt id={id} onBack={() => {}} />);
  await screen.findByRole("heading", { name: "Your checkout has expired" });
  expect(screen.getByText(/Your reservation remains unpaid/)).toBeTruthy();
  expect(
    screen.getByRole("button", { name: "Try payment again" }),
  ).toBeTruthy();
});
test("late-payment refund never offers another payment of an expired reservation", async () => {
  readReservationPayment.mockResolvedValue(
    receipt("refunded", { canPay: false, reservationActive: false }),
  );
  wrap(model(), <CustomerPaymentReceipt id={id} onBack={() => {}} />);
  await screen.findByRole("heading", {
    name: "Your payment has been refunded",
  });
  expect(screen.queryByRole("button", { name: "Continue payment" })).toBeNull();
});
test("Pay now is an explicit action and prevents duplicate starts while uncertain", async () => {
  paymentConfiguration.mockResolvedValue({ enabled: true });
  let finish;
  beginReservationPayment.mockImplementation(
    () =>
      new Promise((_, reject) => {
        finish = reject;
      }),
  );
  wrap(model(), <ReservationPaymentButton bookingId={42} />);
  const pay = await screen.findByRole("button", { name: "Pay now" });
  expect(beginReservationPayment).not.toHaveBeenCalled();
  const user = userEvent.setup();
  await user.tab();
  expect(document.activeElement).toBe(pay);
  await user.keyboard("{Enter}");
  fireEvent.click(pay);
  expect(beginReservationPayment).toHaveBeenCalledOnce();
  expect(beginReservationPayment).toHaveBeenCalledWith(42, session);
  await act(async () =>
    finish(Error("Outcome unknown; retry the same booking")),
  );
  await screen.findByRole("alert");
  expect(screen.getByRole("button", { name: "Pay now" }).disabled).toBe(false);
});
