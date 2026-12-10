import { useSearchParams } from "react-router";
import {
  addDays,
  helsinkiDay,
  readBrowseFilters,
} from "../utils/browseFilters.js";

export default function BrowseFilters({ cities, search = false }) {
  const [params, setParams] = useSearchParams();
  const filters = readBrowseFilters(params),
    today = helsinkiDay();
  function update(values) {
    const next = new URLSearchParams(params);
    for (const [key, value] of Object.entries(values)) {
      if (value) next.set(key, value);
      else next.delete(key);
    }
    setParams(next, { replace: true });
  }
  return (
    <section className="browse-filters" aria-label="Find films and showtimes">
      <div className="browse-fields">
        <div className="selection-field">
          <label htmlFor="browse-city">City</label>
          <select
            id="browse-city"
            value={filters.cityId ?? ""}
            disabled={cities.status !== "ready"}
            onChange={(e) => update({ cityId: e.target.value })}
          >
            <option value="">All cities</option>
            {cities.data.map((city) => (
              <option key={city.id} value={city.id}>
                {city.name}
              </option>
            ))}
          </select>
        </div>
        {search && (
          <div className="selection-field">
            <label htmlFor="browse-search">Search films</label>
            <input
              id="browse-search"
              type="search"
              placeholder="Find a film by title"
              maxLength={200}
              value={filters.search}
              onChange={(e) => update({ q: e.target.value })}
            />
          </div>
        )}
        <div className="selection-field">
          <label htmlFor="browse-date">From</label>
          <input
            id="browse-date"
            type="date"
            min={today}
            max="9999-12-24"
            value={filters.dateFrom}
            onChange={(e) => {
              if (e.target.value)
                update({ date: e.target.value, range: "day" });
            }}
          />
        </div>
      </div>
      <div className="date-shortcuts" role="group" aria-label="Dates">
        <button
          type="button"
          className="date-chip"
          aria-pressed={filters.dateFrom === today && filters.range === "day"}
          onClick={() => update({ date: today, range: "day" })}
        >
          Today
        </button>
        <button
          type="button"
          className="date-chip"
          aria-pressed={
            filters.dateFrom === addDays(today, 1) && filters.range === "day"
          }
          onClick={() => update({ date: addDays(today, 1), range: "day" })}
        >
          Tomorrow
        </button>
        <button
          type="button"
          className="date-chip"
          aria-pressed={filters.dateFrom === today && filters.range === "week"}
          onClick={() => update({ date: today, range: "week" })}
        >
          Next 7 days
        </button>
        <span className="browse-timezone">
          All showtimes are in Finnish local time.
        </span>
      </div>
      {cities.status === "error" && (
        <p role="alert">
          Cities could not be loaded.{" "}
          <button className="text-button" onClick={cities.retry}>
            Try cities again
          </button>
        </p>
      )}
    </section>
  );
}
