export default function PlaybackControls({
  phase,
  paused,
  muted,
  togglePlay,
  toggleMute,
  retry,
  replay,
}) {
  const fallback = ["unavailable", "ended"].includes(phase);
  const label =
    phase === "loading"
      ? "Loading trailer"
      : phase === "ended"
        ? "Replay trailer"
        : phase === "unavailable"
          ? "Try trailer again"
          : paused
            ? "Play trailer"
            : "Pause trailer";
  return (
    <div className="showcase-playback">
      {(!fallback || retry || replay) && (
        <button
          type="button"
          className="trailer-toggle"
          aria-label={label}
          data-playing={!paused && !fallback}
          disabled={phase === "loading"}
          onClick={
            phase === "ended"
              ? replay
              : phase === "unavailable"
                ? retry
                : togglePlay
          }
        >
          {(paused || fallback) && (
            <svg viewBox="0 0 24 24" aria-hidden="true">
              <path d="M8 4 21 12 8 20Z" />
            </svg>
          )}
        </button>
      )}
      {!fallback && (
        <button
          type="button"
          className="trailer-sound"
          aria-label={muted ? "Unmute trailer" : "Mute trailer"}
          title={muted ? "Unmute trailer" : "Mute trailer"}
          disabled={phase === "loading"}
          onClick={toggleMute}
        >
          <svg viewBox="0 0 24 24" aria-hidden="true">
            <path d="M3 9h4l5-4v14l-5-4H3Z" />
            {muted ? (
              <path className="sound-stroke" d="m16 9 5 6m0-6-5 6" />
            ) : (
              <path
                className="sound-stroke"
                d="M16 7c4 3 4 7 0 10M19 4c6 5 6 11 0 16"
              />
            )}
          </svg>
        </button>
      )}
      <p className="playback-status" role="status">
        {phase === "ended"
          ? "Trailer finished. Replay it or choose a showtime."
          : phase === "unavailable"
            ? "Trailer unavailable. Film details and showtimes are still available."
            : phase === "loading"
              ? "Loading trailer…"
              : phase === "buffering"
                ? "Buffering trailer…"
                : phase === "ready" || phase === "blocked"
                  ? "Press Play to watch the trailer."
                  : paused
                    ? "Trailer paused."
                    : muted
                      ? "Trailer sound is muted."
                      : "Trailer sound is on."}
      </p>
    </div>
  );
}
