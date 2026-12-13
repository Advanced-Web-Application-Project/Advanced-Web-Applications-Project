import { useEffect, useRef, useState } from "react";
import FilmPoster from "../../shared/components/FilmPoster.jsx";
import { loadYouTube } from "./youtubePlayer.js";
export default function TrailerPlayer({ film }) {
  const host = useRef(null),
    player = useRef(null),
    pausedByUser = useRef(false),
    playAfterReady = useRef(false),
    ready = useRef(false);
  const [index, setIndex] = useState(0),
    [attempt, setAttempt] = useState(0),
    [phase, setPhase] = useState("loading"),
    [paused, setPaused] = useState(true),
    [muted, setMuted] = useState(true);
  const key = film.trailers[index]?.key,
    count = film.trailers.length,
    title = film.title;
  useEffect(() => {
    if (!key) return;
    const container = host.current;
    let disposed = false,
      terminal = false,
      hasPlayed = false,
      buffering = false,
      visible = false,
      autoPause = false,
      watchdog;
    const motion = window.matchMedia("(prefers-reduced-motion: reduce)");
    pausedByUser.current ||= motion.matches;
    ready.current = false;
    function apply() {
      if (terminal || !ready.current || !player.current) return;
      if (
        visible &&
        document.visibilityState !== "hidden" &&
        !pausedByUser.current
      )
        player.current.playVideo();
      else {
        autoPause = true;
        player.current.pauseVideo();
      }
    }
    const observer =
      typeof IntersectionObserver !== "undefined"
        ? new IntersectionObserver(
            (entries) => {
              visible = entries[0].intersectionRatio > 0.5;
              apply();
            },
            { threshold: [0, 0.5, 0.51, 1] },
          )
        : null;
    if (observer) observer.observe(container);
    else visible = true;
    const motionChanged = () => {
      if (motion.matches) {
        pausedByUser.current = true;
        apply();
      }
    };
    document.addEventListener("visibilitychange", apply);
    motion.addEventListener("change", motionChanged);
    const volumeTimer = setInterval(() => {
      if (
        ready.current &&
        player.current &&
        document.visibilityState !== "hidden"
      )
        setMuted(player.current.isMuted());
    }, 1000);
    function stopPlayer() {
      ready.current = false;
      player.current?.destroy();
      player.current = null;
      container.replaceChildren();
    }
    function unavailable() {
      if (disposed || terminal) return;
      terminal = true;
      clearTimeout(watchdog);
      stopPlayer();
      setPhase("unavailable");
    }
    function failed() {
      if (disposed || terminal) return;
      clearTimeout(watchdog);
      if (index + 1 < count) {
        terminal = true;
        stopPlayer();
        setPaused(true);
        setMuted(true);
        setPhase("loading");
        setIndex(index + 1);
      } else unavailable();
    }
    loadYouTube()
      .then((api) => {
        if (disposed || terminal) return;
        const mount = document.createElement("div");
        container.replaceChildren(mount);
        watchdog = setTimeout(unavailable, 12000);
        player.current = new api.Player(mount, {
          videoId: key,
          width: "100%",
          height: "100%",
          playerVars: {
            autoplay: 0,
            controls: 0,
            playsinline: 1,
            rel: 0,
            origin: window.location.origin,
          },
          events: {
            onReady: (event) => {
              if (disposed || terminal) return;
              clearTimeout(watchdog);
              player.current = event.target;
              ready.current = true;
              event.target.mute();
              setMuted(true);
              const frame = event.target.getIframe();
              frame?.setAttribute(
                "referrerpolicy",
                "strict-origin-when-cross-origin",
              );
              frame?.setAttribute(
                "allow",
                "autoplay; encrypted-media; picture-in-picture; fullscreen",
              );
              frame?.setAttribute("title", title + " trailer");
              setPhase("ready");
              if (playAfterReady.current) {
                playAfterReady.current = false;
                pausedByUser.current = false;
              }
              apply();
            },
            onStateChange: (event) => {
              if (disposed || terminal) return;
              if (event.data === 1) {
                clearTimeout(watchdog);
                buffering = false;
                hasPlayed = true;
                autoPause = false;
                if (!visible || document.visibilityState === "hidden") {
                  apply();
                  return;
                }
                pausedByUser.current = false;
                setPaused(false);
                setPhase("playing");
              } else if (event.data === 0) {
                clearTimeout(watchdog);
                terminal = true;
                pausedByUser.current = true;
                stopPlayer();
                setPaused(true);
                setPhase("ended");
              } else if (event.data === 2) {
                clearTimeout(watchdog);
                buffering = false;
                if (
                  !autoPause &&
                  visible &&
                  document.visibilityState !== "hidden"
                )
                  pausedByUser.current = true;
                autoPause = false;
                setPaused(true);
                setPhase(hasPlayed ? "paused" : "ready");
              } else if (event.data === 3) {
                if (
                  !visible ||
                  document.visibilityState === "hidden" ||
                  pausedByUser.current
                ) {
                  apply();
                  return;
                }
                autoPause = false;
                setPaused(false);
                setPhase("buffering");
                if (!buffering) {
                  buffering = true;
                  watchdog = setTimeout(() => {
                    buffering = false;
                    if (
                      visible &&
                      document.visibilityState !== "hidden" &&
                      !pausedByUser.current
                    )
                      failed();
                  }, 12000);
                }
              }
            },
            onAutoplayBlocked: () => {
              if (disposed || terminal) return;
              clearTimeout(watchdog);
              buffering = false;
              pausedByUser.current = true;
              setPaused(true);
              setPhase("blocked");
            },
            onError: failed,
          },
        });
      })
      .catch(unavailable);
    return () => {
      disposed = true;
      clearTimeout(watchdog);
      clearInterval(volumeTimer);
      observer?.disconnect();
      document.removeEventListener("visibilitychange", apply);
      motion.removeEventListener("change", motionChanged);
      ready.current = false;
      player.current?.destroy();
      player.current = null;
      container.replaceChildren();
    };
  }, [key, index, count, attempt, title]);
  const fallback = !count || phase === "unavailable" || phase === "ended";
  function togglePlay() {
    if (!ready.current) return;
    pausedByUser.current = !paused;
    if (paused) player.current.playVideo();
    else player.current.pauseVideo();
  }
  function toggleMute() {
    if (!ready.current) return;
    const actual = player.current.isMuted();
    if (actual) player.current.unMute();
    else player.current.mute();
    setMuted(!actual);
  }
  return (
    <div className="showcase-media">
      <div
        ref={host}
        className="showcase-player"
        hidden={fallback}
        aria-busy={phase === "loading" || phase === "buffering"}
        aria-label={`${title} trailer`}
      />
      {fallback && (
        <FilmPoster
          title={title}
          artworkUrl={film.artworkUrl}
          className="showcase-fallback"
        />
      )}
      <div className="showcase-playback">
        {!fallback && (
          <>
            <button
              type="button"
              className="retry-button"
              disabled={phase === "loading"}
              onClick={togglePlay}
            >
              {phase === "loading"
                ? "Loading…"
                : paused
                  ? "Play trailer"
                  : "Pause trailer"}
            </button>
            <button
              type="button"
              className="retry-button"
              disabled={phase === "loading"}
              onClick={toggleMute}
            >
              {muted ? "Unmute trailer" : "Mute trailer"}
            </button>
          </>
        )}
        {phase === "ended" && (
          <button
            type="button"
            className="retry-button"
            onClick={() => {
              playAfterReady.current = true;
              setPaused(true);
              setMuted(true);
              setPhase("loading");
              setAttempt((v) => v + 1);
            }}
          >
            Replay trailer
          </button>
        )}
        {phase === "unavailable" && count > 0 && (
          <button
            type="button"
            className="retry-button"
            onClick={() => {
              setIndex(0);
              setPaused(true);
              setMuted(true);
              setPhase("loading");
              setAttempt((v) => v + 1);
            }}
          >
            Try trailer again
          </button>
        )}
        <p role="status">
          {phase === "ended"
            ? "Trailer finished. Replay it or choose a showtime."
            : fallback
              ? "Trailer unavailable. Film details and showtimes are still available."
              : phase === "loading"
                ? "Loading trailer…"
                : phase === "buffering"
                  ? "Buffering trailer…"
                  : phase === "blocked" || phase === "ready"
                    ? "Press Play to watch the trailer."
                    : phase === "paused"
                      ? "Trailer paused."
                      : muted
                        ? "Trailer sound is muted."
                        : "Trailer sound is on."}
        </p>
      </div>
    </div>
  );
}
