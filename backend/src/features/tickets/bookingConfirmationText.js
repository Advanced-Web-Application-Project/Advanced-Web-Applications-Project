const line = (value) =>
  String(value ?? "")
    .replace(/[\r\n\t]+/g, " ")
    .trim();
export function bookingConfirmationText({
  snapshot,
  amountCents,
  link,
  guest,
}) {
  const startsAt = new Date(snapshot.starts_at);
  const time = Number.isFinite(startsAt.getTime())
    ? new Intl.DateTimeFormat("en-GB", {
        timeZone: "Europe/Helsinki",
        dateStyle: "full",
        timeStyle: "short",
      }).format(startsAt) + " (Helsinki time)"
    : "See your receipt for the showtime";
  const places = (snapshot.tickets ?? [])
    .map(
      (ticket) =>
        `${ticket.wheelchair ? "Wheelchair" : "Seat"} ${line(ticket.label ?? ticket.seatId)} · ${ticket.category === "child" ? "Child" : "Adult"}`,
    )
    .join("\n");
  const total = new Intl.NumberFormat("en-GB", {
    style: "currency",
    currency: "EUR",
  }).format(amountCents / 100);
  return `Your payment is confirmed. Booking reference: ${snapshot.bookingId}.

Film: ${line(snapshot.film_title)}
Cinema: ${line(snapshot.city_name)} · ${snapshot.capacity}-seat screen
Showtime: ${time}
Places:
${places}
Total paid: ${total}

This email is a booking confirmation, not an admission ticket.
Open your receipt to view or print/save your booking:
${link}

${guest ? "Keep this link private. It expires 24 hours after the screening. It grants receipt access, not admission validation." : "Sign in to the RIO account that owns this booking."}`;
}
