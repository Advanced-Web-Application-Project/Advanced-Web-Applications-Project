import FilmPoster from "../../../shared/components/FilmPoster.jsx";
import { Link } from "react-router";
import { useSession } from "../../session/hooks/useSession.js";
import { useStaffRead } from "../../session/hooks/useStaffRead.js";
import { formatScreeningTime } from "../../screenings/services/screeningList.js";
import {
  validateDashboard,
  dashboardSummary,
  programmeQuery,
  formatTicketRevenue,
} from "../services/dashboard.js";

export default function StaffDashboard() {
  const { session } = useSession();
  const { data, error, loading, refreshing, refresh } = useStaffRead(
    "/staff/screenings",
    validateDashboard,
    ".dashboard input",
  );
  const administrator = session.user.role === "administrator";
  return (
    <section className="dashboard" aria-label="Operational dashboard">
      <div className="dashboard-toolbar">
        <p className="intro">
          Your programme and quick access to the staff workspace.
        </p>
      </div>
      <nav className="dashboard-actions" aria-label="Quick actions">
        <Link className="button-link" to="/screenings">
          Browse screenings
        </Link>
        {administrator && (
          <>
            <Link className="button-link secondary" to="/screenings/new">
              New screening
            </Link>
            <Link className="button-link secondary" to="/films">
              Manage films
            </Link>
            <Link className="button-link secondary" to="/prices">
              Price settings
            </Link>
          </>
        )}
      </nav>
      {loading ? (
        <p role="status">Loading today’s programme…</p>
      ) : error ? (
        <div className="panel" role="alert">
          <p>Couldn’t load the overview. No current counts are available.</p>
          <button onClick={refresh}>Try again</button>
        </div>
      ) : (
        <Programme
          data={data}
          refreshing={refreshing}
          administrator={administrator}
        />
      )}
    </section>
  );
}
function Programme({ data, refreshing, administrator }) {
  const summary = dashboardSummary(data),
    query = programmeQuery(data);
  const date = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Europe/Helsinki",
    weekday: "long",
    day: "numeric",
    month: "long",
  }).format(new Date(`${data.filters.dateFrom}T12:00:00Z`));
  return (
    <>
      <div className="dashboard-section-heading">
        <div>
          <h2>Today’s programme</h2>
          <p>
            {date} ·{" "}
            {administrator
              ? "All cities"
              : (data.cities[0]?.name ?? "Your assigned city")}
          </p>
        </div>
        <Link className="button-link secondary" to={`/screenings${query}`}>
          View today’s screenings
        </Link>
      </div>
      <p className="hint">
        {refreshing
          ? "Refreshing overview…"
          : `Updated ${formatScreeningTime(data.as_of)}`}{" "}
        · Helsinki time
      </p>
      {data.truncated && (
        <p className="notice" role="status">
          Partial overview: only the first 500 screenings are listed. Screening
          counts cover that list; ticket revenue covers all screenings for this
          day and staff scope.
        </p>
      )}
      <dl className="dashboard-stats">
        <div className="panel">
          <dt>{data.truncated ? "Screenings listed" : "Screenings today"}</dt>
          <dd>{summary.listed}</dd>
        </div>
        <div className="panel">
          <dt>
            {data.truncated
              ? "Listed screenings still to start"
              : "Still to start"}
          </dt>
          <dd>{summary.upcoming.length}</dd>
        </div>
        <div className="panel">
          <dt>Ticket revenue</dt>
          <dd className="dashboard-revenue">
            {formatTicketRevenue(data.revenue)}
          </dd>
          <dd className="dashboard-revenue-note">
            Paid tickets for today’s screenings
            {data.revenue?.complete !== true && (
              <span> · A verified total is not available.</span>
            )}
          </dd>
        </div>
      </dl>
      <h2>Up next</h2>
      {!summary.upcoming.length ? (
        <p className="panel">
          {summary.listed
            ? "No more screenings are scheduled to start today."
            : "No screenings are scheduled today. Browse screenings to choose another date."}
        </p>
      ) : (
        <ul className="dashboard-programme" aria-label="Upcoming screenings">
          {summary.upcoming.slice(0, 6).map((row) => (
            <li className="panel dashboard-screening" key={row.id}>
              <FilmPoster
                title={row.film_title}
                artworkUrl={row.film_artwork_url}
                className="dashboard-poster"
              />
              <div className="dashboard-screening-copy">
                <h3>{row.film_title}</h3>
                <time dateTime={row.screening_time}>
                  {formatScreeningTime(row.screening_time)}
                </time>
                <p className="hint">
                  {row.city_name} · Screen {row.screen_id}
                </p>
                {row.availability.inventory_complete ? (
                  <p>
                    {row.availability.seated.available}/
                    {row.availability.seated.total} seated ·{" "}
                    {row.availability.wheelchair.available}/
                    {row.availability.wheelchair.total} wheelchair places
                    available
                  </p>
                ) : (
                  <p className="notice">
                    Inventory incomplete — availability cannot be confirmed.
                  </p>
                )}
              </div>
              <div className="dashboard-actions">
                <Link
                  className="button-link secondary"
                  aria-label={`Seats for ${row.film_title}, screen ${row.screen_id}`}
                  to={`/screenings/${row.id}${programmeQuery(data, row)}`}
                >
                  Seats
                </Link>
                <Link
                  className="button-link secondary"
                  aria-label={`Bookings for ${row.film_title}, screen ${row.screen_id}`}
                  to={`/screenings/${row.id}/bookings${programmeQuery(data, row)}`}
                >
                  Bookings
                </Link>
              </div>
            </li>
          ))}
        </ul>
      )}
      <p className="hint">
        Availability is a snapshot, not a reservation. Open a screening to check
        its current places and bookings.
      </p>
    </>
  );
}
