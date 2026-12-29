import { loginRequestSchema, meResponseSchema } from "@grocery-track/shared";
import { useMutation } from "@tanstack/react-query";
import { useState, type FormEvent } from "react";
import { Link, Navigate, useNavigate, useSearchParams } from "react-router";
import { api, errorMessage } from "../api/client";
import { safeNextPath, useMe, useSetMe } from "../auth/useMe";
import { AuthPage, Notice } from "../components/AuthPage";
import { Field, fieldErrors } from "../components/Field";

export function Login() {
  const [params] = useSearchParams();
  const next = safeNextPath(params.get("next"));
  const nextQuery = next === "/" ? "" : `?next=${encodeURIComponent(next)}`;
  const navigate = useNavigate();
  const me = useMe();
  const setMe = useSetMe();

  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [errors, setErrors] = useState<Record<string, string>>({});

  const login = useMutation({
    mutationFn: (body: { email: string; password: string }) =>
      api.post("/api/auth/login", body, meResponseSchema),
    onSuccess: (data) => {
      setMe(data);
      navigate(next, { replace: true });
    },
  });

  if (me.data) return <Navigate to={next} replace />;

  function submit(event: FormEvent) {
    event.preventDefault();
    const parsed = loginRequestSchema.safeParse({ email, password });
    if (!parsed.success) {
      setErrors(fieldErrors(parsed.error));
      return;
    }
    setErrors({});
    login.mutate(parsed.data);
  }

  return (
    <AuthPage title="Sign in">
      <form onSubmit={submit} noValidate>
        {login.isError && <Notice kind="error">{errorMessage(login.error)}</Notice>}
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
          autoComplete="current-password"
          value={password}
          onChange={(event) => setPassword(event.target.value)}
          error={errors.password}
        />
        <button className="button button-wide" type="submit" disabled={login.isPending}>
          {login.isPending ? "Signing in…" : "Sign in"}
        </button>
      </form>
      <p className="form-links">
        <Link to="/forgot-password">Forgot your password?</Link>
        <Link to={`/signup${nextQuery}`}>Create an account</Link>
      </p>
    </AuthPage>
  );
}
