import { invitePreviewSchema, meResponseSchema } from "@grocery-track/shared";
import { useMutation, useQuery } from "@tanstack/react-query";
import { Link, useNavigate, useParams } from "react-router";
import { api, errorMessage } from "../api/client";
import { useMe, useSetMe } from "../auth/useMe";
import { AuthPage, Notice } from "../components/AuthPage";

/** Landing page for a household invitation link. */
export function AcceptInvite() {
  const { token = "" } = useParams();
  const navigate = useNavigate();
  const me = useMe();
  const setMe = useSetMe();

  const preview = useQuery({
    queryKey: ["invite", token],
    queryFn: () => api.get(`/api/invites/${encodeURIComponent(token)}`, invitePreviewSchema),
    retry: false,
  });

  const accept = useMutation({
    mutationFn: () =>
      api.post(`/api/invites/${encodeURIComponent(token)}/accept`, undefined, meResponseSchema),
    onSuccess: (data) => {
      setMe(data);
      navigate("/", { replace: true });
    },
  });

  if (preview.isPending || me.isPending) {
    return (
      <AuthPage title="Invitation">
        <p className="muted">Loading…</p>
      </AuthPage>
    );
  }

  if (preview.isError) {
    return (
      <AuthPage title="Invitation not valid">
        <Notice kind="error">{errorMessage(preview.error)}</Notice>
        <p>Invitations work once and expire after seven days. Ask for a new link.</p>
        <Link className="button button-wide" to="/">
          Go to Grocery Track
        </Link>
      </AuthPage>
    );
  }

  const { householdName, invitedByName } = preview.data;
  const next = encodeURIComponent(`/invite/${token}`);
  const current = me.data ?? null;

  if (current === null) {
    return (
      <AuthPage title="You are invited">
        <p>
          <strong>{invitedByName}</strong> invited you to share <strong>{householdName}</strong> on
          Grocery Track: one pantry and one shopping list for everyone in it.
        </p>
        <Link className="button button-wide" to={`/signup?next=${next}`}>
          Create an account to join
        </Link>
        <p className="form-links">
          <Link to={`/login?next=${next}`}>I already have an account</Link>
        </p>
      </AuthPage>
    );
  }

  if (current.household.id === preview.data.householdId) {
    return (
      <AuthPage title="You are already in">
        <Notice kind="success">
          You already belong to <strong>{householdName}</strong>.
        </Notice>
        <Link className="button button-wide" to="/">
          Go to Grocery Track
        </Link>
      </AuthPage>
    );
  }

  const leavingAlone = current.household.members.length === 1;

  return (
    <AuthPage title="Join this household?">
      <p>
        <strong>{invitedByName}</strong> invited you to share <strong>{householdName}</strong>.
      </p>
      <Notice kind="warning">
        Joining means leaving <strong>{current.household.name}</strong>.{" "}
        {leavingAlone
          ? "You are its only member, so it and everything saved in it will be deleted."
          : "Its other members keep it and everything saved in it."}
      </Notice>
      {accept.isError && <Notice kind="error">{errorMessage(accept.error)}</Notice>}
      <button
        className="button button-wide"
        onClick={() => accept.mutate()}
        disabled={accept.isPending}
      >
        {accept.isPending ? "Joining…" : `Join ${householdName}`}
      </button>
      <p className="form-links">
        <Link to="/">Not now</Link>
      </p>
    </AuthPage>
  );
}
