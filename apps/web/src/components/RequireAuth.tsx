import type { ReactNode } from "react";
import { Navigate, useLocation } from "react-router";
import { useMe, useSignedIn } from "../auth/useMe";
import { errorMessage } from "../api/client";

/**
 * Shows its children only to a signed-in user; otherwise sends them to sign in
 * and back. Until the server has answered, and when it cannot be reached,
 * whoever was signed in on this phone before is let through to what the phone
 * has kept: the server still checks the session on every request.
 */
export function RequireAuth({ children }: { children: ReactNode }) {
  const me = useMe();
  const signedIn = useSignedIn();
  const location = useLocation();

  if (signedIn === undefined) {
    return (
      <main className="page">
        <p className="muted">Loading…</p>
      </main>
    );
  }
  if (signedIn === null) {
    if (me.isError) {
      return (
        <main className="page">
          <p className="status status-unreachable" role="alert">
            {errorMessage(me.error)}
          </p>
        </main>
      );
    }
    const next = encodeURIComponent(location.pathname + location.search);
    return <Navigate to={`/login?next=${next}`} replace />;
  }
  return children;
}
