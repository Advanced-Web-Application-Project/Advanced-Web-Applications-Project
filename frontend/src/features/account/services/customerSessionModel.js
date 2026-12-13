import { ApiError, apiRequest } from "../../../shared/services/apiClient.js";
import { createCustomerSessionService } from "./customerSessionService.js";

export function createCustomerSessionModel({ request = apiRequest } = {}) {
  let state = { status: "checking", session: null },
    revision = 0,
    pending = null;
  const listeners = new Set();
  const emit = (value) => {
    state = value;
    for (const listener of listeners) listener();
  };
  const cancel = () => {
    revision++;
    pending?.abort();
    pending = null;
  };
  const service = createCustomerSessionService(request);
  return {
    getSnapshot: () => state,
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    stop: cancel,
    async check({ background = false } = {}) {
      const previous = state.session;
      const quiet =
        background &&
        state.status === "authenticated" &&
        Date.parse(previous.expiresAt) > Date.now();
      if (background && pending) return;
      if (!quiet) cancel();
      const currentRevision = revision,
        controller = new AbortController();
      pending = controller;
      if (!quiet) emit({ status: "checking", session: previous });
      try {
        const session = await service.current(controller.signal);
        if (currentRevision === revision) {
          const unchanged =
            previous && JSON.stringify(previous) === JSON.stringify(session);
          emit({
            status: "authenticated",
            session: unchanged ? previous : session,
            validated: (state.validated ?? 0) + 1,
          });
        }
      } catch (error) {
        if (currentRevision !== revision || controller.signal.aborted) return;
        if (error.status === 401) emit({ status: "anonymous", session: null });
        else
          emit({
            status: error.status === 503 ? "unavailable" : "error",
            session: null,
            error,
          });
      } finally {
        if (currentRevision === revision) pending = null;
      }
    },
    async signIn(email, password) {
      cancel();
      const currentRevision = revision,
        controller = new AbortController();
      pending = controller;
      try {
        const session = await service.login(email, password, controller.signal);
        if (currentRevision !== revision)
          throw new DOMException("Cancelled", "AbortError");
        emit({ status: "authenticated", session });
      } finally {
        if (currentRevision === revision) pending = null;
      }
    },
    async register(email, password) {
      cancel();
      const currentRevision = revision,
        controller = new AbortController();
      pending = controller;
      try {
        const result = await service.register(
          email,
          password,
          controller.signal,
        );
        if (currentRevision !== revision)
          throw new DOMException("Cancelled", "AbortError");
        emit({ status: "anonymous", session: null });
        return result;
      } finally {
        if (currentRevision === revision) pending = null;
      }
    },
    requestVerification: (email, signal) =>
      service.requestVerification(email, signal),
    requestReset: (email, signal) => service.requestReset(email, signal),
    verifyEmail: (token, signal) => service.verifyEmail(token, signal),
    resetPassword: (token, password, signal) =>
      service.resetPassword(token, password, signal),
    async signOut() {
      if (state.status !== "authenticated")
        throw new ApiError("Customer sign-in is required.", 401);
      const token = state.session.csrfToken,
        session = state.session;
      cancel();
      const currentRevision = revision,
        controller = new AbortController();
      pending = controller;
      emit({ status: "signingOut", session });
      try {
        await service.logout(token, controller.signal);
        if (currentRevision === revision)
          emit({ status: "anonymous", session: null });
      } catch (error) {
        if (currentRevision === revision && !controller.signal.aborted) {
          if (error.status === 401)
            emit({ status: "anonymous", session: null });
          else {
            emit({ status: "error", session: null, error });
            throw error;
          }
        }
      } finally {
        if (currentRevision === revision) pending = null;
      }
    },
  };
}
