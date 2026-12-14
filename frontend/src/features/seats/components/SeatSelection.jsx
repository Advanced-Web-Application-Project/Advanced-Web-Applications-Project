import Icon from "../../../shared/components/Icon.jsx";
import { useId } from "react";
import { useSeatSelection } from "../hooks/useSeatSelection.js";
import SeatMap from "./SeatMap.jsx";

function ScreeningPlaces({
  screen,
  screening,
  onValidatedSelection,
  renderSummary,
  onContinue,
}) {
  const id = useId();
  const state = useSeatSelection({
    screenId: screen.id,
    screeningId: screening.id,
    capacity: screen.capacity,
    onValidatedSelection,
  });
  const selected = state.selected
    .map((id) => state.layout?.places.find((p) => p.id === id))
    .filter(Boolean);
  const ready = state.loadState === "ready",
    checking = state.validation.status === "checking";
  const checked = state.validation.status === "checked",
    result = state.validation.result;
  return (
    <section className="seat-selection" aria-labelledby={`${id}-title`}>
      <div className="section-heading">
        <div>
          <p className="eyebrow">Choose your places</p>
          <h3 tabIndex={-1} id={`${id}-title`}>
            Seats for this screening
          </h3>
        </div>
        {state.loadState === "error" && (
          <button
            type="button"
            className="retry-button"
            onClick={state.refresh}
            disabled={
              state.loadState === "loading" || state.loadState === "refreshing"
            }
          >
            Try again
          </button>
        )}
      </div>
      <p className="seat-instructions">
        Choose your places, then continue to checkout. Use Tab to move through
        places, arrow keys to move across rows, and Space or Enter to select.
        Unavailable places are labelled and marked with a cross. On narrow
        screens, scroll the map sideways.
      </p>
      <ul className="seat-legend" aria-label="Place states">
        <li>
          <span className="legend-place place-available" aria-hidden="true" />
          Available
        </li>
        <li>
          <span className="legend-place place-selected" aria-hidden="true">
            <Icon name="check" />
          </span>
          Selected
        </li>
        <li>
          <span className="legend-place place-unavailable" aria-hidden="true">
            <Icon name="cross" />
          </span>
          Unavailable
        </li>
        <li>
          <Icon name="wheelchair" /> Wheelchair space
        </li>
      </ul>
      <p className="seat-feedback" role="status" aria-atomic="true">
        {state.notice}
      </p>
      {state.loadState === "error" && (
        <p role="alert">
          Seat availability could not be loaded. Try again to load current
          places.
        </p>
      )}
      {state.layout &&
        state.loadState !== "error" &&
        (state.layout.places.length ? (
          <SeatMap
            layout={state.layout}
            selectedIds={state.selected}
            onToggle={state.toggle}
            disabled={!ready}
          />
        ) : (
          <p>
            No places are listed for this screening. Choose another showtime or
            refresh.
          </p>
        ))}
      <div className="seat-selection-actions">
        <div>
          <h4>
            Your places <span>({selected.length})</span>
          </h4>
          <p>
            {selected.length
              ? selected
                  .map((p) =>
                    p.is_wheelchair
                      ? `Wheelchair ${p.display_label}`
                      : `Seat ${p.display_label} (row ${p.row_label})`,
                  )
                  .join(", ")
              : "No places selected."}
          </p>
        </div>
        <button
          type="button"
          className="check-selection-button"
          onClick={async () => {
            const validated = await state.check();
            if (validated) onContinue?.({ selected, result: validated });
          }}
          disabled={!ready || !state.selected.length || checking}
        >
          {checking
            ? "Checking availability…"
            : onContinue
              ? "Continue to checkout"
              : "Check selection"}
        </button>
      </div>
      {checked && !result.valid && (
        <div className="seat-validation-errors" role="alert">
          <h4>Change your selection</h4>
          <ul>
            {result.errors.map((error, index) => (
              <li key={`${error.code}-${index}`}>{error.message}</li>
            ))}
          </ul>
          <p>Choose different places, then continue again.</p>
        </div>
      )}
      {state.validation.status === "error" && (
        <p role="alert">
          Your selection could not be checked. Please try again.
        </p>
      )}
      {!onContinue && checked && result.valid && (
        <p className="selection-valid">
          <Icon name="check" /> Selection checked. These places are not
          reserved.
        </p>
      )}
      {checked &&
        result.valid &&
        renderSummary?.({
          selected,
          result,
          edit: () => {
            state.edit();
            document.getElementById(`${id}-title`)?.focus();
          },
        })}
      <p className="selection-note">
        Your places are held when you confirm checkout.
      </p>
    </section>
  );
}

// Own the screening boundary so even direct prop changes discard old state/results.
export default function SeatSelection(props) {
  return (
    <ScreeningPlaces
      key={`${props.screen.id}:${props.screening.id}`}
      {...props}
    />
  );
}
