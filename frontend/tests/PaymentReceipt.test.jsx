import { afterEach, expect, test, vi } from "vitest";
import {
  cleanup,
  render,
  screen,
  fireEvent,
  waitFor,
} from "@testing-library/react";
import PaymentReceipt from "../src/features/payments/components/PaymentReceipt.jsx";
import { readPayment } from "../src/features/payments/services/paymentService.js";
vi.mock("../src/features/payments/services/paymentService.js", () => ({
  readPayment: vi.fn(),
  resumePayment: vi.fn(),
}));
const id = "72b766db-cbc1-4bc4-94ae-304d3c497ecb";
const receipt = (state) => ({
  id,
  bookingId: 42,
  state,
  amountCents: 1800,
  currency: "EUR",
  tickets: [
    { seatId: 2, label: "2", category: "adult" },
    { seatId: 101, label: "W1", category: "child", wheelchair: true },
  ],
  visit: {
    filmTitle: "Hope",
    cityName: "Oulu",
    capacity: 100,
    startsAt: "2026-12-10T12:00:00Z",
  },
});
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});
test("returning from Stripe waits for server confirmation and shows stored places", async () => {
  readPayment.mockResolvedValue(receipt("pending"));
  render(<PaymentReceipt id={id} onBack={() => {}} />);
  await screen.findByRole("heading", {
    name: "Waiting for payment confirmation",
  });
  expect(screen.queryByText("Payment confirmed")).toBeNull();
  expect(screen.getByText("Wheelchair W1 · Child")).toBeTruthy();
  expect(screen.getByRole("button", { name: "Continue payment" })).toBeTruthy();
});
test("only a server-confirmed paid receipt labels places confirmed", async () => {
  readPayment.mockResolvedValue(receipt("paid"));
  render(<PaymentReceipt id={id} onBack={() => {}} />);
  await screen.findByRole("heading", { name: "Payment confirmed" });
  expect(screen.queryByRole("button", { name: "Continue payment" })).toBeNull();
});
test.each([
  ["refund_pending", "Your refund is being processed"],
  ["refunded", "Your payment has been refunded"],
  ["refund_failed", "Your refund needs attention"],
  ["expired", "Your checkout has expired"],
])(
  "%s has an explicit state and cannot resume payment",
  async (state, title) => {
    readPayment.mockResolvedValue(receipt(state));
    render(<PaymentReceipt id={id} onBack={() => {}} />);
    await screen.findByRole("heading", { name: title });
    expect(
      screen.queryByRole("button", { name: "Continue payment" }),
    ).toBeNull();
  },
);
test("failed private receipt read offers retry without inventing success", async () => {
  readPayment
    .mockRejectedValueOnce(Error("Payment not found."))
    .mockResolvedValue(receipt("paid"));
  const back = vi.fn();
  render(<PaymentReceipt id={id} onBack={back} />);
  await screen.findByRole("alert");
  expect(screen.queryByText("Payment confirmed")).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Check again" }));
  await screen.findByRole("heading", { name: "Payment confirmed" });
  fireEvent.click(screen.getByRole("button", { name: "Return to screenings" }));
  expect(back).toHaveBeenCalledOnce();
  await waitFor(() => expect(readPayment).toHaveBeenCalledTimes(2));
});
