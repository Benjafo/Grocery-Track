import { PASSWORD_MIN_LENGTH, signupRequestSchema } from "@grocery-track/shared";
import { useMutation } from "@tanstack/react-query";
import { useState, type FormEvent } from "react";
import { Link, Navigate, useSearchParams } from "react-router";
import { api, ApiError, errorMessage } from "../api/client";
import { safeNextPath, useMe } from "../auth/useMe";
import { AuthPage, Notice } from "../components/AuthPage";
import { Field, fieldErrors } from "../components/Field";

export function Signup() {
  const [params] = useSearchParams();
  const next = safeNextPath(params.get("next"));
  const nextQuery = next === "/" ? "" : `?next=${encodeURIComponent(next)}`;
  const me = useMe();

  const [displayName, setDisplayName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [errors, setErrors] = useState<Record<string, string>>({});

  const signup = useMutation({
    mutationFn: (body: { email: string; password: string; displayName: string }) =>
      api.send("/api/auth/signup", body),
    onError: (error) => {
      if (error instanceof ApiError) setErrors(error.fields);
    },
  });

  if (me.data) return <Navigate to={next} replace />;

  function submit(event: FormEvent) {
    event.preventDefault();
    const parsed = signupRequestSchema.safeParse({ email, password, displayName });
    if (!parsed.success) {
      setErrors(fieldErrors(parsed.error));
      return;
    }
    setErrors({});
    signup.mutate(parsed.data);
  }

  if (signup.isSuccess) {
    // The same message whether or not the address was new: the server never says which.
    return (
      <AuthPage title="Check your email">
        <Notice kind="success">
          We sent a message to <strong>{email.trim().toLowerCase()}</strong>.
        </Notice>
        <p>
          If this address is new to Grocery Track, your account is ready and the message has a link
          to confirm your email. You can sign in now.
        </p>
        <p>If you already had an account, the message explains how to get back in.</p>
        <Link className="button button-wide" to={`/login${nextQuery}`}>
          Sign in
        </Link>
      </AuthPage>
    );
  }

  return (
    <AuthPage title="Create your account">
      <form onSubmit={submit} noValidate>
        {signup.isError && Object.keys(errors).length === 0 && (
          <Notice kind="error">{errorMessage(signup.error)}</Notice>
        )}
        <Field
          label="Your name"
          name="displayName"
          autoComplete="name"
          value={displayName}
          onChange={(event) => setDisplayName(event.target.value)}
          error={errors.displayName}
        />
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
        <Field
          label="Password"
          type="password"
          name="password"
          autoComplete="new-password"
          hint={`At least ${PASSWORD_MIN_LENGTH} characters.`}
          value={password}
          onChange={(event) => setPassword(event.target.value)}
          error={errors.password}
        />
        <button className="button button-wide" type="submit" disabled={signup.isPending}>
          {signup.isPending ? "Creating account…" : "Create account"}
        </button>
      </form>
      <p className="form-links">
        <Link to={`/login${nextQuery}`}>Already have an account? Sign in</Link>
      </p>
    </AuthPage>
  );
}
