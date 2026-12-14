const stores = new WeakMap();
const uuid = (value) =>
  typeof value === "string" &&
  /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/.test(value);
export function normalizeScanCapability(value) {
  if (
    !value ||
    ["available", "busy", "canResume"].some(
      (key) => typeof value[key] !== "boolean",
    ) ||
    !/^\d{4}-\d{2}-\d{2}$/.test(value.window?.from) ||
    !/^\d{4}-\d{2}-\d{2}$/.test(value.window?.through) ||
    value.maxSeconds !== 120 ||
    value.maxRequests !== 600
  )
    throw Error("Invalid scan capability");
  return value;
}
function normalizeReceipt(value) {
  if (
    !value ||
    !uuid(value.requestId) ||
    !uuid(value.runId) ||
    !["start", "resume"].includes(value.action) ||
    !["accepted", "running", "complete", "interrupted", "failed"].includes(
      value.state,
    )
  )
    throw Error("Invalid scan receipt");
  return value;
}
export function scanError(error) {
  return (
    {
      SCAN_BUSY:
        "Another catalogue task is running. Review its progress first.",
      SCAN_WINDOW_CHANGED:
        "The release dates changed. Review the new scan window.",
      SCAN_COMPLETE: "This scan is already finished.",
      SCAN_NOT_RESUMABLE: "This scan can’t be resumed. Review its saved state.",
      SCAN_UNAVAILABLE: "Release scans aren’t available here.",
      STAFF_FORBIDDEN: "Your permission to run scans has changed.",
    }[error?.code] ??
    "We couldn’t confirm this request. Check its status before trying again."
  );
}
// Same-identity memory only. Neither route changes nor tab checks replay a POST.
export function scanCommandStore(model) {
  if (stores.has(model)) return stores.get(model);
  let value = { attempt: null, receipt: null, busy: false, error: "" };
  const listeners = new Set();
  const owner = () => {
    const state = model.getSnapshot();
    return state.session
      ? JSON.stringify([state.session.user, state.session.csrfToken])
      : null;
  };
  let identity = owner();
  const publish = (next) => {
    value = next;
    for (const listener of listeners) listener();
  };
  model.subscribe(() => {
    const next = owner();
    if (next !== identity) {
      identity = next;
      publish({ attempt: null, receipt: null, busy: false, error: "" });
    }
  });
  async function send(attempt, check = false) {
    const acceptedOwner = identity;
    publish({ ...value, attempt, busy: true, error: "", receipt: null });
    try {
      const raw = await model.request(
        check
          ? `/staff/film-discovery/requests/${attempt.body.requestId}`
          : attempt.path,
        check ? {} : { method: "POST", body: attempt.body },
      );
      const receipt = normalizeReceipt(raw);
      if (
        receipt.requestId !== attempt.body.requestId ||
        receipt.action !== attempt.action ||
        (attempt.runId && receipt.runId !== attempt.runId)
      )
        throw Error("Unexpected scan receipt");
      if (identity === acceptedOwner)
        publish({ attempt: null, receipt, busy: false, error: "" });
      return receipt;
    } catch (error) {
      if (identity !== acceptedOwner) return null;
      const definite = !check && [400, 401, 403, 409].includes(error.status);
      publish({
        attempt: definite ? null : attempt,
        receipt: null,
        busy: false,
        error:
          check && error.status === 404
            ? "This request isn’t recorded yet. Check again or retry the same request; don’t start a different scan."
            : scanError(error),
      });
      return null;
    }
  }
  const store = {
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    getSnapshot: () => value,
    start(window) {
      if (value.busy || value.attempt) return;
      return send({
        path: "/staff/film-discovery",
        action: "start",
        body: {
          requestId: crypto.randomUUID(),
          from: window.from,
          through: window.through,
        },
      });
    },
    resume(runId) {
      if (value.busy || value.attempt) return;
      return send({
        path: `/staff/film-discovery/${runId}/resume`,
        action: "resume",
        runId,
        body: { requestId: crypto.randomUUID() },
      });
    },
    check() {
      if (!value.busy && value.attempt) return send(value.attempt, true);
    },
    retry() {
      if (!value.busy && value.attempt) return send(value.attempt);
    },
  };
  stores.set(model, store);
  return store;
}
