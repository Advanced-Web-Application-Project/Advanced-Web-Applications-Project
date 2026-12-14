import FilmPoster from "../shared/components/FilmPoster.jsx";
import { useCallback, useEffect, useRef } from "react";
import {
  Link,
  Navigate,
  useLocation,
  useNavigate,
  useParams,
} from "react-router";
import { safeReturnPath } from "../routes/returnPath.js";
import { useReservation } from "../features/bookings/hooks/useReservation.js";
import {
  reservationPath,
  reservationResumePath,
  RESERVATION_STEPS,
} from "../features/bookings/services/reservationNavigation.js";
import StaffReservation from "../features/bookings/components/StaffReservation.jsx";
import { useStaffRead } from "../features/session/hooks/useStaffRead.js";
import { validateScreeningDetail } from "../features/screenings/services/occupancyLayout.js";
import { formatScreeningTime } from "../features/screenings/services/screeningList.js";
export default function StaffReservationPage() {
  const { screeningId, "*": suffix } = useParams(),
    { search } = useLocation();
  const step = suffix || "selection";
  if (
    !/^[1-9]\d*$/.test(screeningId) ||
    Number(screeningId) > 2147483647 ||
    suffix === "selection" ||
    !RESERVATION_STEPS.includes(step)
  )
    return (
      <>
        <h1 id="page-title">Invalid reservation address</h1>
        <Link to="/screenings">Back to screenings</Link>
      </>
    );
  return (
    <ReservationWorkspace
      key={screeningId}
      screeningId={Number(screeningId)}
      step={step}
      search={search}
    />
  );
}
function ReservationWorkspace({ screeningId, step, search }) {
  const { reservation, draft } = useReservation(),
    navigate = useNavigate();
  const current = draft?.screeningId === screeningId ? draft : null;
  const validate = useCallback(
    (data) => validateScreeningDetail(data, screeningId),
    [screeningId],
  );
  const { data, error, loading, refresh } = useStaffRead(
    `/staff/screenings/${screeningId}`,
    validate,
    ".staff-reservation",
    Boolean(current),
  );
  const origin = reservationPath(screeningId, "selection", search),
    seats = safeReturnPath(`/screenings/${screeningId}` + search),
    bookings = safeReturnPath(`/screenings/${screeningId}/bookings` + search);
  const move = (next) => navigate(reservationPath(screeningId, next, search));
  const previousStep = useRef(null);
  useEffect(() => {
    const changed = previousStep.current !== step;
    previousStep.current = step;
    if (
      current &&
      !current.attempt &&
      !current.result &&
      ((step === "selection" && current.phase === "review") ||
        (changed &&
          ["selection", "details"].includes(step) &&
          ["review", "quoting"].includes(current.phase)))
    )
      reservation.update({});
  }, [current, step, reservation]);
  const title = current?.result
    ? "Reservation confirmed"
    : current?.attempt
      ? "Recover reservation"
      : {
          selection: "Choose places",
          details: "Reservation details",
          review: "Review reservation",
          confirmation: "Reservation confirmation",
        }[step];
  let redirect = null;
  if (current?.result && step !== "confirmation")
    redirect = reservationPath(screeningId, "confirmation", search);
  else if (current?.attempt && !current.result && step !== "review")
    redirect = reservationPath(screeningId, "review", search);
  else if (
    current &&
    !current.attempt &&
    !current.result &&
    (step === "confirmation" ||
      (step === "review" && current.phase !== "review"))
  )
    redirect = reservationPath(screeningId, "details", search);
  else if (current && step === "details" && !current.items.length)
    redirect = origin;
  if (redirect) return <Navigate to={redirect} replace />;
  return (
    <>
      <p className="eyebrow">Staff reservation</p>
      <h1 id="page-title">{title}</h1>
      <div className="list-toolbar">
        <Link className="button-link secondary" to={seats}>
          Back to Seats
        </Link>
      </div>
      {loading ? (
        <p role="status">Loading screening…</p>
      ) : error ? (
        <div role="alert">
          <p>
            {error.status === 404 || error.status === 403
              ? "Screening was not found or is not available to your account."
              : "Couldn’t load the screening. Please try again."}
          </p>
          <button onClick={refresh}>Try again</button>
        </div>
      ) : (
        <>
          <section
            className="panel screening-detail-summary reservation-screening"
            aria-label="Reservation screening"
          >
            <FilmPoster
              title={data.screening.film_title}
              artworkUrl={data.screening.film_artwork_url}
              className="screening-detail-poster"
            />
            <div className="screening-detail-copy">
              <h2>{data.screening.film_title}</h2>
              <p>
                {data.screening.city_name} · Screen {data.screening.screen_id} ·{" "}
                {formatScreeningTime(data.screening.screening_time)}
              </p>
            </div>
          </section>
          {draft?.attempt && !draft.result && !current ? (
            <div role="alert">
              <p>Resolve the pending reservation before starting another.</p>
              <Link className="button-link" to={reservationResumePath(draft)}>
                Recover reservation request
              </Link>
            </div>
          ) : !current && step !== "selection" ? (
            <div className="panel" role="status">
              <p>
                This tab doesn’t have a reservation draft. Check screening
                bookings for any previous submission before starting another.
              </p>
              <div className="form-actions">
                <Link className="button-link" to={bookings}>
                  View screening bookings
                </Link>
                <Link className="button-link secondary" to={origin}>
                  Choose places
                </Link>
              </div>
            </div>
          ) : (
            <>
              {!current && (
                <p className="hint">
                  Start a new selection. Opening this page does not reserve
                  places.
                </p>
              )}
              <StaffReservation
                data={data}
                origin={origin}
                onRefresh={refresh}
                step={step}
                onStep={move}
                onClose={() => navigate(seats)}
                onComplete={() => navigate(bookings)}
              />
            </>
          )}
        </>
      )}
    </>
  );
}
