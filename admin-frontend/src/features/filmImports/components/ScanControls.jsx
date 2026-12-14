import { useEffect, useState, useSyncExternalStore, useRef } from "react";
import { Link } from "react-router";
import { useSession } from "../../session/hooks/useSession.js";
import {
  normalizeScanCapability,
  scanCommandStore,
  scanError,
} from "../services/scanCommands.js";
import { formatReviewDate, reviewPath } from "../services/importReview.js";
export default function ScanControls({ runId, context, onAccepted }) {
  const { model } = useSession(),
    store = scanCommandStore(model);
  const command = useSyncExternalStore(store.subscribe, store.getSnapshot);
  const [capability, setCapability] = useState(null),
    [error, setError] = useState(null),
    [confirmation, setConfirmation] = useState(null),
    [attempt, setAttempt] = useState(0);
  const path = "/staff/film-discovery" + (runId ? "?runId=" + runId : "");
  useEffect(() => {
    const controller = new AbortController();
    let live = true;
    model
      .request(path, { signal: controller.signal })
      .then(normalizeScanCapability)
      .then((data) => {
        if (live) {
          setCapability({ path, data });
          setError(null);
        }
      })
      .catch((failure) => {
        if (live && failure.name !== "AbortError") setError(failure);
      });
    return () => {
      live = false;
      controller.abort();
    };
  }, [model, path, attempt, command.receipt, command.error]);
  const current = capability?.path === path ? capability.data : null;
  useEffect(() => {
    if (!current?.available || !current.busy) return;
    const timer = setInterval(() => {
      if (document.visibilityState !== "hidden")
        setAttempt((value) => value + 1);
    }, 30000);
    return () => clearInterval(timer);
  }, [current?.available, current?.busy]);
  const previousBusy = useRef(false);
  useEffect(() => {
    if (current?.busy || previousBusy.current) onAccepted();
    previousBusy.current = !!current?.busy;
  }, [current?.busy, onAccepted]);
  useEffect(() => {
    if (command.receipt) onAccepted();
  }, [command.receipt, onAccepted]);
  async function confirm() {
    const action = confirmation;
    setConfirmation(null);
    if (action === "resume") await store.resume(runId);
    else await store.start(current.window);
  }
  return (
    <section className="panel scan-controls" aria-label="Release scan controls">
      <h2>Release scans</h2>
      <p>
        Find worldwide theatrical releases. Scanning saves a preview; it does
        not add films to the catalogue.
      </p>
      {error ? (
        <div role="alert">
          <p>{scanError(error)}</p>
          <button
            className="secondary"
            onClick={() => setAttempt((value) => value + 1)}
          >
            Check scan availability
          </button>
        </div>
      ) : !current ? (
        <p role="status">Checking scan availability…</p>
      ) : !current.available ? (
        <p>
          Release scans aren’t available here. Saved history can still be
          reviewed.
        </p>
      ) : (
        <>
          {current.busy && (
            <p role="status">
              A catalogue task is running. Its saved progress will update
              quietly.
            </p>
          )}
          {!confirmation && (
            <div className="form-actions">
              <button
                disabled={current.busy || command.busy || !!command.attempt}
                onClick={() => setConfirmation("start")}
              >
                Start new scan
              </button>
              {runId && current.canResume && (
                <button
                  className="secondary"
                  disabled={command.busy || !!command.attempt}
                  onClick={() => setConfirmation("resume")}
                >
                  Resume scan
                </button>
              )}
            </div>
          )}
          {confirmation && (
            <div
              className="notice"
              role="group"
              aria-label="Confirm release scan"
            >
              <h3>
                {confirmation === "resume"
                  ? "Resume this scan?"
                  : "Start a new release scan?"}
              </h3>
              {confirmation === "start" && (
                <p>
                  {formatReviewDate(current.window.from)} –{" "}
                  {formatReviewDate(current.window.through)} · worldwide
                  theatrical releases
                </p>
              )}
              <p>
                Each run lasts up to two minutes or 600 requests. Progress is
                saved for you to resume. It may keep running if you leave this
                page or sign out.
              </p>
              <div className="form-actions">
                <button
                  onClick={confirm}
                  disabled={current.busy || command.busy}
                >
                  Confirm {confirmation === "resume" ? "resume" : "scan"}
                </button>
                <button
                  className="secondary"
                  onClick={() => setConfirmation(null)}
                >
                  Cancel
                </button>
              </div>
            </div>
          )}
        </>
      )}
      {command.busy && (
        <p role="status">
          {command.attempt ? "Checking your scan request…" : "Please wait…"}
        </p>
      )}
      {command.error && <p role="alert">{command.error}</p>}
      {command.attempt && !command.busy && (
        <div className="form-actions">
          <button className="secondary" onClick={() => store.check()}>
            Check request
          </button>
          <button className="secondary" onClick={() => store.retry()}>
            Retry same request
          </button>
        </div>
      )}
      {command.receipt && (
        <p role="status">
          Scan request saved.{" "}
          <Link
            className="button-link"
            to={reviewPath(
              `/films/imports/discovery/${command.receipt.runId}`,
              context,
              { kind: "discovery", after: "", status: "", cursor: "" },
            )}
          >
            View scan
          </Link>
        </p>
      )}
    </section>
  );
}
