import { useState } from "react";
import { Link, useSearchParams } from "react-router";
import { useStaffRead } from "../session/hooks/useStaffRead.js";
import { validateList } from "./accountContract.js";

function AccountSearch({ q, setParams }) {
  const [search, setSearch] = useState(q);
  return (
    <form
      className="panel account-search filter-form"
      onSubmit={(event) => {
        event.preventDefault();
        setParams(search.trim() ? { q: search.trim() } : {});
      }}
    >
      <label htmlFor="account-search">Search by email</label>
      <input
        id="account-search"
        type="search"
        value={search}
        maxLength={200}
        onChange={(event) => setSearch(event.target.value)}
      />
      <div className="form-actions">
        <button type="submit">Search accounts</button>
        {q && (
          <Link
            className="button-link secondary"
            to="/staff-accounts"
            onClick={() => setSearch("")}
          >
            Clear search
          </Link>
        )}
      </div>
    </form>
  );
}

export default function StaffAccountsList() {
  const [params, setParams] = useSearchParams();
  const q = params.get("q") ?? "",
    after = params.get("after");
  const query = new URLSearchParams({ q });
  if (after) query.set("after", after);
  const read = useStaffRead(
    "/staff/accounts?" + query,
    validateList,
    ".account-search",
  );
  return (
    <>
      <div className="list-toolbar">
        <p className="intro">Create cashiers and manage their access to RIO.</p>
        <Link className="button-link" to="/staff-accounts/new">
          New cashier
        </Link>
      </div>
      <AccountSearch key={q} q={q} setParams={setParams} />
      {read.loading && <p role="status">Loading staff accounts…</p>}
      {read.error && (
        <div role="alert" className="notice">
          <p>Couldn’t load staff accounts.</p>
          <button className="secondary" onClick={read.refresh}>
            Try again
          </button>
        </div>
      )}
      {read.data && (
        <>
          {!read.data.accounts.length && (
            <p role="status">No staff accounts match this search.</p>
          )}
          <ul className="account-list">
            {read.data.accounts.map((account) => (
              <li className="panel" key={account.id}>
                <h2>
                  <Link to={"/staff-accounts/" + account.id}>
                    {account.email}
                  </Link>
                </h2>
                <p>
                  {account.role === "administrator"
                    ? "Administrator · All cities · Read-only"
                    : "Cashier · " + account.cityName}
                </p>
                <span className="access-tag">
                  {account.enabled ? "Enabled" : "Disabled"}
                </span>
              </li>
            ))}
          </ul>
          <div className="form-actions">
            {after && (
              <Link
                className="button-link secondary"
                to={"/staff-accounts?" + new URLSearchParams({ q })}
              >
                Back to first results
              </Link>
            )}
            {read.data.nextAfter && (
              <Link
                className="button-link secondary"
                to={
                  "/staff-accounts?" +
                  new URLSearchParams({ q, after: read.data.nextAfter })
                }
              >
                Next accounts
              </Link>
            )}
          </div>
        </>
      )}
    </>
  );
}
