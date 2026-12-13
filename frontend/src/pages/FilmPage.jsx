import { useEffect, useState } from "react";
import { Link, useParams, useSearchParams } from "react-router";
import MovieDetails from "../features/movies/components/MovieDetails.jsx";
import { getCities } from "../features/cinemas/services/cinemaService.js";
import BrowseFilters from "../features/screenings/components/BrowseFilters.jsx";
import { useBrowseScreenings } from "../features/screenings/hooks/useScreeningOptions.js";
import {
  readBrowseFilters,
  upcomingScreenings,
  helsinkiDay,
} from "../features/screenings/utils/browseFilters.js";
import { formatShowtime } from "../features/screenings/utils/selection.js";
import { useRead } from "../shared/hooks/useRead.js";
import ReadFeedback from "../shared/components/ReadFeedback.jsx";

export default function FilmPage() {
  const { filmId: rawId } = useParams();
  const filmId =
    /^\d+$/.test(rawId) && Number(rawId) > 0 && Number(rawId) <= 2147483647
      ? Number(rawId)
      : null;
  return filmId ? (
    <FilmShowtimes key={filmId} filmId={filmId} />
  ) : (
    <>
      <h1>Film not found</h1>
      <Link to="/">Browse films</Link>
    </>
  );
}
function FilmShowtimes({ filmId }) {
  const [params] = useSearchParams();
  const { cityId, dateFrom, dateTo, ...rest } = readBrowseFilters(params);
  const cities = useRead(getCities);
  const screenings = useBrowseScreenings({ cityId, dateFrom, dateTo, filmId });
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 30000);
    return () => clearInterval(timer);
  }, []);
  const rows = upcomingScreenings(
    screenings.data.filter((row) => row.film_id === filmId),
    { cityId, dateFrom, dateTo, ...rest },
    now,
  );
  const groups = Map.groupBy(
    rows,
    (row) => `${helsinkiDay(new Date(row.screening_time))}:${row.city_id}`,
  );
  const query = params.toString();
  return (
    <>
      <Link
        className="retry-button back-link"
        to={`/${query ? `?${query}` : ""}`}
      >
        ← All films
      </Link>
      <MovieDetails filmId={filmId} standalone />
      <section className="film-showtimes" aria-labelledby="showtimes-heading">
        <h2 id="showtimes-heading">Choose a showtime</h2>
        <BrowseFilters cities={cities} />
        <ReadFeedback request={screenings} subject="showtimes" />
        {screenings.status === "ready" && !rows.length && (
          <p role="status">
            No upcoming showtimes for these dates. Try another city or date.
          </p>
        )}
        {[...groups].map(([key, screenings]) => (
          <ShowtimeGroup
            key={key}
            screenings={screenings}
            returnQuery={query}
          />
        ))}
      </section>
    </>
  );
}
function ShowtimeGroup({ screenings, returnQuery }) {
  const cityId = screenings[0].city_id;
  const label = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Europe/Helsinki",
    weekday: "long",
    day: "numeric",
    month: "long",
  }).format(new Date(screenings[0].screening_time));
  return (
    <section
      className="showtime-group"
      aria-label={`${screenings[0].city_name}, ${label}`}
    >
      <h3>
        {screenings[0].city_name} <span>· {label}</span>
      </h3>
      <ul className="showtime-list">
        {screenings.map((row) => {
          const capacity = row.screen_capacity;
          if (![100, 200].includes(capacity)) return null;
          const query = new URLSearchParams({
            cityId: String(cityId),
            screenId: String(row.screen_id),
            filmId: String(row.film_id),
            screeningId: String(row.id),
            ...Object.fromEntries(new URLSearchParams(returnQuery)),
          });
          // Identity is always the selected server record, never an inherited query value.
          for (const [key, value] of Object.entries({
            cityId,
            screenId: row.screen_id,
            filmId: row.film_id,
            screeningId: row.id,
          }))
            query.set(key, String(value));
          return (
            <li key={row.id}>
              <Link
                className="showtime-button"
                aria-label={`Choose ${formatShowtime(row.screening_time)}, ${capacity}-seat screen in ${row.city_name}`}
                to={`/booking?${query}`}
              >
                <strong>
                  {new Intl.DateTimeFormat("en-GB", {
                    timeZone: "Europe/Helsinki",
                    hour: "2-digit",
                    minute: "2-digit",
                    hourCycle: "h23",
                  }).format(new Date(row.screening_time))}
                </strong>
                <span>{capacity}-seat screen</span>
              </Link>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
