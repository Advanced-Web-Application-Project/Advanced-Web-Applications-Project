export default function TicketDetails({ data }) {
  return (
    <div className="printable-ticket">
      <h3>RIO Booking Confirmation</h3>
      <p>
        Booking reference: <strong>{data.bookingId}</strong>
      </p>
      {data.visit?.filmTitle && (
        <p>
          {data.visit.filmTitle} · {data.visit.cityName} · {data.visit.capacity}
          -seat screen
        </p>
      )}
      {data.visit?.startsAt && (
        <p>
          {new Intl.DateTimeFormat("en-GB", {
            timeZone: "Europe/Helsinki",
            dateStyle: "medium",
            timeStyle: "short",
          }).format(new Date(data.visit.startsAt))}{" "}
          (Helsinki)
        </p>
      )}
      <p>
        Status: <strong>Paid</strong>
      </p>
      <p>
        Total:{" "}
        <strong>
          {new Intl.NumberFormat("en-GB", {
            style: "currency",
            currency: "EUR",
          }).format(data.amountCents / 100)}
        </strong>
      </p>
      <ul>
        {data.tickets.map((t) => (
          <li key={t.seatId}>
            {t.wheelchair ? "Wheelchair" : "Seat"} {t.label ?? t.seatId} ·{" "}
            {t.category === "child" ? "Child" : "Adult"}
          </li>
        ))}
      </ul>
    </div>
  );
}
