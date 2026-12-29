import { PASSWORD_MIN_LENGTH, resetPasswordRequestSchema } from "@grocery-track/shared";
import { useMutation } from "@tanstack/react-query";
import { useState, type FormEvent } from "react";
import { Link, useSearchParams } from "react-router";
import { api, ApiError, errorMessage } from "../api/client";
import { useSetMe } from "../auth/useMe";
import { AuthPage, Notice } from "../components/AuthPage";
import { Field, fieldErrors } from "../components/Field";

export function ResetPassword() {
  const [params] = useSearchParams();
  const token = params.get("token") ?? "";
  const setMe = useSetMe();

  const [password, setPassword] = useState("");
  const [errors, setErrors] = useState<Record<string, string>>({});

  const reset = useMutation({
    mutationFn: (body: { token: string; password: string }) =>
      api.send("/api/auth/reset-password", body),
    // A reset signs out every session, including any in this browser.
    onSuccess: () => setMe(null),
    onError: (error) => {
      if (error instanceof ApiError) setErrors(error.fields);
    },
  });

  function submit(event: FormEvent) {
    event.preventDefault();
    const parsed = resetPasswordRequestSchema.safeParse({ token, password });
    if (!parsed.success) {
      setErrors(fieldErrors(parsed.error));
      return;
    }
    setErrors({});
    reset.mutate(parsed.data);
  }

  if (reset.isSuccess) {
    return (
      <AuthPage title="Password changed">
        <Notice kind="success">Your password has been changed.</Notice>
        <p>You have been signed out everywhere. Sign in with your new password.</p>
        <Link className="button button-wide" to="/login">
          Sign in
        </Link>
      </AuthPage>
    );
  }

  // A missing or malformed token in the link, or one the server rejected.
  const linkProblem =
    errors.token ?? (reset.isError && !errors.password ? errorMessage(reset.error) : null);

  return (
    <AuthPage title="Choose a new password">
      <form onSubmit={submit} noValidate>
        {linkProblem && (
          <Notice kind="error">
            {errors.token ? "This link is invalid or has expired." : linkProblem}{" "}
            <Link to="/forgot-password">Request a new link</Link>
          </Notice>
        )}
        <Field
          label="New password"
          type="password"
          name="password"
          autoComplete="new-password"
          hint={`At least ${PASSWORD_MIN_LENGTH} characters.`}
          value={password}
          onChange={(event) => setPassword(event.target.value)}
          error={errors.password}
        />
        <button className="button button-wide" type="submit" disabled={reset.isPending}>
          {reset.isPending ? "Saving…" : "Change password"}
        </button>
      </form>
    </AuthPage>
  );
}
