import { useEffect, useState, useCallback } from "react";
import { useSession } from "../../session/hooks/useSession.js";
import { normalizeImportReview } from "../services/importReview.js";

export function useImportReview(path) {
  const { model } = useSession();
  const [attempt, setAttempt] = useState(0),
    [result, setResult] = useState(null);
  const current = result?.path === path ? result : null;
  useEffect(() => {
    const controller = new AbortController();
    let live = true;
    model
      .request(path, { signal: controller.signal })
      .then((value) => {
        const data = normalizeImportReview(value),
          url = new URL(path, "http://rio.invalid");
        const match =
          /^\/staff\/film-imports\/(discovery|import)\/([^/]+)$/.exec(
            url.pathname,
          );
        if (
          match
            ? data.kind !== match[1] || data.run?.id !== match[2]
            : data.kind !== (url.searchParams.get("kind") ?? "discovery") ||
              !Array.isArray(data.runs)
        )
          throw Error("Unexpected import record");
        return data;
      })
      .then((data) => {
        if (live) setResult({ path, data, error: null });
      })
      .catch((error) => {
        if (live && error.name !== "AbortError")
          setResult((previous) => ({
            path,
            data:
              ![401, 403].includes(error.status) && previous?.path === path
                ? previous.data
                : null,
            error,
          }));
      });
    return () => {
      live = false;
      controller.abort();
    };
  }, [model, path, attempt]);
  const active = Boolean(current?.data?.run?.active && !current?.error);
  useEffect(() => {
    if (!active) return;
    const timer = setInterval(() => {
      if (document.visibilityState !== "hidden")
        setAttempt((value) => value + 1);
    }, 30000);
    return () => clearInterval(timer);
  }, [active]);
  const retry = useCallback(() => setAttempt((value) => value + 1), []);
  return {
    data: current?.data,
    error: current?.error,
    loading: !current,
    retry,
  };
}
