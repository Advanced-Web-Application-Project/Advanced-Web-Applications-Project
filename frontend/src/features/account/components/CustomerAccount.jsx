import {
  isValidCustomerPassword,
  CUSTOMER_PASSWORD_MESSAGE,
} from "../services/customerPassword.js";
import { useEffect, useRef, useState } from "react";
import { useCustomerSession } from "../hooks/useCustomerSession.js";

export default function CustomerAccount({
  pageMode,
  onModeChange,
  onSignedIn,
}) {
  const { status, session, model } = useCustomerSession();
  const [open, setOpen] = useState(false);
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [localMode, setLocalMode] = useState("login");
  const formMode = pageMode ?? localMode;
  const setFormMode = (mode) =>
    pageMode ? onModeChange(mode) : setLocalMode(mode);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const submitting = useRef(false);
  const [unknown, setUnknown] = useState(false);
  const trigger = useRef(null);
  const emailField = useRef(null);
  const passwordField = useRef(null);
  const confirmPasswordField = useRef(null);
  const isMounted = useRef(true);

  useEffect(() => {
    isMounted.current = true;
    return () => {
      isMounted.current = false;
    };
  }, []);

  useEffect(() => {
    if ((open || pageMode) && status === "anonymous")
      emailField.current?.focus();
  }, [open, status, pageMode]);

  async function submit(event) {
    event.preventDefault();
    if (submitting.current) return;
    const invalidEmail =
      !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim()) || email.length > 254;
    if (invalidEmail) {
      setError("Enter a valid email address.");
      emailField.current?.focus();
      return;
    }
    const emailOnly = ["reset", "verify"].includes(formMode);
    if (!emailOnly && !password) {
      setError("Enter your password.");
      passwordField.current?.focus();
      return;
    }
    if (formMode === "register" && !isValidCustomerPassword(password)) {
      setError(CUSTOMER_PASSWORD_MESSAGE);
      passwordField.current?.focus();
      return;
    }
    if (formMode === "register" && password !== confirmPassword) {
      setError("Passwords do not match.");
      confirmPasswordField.current?.focus();
      return;
    }
    submitting.current = true;
    setBusy(true);
    setError("");
    setNotice("");
    setUnknown(false);
    const entered = password;
    setPassword("");
    setConfirmPassword("");
    try {
      if (formMode === "register") {
        await model.register(email.trim(), entered);
        if (isMounted.current) {
          setNotice(
            "Check your email to activate your account before signing in.",
          );
          if (!pageMode) setFormMode("login");
        }
      } else if (emailOnly) {
        if (formMode === "reset") await model.requestReset(email.trim());
        else await model.requestVerification(email.trim());
        if (isMounted.current)
          setNotice(
            "If an eligible account matches that email, we’ll send a link. Check your inbox and spam folder.",
          );
      } else {
        await model.signIn(email.trim(), entered);
        if (isMounted.current) {
          setOpen(false);
          setFormMode("login");
          onSignedIn?.();
        }
      }
    } catch (failure) {
      if (!isMounted.current || failure.name === "AbortError") return;
      setError(
        failure.status === 401
          ? "Email or password is incorrect. Activate your account using your email first."
          : failure.status === 400
            ? emailOnly
              ? "Enter a valid email address."
              : "Check the email and password requirements."
            : failure.status === 409
              ? "An account with this email already exists. Sign in instead."
              : failure.status === 429
                ? "Too many attempts. Please wait before trying again."
                : failure.status === 403
                  ? "Account access is not permitted from this address."
                  : failure.status === 503
                    ? "Account email or sign-in is unavailable. Please try again later."
                    : formMode === "register" || emailOnly
                      ? "We couldn’t confirm this email request. Check your inbox before requesting another link."
                      : "We couldn’t confirm sign-in. Check your session before retrying.",
      );
      setUnknown(!failure.status || failure.status >= 500);
    } finally {
      submitting.current = false;
      if (isMounted.current) setBusy(false);
    }
  }

  async function signOut() {
    if (submitting.current) return;
    submitting.current = true;
    setBusy(true);
    setError("");
    setNotice("");
    try {
      await model.signOut();
      if (isMounted.current) {
        setOpen(false);
        setFormMode("login");
      }
    } catch {
      if (isMounted.current) {
        setOpen(true);
        setError(
          "We couldn’t confirm sign-out. Check your session before retrying.",
        );
      }
    } finally {
      submitting.current = false;
      if (isMounted.current) setBusy(false);
    }
  }

  function toggleFormMode() {
    setFormMode(formMode === "login" ? "register" : "login");
    setNotice("");
    setError("");
    setUnknown(false);
    setPassword("");
    setConfirmPassword("");
  }

  return (
    <div className="customer-account">
      {!pageMode &&
        (status === "authenticated" || status === "signingOut" ? (
          <button
            className="account-button"
            type="button"
            onClick={signOut}
            disabled={busy || status === "signingOut"}
          >
            {busy || status === "signingOut" ? "Signing out…" : "Sign out"}
          </button>
        ) : (
          <button
            className="account-button"
            type="button"
            ref={trigger}
            aria-expanded={open}
            aria-controls="customer-account-panel"
            onClick={() => {
              setOpen((value) => !value);
              setPassword("");
              setConfirmPassword("");
            }}
          >
            Sign in
          </button>
        ))}
      {(open || pageMode) && status !== "authenticated" && (
        <section
          className="account-panel"
          id="customer-account-panel"
          aria-labelledby="customer-account-title"
          onKeyDown={(event) => {
            if (event.key === "Escape" && !busy) {
              setOpen(false);
              setPassword("");
              setConfirmPassword("");
              trigger.current?.focus();
            }
          }}
        >
          <h2 id="customer-account-title">Your RIO account</h2>
          {status === "checking" ? (
            <p role="status">Checking your account…</p>
          ) : status === "unavailable" ? (
            <>
              <p role="status">
                Account sign-in isn’t available right now. You can continue as a
                guest.
              </p>
              <button
                type="button"
                className="account-retry"
                onClick={() => model.check()}
              >
                Check again
              </button>
            </>
          ) : status === "error" ? (
            <>
              <p role="alert">
                We couldn’t verify your account. You can continue as a guest.
              </p>
              <button
                type="button"
                className="account-retry"
                onClick={() => model.check()}
              >
                Check again
              </button>
            </>
          ) : (
            <>
              <p>
                {formMode === "register"
                  ? "Create an account with your email address and a password."
                  : formMode === "reset"
                    ? "Request a single-use password-reset link."
                    : formMode === "verify"
                      ? "Request a new account activation email."
                      : "Sign in with your customer account, or continue as a guest."}
              </p>
              {notice && <p role="status">{notice}</p>}
              <form onSubmit={submit} noValidate aria-busy={busy}>
                <label htmlFor="customer-email">Email address</label>
                <input
                  id="customer-email"
                  ref={emailField}
                  type="email"
                  autoComplete={formMode === "register" ? "email" : "username"}
                  maxLength={254}
                  required
                  disabled={busy}
                  value={email}
                  onChange={(event) => setEmail(event.target.value)}
                  aria-invalid={
                    error === "Enter a valid email address." || undefined
                  }
                  aria-describedby={
                    error ? "customer-sign-in-error" : undefined
                  }
                />
                {!["reset", "verify"].includes(formMode) && (
                  <>
                    <label htmlFor="customer-password">
                      {formMode === "register"
                        ? "Password (8 to 128 characters)"
                        : "Password"}
                    </label>
                    {formMode === "register" && (
                      <p id="customer-password-help">
                        Include an uppercase letter, a number and a symbol.
                      </p>
                    )}
                    <input
                      id="customer-password"
                      ref={passwordField}
                      type="password"
                      autoComplete={
                        formMode === "register"
                          ? "new-password"
                          : "current-password"
                      }
                      maxLength={256}
                      required
                      disabled={busy}
                      value={password}
                      onChange={(event) => setPassword(event.target.value)}
                      aria-invalid={
                        [
                          "Enter your password.",
                          CUSTOMER_PASSWORD_MESSAGE,
                        ].includes(error) || undefined
                      }
                      aria-describedby={
                        error
                          ? "customer-sign-in-error"
                          : formMode === "register"
                            ? "customer-password-help"
                            : undefined
                      }
                    />
                  </>
                )}
                {formMode === "register" && (
                  <>
                    <label htmlFor="customer-password-confirm">
                      Confirm password
                    </label>
                    <input
                      id="customer-password-confirm"
                      ref={confirmPasswordField}
                      type="password"
                      autoComplete="new-password"
                      maxLength={256}
                      required
                      disabled={busy}
                      value={confirmPassword}
                      onChange={(event) =>
                        setConfirmPassword(event.target.value)
                      }
                      aria-invalid={
                        error === "Passwords do not match." || undefined
                      }
                      aria-describedby={
                        error ? "customer-sign-in-error" : undefined
                      }
                    />
                  </>
                )}
                {error && (
                  <p
                    className="account-error"
                    id="customer-sign-in-error"
                    role="alert"
                  >
                    {error}
                  </p>
                )}
                <button
                  className="account-submit"
                  type="submit"
                  disabled={busy}
                >
                  {["reset", "verify"].includes(formMode)
                    ? busy
                      ? "Requesting email…"
                      : formMode === "reset"
                        ? "Send reset link"
                        : "Resend activation email"
                    : busy
                      ? formMode === "register"
                        ? "Creating account…"
                        : "Signing in…"
                      : formMode === "register"
                        ? "Create account"
                        : "Sign in"}
                </button>
                {unknown && formMode === "login" && (
                  <button
                    className="account-retry"
                    type="button"
                    onClick={() => model.check()}
                  >
                    Check sign-in status
                  </button>
                )}
                {formMode === "login" && (
                  <>
                    <button
                      className="account-switch"
                      type="button"
                      disabled={busy}
                      onClick={() => {
                        setFormMode("reset");
                        setError("");
                        setNotice("");
                        setPassword("");
                      }}
                    >
                      Forgot password?
                    </button>
                    <button
                      className="account-switch"
                      type="button"
                      disabled={busy}
                      onClick={() => {
                        setFormMode("verify");
                        setError("");
                        setNotice("");
                        setPassword("");
                      }}
                    >
                      Resend activation email
                    </button>
                  </>
                )}
                <button
                  className="account-switch"
                  type="button"
                  onClick={toggleFormMode}
                  disabled={busy}
                >
                  {formMode !== "login"
                    ? "Already have an account? Sign in"
                    : "Create an account"}
                </button>
              </form>
              <p className="account-note">
                {formMode === "register"
                  ? "Activate your account using the email we send you. Guest checkout remains available."
                  : "Guest checkout remains available. Activation links expire after 24 hours; reset links after 15 minutes."}
              </p>
            </>
          )}
        </section>
      )}
      {status === "authenticated" && (
        <span className="account-status" role="status">
          Signed in as {session.user.email}
        </span>
      )}
      {status === "authenticated" && error && (
        <span className="account-error" role="alert">
          {error}
        </span>
      )}
    </div>
  );
}
