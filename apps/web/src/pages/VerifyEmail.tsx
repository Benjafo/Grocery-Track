import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect } from "react";
import { Link, useSearchParams } from "react-router";
import { api, errorMessage } from "../api/client";
import { ME_KEY } from "../auth/useMe";
import { AuthPage, Notice } from "../components/AuthPage";

/** Landing page for the link in the verification email. Confirms as soon as it opens. */
export function VerifyEmail() {
  const [params] = useSearchParams();
  const token = params.get("token") ?? "";
  const queryClient = useQueryClient();

  // A query rather than a mutation, so the request is made once per token even
  // when React mounts the page twice in development.
  const verification = useQuery({
    queryKey: ["verify-email", token],
    queryFn: async () => {
      await api.send("/api/auth/verify-email", { token });
      return true;
    },
    enabled: token !== "",
    retry: false,
    staleTime: Infinity,
  });

  useEffect(() => {
    if (verification.isSuccess) void queryClient.invalidateQueries({ queryKey: ME_KEY });
  }, [verification.isSuccess, queryClient]);

  if (token === "" || verification.isError) {
    return (
      <AuthPage title="Link not valid">
        <Notice kind="error">
          {token === "" ? "This link is invalid or has expired." : errorMessage(verification.error)}
        </Notice>
        <p>Sign in and use “Resend” on the home page to get a new confirmation link.</p>
        <Link className="button button-wide" to="/">
          Go to Grocery Track
        </Link>
      </AuthPage>
    );
  }

  if (verification.isPending) {
    return (
      <AuthPage title="Confirming your email">
        <p className="muted">One moment…</p>
      </AuthPage>
    );
  }

  return (
    <AuthPage title="Email confirmed">
      <Notice kind="success">Thanks, your email address is confirmed.</Notice>
      <Link className="button button-wide" to="/">
        Continue
      </Link>
    </AuthPage>
  );
}
