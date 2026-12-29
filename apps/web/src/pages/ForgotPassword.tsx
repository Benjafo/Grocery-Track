import { forgotPasswordRequestSchema } from "@grocery-track/shared";
import { useMutation } from "@tanstack/react-query";
import { useState, type FormEvent } from "react";
import { Link } from "react-router";
import { api, errorMessage } from "../api/client";
import { AuthPage, Notice } from "../components/AuthPage";
import { Field, fieldErrors } from "../components/Field";

export function ForgotPassword() {
  const [email, setEmail] = useState("");
  const [errors, setErrors] = useState<Record<string, string>>({});

  const forgot = useMutation({
    mutationFn: (body: { email: string }) => api.send("/api/auth/forgot-password", body),
  });

  function submit(event: FormEvent) {
    event.preventDefault();
    const parsed = forgotPasswordRequestSchema.safeParse({ email });
    if (!parsed.success) {
      setErrors(fieldErrors(parsed.error));
      return;
    }
    setErrors({});
    forgot.mutate(parsed.data);
  }

  if (forgot.isSuccess) {
    return (
      <AuthPage title="Check your email">
        <Notice kind="success">
          If <strong>{email.trim().toLowerCase()}</strong> has an account, we sent it a link to
          choose a new password.
        </Notice>
        <p>The link works once and expires in an hour.</p>
        <p className="form-links">
          <Link to="/login">Back to sign in</Link>
        </p>
      </AuthPage>
    );
  }

  return (
    <AuthPage title="Reset your password">
      <p className="muted">Enter your email and we will send you a link to choose a new one.</p>
      <form onSubmit={submit} noValidate>
        {forgot.isError && <Notice kind="error">{errorMessage(forgot.error)}</Notice>}
        <Field
          label="Email"
          type="email"
          name="email"
          autoComplete="email"
          inputMode="email"
          value={email}
          onChange={(event) => setEmail(event.target.value)}
          error={errors.email}
        />
        <button className="button button-wide" type="submit" disabled={forgot.isPending}>
          {forgot.isPending ? "Sending…" : "Send reset link"}
        </button>
      </form>
      <p className="form-links">
        <Link to="/login">Back to sign in</Link>
      </p>
    </AuthPage>
  );
}
