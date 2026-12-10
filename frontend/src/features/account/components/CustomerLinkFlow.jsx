import {
  isValidCustomerPassword,
  CUSTOMER_PASSWORD_MESSAGE,
} from "../services/customerPassword.js";
import { useEffect, useRef, useState } from "react";
import { useCustomerSession } from "../hooks/useCustomerSession.js";

const DIFFERENT_PASSWORD_MESSAGE =
  "Choose a password different from your current password.";

function takeLink() {
  const hash = window.location.hash;
  const match = /^#(verify-email|reset-password)=([A-Za-z0-9_-]{43})$/.exec(
    hash,
  );
  if (!/^#(?:verify-email|reset-password)(?:=|$)/.test(hash)) return null;
  // Bearer proofs stay in memory, never history, request URLs or browser storage.
  window.history.replaceState(
    null,
    "",
    window.location.pathname + window.location.search,
  );
  return match
    ? { purpose: match[1], token: match[2] }
    : {
        invalid: true,
        purpose: hash.startsWith("#reset-password")
          ? "reset-password"
          : "verify-email",
      };
}

export default function CustomerLinkFlow({
  onClose,
  emptyMessage,
  expectedPurpose,
  onLinkChange,
}) {
  const { model } = useCustomerSession();
  const [link, setLink] = useState(null);
  const [password, setPassword] = useState("");
  const [confirmation, setConfirmation] = useState("");
  const [error, setError] = useState("");
  const [done, setDone] = useState(false);
  const [busy, setBusy] = useState(false);
  const submitting = useRef(false);
  const revision = useRef(0);
  const request = useRef(null);
  const passwordField = useRef(null);
  useEffect(() => {
    const generation = revision;
    const pendingRequest = request;
    const read = () => {
      let next = takeLink();
      if (next && expectedPurpose && next.purpose !== expectedPurpose)
        next = { invalid: true, purpose: expectedPurpose };
      if (next) {
        revision.current++;
        request.current?.abort();
        submitting.current = false;
        setBusy(false);
        setLink(next);
        onLinkChange?.(true);
        setPassword("");
        setConfirmation("");
        setError("");
        setDone(false);
      }
    };
    read();
    window.addEventListener("hashchange", read);
    return () => {
      generation.current++;
      pendingRequest.current?.abort();
      window.removeEventListener("hashchange", read);
    };
  }, [expectedPurpose, onLinkChange]);
  useEffect(() => {
    if (!busy && error === DIFFERENT_PASSWORD_MESSAGE)
      passwordField.current?.focus();
  }, [busy, error]);
  if (!link) return emptyMessage ? <p role="status">{emptyMessage}</p> : null;
  const reset = link.purpose === "reset-password";
  async function submit(event) {
    event.preventDefault();
    if (submitting.current || link.invalid || !link.token) return;
    if (reset && !isValidCustomerPassword(password)) {
      setError(CUSTOMER_PASSWORD_MESSAGE);
      return;
    }
    if (reset && password !== confirmation) {
      setError("Passwords do not match.");
      return;
    }
    const controller = new AbortController();
    request.current = controller;
    submitting.current = true;
    setBusy(true);
    setError("");
    const current = revision.current,
      entered = password;
    setPassword("");
    setConfirmation("");
    try {
      const result = reset
        ? await model.resetPassword(link.token, entered, controller.signal)
        : await model.verifyEmail(link.token, controller.signal);
      if ((reset ? result?.passwordReset : result?.verified) !== true)
        throw new Error("Unexpected response");
      if (current === revision.current) {
        setDone(true);
        setLink({ purpose: link.purpose });
      }
      if (reset) await model.check();
    } catch (failure) {
      if (current === revision.current) {
        setError(
          failure.code === "PASSWORD_UNCHANGED"
            ? DIFFERENT_PASSWORD_MESSAGE
            : failure.code === "INVALID_PASSWORD"
              ? CUSTOMER_PASSWORD_MESSAGE
              : failure.status === 400
                ? "This link is invalid, expired or already used. Request a new email from Sign in."
                : failure.status === 429
                  ? "Too many attempts. Please wait before trying again."
                  : "We couldn’t confirm this action. Check whether you can sign in, or request a new email.",
        );
      }
    } finally {
      if (current === revision.current) {
        submitting.current = false;
        setBusy(false);
        request.current = null;
      }
    }
  }
  return (
    <section
      className="account-link-panel"
      aria-labelledby="account-link-title"
    >
      <h2 id="account-link-title">
        {reset ? "Reset your password" : "Activate your RIO account"}
      </h2>
      {done ? (
        <p role="status">
          {reset
            ? "Password changed. Sign in with your new password."
            : "Your email is verified. You can now sign in."}
        </p>
      ) : link.invalid ? (
        <p role="alert">
          This link is invalid. Request a new email from Sign in.
        </p>
      ) : (
        <form onSubmit={submit} noValidate aria-busy={busy}>
          <p>
            {reset
              ? "Choose a new password. This will sign out your other sessions."
              : "Confirm activation to start using your account."}
          </p>
          {reset && (
            <>
              <label htmlFor="reset-password">
                New password (8 to 128 characters)
              </label>
              <p id="reset-password-help">
                Include an uppercase letter, a number and a symbol.
              </p>
              <input
                id="reset-password"
                ref={passwordField}
                aria-describedby="reset-password-help"
                type="password"
                autoComplete="new-password"
                maxLength={256}
                required
                disabled={busy}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
              />
              <label htmlFor="reset-confirmation">Confirm new password</label>
              <input
                id="reset-confirmation"
                type="password"
                autoComplete="new-password"
                maxLength={256}
                required
                disabled={busy}
                value={confirmation}
                onChange={(e) => setConfirmation(e.target.value)}
              />
            </>
          )}
          {error && (
            <p role="alert" className="account-error">
              {error}
            </p>
          )}
          <button className="account-submit" disabled={busy} type="submit">
            {busy
              ? "Confirming…"
              : reset
                ? "Save new password"
                : "Activate account"}
          </button>
        </form>
      )}
      <button
        className="account-switch"
        disabled={busy}
        type="button"
        onClick={() => {
          revision.current++;
          request.current?.abort();
          submitting.current = false;
          setBusy(false);
          setLink(null);
          onLinkChange?.(false);
          onClose?.();
        }}
      >
        Close
      </button>
    </section>
  );
}
