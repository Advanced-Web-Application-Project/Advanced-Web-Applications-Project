import {
  privateRequestKey,
  validateReservationQuote,
  validateReservationResult,
  definitiveRejection,
  reservationError,
} from "./staffReservation.js";
const models = new WeakMap();
export function getReservationModel(sessionModel) {
  if (models.has(sessionModel)) return models.get(sessionModel);
  let draft = null,
    owner = null,
    working = false,
    quoteController = null,
    revision = 0,
    ownerGeneration = 0;
  const listeners = new Set();
  const scope = () => {
    const s = sessionModel.getSnapshot();
    return s.status === "authenticated"
      ? JSON.stringify([
          s.session.user.id,
          s.session.user.role,
          s.session.user.cityId,
        ])
      : null;
  };
  const emit = () => {
    for (const f of listeners) f();
  };
  const set = (value) => {
    draft = value;
    emit();
  };
  const visible = () => (scope() === owner ? draft : null);
  sessionModel.subscribe(() => {
    const current = scope();
    if (current && owner !== current) {
      revision++;
      ownerGeneration++;
      quoteController?.abort();
      owner = current;
      draft = null;
      working = false;
    }
    emit();
  });
  owner = scope();
  const model = {
    getSnapshot: visible,
    checkSession: () => sessionModel.check(),
    subscribe(f) {
      listeners.add(f);
      return () => listeners.delete(f);
    },
    start(context, origin) {
      if (draft?.attempt && !draft.result) return false;
      revision++;
      set({
        context,
        origin,
        screeningId: context.screening.id,
        items: [],
        email: "",
        phase: "edit",
        quote: null,
        attempt: null,
        result: null,
        error: "",
      });
      return true;
    },
    update(values) {
      // Empty updates explicitly return to editing, including Back during a quote.
      if (
        !draft ||
        draft.attempt ||
        (draft.phase === "quoting" && Object.keys(values).length > 0)
      )
        return;
      revision++;
      quoteController?.abort();
      set({ ...draft, ...values, quote: null, phase: "edit", error: "" });
    },
    notice(error) {
      if (draft) set({ ...draft, error });
    },
    refreshContext(context) {
      if (draft && !draft.attempt && draft.context !== context) {
        revision++;
        quoteController?.abort();
        const items = draft.items.filter((i) =>
          context.places.some(
            (p) => p.id === i.seatId && p.occupancy_state === "available",
          ),
        );
        set({
          ...draft,
          context,
          items,
          quote: null,
          phase: "edit",
          error: "Availability refreshed. Review your selection again.",
        });
      }
    },
    close() {
      if (!draft || (draft.attempt && !draft.result)) return false;
      revision++;
      quoteController?.abort();
      set(null);
      return true;
    },
    async review() {
      if (!draft || working || draft.attempt) return;
      const current = draft;
      if (!current.items.length || current.items.length > 5) {
        model.notice("Choose 1–5 total places, including wheelchair spaces.");
        return;
      }
      if (
        current.email.length > 254 ||
        !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(current.email.trim())
      ) {
        model.notice("Enter a valid customer email address.");
        return;
      }
      quoteController?.abort();
      const controller = new AbortController();
      quoteController = controller;
      const version = ++revision;
      const body = {
        screeningId: current.screeningId,
        seatId: current.items,
        clientEmail: current.email.trim(),
      };
      set({
        ...current,
        email: body.clientEmail,
        phase: "quoting",
        quote: null,
        error: "",
      });
      try {
        const q = await sessionModel.request("/staff/reservations/quote", {
          method: "POST",
          body,
          signal: controller.signal,
        });
        validateReservationQuote(q, current.context, body);
        if (version === revision && scope() === owner)
          set({
            ...current,
            email: body.clientEmail,
            phase: "review",
            quote: q,
            error: "",
          });
      } catch (error) {
        if (version === revision)
          set({
            ...current,
            phase: "edit",
            quote: null,
            error: reservationError(error),
          });
      }
    },
    async confirm() {
      if (!draft || draft.result || working || (!draft.attempt && !draft.quote))
        return;
      working = true;
      const current = draft,
        currentOwner = owner,
        generation = ownerGeneration,
        userId = sessionModel.getSnapshot().session?.user.id;
      const attempt = current.attempt ?? {
        key: privateRequestKey(),
        context: current.context,
        quote: current.quote,
        body: structuredClone({
          screeningId: current.screeningId,
          seatId: current.items,
          clientEmail: current.email.trim(),
          expectedQuote: current.quote.quoteFingerprint,
        }),
      };
      set({ ...current, attempt, phase: "creating", error: "" });
      try {
        const result = await sessionModel.request("/staff/reservations", {
          method: "POST",
          body: attempt.body,
          idempotencyKey: attempt.key,
        });
        validateReservationResult(result, attempt, userId);
        if (owner === currentOwner && generation === ownerGeneration)
          set({ ...current, attempt, result, phase: "complete", error: "" });
      } catch (error) {
        if (owner === currentOwner && generation === ownerGeneration) {
          if (definitiveRejection(error))
            set({
              ...current,
              attempt: null,
              quote: null,
              phase: "edit",
              error: reservationError(error),
            });
          else
            set({
              ...current,
              attempt,
              phase: "uncertain",
              error:
                "We couldn’t confirm the outcome; places may already be reserved. Keep this tab open and explicitly retry the same request. Do not start another reservation for this customer until it is resolved.",
            });
        }
      } finally {
        if (owner === currentOwner && generation === ownerGeneration)
          working = false;
      }
    },
  };
  models.set(sessionModel, model);
  return model;
}
