const validId = (value) =>
  Number.isInteger(value) && value > 0 && value <= 2147483647;
const money = (value) => Number.isSafeInteger(value) && value >= 0;
const statuses = new Set([
  "hold",
  "reserved",
  "paid",
  "expired",
  "company_invoiced",
]);
export function validateStaffBookings(data, screeningId, reference = null) {
  if (
    !data ||
    data.screening_id !== screeningId ||
    data.currency !== "EUR" ||
    typeof data.as_of !== "string" ||
    !Number.isFinite(Date.parse(data.as_of)) ||
    !Array.isArray(data.bookings) ||
    data.bookings.length > 100 ||
    !(data.next_after === null || validId(data.next_after))
  )
    throw new Error("Invalid booking response");
  const seen = new Set();
  for (const b of data.bookings) {
    if (
      !validId(b.reference) ||
      seen.has(b.reference) ||
      !statuses.has(b.status) ||
      !["customer", "ceo"].includes(b.booking_type) ||
      typeof b.blocks_places !== "boolean" ||
      typeof b.deadline_elapsed !== "boolean" ||
      !Number.isInteger(b.place_count) ||
      b.place_count < 0 ||
      !(b.total_cents === null || money(b.total_cents)) ||
      !(
        b.expires_at === null ||
        (typeof b.expires_at === "string" &&
          Number.isFinite(Date.parse(b.expires_at)))
      )
    )
      throw new Error("Invalid booking response");
    seen.add(b.reference);
    if (reference !== null) {
      if (
        b.reference !== reference ||
        !(b.contact_email === null || typeof b.contact_email === "string") ||
        !Array.isArray(b.tickets) ||
        b.tickets.length !== b.place_count ||
        b.tickets.some(
          (t) =>
            !validId(t.seat_id) ||
            typeof t.display_label !== "string" ||
            typeof t.is_wheelchair !== "boolean" ||
            ![null, "adult", "child", "company"].includes(t.category) ||
            !money(t.amount_charged),
        ) ||
        (b.tickets.length > 0 &&
          b.tickets.reduce((n, t) => n + t.amount_charged, 0) !== b.total_cents)
      )
        throw new Error("Invalid booking detail");
    }
  }
  if (
    reference !== null &&
    (data.bookings.length !== 1 || data.next_after !== null)
  )
    throw new Error("Invalid booking detail");
  if (
    data.next_after !== null &&
    (data.bookings.length !== 100 ||
      data.bookings.at(-1).reference !== data.next_after)
  )
    throw new Error("Invalid booking page");
  return data;
}
export const formatStoredTotal = (cents) =>
  cents === null
    ? "Not recorded"
    : new Intl.NumberFormat("en-IE", {
        style: "currency",
        currency: "EUR",
      }).format(cents / 100);
export function bookingStatus(b) {
  if (b.booking_type === "ceo") return "CEO Reserved";
  if (b.status === "expired") return "Expired / Released";
  if (b.deadline_elapsed) return "Expired (deadline elapsed)";
  return {
    hold: "Active Hold",
    reserved: "Unpaid Reservation",
    paid: "Paid",
    company_invoiced: "Company Secured",
  }[b.status];
}
