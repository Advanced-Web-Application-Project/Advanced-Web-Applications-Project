import { useRef, useState } from "react";
import { Link, useLocation } from "react-router";
import { useSession } from "../session/hooks/useSession.js";
import { useStaffRead } from "../session/hooks/useStaffRead.js";
import { validateDetail } from "./accountContract.js";
import { useAccountMutation } from "./useAccountMutation.js";
import PasswordFields from "./PasswordFields.jsx";

function timestamp(value) {
  return value && Number.isFinite(Date.parse(value))
    ? new Intl.DateTimeFormat("en-GB", {
        timeZone: "Europe/Helsinki",
        dateStyle: "medium",
        timeStyle: "short",
      }).format(new Date(value))
    : "Not recorded";
}

export default function StaffAccountDetail({ id }) {
  const { model } = useSession(),
    location = useLocation();
  const [action, setAction] = useState(null),
    [saved, setSaved] = useState(null),
    [notice, setNotice] = useState(location.state?.accountNotice ?? ""),
    [error, setError] = useState(""),
    [reviewing, setReviewing] = useState(false);
  const passwords = useRef(null),
    mutation = useAccountMutation();
  const path = "/staff/accounts/" + id;
  const read = useStaffRead(
    path,
    validateDetail,
    ".account-detail",
    Boolean(action || mutation.busy || mutation.review || reviewing),
  );
  const latest = read.data?.account;
  const account =
    saved && (!latest || saved.version >= latest.version) ? saved : latest;
  async function review() {
    setReviewing(true);
    setError("");
    try {
      const data = validateDetail(await model.request(path));
      setSaved(data.account);
      setAction(null);
      mutation.clear();
      setNotice(
        "Current account loaded. Review the details before taking another action.",
      );
    } catch {
      setError("Couldn’t review the account. Try again before making changes.");
    } finally {
      setReviewing(false);
    }
  }
  async function submit(event) {
    event.preventDefault();
    const body = { expectedVersion: action.version };
    if (action.type === "password") {
      const values = passwords.current?.();
      if (
        !values ||
        values.password !== values.confirmation ||
        [...values.password].length < 15 ||
        [...values.password].length > 128
      ) {
        setError("Enter matching passwords of 15–128 characters.");
        return;
      }
      body.password = values.password;
    }
    setError("");
    setNotice("");
    await mutation.submit(
      path + "/" + action.type,
      action.type === "password" ? "PUT" : "POST",
      body,
      (response) => {
        setSaved(response.account);
        setAction(null);
        setNotice(
          response.result === "password-reset"
            ? "Password replaced. Previous sessions are no longer valid."
            : response.result === "unchanged"
              ? "The account was already disabled. No changes were made."
              : "Cashier disabled. Previous sessions are no longer valid.",
        );
        read.refresh();
      },
    );
  }
  return (
    <div className="account-detail">
      <Link className="button-link secondary" to="/staff-accounts">
        All staff accounts
      </Link>
      {read.loading && !account && <p role="status">Loading account…</p>}
      {read.error && (
        <div role="alert">
          <p>
            {read.error.status === 404
              ? "Staff account not found."
              : "Couldn’t load the account."}
          </p>
          <button className="secondary" onClick={read.refresh}>
            Try again
          </button>
        </div>
      )}
      {notice && (
        <p role="status" className="notice">
          {notice}
        </p>
      )}
      {account && (
        <>
          <section className="panel account-summary">
            <h2>{account.email}</h2>
            <dl className="price-meta">
              <div>
                <dt>Role</dt>
                <dd>
                  {account.role === "administrator"
                    ? "Administrator"
                    : "Cashier"}
                </dd>
              </div>
              <div>
                <dt>City</dt>
                <dd>{account.cityName ?? "All cities"}</dd>
              </div>
              <div>
                <dt>Access</dt>
                <dd>{account.enabled ? "Enabled" : "Disabled"}</dd>
              </div>
              <div>
                <dt>Created</dt>
                <dd>{timestamp(account.provisionedAt)}</dd>
              </div>
              <div>
                <dt>Password changed</dt>
                <dd>{timestamp(account.credentialsChangedAt)}</dd>
              </div>
              {!account.enabled && (
                <div>
                  <dt>Disabled</dt>
                  <dd>{timestamp(account.disabledAt)}</dd>
                </div>
              )}
            </dl>
            <p className="hint">Times shown in Helsinki time.</p>
          </section>
          {account.role === "administrator" ? (
            <p className="notice">Administrator accounts are read-only here.</p>
          ) : (
            <>
              {!account.enabled && (
                <p className="notice">
                  This cashier cannot sign in. Replacing their password will not
                  enable their account.
                </p>
              )}
              {!action && !mutation.review && (
                <div className="form-actions">
                  <button
                    onClick={() => {
                      setError("");
                      setAction({ type: "password", version: account.version });
                    }}
                  >
                    Replace password
                  </button>
                  {account.enabled && (
                    <button
                      className="secondary"
                      onClick={() => {
                        setError("");
                        setAction({
                          type: "disable",
                          version: account.version,
                        });
                      }}
                    >
                      Disable cashier
                    </button>
                  )}
                </div>
              )}
              {action && (
                <form
                  className="panel price-form account-form"
                  onSubmit={submit}
                >
                  <h2>
                    {action.type === "password"
                      ? "Replace password"
                      : "Disable cashier?"}
                  </h2>
                  <p>
                    {action.type === "password"
                      ? "This immediately ends their existing sessions. Share the replacement securely."
                      : "This immediately prevents sign-in and ends existing sessions. Booking history is retained."}
                  </p>
                  {action.type === "password" && (
                    <fieldset disabled={mutation.busy || mutation.review}>
                      <legend>Replacement password</legend>
                      <PasswordFields prefix="reset" readyRef={passwords} />
                    </fieldset>
                  )}
                  <div className="form-actions">
                    <button
                      type="submit"
                      disabled={mutation.busy || mutation.review}
                    >
                      {mutation.busy
                        ? "Saving…"
                        : action.type === "password"
                          ? "Save new password"
                          : "Confirm disable"}
                    </button>
                    <button
                      type="button"
                      className="secondary"
                      disabled={mutation.busy || mutation.review}
                      onClick={() => {
                        setAction(null);
                        setError("");
                      }}
                    >
                      Cancel
                    </button>
                  </div>
                </form>
              )}
            </>
          )}
        </>
      )}
      {(error || mutation.error) && (
        <p className="notice" role="alert">
          {error || mutation.error}
        </p>
      )}
      {(mutation.review || error.includes("review the account")) && (
        <button
          className="secondary"
          disabled={reviewing || mutation.busy}
          onClick={review}
        >
          {reviewing ? "Reviewing…" : "Review current account"}
        </button>
      )}
    </div>
  );
}
