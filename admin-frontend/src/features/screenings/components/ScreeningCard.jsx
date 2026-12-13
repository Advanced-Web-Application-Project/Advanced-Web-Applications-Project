import { Link } from "react-router";
import FilmPoster from "../../../shared/components/FilmPoster.jsx";
import {
  programmeClock,
  programmeStatuses,
} from "../services/screeningProgramme.js";
export default function ScreeningCard({
  screening,
  administrator,
  contextSearch,
  archive,
}) {
  const row = screening,
    path = `/screenings/${row.id}`;
  return (
    <li className="programme-slot panel">
      <div className="programme-slot-time">
        <time dateTime={row.screening_time}>
          {programmeClock(row.screening_time)}
        </time>
        <span className={`programme-state programme-state-${row.status}`}>
          {programmeStatuses[row.status]}
        </span>
      </div>
      <FilmPoster
        title={row.film_title}
        artworkUrl={row.film_artwork_url}
        className="film-poster programme-slot-poster"
      />
      <div className="programme-slot-content">
        <h3>{row.film_title}</h3>
        {row.ends_at ? (
          <p className="hint">
            {row.runtime_minutes} min · Film ends {programmeClock(row.ends_at)}
            <br />
            Screen ready {programmeClock(row.occupied_until)}
          </p>
        ) : (
          <p className="hint">
            Add a runtime in Films to calculate the end and automatic archive.
          </p>
        )}
        <div className="form-actions">
          <Link
            className="button-link secondary"
            to={`${path}${contextSearch}`}
          >
            Seats
          </Link>
          <Link
            className="button-link secondary"
            to={`${path}/bookings${contextSearch}`}
          >
            Bookings
          </Link>
          {administrator && !archive && row.status === "scheduled" && (
            <Link className="button-link" to={`${path}/edit${contextSearch}`}>
              Edit screening
            </Link>
          )}
        </div>
      </div>
    </li>
  );
}
