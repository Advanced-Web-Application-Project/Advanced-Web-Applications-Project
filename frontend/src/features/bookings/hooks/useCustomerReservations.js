import { useEffect, useState } from "react";
import {
  getCustomerReservations,
  reservationRequest,
  readReceipt,
} from "../services/customerReservationService.js";
function isCurrent(model, session) {
  const current = model.getSnapshot();
  return (
    current.status === "authenticated" &&
    current.session.user.id === session.user.id &&
    current.session.expiresAt === session.expiresAt &&
    current.session.csrfToken === session.csrfToken
  );
}
export function useCustomerReservations(session, available, model) {
  const [request, setRequest] = useState({
    before: null,
    revision: 0,
    base: [],
  });
  const [result, setResult] = useState(null);
  useEffect(() => {
    if (!available) return;
    const controller = new AbortController();
    getCustomerReservations(session, request.before, controller.signal)
      .then((page) => {
        if (!controller.signal.aborted && isCurrent(model, session)) {
          const receivedAt = performance.now();
          setResult({
            request,
            session,
            items: [
              ...request.base,
              ...page.reservations.map((item) => ({ ...item, receivedAt })),
            ],
            nextBefore: page.nextBefore,
          });
        }
      })
      .catch((error) => {
        if (controller.signal.aborted || !isCurrent(model, session)) return;
        setResult({
          request,
          session,
          items: request.base,
          nextBefore: request.before,
          error: error.message,
        });
        if (error.status === 401) model.check();
      });
    return () => controller.abort();
  }, [request, session, available, model]);
  const current = result?.request === request && result?.session === session;
  const items = current ? result.items : request.base;
  const busy = !current;
  return {
    items,
    busy,
    error: current ? result.error : null,
    nextBefore: current ? result.nextBefore : null,
    refresh() {
      setRequest((old) => ({
        before: null,
        revision: old.revision + 1,
        base: [],
      }));
    },
    retry() {
      setRequest((old) => ({ ...old, revision: old.revision + 1 }));
    },
    loadMore() {
      if (busy || result.error || result.nextBefore === null) return;
      setRequest((old) => ({
        before: result.nextBefore,
        revision: old.revision + 1,
        base: items,
      }));
    },
  };
}
export function useOwnedReceipt(request, session, available, model) {
  const [result, setResult] = useState(null);
  useEffect(() => {
    if (!available || !request) return;
    const controller = new AbortController();
    reservationRequest(`/${request.id}`, session, { signal: controller.signal })
      .then((data) => {
        const receipt = readReceipt(data, request.id);
        if (!controller.signal.aborted && isCurrent(model, session))
          setResult({
            request,
            session,
            receipt: { ...receipt, receivedAt: performance.now() },
          });
      })
      .catch((error) => {
        if (controller.signal.aborted || !isCurrent(model, session)) return;
        setResult({ request, session, error: error.message });
        if (error.status === 401) model.check();
      });
    return () => controller.abort();
  }, [request, session, available, model]);
  return result?.request === request && result?.session === session
    ? result
    : null;
}
