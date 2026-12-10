import { useEffect, useState } from "react";

export function useRead(load, enabled = true) {
  const [retryState, setRetryState] = useState(null);
  const [result, setResult] = useState(null);
  const attempt = retryState?.load === load ? retryState.attempt : 0;
  useEffect(() => {
    if (!enabled) return;
    const controller = new AbortController();
    load({ signal: controller.signal })
      .then((data) => {
        if (!controller.signal.aborted)
          setResult({ load, attempt, status: "ready", data });
      })
      .catch(() => {
        if (!controller.signal.aborted)
          setResult({ load, attempt, status: "error", data: [] });
      });
    return () => controller.abort();
  }, [load, enabled, attempt]);
  const current =
    enabled && result?.load === load && result?.attempt === attempt;
  return {
    status: !enabled ? "idle" : current ? result.status : "loading",
    data: current ? result.data : [],
    hasRetried: attempt > 0,
    retry: () =>
      setRetryState((previous) => ({
        load,
        attempt: previous?.load === load ? previous.attempt + 1 : 1,
      })),
  };
}
