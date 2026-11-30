import { useCallback, useState } from "react";
import { useStaffRead } from "../../session/hooks/useStaffRead.js";
import {
  validateStaffBookings,
  formatStoredTotal,
  bookingStatus,
} from "../services/staffBookings.js";
import { formatScreeningTime } from "../../screenings/services/screeningList.js";
function BookingDetail({ screeningId, reference }) {
  const validate = useCallback(
    (data) => validateStaffBookings(data, screeningId, reference),
    [screeningId, reference],
  );
  const { data, error, loading, refresh } = useStaffRead(
    `/staff/screenings/${screeningId}/bookings/${reference}`,
    validate,
    ".staff-bookings",
  );
  if (loading) return <p role="status">Loading booking…</p>;
  if (error)
    return (
      <div role="alert">
        <p>
          {error.status === 404
            ? "Booking was not found or is not available to your account."
            : "Couldn’t load booking details."}
        </p>
        <button onClick={refresh}>Try again</button>
      </div>
    );
  const b = data.bookings[0];
  return (
    <div className="booking-detail" aria-label={`Booking ${reference} details`}>
      <dl>
        <dt>Contact Email</dt>
        <dd>
          {b.contact_email ??
            (b.booking_type === "ceo"
              ? "Not applicable — system reservation"
              : "Not recorded")}
        </dd>
        <dt>Stored Status</dt>
        <dd>{b.status}</dd>
        <dt>Stored Total</dt>
        <dd>{formatStoredTotal(b.total_cents)}</dd>
        <dt>Deadline</dt>
        <dd>
          {b.expires_at
            ? formatScreeningTime(b.expires_at) + " · Helsinki time"
            : "No deadline recorded"}
        </dd>
        <dt>Places Currently Blocked</dt>
        <dd>{b.blocks_places ? "Yes" : "No"}</dd>
      </dl>
      <ul aria-label="Booked places">
        {b.tickets.map((t, i) => (
          <li key={`${t.seat_id}:${i}`}>
            {t.is_wheelchair ? "Wheelchair" : "Seat"} {t.display_label} ·{" "}
            {t.category === null
              ? "Category not recorded"
              : { adult: "Adult", child: "Child", company: "Company" }[
                  t.category
                ]}{" "}
            · {formatStoredTotal(t.amount_charged)}
          </li>
        ))}
      </ul>
      {!b.tickets.length && <p>No ticket records.</p>}
      <p className="hint">
        Updated {formatScreeningTime(data.as_of)} · Helsinki time
      </p>
    </div>
  );
}
export default function StaffBookings({ screeningId }) {
  const [cursors, setCursors] = useState([null]),
    [reference, setReference] = useState(null);
  const after = cursors.at(-1);
  const validate = useCallback(
    (data) => validateStaffBookings(data, screeningId),
    [screeningId],
  );
  const { data, error, loading, refresh } = useStaffRead(
    `/staff/screenings/${screeningId}/bookings${after ? `?after=${after}` : ""}`,
    validate,
    ".staff-bookings",
  );
  return (
    <section className="panel staff-bookings" aria-label="Screening bookings">
      <div className="list-toolbar">
        <h2>Bookings</h2>
        <button
          className="secondary"
          disabled={loading}
          onClick={() => {
            setReference(null);
            refresh();
          }}
        >
          Refresh bookings
        </button>
      </div>
      <p className="hint">
        Read only. Includes retained history; expired bookings do not occupy
        places.
      </p>
      {loading ? (
        <p role="status">Loading bookings…</p>
      ) : error ? (
        <div role="alert">
          <p>Couldn’t load bookings for this screening.</p>
          <button onClick={refresh}>Try again</button>
        </div>
      ) : (
        <>
          <p className="hint">
            Updated {formatScreeningTime(data.as_of)} · Helsinki time
          </p>
          {!data.bookings.length ? (
            <p>No bookings on this page.</p>
          ) : (
            <ul className="booking-list">
              {data.bookings.map((b) => (
                <li key={b.reference}>
                  <h3>Booking {b.reference}</h3>
                  <p>
                    {bookingStatus(b)} · {b.place_count}{" "}
                    {b.place_count === 1 ? "place" : "places"} ·{" "}
                    {formatStoredTotal(b.total_cents)}
                  </p>
                  <button
                    className="secondary"
                    aria-label={`${reference === b.reference ? "Hide" : "View"} details for booking ${b.reference}`}
                    aria-expanded={reference === b.reference}
                    aria-controls={`booking-${b.reference}`}
                    onClick={() =>
                      setReference(
                        reference === b.reference ? null : b.reference,
                      )
                    }
                  >
                    {reference === b.reference
                      ? "Hide details"
                      : "View details"}
                  </button>
                  {reference === b.reference && (
                    <div id={`booking-${b.reference}`}>
                      <BookingDetail
                        key={reference}
                        screeningId={screeningId}
                        reference={reference}
                      />
                    </div>
                  )}
                </li>
              ))}
            </ul>
          )}
          <div className="list-toolbar">
            <button
              className="secondary"
              disabled={cursors.length === 1}
              onClick={() => {
                setReference(null);
                setCursors(cursors.slice(0, -1));
              }}
            >
              Previous bookings
            </button>
            <button
              className="secondary"
              disabled={data.next_after === null}
              onClick={() => {
                setReference(null);
                setCursors([...cursors, data.next_after]);
              }}
            >
              Next bookings
            </button>
          </div>
        </>
      )}
    </section>
  );
}
