import { useEffect, useState } from "react";
import {
  getCustomerBookings,
  bookingRequest,
  readBooking,
} from "../services/customerBookingService.js";
function isCurrent(model, session) {
  const current = model.getSnapshot();
  return (
    current.status === "authenticated" &&
    current.session.user.id === session.user.id &&
    current.session.expiresAt === session.expiresAt &&
    current.session.csrfToken === session.csrfToken
  );
}
export function useCustomerReservations(
  session,
  available,
  model,
  validated = 0,
) {
  const [request, setRequest] = useState({ pages: 1, revision: 0 });
  const [result, setResult] = useState(null);
  useEffect(() => {
    if (!available) return;
    const controller = new AbortController();
    async function read() {
      const items = [];
      let before = null;
      for (let index = 0; index < request.pages; index++) {
        const page = await getCustomerBookings(
          session,
          before,
          controller.signal,
        );
        if (controller.signal.aborted || !isCurrent(model, session)) return;
        const receivedAt = performance.now();
        items.push(...page.bookings.map((item) => ({ ...item, receivedAt })));
        before = page.nextBefore;
        if (before === null) break;
      }
      setResult({ request, validated, session, items, nextBefore: before });
    }
    read().catch((error) => {
      if (controller.signal.aborted || !isCurrent(model, session)) return;
      setResult((old) => ({
        ...old,
        request,
        validated,
        session,
        error: error.message,
      }));
      if (error.status === 401) model.check();
    });
    return () => controller.abort();
  }, [request, session, available, model, validated]);
  const active = result?.session === session ? result : null;
  const busy = active?.request !== request || active?.validated !== validated;
  return {
    items: active?.items ?? [],
    busy,
    error: !busy ? active?.error : null,
    nextBefore: active?.nextBefore ?? null,
    refresh() {
      setRequest((old) => ({ ...old, revision: old.revision + 1 }));
    },
    retry() {
      setRequest((old) => ({ ...old, revision: old.revision + 1 }));
    },
    loadMore() {
      if (busy || active.error || active.nextBefore === null) return;
      setRequest((old) => ({
        pages: old.pages + 1,
        revision: old.revision + 1,
      }));
    },
  };
}
export function useOwnedReceipt(
  request,
  session,
  available,
  model,
  validated = 0,
) {
  const [result, setResult] = useState(null);
  useEffect(() => {
    if (!available || !request) return;
    const controller = new AbortController();
    bookingRequest(`/${request.id}`, session, { signal: controller.signal })
      .then((data) => {
        const receipt = readBooking(data, request.id);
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
  }, [request, session, available, model, validated]);
  return result?.request === request && result?.session === session
    ? result
    : null;
}
