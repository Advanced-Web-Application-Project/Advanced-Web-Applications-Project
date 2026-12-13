import { useEffect, useState } from "react";
import { getShowcase } from "./showcaseService.js";
export function useShowcase() {
  const [films, setFilms] = useState([]);
  useEffect(() => {
    const controller = new AbortController();
    let timer,
      busy = false;
    async function refresh() {
      if (busy || controller.signal.aborted) return;
      clearTimeout(timer);
      busy = true;
      let pending = false;
      try {
        if (document.visibilityState !== "hidden") {
          const data = await getShowcase(controller.signal);
          if (!controller.signal.aborted) {
            setFilms(data.films);
            pending = data.pending;
          }
        }
      } catch {
        /* Retained catalogue browsing stays available without trailers. */
      } finally {
        busy = false;
        if (!controller.signal.aborted)
          timer = setTimeout(refresh, pending ? 5000 : 60000);
      }
    }
    const visible = () => {
      if (document.visibilityState !== "hidden") void refresh();
    };
    void refresh();
    document.addEventListener("visibilitychange", visible);
    return () => {
      controller.abort();
      clearTimeout(timer);
      document.removeEventListener("visibilitychange", visible);
    };
  }, []);
  return films;
}
