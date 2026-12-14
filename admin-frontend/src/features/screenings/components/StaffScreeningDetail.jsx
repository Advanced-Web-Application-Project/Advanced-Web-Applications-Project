import FilmPoster from "../../../shared/components/FilmPoster.jsx";
import { useSession } from "../../session/hooks/useSession.js";
import {
  reservationPath,
  reservationResumePath,
} from "../../bookings/services/reservationNavigation.js";
import { useReservation } from "../../bookings/hooks/useReservation.js";
import StaffBookings from "../../bookings/components/StaffBookings.jsx";
import { useCallback } from "react";
import { Link, useLocation, useParams } from "react-router";
import { safeReturnPath } from "../../../routes/returnPath.js";
import { formatScreeningTime } from "../services/screeningList.js";
import { validateScreeningDetail } from "../services/occupancyLayout.js";
import { useStaffRead } from "../../session/hooks/useStaffRead.js";
import OccupancyMap from "./OccupancyMap.jsx";
import ProgrammeLifecycle from "../../programme/ProgrammeLifecycle.jsx";
export default function StaffScreeningDetail({ view = "seats" }) {
  const { screeningId } = useParams(),
    location = useLocation();
  const { session } = useSession();
  const { draft, reservation } = useReservation();
  const pending = Boolean(draft?.attempt && !draft.result);
  const validate = useCallback(
    (data) => validateScreeningDetail(data, Number(screeningId)),
    [screeningId],
  );
  const { data, error, loading, refresh } = useStaffRead(
    `/staff/screenings/${encodeURIComponent(screeningId)}`,
    validate,
    ".staff-reservation, .screening-create",
    false,
  );
  return (
    <section aria-label="Screening occupancy">
      <div className="list-toolbar">
        <Link
          className="button-link"
          to={safeReturnPath("/screenings" + location.search)}
        >
          Back to screenings
        </Link>
      </div>
      {loading ? (
        <p role="status">Loading screening…</p>
      ) : error ? (
        <div role="alert" className="panel">
          <p>
            {error.status === 404
              ? "Screening was not found or is not available to your account."
              : error.status === 403
                ? "You don’t have access to this screening."
                : error.status === 400
                  ? "This screening address is invalid."
                  : "Couldn’t load screening occupancy. Please try again."}
          </p>
          <button onClick={refresh}>Try again</button>
        </div>
      ) : (
        <>
          <section
            className="panel screening-detail-summary"
            aria-label="Screening information"
          >
            <FilmPoster
              title={data.screening.film_title}
              artworkUrl={data.screening.film_artwork_url}
              className="screening-detail-poster"
            />
            <div className="screening-detail-copy">
              <h2>{data.screening.film_title}</h2>
              <p>
                <time dateTime={data.screening.screening_time}>
                  {formatScreeningTime(data.screening.screening_time)}
                </time>{" "}
                ·{" "}
                {data.screening.screen_name ??
                  `${data.screening.city_name} · Screen ${data.screening.screen_id}`}
              </p>
              <p>
                Seated: {data.availability.seated.available ?? "Unknown"} /{" "}
                {data.availability.seated.total} available · Wheelchair:{" "}
                {data.availability.wheelchair.available ?? "Unknown"} /{" "}
                {data.availability.wheelchair.total} available
              </p>
              <p role="status" className="hint">
                Updated {formatScreeningTime(data.availability.as_of)} ·
                Helsinki time
              </p>
            </div>
          </section>
          {["removed", "cancelled"].includes(data.screening.status) && (
            <p className="notice">
              This screening was {data.screening.status}. Its record is
              retained; new bookings are unavailable.
            </p>
          )}
          <nav className="screening-view-nav" aria-label="Screening views">
            <Link
              className="button-link secondary"
              aria-current={view === "seats" ? "page" : undefined}
              to={safeReturnPath(
                `/screenings/${screeningId}${location.search}`,
              )}
            >
              Seats
            </Link>
            <Link
              className="button-link secondary"
              aria-current={view === "bookings" ? "page" : undefined}
              to={safeReturnPath(
                `/screenings/${screeningId}/bookings${location.search}`,
              )}
            >
              Bookings
            </Link>
          </nav>
          {session.user.role === "administrator" && (
            <ProgrammeLifecycle
              key={screeningId}
              entity="screening"
              id={Number(screeningId)}
              onChanged={refresh}
              compact
              leadingAction={
                view === "seats" &&
                !["removed", "cancelled"].includes(data.screening.status) &&
                !pending &&
                Date.parse(data.screening.screening_time) >
                  Date.parse(data.availability.as_of) &&
                session.user.role === "administrator" && (
                  <Link
                    className="button-link"
                    to={safeReturnPath(
                      `/screenings/${screeningId}/edit${location.search}`,
                    )}
                  >
                    Edit screening
                  </Link>
                )
              }
            />
          )}
          {view === "bookings" ? (
            <StaffBookings
              key={screeningId}
              screeningId={Number(screeningId)}
            />
          ) : (
            <>
              {!["removed", "cancelled"].includes(data.screening.status) &&
              data.availability.inventory_complete &&
              (pending ||
                draft?.screeningId === Number(screeningId) ||
                Date.parse(data.screening.screening_time) -
                  Date.parse(data.availability.as_of) >=
                  3 * 3600000) ? (
                <div className="reservation-start">
                  <Link
                    className="button-link"
                    to={
                      pending
                        ? reservationResumePath(draft)
                        : draft?.screeningId === Number(screeningId)
                          ? reservationResumePath(draft)
                          : reservationPath(
                              screeningId,
                              "selection",
                              location.search,
                            )
                    }
                    onClick={() => {
                      if (
                        !pending &&
                        draft?.screeningId !== Number(screeningId)
                      )
                        reservation.start(
                          data,
                          reservationPath(
                            screeningId,
                            "selection",
                            location.search,
                          ),
                        );
                    }}
                  >
                    {pending
                      ? "Recover reservation request"
                      : draft?.screeningId === Number(screeningId)
                        ? "Resume reservation"
                        : "Reserve places"}
                  </Link>
                  <p className="hint">
                    Unpaid reservations:1–5 places, at least three hours before
                    showtime.
                  </p>
                </div>
              ) : null}
              {data.availability.inventory_complete ? (
                <OccupancyMap places={data.places} />
              ) : (
                <p role="alert" className="error">
                  Inventory is incomplete. The occupancy map and availability
                  cannot be confirmed.
                </p>
              )}
            </>
          )}
        </>
      )}
    </section>
  );
}
