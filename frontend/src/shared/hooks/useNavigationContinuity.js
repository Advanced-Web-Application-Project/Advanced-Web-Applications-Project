import { useLayoutEffect, useRef } from "react";
import { useLocation, useNavigationType } from "react-router";

// Positions/public film focus keys only, never URLs, proofs or checkout drafts.
export function useNavigationContinuity() {
  const location = useLocation(),
    navigation = useNavigationType();
  const positions = useRef(new Map()),
    previous = useRef(null);
  useLayoutEffect(() => {
    const saved = positions.current;
    const old = previous.current;
    previous.current = { key: location.key, pathname: location.pathname };
    const samePage = old?.pathname === location.pathname;
    const target = navigation === "POP" ? saved.get(location.key) : null;
    let restoring = Boolean(target),
      frame,
      observer,
      timeout;
    let lastPosition = saved.get(location.key) ?? {
      x: window.scrollX,
      y: window.scrollY,
    };
    const remember = () => {
      if (restoring) return;
      lastPosition = { ...lastPosition, x: window.scrollX, y: window.scrollY };
      saved.set(location.key, lastPosition);
      if (saved.size > 100) saved.delete(saved.keys().next().value);
    };
    const rememberFocus = (event) => {
      const key = event.target?.dataset?.navigationKey;
      if (!restoring && /^film-[1-9]\d*$/.test(key ?? "")) {
        lastPosition = { ...lastPosition, focusKey: key };
        saved.set(location.key, lastPosition);
      }
    };
    const restore = () => {
      window.scrollTo({ left: target.x, top: target.y, behavior: "instant" });
      const focus =
        target.focusKey &&
        document.querySelector(`[data-navigation-key="${target.focusKey}"]`);
      if (
        document.documentElement.scrollHeight - window.innerHeight >=
          target.y &&
        (!target.focusKey || focus)
      ) {
        focus?.focus({ preventScroll: true });
        restoring = false;
        observer?.disconnect();
        window.clearTimeout(timeout);
      }
    };
    if (target) {
      // Catalogue/booking reads can complete after the history navigation commits.
      if (typeof ResizeObserver !== "undefined") {
        observer = new ResizeObserver(restore);
        observer.observe(document.querySelector("main") ?? document.body);
      }
      frame = requestAnimationFrame(restore);
      timeout = window.setTimeout(() => {
        restoring = false;
        observer?.disconnect();
      }, 5000);
    } else if (old && !samePage) {
      window.scrollTo({ top: 0, left: 0, behavior: "instant" });
    }
    const interrupt = () => {
      restoring = false;
      cancelAnimationFrame(frame);
      observer?.disconnect();
      window.clearTimeout(timeout);
    };
    window.addEventListener("scroll", remember, { passive: true });
    window.addEventListener("focusin", rememberFocus);
    window.addEventListener("wheel", interrupt, { passive: true });
    window.addEventListener("touchstart", interrupt, { passive: true });
    window.addEventListener("keydown", interrupt);
    remember();
    return () => {
      if (!restoring) saved.set(location.key, lastPosition);
      cancelAnimationFrame(frame);
      observer?.disconnect();
      window.clearTimeout(timeout);
      window.removeEventListener("scroll", remember);
      window.removeEventListener("focusin", rememberFocus);
      window.removeEventListener("wheel", interrupt);
      window.removeEventListener("touchstart", interrupt);
      window.removeEventListener("keydown", interrupt);
    };
  }, [location.key, location.pathname, navigation]);
  useLayoutEffect(() => {
    const original = window.history.scrollRestoration;
    window.history.scrollRestoration = "manual";
    return () => {
      window.history.scrollRestoration = original;
    };
  }, []);
}
