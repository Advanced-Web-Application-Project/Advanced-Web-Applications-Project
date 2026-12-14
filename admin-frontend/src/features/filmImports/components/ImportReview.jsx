import ScanControls from "./ScanControls.jsx";
import { Link, useLocation, useNavigate } from "react-router";
import FilmPoster from "../../../shared/components/FilmPoster.jsx";
import { filmPath } from "../../films/services/filmNavigation.js";
import { useImportReview } from "../hooks/useImportReview.js";
import {
  reviewPath,
  itemStatuses,
  statusLabel,
  reviewError,
  formatReviewTime,
  formatReviewDate,
} from "../services/importReview.js";

const windowLabel = (run) =>
  `${formatReviewDate(run.window.from)} – ${formatReviewDate(run.window.through)}`;
function RunSummary({ run, kind }) {
  return (
    <>
      <div className="list-toolbar">
        <h2>{kind === "discovery" ? "Release scan" : "Catalogue import"}</h2>
        <span className="import-state">{statusLabel[run.status]}</span>
      </div>
      <p>{windowLabel(run)}</p>
      <p className="muted">
        Started {formatReviewTime(run.createdAt)} · Updated{" "}
        {formatReviewTime(run.updatedAt)} · Helsinki time
      </p>
      {kind === "discovery" ? (
        <>
          <dl className="import-metrics">
            <div>
              <dt>Dates scanned</dt>
              <dd>
                {run.days.complete} / {run.days.total}
              </dd>
            </div>
            <div>
              <dt>Films found</dt>
              <dd>{run.total}</dd>
            </div>
            <div>
              <dt>Films checked</dt>
              <dd>{run.total - run.counts.pending}</dd>
            </div>
            <div>
              <dt>Eligible films</dt>
              <dd>{run.counts.included}</dd>
            </div>
          </dl>
          <p>
            {run.phase === "enumerating"
              ? "All dates must finish scanning before films can be checked for theatrical releases."
              : run.phase === "verifying"
                ? "Checking each film’s theatrical releases against this date range."
                : "All saved dates and films were checked. This is a snapshot of the provider’s catalogue."}
          </p>
          {run.days.complete < run.days.total && (
            <p className="notice">
              This scan is incomplete. Its results cannot be imported.
            </p>
          )}
          {run.status === "stale" && (
            <p className="notice">
              This scan has expired. A new scan is needed before importing.
            </p>
          )}
        </>
      ) : (
        <dl className="import-metrics">
          {itemStatuses.import.map((status) => (
            <div key={status}>
              <dt>{statusLabel[status]}</dt>
              <dd>{run.counts[status]}</dd>
            </div>
          ))}
        </dl>
      )}
      {run.status === "interrupted" && (
        <p className="notice">
          This run is no longer active. Saved progress is retained.
        </p>
      )}
      {run.status === "failed" && (
        <p className="notice">
          This run needs attention. Review the saved results below.
        </p>
      )}
      {run.status === "unavailable" && (
        <p className="notice">
          This record belongs to a different catalogue snapshot or an
          unsupported scan format.
        </p>
      )}
    </>
  );
}
const reasonLabel = (reason, status) => {
  if (status === "needs-review")
    return "A possible match needs review. No films have been linked or merged.";
  if (reason === "ADULT_OR_VIDEO")
    return "Excluded because it is marked adult content or video.";
  if (reason === "NO_THEATRICAL_RELEASE_IN_WINDOW")
    return "No qualifying theatrical release in this date range.";
  if (reason === "UNAVAILABLE")
    return "The provider could not supply this film.";
  if (reason) return "This result needs attention before further action.";
  return null;
};
export default function ImportReview({ context, kind, runId }) {
  const navigate = useNavigate(),
    location = useLocation();
  const query = new URLSearchParams();
  if (runId) {
    if (context.status) query.set("status", context.status);
    if (context.after) query.set("after", context.after);
  } else {
    query.set("kind", kind);
    if (context.cursor) query.set("after", context.cursor);
  }
  const path = runId
    ? `/staff/film-imports/${kind}/${runId}`
    : "/staff/film-imports";
  const { data, error, loading, retry } = useImportReview(
    path + (query.size ? "?" + query : ""),
  );
  const listPath = reviewPath("/films/imports", context, {
    kind,
    after: "",
    status: "",
  });
  return (
    <section className="import-review" aria-label="Film import review">
      <nav className="form-actions" aria-label="Import navigation">
        <Link
          className="button-link secondary"
          to={filmPath("/films", context)}
        >
          Back to Films
        </Link>
        {runId && (
          <Link className="button-link secondary" to={listPath}>
            All import runs
          </Link>
        )}
        {context.returnTo && (
          <Link className="button-link secondary" to={context.returnTo}>
            Return to scheduling
          </Link>
        )}
      </nav>
      {!runId && (
        <nav className="screening-view-nav" aria-label="Import activity views">
          {[
            ["discovery", "Release scans"],
            ["import", "Catalogue imports"],
          ].map(([value, label]) => (
            <Link
              className="button-link secondary"
              key={value}
              aria-current={kind === value ? "page" : undefined}
              to={reviewPath("/films/imports", context, {
                kind: value,
                cursor: "",
                after: "",
                status: "",
              })}
            >
              {label}
            </Link>
          ))}
        </nav>
      )}
      {kind === "discovery" && (
        <ScanControls
          key={runId ?? "history"}
          runId={runId}
          context={context}
          onAccepted={retry}
        />
      )}
      {loading && <p role="status">Loading film import history…</p>}
      {error && (
        <div role="alert" className="panel">
          <p>{reviewError(error)}</p>
          {data && <p>Showing the last loaded results.</p>}
          <button onClick={retry}>Try again</button>
        </div>
      )}
      {data && !runId && (
        <>
          {!data.runs.length ? (
            <p className="panel">
              No saved{" "}
              {kind === "discovery" ? "release scans" : "catalogue imports"}{" "}
              yet.
            </p>
          ) : (
            <ul className="import-runs">
              {data.runs.map((run) => (
                <li className="panel" key={run.id}>
                  <RunSummary run={run} kind={kind} />
                  <Link
                    className="button-link"
                    to={reviewPath(
                      `/films/imports/${kind}/${run.id}`,
                      context,
                      { kind, cursor: context.cursor, after: "", status: "" },
                    )}
                  >
                    Review {kind === "discovery" ? "scan" : "import"}
                    <span className="sr-only">
                      {" "}
                      started {formatReviewTime(run.createdAt)}
                    </span>
                  </Link>
                </li>
              ))}
            </ul>
          )}
          <nav className="form-actions" aria-label="Run pages">
            {context.cursor && (
              <Link
                className="button-link secondary"
                to={reviewPath("/films/imports", context, { kind, cursor: "" })}
              >
                Newest runs
              </Link>
            )}
            {data.nextCursor && (
              <Link
                className="button-link secondary"
                to={reviewPath("/films/imports", context, {
                  kind,
                  cursor: data.nextCursor,
                })}
              >
                Older runs
              </Link>
            )}
          </nav>
        </>
      )}
      {data?.run && (
        <>
          <div className="panel">
            <RunSummary run={data.run} kind={kind} />
          </div>
          {data.days.some((day) => day.status !== "complete") && (
            <section className="panel">
              <h2>Dates still to check</h2>
              <ul className="import-dates">
                {data.days
                  .filter((day) => day.status !== "complete")
                  .map((day) => (
                    <li key={day.date}>
                      <strong>{formatReviewDate(day.date)}</strong> —{" "}
                      {day.status === "failed"
                        ? "Scan failed"
                        : "Awaiting scan"}
                      {day.errorCode === "INCOMPLETE_PROVIDER_TRAVERSAL" && (
                        <p>
                          The provider returned incomplete results. This date
                          must be scanned again.
                        </p>
                      )}
                    </li>
                  ))}
              </ul>
            </section>
          )}
          <section aria-labelledby="import-results-title">
            <div className="list-toolbar">
              <h2 id="import-results-title">
                {kind === "discovery" ? "Films found" : "Import results"}
              </h2>
              <div className="selection-field">
                <label htmlFor="import-result-filter">Show results</label>
                <select
                  id="import-result-filter"
                  value={context.status}
                  onChange={(event) =>
                    navigate(
                      reviewPath(location.pathname, context, {
                        kind,
                        status: event.target.value,
                        after: "",
                      }),
                      { replace: true },
                    )
                  }
                >
                  <option value="">All results</option>
                  {itemStatuses[kind].map((status) => (
                    <option key={status} value={status}>
                      {statusLabel[status]}
                    </option>
                  ))}
                </select>
              </div>
            </div>
            {kind === "import" && (
              <p className="muted">
                Results describe this saved import. Existing film links open the
                current catalogue record.
              </p>
            )}
            {!data.items.length ? (
              <p className="panel">No films in this view.</p>
            ) : (
              <ul className="import-items">
                {data.items.map((item) => (
                  <li className="panel import-item" key={item.tmdbId}>
                    <FilmPoster
                      title={item.title}
                      artworkUrl={item.artworkUrl}
                    />
                    <div>
                      <h3>{item.title}</h3>
                      <p className="import-state">{statusLabel[item.status]}</p>
                      {reasonLabel(item.reason, item.status) && (
                        <p>{reasonLabel(item.reason, item.status)}</p>
                      )}
                      {item.currentTitle &&
                        item.currentTitle !== item.title && (
                          <p>Current title: {item.currentTitle}</p>
                        )}
                      {item.archived && <p>Archived in the catalogue</p>}
                      {item.filmId && (
                        <Link
                          className="button-link secondary"
                          to={filmPath(`/films/${item.filmId}/edit`, context)}
                        >
                          View existing film
                          <span className="sr-only">
                            : {item.currentTitle ?? item.title}
                          </span>
                        </Link>
                      )}
                    </div>
                  </li>
                ))}
              </ul>
            )}
            <nav className="form-actions" aria-label="Result pages">
              {context.after && (
                <Link
                  className="button-link secondary"
                  to={reviewPath(location.pathname, context, {
                    kind,
                    after: "",
                  })}
                >
                  First results
                </Link>
              )}
              {data.nextCursor && (
                <Link
                  className="button-link secondary"
                  to={reviewPath(location.pathname, context, {
                    kind,
                    after: data.nextCursor,
                  })}
                >
                  Next results
                </Link>
              )}
            </nav>
          </section>
        </>
      )}
    </section>
  );
}
