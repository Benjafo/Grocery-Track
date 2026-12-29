import type { ReactNode } from "react";
import { Navigate, useLocation } from "react-router";
import { useMe } from "../auth/useMe";
import { errorMessage } from "../api/client";

/** Shows its children only to a signed-in user; otherwise sends them to sign in and back. */
export function RequireAuth({ children }: { children: ReactNode }) {
  const me = useMe();
  const location = useLocation();

  if (me.isPending) {
    return (
      <main className="page">
        <p className="muted">Loading…</p>
      </main>
    );
  }
  if (me.isError) {
    return (
      <main className="page">
        <p className="status status-unreachable" role="alert">
          {errorMessage(me.error)}
        </p>
      </main>
    );
  }
  if (me.data === null) {
    const next = encodeURIComponent(location.pathname + location.search);
    return <Navigate to={`/login?next=${next}`} replace />;
  }
  return children;
}
