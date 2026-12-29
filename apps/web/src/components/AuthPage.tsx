import type { ReactNode } from "react";
import { Link } from "react-router";

/** Shared frame for the signed-out screens: sign in, sign up, reset and so on. */
export function AuthPage({ title, children }: { title: string; children: ReactNode }) {
  return (
    <main className="page page-narrow">
      <p className="brand">
        <Link to="/">Grocery Track</Link>
      </p>
      <h1>{title}</h1>
      {children}
    </main>
  );
}

const NOTICE_CLASS = {
  error: "status-unreachable",
  warning: "status-degraded",
  success: "status-ok",
} as const;

/** A form-level error, a caution before a consequential action, or a confirmation. */
export function Notice({
  kind,
  children,
}: {
  kind: keyof typeof NOTICE_CLASS;
  children: ReactNode;
}) {
  return (
    <p className={`status ${NOTICE_CLASS[kind]}`} role={kind === "error" ? "alert" : "status"}>
      {children}
    </p>
  );
}
