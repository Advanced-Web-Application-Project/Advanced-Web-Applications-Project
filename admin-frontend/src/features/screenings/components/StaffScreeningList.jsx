import { Link, useSearchParams } from "react-router";
import { safeReturnPath } from "../../../routes/returnPath.js";
import { useStaffRead } from "../../session/hooks/useStaffRead.js";
import { useSession } from "../../session/hooks/useSession.js";
import ScreeningCard from "./ScreeningCard.jsx";
import { formatScreeningTime } from "../services/screeningList.js";
import {
  screeningDay,
  formatProgrammeDay,
  screenProgrammePath,
  programmeScreenName,
  programmeDates,
  programmeRows,
  validateProgramme,
  validProgrammeDay,
} from "../services/screeningProgramme.js";

function viewPath(params, archive) {
  const query = new URLSearchParams(params);
  if ((params.get("view") === "archive") !== archive) {
    query.delete("dateFrom");
    query.delete("dateTo");
  }
  if (archive) query.set("view", "archive");
  else query.delete("view");
  return `/screenings${query.size ? `?${query}` : ""}`;
}
function ProgrammeWorkspace({ params }) {
  const { session } = useSession();
  const archive = params.get("view") === "archive";
  const scope = new URLSearchParams();
  for (const key of ["cityId", "screenId"])
    if (params.has(key)) scope.set(key, params.get(key));
  const { data, error, loading, refresh } = useStaffRead(
    `/staff/screening-programme${scope.size ? `?${scope}` : ""}`,
    validateProgramme,
    ".screening-create, input, select",
  );
  const admin = session.user.role === "administrator";
  const selected = data?.screens.find(
    (screen) => screen.id === Number(params.get("screenId")),
  );
  const day = params.get("dateFrom");
  const rows = programmeRows(data?.screenings ?? [], archive);
  const dates = programmeDates(
    rows.filter((row) => !selected || row.screen_id === selected.id),
  );
  if (archive) dates.reverse();
  const selectedRows = rows.filter(
    (row) =>
      (!selected || row.screen_id === selected.id) &&
      (!day ||
        (screeningDay(row.screening_time) >= day &&
          screeningDay(row.screening_time) <= (params.get("dateTo") ?? day))),
  );
  const context = params.size ? `?${params}` : "";
  return (
    <section className="programme-workspace" aria-label="Screening management">
      <div className="programme-toolbar">
        <nav className="programme-tabs" aria-label="Programme or archive">
          <Link
            to={viewPath(params, false)}
            aria-current={!archive ? "page" : undefined}
          >
            Programme
          </Link>
          <Link
            to={viewPath(params, true)}
            aria-current={archive ? "page" : undefined}
          >
            Archive
          </Link>
        </nav>
        <div className="form-actions">
          {admin && !archive && (
            <Link
              className="button-link"
              to={safeReturnPath(`/screenings/new${context}`)}
            >
              Add screening
            </Link>
          )}
        </div>
      </div>
      <p className="hint">
        {archive
          ? "Completed screenings move here automatically after the film and 30-minute turnaround. Their records stay available."
          : "Choose a screen, build its programme and manage each screening. Times and status follow the Helsinki schedule."}
      </p>
      {loading ? (
        <p role="status">Loading programme…</p>
      ) : error ? (
        <div className="panel" role="alert">
          <p>
            {error.status === 403
              ? "You don’t have access to this screen."
              : error.status === 400 || error.status === 404
                ? "This screen or programme address is unavailable."
                : "Couldn’t load the programme. Please try again."}
          </p>
          <button onClick={refresh}>Try again</button>{" "}
          <Link className="button-link secondary" to="/screenings">
            All screens
          </Link>
        </div>
      ) : params.has("screenId") && !selected ? (
        <p role="alert">This screen is unavailable to your account.</p>
      ) : !selected ? (
        <>
          <h2>Choose a screen</h2>
          <ul className="screen-picker" aria-label="Available screens">
            {data.screens.map((screen) => {
              const screenRows = rows.filter(
                (row) => row.screen_id === screen.id,
              );
              const next = screenRows.find(
                  (row) => row.status !== "runtime_missing",
                ),
                name = programmeScreenName(screen, data);
              return (
                <li key={screen.id}>
                  <Link
                    className="panel screen-choice"
                    to={screenProgrammePath(
                      screen,
                      new URLSearchParams(archive ? "view=archive" : ""),
                    )}
                    aria-label={`Open ${name} programme`}
                  >
                    <h3>{name}</h3>
                    <p>
                      {screen.capacity} seated · {screen.wheelchair_capacity}{" "}
                      wheelchair places
                    </p>
                    <p className="screen-choice-count">
                      {screenRows.length}{" "}
                      {archive ? "archived" : "upcoming / active"} screenings
                    </p>
                    <p className="hint">
                      {archive
                        ? "Browse past programmes"
                        : next
                          ? `${next.status === "scheduled" ? "Next" : "Active"}: ${next.film_title} · ${formatScreeningTime(next.screening_time)}`
                          : screenRows.length
                            ? "Review films with missing runtimes"
                            : "Ready for a new programme"}
                    </p>
                    <span className="screen-choice-action">
                      {archive ? "Open archive" : "Open programme"} →
                    </span>
                  </Link>
                </li>
              );
            })}
          </ul>
          {!data.screens.length && (
            <p className="panel" role="status">
              No screens are available to your account.
            </p>
          )}
        </>
      ) : (
        <>
          <nav
            className="programme-navigation"
            aria-label="Programme navigation"
          >
            <Link
              className="button-link secondary"
              to={archive ? "/screenings?view=archive" : "/screenings"}
            >
              All screens
            </Link>
            {day && (
              <>
                <span aria-hidden="true">/</span>
                <Link
                  className="button-link secondary"
                  to={screenProgrammePath(
                    selected,
                    new URLSearchParams(archive ? "view=archive" : ""),
                  )}
                >
                  All dates
                </Link>
              </>
            )}
          </nav>
          <div className="programme-heading">
            <div>
              <p className="eyebrow">
                {day ? programmeScreenName(selected, data) : "Screen programme"}
              </p>
              <h2>
                {day
                  ? formatProgrammeDay(day)
                  : programmeScreenName(selected, data)}
              </h2>
            </div>
            <p className="hint">
              {selected.capacity} seated · {selected.wheelchair_capacity}{" "}
              wheelchair places
            </p>
          </div>
          {!day ? (
            <>
              <h3>{archive ? "Screening history" : "Scheduled dates"}</h3>
              {!dates.length ? (
                <div className="panel programme-empty">
                  <h3>
                    {archive
                      ? "No archived screenings yet"
                      : "Start this screen’s programme"}
                  </h3>
                  <p>
                    {archive
                      ? "Completed screenings will appear here automatically."
                      : "Add a film and choose when it plays. Every scheduled date will appear here."}
                  </p>
                  {admin && !archive && (
                    <Link
                      className="button-link"
                      to={`/screenings/new${context}`}
                    >
                      Schedule the first screening
                    </Link>
                  )}
                </div>
              ) : (
                <ul className="day-picker" aria-label="Scheduled dates">
                  {dates.map((item) => (
                    <li key={item.day}>
                      <Link
                        className="panel programme-day-choice"
                        to={screenProgrammePath(selected, params, item.day)}
                      >
                        <time dateTime={item.day}>
                          {formatProgrammeDay(item.day)}
                        </time>
                        {item.day === screeningDay(data.as_of) && (
                          <span className="access-tag">Today</span>
                        )}
                        <span className="hint">
                          {item.count} screenings · {item.films} films
                        </span>
                        <span>Open day →</span>
                      </Link>
                    </li>
                  ))}
                </ul>
              )}
            </>
          ) : (
            <>
              {params.get("dateTo") && params.get("dateTo") !== day && (
                <p>Through {formatProgrammeDay(params.get("dateTo"))}</p>
              )}
              <p className="hint">
                {selectedRows.length}{" "}
                {archive ? "archived" : "scheduled / active"} screenings · In
                start-time order
              </p>
              {!selectedRows.length ? (
                <div className="panel programme-empty">
                  <h3>
                    {archive
                      ? "Nothing archived on this date"
                      : "This date is ready to programme"}
                  </h3>
                  <p>
                    {archive
                      ? "Try another date or return to Programme."
                      : "Add the first screening to start building the day."}
                  </p>
                </div>
              ) : (
                <ol className="programme-timeline" aria-label="Day programme">
                  {selectedRows.map((row) => (
                    <ScreeningCard
                      key={row.id}
                      screening={row}
                      administrator={admin}
                      contextSearch={context}
                      archive={archive}
                    />
                  ))}
                </ol>
              )}
              {admin && !archive && (
                <Link
                  className="button-link programme-add"
                  to={`/screenings/new${context}`}
                >
                  Add screening to this day
                </Link>
              )}
            </>
          )}
        </>
      )}
    </section>
  );
}
export default function StaffScreeningList() {
  const [params] = useSearchParams();
  const address = `/screenings${params.size ? `?${params}` : ""}`;
  const from = params.get("dateFrom"),
    to = params.get("dateTo");
  if (
    safeReturnPath(address) !== address ||
    (from && !validProgrammeDay(from)) ||
    (to && (!from || !validProgrammeDay(to) || to < from))
  )
    return (
      <p className="panel" role="alert">
        This programme address is invalid.{" "}
        <Link className="button-link secondary" to="/screenings">
          All screens
        </Link>
      </p>
    );
  return <ProgrammeWorkspace params={params} />;
}
