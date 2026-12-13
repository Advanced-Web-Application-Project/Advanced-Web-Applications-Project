import { useCallback, useEffect, useState } from "react";
import { useSession } from "./useSession.js";
export function useStaffRead(path, validate, pauseSelector, paused = false) {
  const { model } = useSession();
  const [attempt, setAttempt] = useState(0),
    [result, setResult] = useState(null);
  const key = `${path}:${attempt}`;
  const refresh = useCallback(() => setAttempt((value) => value + 1), []);
  useEffect(() => {
    const controller = new AbortController();
    let current = true;
    model
      .request(path, { signal: controller.signal })
      .then(validate)
      .then((data) => {
        if (current) setResult({ key, path, data });
      })
      .catch((error) => {
        if (current && error.name !== "AbortError")
          setResult({ key, path, error });
      });
    return () => {
      current = false;
      controller.abort();
    };
  }, [model, path, key, validate]);
  useEffect(() => {
    const timer = setInterval(() => {
      if (
        !paused &&
        document.visibilityState !== "hidden" &&
        !document.activeElement?.closest(pauseSelector)
      )
        refresh();
    }, 30000);
    return () => clearInterval(timer);
  }, [refresh, pauseSelector, paused]);
  const active = result?.path === path ? result : null;
  return {
    data: active?.data,
    error: active?.error,
    loading: !active,
    refreshing: Boolean(active && active.key !== key),
    refresh,
  };
}
