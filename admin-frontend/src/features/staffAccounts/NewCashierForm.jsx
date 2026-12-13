import { useRef, useState } from "react";
import { Link, useNavigate } from "react-router";
import { useStaffRead } from "../session/hooks/useStaffRead.js";
import { validateCities } from "./accountContract.js";
import { useAccountMutation } from "./useAccountMutation.js";
import PasswordFields from "./PasswordFields.jsx";

export default function NewCashierForm() {
  const read = useStaffRead("/cities", validateCities, ".account-form", true);
  const [email, setEmail] = useState(""),
    [cityId, setCityId] = useState(""),
    [error, setError] = useState("");
  const passwords = useRef(null),
    navigate = useNavigate(),
    mutation = useAccountMutation();
  async function submit(event) {
    event.preventDefault();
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
    setError("");
    await mutation.submit(
      "/staff/accounts",
      "POST",
      { email, cityId: Number(cityId), password: values.password },
      (response) => {
        navigate("/staff-accounts/" + response.account.id, {
          state: {
            accountNotice:
              response.result === "unchanged"
                ? "This cashier already exists. Their password and access were unchanged."
                : "Cashier created. Share their initial password securely.",
          },
        });
      },
    );
  }
  return (
    <>
      <Link className="button-link secondary" to="/staff-accounts">
        All staff accounts
      </Link>
      {read.loading && <p role="status">Loading cities…</p>}
      {read.error && (
        <div role="alert">
          <p>Couldn’t load cities.</p>
          <button onClick={read.refresh}>Try again</button>
        </div>
      )}
      {read.data && (
        <form className="panel price-form account-form" onSubmit={submit}>
          <p className="intro">
            Cashiers can work with screenings and bookings in their assigned
            city.
          </p>
          <label htmlFor="cashier-email">Email address</label>
          <input
            id="cashier-email"
            type="email"
            autoComplete="off"
            required
            maxLength={254}
            value={email}
            onChange={(event) => setEmail(event.target.value)}
            disabled={mutation.busy || mutation.review}
          />
          <label htmlFor="cashier-city">City</label>
          <select
            id="cashier-city"
            required
            value={cityId}
            onChange={(event) => setCityId(event.target.value)}
            disabled={mutation.busy || mutation.review}
          >
            <option value="">Choose a city</option>
            {read.data.map((city) => (
              <option value={city.id} key={city.id}>
                {city.name}
              </option>
            ))}
          </select>
          <fieldset disabled={mutation.busy || mutation.review}>
            <legend>Initial password</legend>
            <PasswordFields prefix="create" readyRef={passwords} />
          </fieldset>
          {(error || mutation.error) && (
            <p role="alert" className="notice">
              {error || mutation.error}
            </p>
          )}
          {mutation.review && (
            <Link
              className="button-link secondary"
              to={
                "/staff-accounts?" +
                new URLSearchParams({ q: email.trim().slice(0, 200) })
              }
            >
              Review matching accounts
            </Link>
          )}
          <div className="form-actions">
            <button type="submit" disabled={mutation.busy || mutation.review}>
              {mutation.busy ? "Creating cashier…" : "Create cashier"}
            </button>
            <Link className="button-link secondary" to="/staff-accounts">
              Cancel
            </Link>
          </div>
        </form>
      )}
    </>
  );
}
