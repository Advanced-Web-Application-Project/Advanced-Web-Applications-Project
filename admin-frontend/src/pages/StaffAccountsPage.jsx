import { Link, useParams } from "react-router";
import { useSession } from "../features/session/hooks/useSession.js";
import StaffAccountsList from "../features/staffAccounts/StaffAccountsList.jsx";
import NewCashierForm from "../features/staffAccounts/NewCashierForm.jsx";
import StaffAccountDetail from "../features/staffAccounts/StaffAccountDetail.jsx";

export default function StaffAccountsPage({ create = false }) {
  const { session } = useSession(),
    { accountId } = useParams();
  if (session?.user?.role !== "administrator")
    return (
      <>
        <h1>Access denied</h1>
        <p>Only administrators can manage staff accounts.</p>
        <Link className="button-link" to="/screenings">
          Back to Screenings
        </Link>
      </>
    );
  return (
    <>
      <p className="eyebrow">Administration</p>
      <h1>
        {create
          ? "New cashier"
          : accountId
            ? "Staff account"
            : "Staff accounts"}
      </h1>
      {create ? (
        <NewCashierForm />
      ) : accountId ? (
        <StaffAccountDetail key={accountId} id={accountId} />
      ) : (
        <StaffAccountsList />
      )}
    </>
  );
}
