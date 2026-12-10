import HomePage from "../src/pages/BookingPage.jsx";
import ReceiptActions from "../src/features/tickets/components/ReceiptActions.jsx";
import { afterEach, expect, test, vi } from "vitest";
import {
  cleanup,
  render,
  screen,
  fireEvent,
  waitFor,
} from "@testing-library/react";
import PrivateTicket from "../src/features/tickets/components/PrivateTicket.jsx";
import PaymentReceipt from "../src/features/payments/components/PaymentReceipt.jsx";
import {
  openTicket,
  readTicket,
  emailConfirmation,
} from "../src/features/tickets/services/ticketService.js";
import { readPayment } from "../src/features/payments/services/paymentService.js";
vi.mock("../src/features/tickets/services/ticketService.js", () => ({
  openTicket: vi.fn(),
  readTicket: vi.fn(),
  emailConfirmation: vi.fn(),
}));
vi.mock("../src/features/payments/services/paymentService.js", () => ({
  readPayment: vi.fn(),
  resumePayment: vi.fn(),
}));
const id = "72b766db-cbc1-4bc4-94ae-304d3c497ecb";
const paid = {
  id,
  bookingId: 42,
  state: "paid",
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
};
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  window.history.replaceState(null, "", "/");
});
test("email proof exchanges for an HttpOnly-backed receipt and print/save shows retained paid facts", async () => {
  openTicket.mockResolvedValue({ id });
  readTicket.mockResolvedValue(paid);
  const print = vi.spyOn(window, "print").mockImplementation(() => {});
  render(
    <PrivateTicket
      link={{ token: id + "." + "a".repeat(43) }}
      onBack={() => {}}
    />,
  );
  await screen.findByRole("heading", { name: "Payment confirmed" });
  expect(openTicket).toHaveBeenCalledOnce();
  expect(window.location.search).toContain("ticket=" + id);
  expect(screen.getByText("Wheelchair W1 · Child")).toBeTruthy();
  expect(screen.getByText("€18.00")).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Print / Save PDF" }));
  expect(print).toHaveBeenCalledOnce();
  print.mockRestore();
});
test("missing or expired proof offers recovery without inventing a paid ticket", async () => {
  readTicket
    .mockRejectedValueOnce(
      Error("This private receipt is unavailable or has expired."),
    )
    .mockResolvedValue(paid);
  render(<PrivateTicket link={{ id }} onBack={() => {}} />);
  await screen.findByRole("alert");
  expect(screen.queryByRole("button", { name: "Print / Save PDF" })).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Check again" }));
  await screen.findByRole("heading", { name: "Payment confirmed" });
});
test("unmount discards a late private receipt response", async () => {
  let resolve;
  readTicket.mockReturnValue(new Promise((r) => (resolve = r)));
  const view = render(<PrivateTicket link={{ id }} onBack={() => {}} />);
  view.unmount();
  resolve(paid);
  await waitFor(() =>
    expect(screen.queryByText("RIO Booking Confirmation")).toBeNull(),
  );
});
test("paid browser receipt supports email retry and print independently of mail failure", async () => {
  readPayment.mockResolvedValue({ ...paid, confirmation: "failed" });
  emailConfirmation
    .mockRejectedValueOnce(Error("Mail unavailable"))
    .mockResolvedValue({ delivery: "queued" });
  render(<PaymentReceipt id={id} onBack={() => {}} />);
  await screen.findByRole("heading", { name: "Payment confirmed" });
  fireEvent.click(screen.getByRole("button", { name: "Email confirmation" }));
  await screen.findByRole("alert");
  expect(screen.getByRole("button", { name: "Print / Save PDF" })).toBeTruthy();
  expect(
    screen.getByText("Your places are confirmed.", { exact: false }),
  ).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Email confirmation" }));
  await waitFor(() => expect(emailConfirmation).toHaveBeenCalledTimes(2));
});
test("unpaid receipt has no print/save confirmation or email controls", async () => {
  readPayment.mockResolvedValue({ ...paid, state: "pending" });
  render(<PaymentReceipt id={id} onBack={() => {}} />);
  await screen.findByRole("heading", {
    name: "Waiting for payment confirmation",
  });
  expect(screen.queryByRole("button", { name: "Print / Save PDF" })).toBeNull();
  expect(
    screen.queryByRole("button", { name: "Email confirmation" }),
  ).toBeNull();
});

test("current server delivery failure replaces queued state and permits another attempt", () => {
  const view = render(<ReceiptActions id={id} delivery="queued" />);
  expect(
    screen.getByRole("button", { name: "Email confirmation" }).disabled,
  ).toBe(true);
  view.rerender(<ReceiptActions id={id} delivery="failed" />);
  expect(
    screen.getByRole("button", { name: "Email confirmation" }).disabled,
  ).toBe(false);
});
test("a private email fragment opened in an already mounted page is exchanged and removed", async () => {
  openTicket.mockResolvedValue({ id });
  readTicket.mockResolvedValue(paid);
  render(<HomePage />);
  window.history.replaceState(
    null,
    "",
    "/#ticket=" + id + "." + "a".repeat(43),
  );
  fireEvent(window, new HashChangeEvent("hashchange"));
  await screen.findByRole("heading", { name: "Payment confirmed" });
  expect(window.location.hash).toBe("");
});
