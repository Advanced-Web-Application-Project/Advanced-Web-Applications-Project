import { useSession } from "../features/session/hooks/useSession.js";
import ShowcaseWorkspace from "../features/showcase/ShowcaseWorkspace.jsx";
export default function ShowcasePage() {
  const { session } = useSession();
  return session.user.role === "administrator" ? (
    <ShowcaseWorkspace />
  ) : (
    <>
      <h1>Access denied</h1>
      <p>Only administrators can choose homepage films.</p>
    </>
  );
}
