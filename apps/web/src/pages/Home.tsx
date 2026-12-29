import {
  inviteCreatedSchema,
  inviteListSchema,
  type InviteCreated,
  type MeResponse,
} from "@grocery-track/shared";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { Link, useNavigate } from "react-router";
import { api, errorMessage } from "../api/client";
import { useMe, useSetMe } from "../auth/useMe";
import { Notice } from "../components/AuthPage";

const INVITES_KEY = ["household", "invites"] as const;

/** The signed-in landing page. Rendered inside RequireAuth, so `me` is always loaded. */
export function Home() {
  const me = useMe().data;
  if (!me) return null;

  return (
    <main className="page">
      <header className="topbar">
        <p className="brand">Grocery Track</p>
        <SignOutButton />
      </header>

      <h1>Hello, {me.user.displayName}</h1>
      {!me.user.emailVerified && <VerifyBanner email={me.user.email} />}

      <HouseholdSection me={me} />

      <h2>Coming next</h2>
      <p className="muted">
        Your pantry, recipes and shopping list arrive in the next milestones. For now you can try
        the barcode scanner.
      </p>
      <Link className="button button-secondary" to="/scan-test">
        Open the scanner test
      </Link>
      {import.meta.env.DEV && (
        <p className="small">
          <Link to="/dev/emails">Development: view emails the app has sent</Link>
        </p>
      )}
    </main>
  );
}

function SignOutButton() {
  const setMe = useSetMe();
  const queryClient = useQueryClient();
  const navigate = useNavigate();

  const signOut = useMutation({
    mutationFn: () => api.send("/api/auth/logout"),
    onSuccess: () => {
      // Drop everything cached for this user before showing the sign-in page.
      queryClient.clear();
      setMe(null);
      navigate("/login", { replace: true });
    },
  });

  return (
    <button
      className="button button-secondary button-small"
      onClick={() => signOut.mutate()}
      disabled={signOut.isPending}
    >
      Sign out
    </button>
  );
}

function VerifyBanner({ email }: { email: string }) {
  const resend = useMutation({
    mutationFn: () => api.send("/api/auth/resend-verification"),
  });

  return (
    <div className="status status-degraded" role="status">
      <p>
        <strong>Confirm your email.</strong> We sent a link to {email}. Some features stay off until
        you open it.
      </p>
      {resend.isSuccess ? (
        <p>Sent. Check your inbox.</p>
      ) : (
        <button
          className="button button-secondary button-small"
          onClick={() => resend.mutate()}
          disabled={resend.isPending}
        >
          {resend.isPending ? "Sending…" : "Resend the link"}
        </button>
      )}
      {resend.isError && <p className="field-error">{errorMessage(resend.error)}</p>}
    </div>
  );
}

function HouseholdSection({ me }: { me: MeResponse }) {
  const queryClient = useQueryClient();
  const [created, setCreated] = useState<InviteCreated | null>(null);
  const [copied, setCopied] = useState(false);

  const invites = useQuery({
    queryKey: INVITES_KEY,
    queryFn: () => api.get("/api/household/invites", inviteListSchema),
  });

  const create = useMutation({
    mutationFn: () => api.post("/api/household/invites", undefined, inviteCreatedSchema),
    onSuccess: (invite) => {
      setCreated(invite);
      setCopied(false);
      void queryClient.invalidateQueries({ queryKey: INVITES_KEY });
    },
  });

  const revoke = useMutation({
    mutationFn: (id: string) => api.delete(`/api/household/invites/${id}`),
    onSuccess: (_data, id) => {
      if (created?.id === id) setCreated(null);
      void queryClient.invalidateQueries({ queryKey: INVITES_KEY });
    },
  });

  async function copy(url: string) {
    try {
      await navigator.clipboard.writeText(url);
      setCopied(true);
    } catch {
      // Clipboard access can be refused; the link is on screen to copy by hand.
      setCopied(false);
    }
  }

  const pending = invites.data?.invites ?? [];

  return (
    <section>
      <h2>{me.household.name}</h2>
      <ul className="scans">
        {me.household.members.map((member) => (
          <li key={member.id}>
            <span>
              {member.displayName}
              {member.id === me.user.id && <span className="muted"> (you)</span>}
            </span>
            <span className="scan-meta">{member.email}</span>
          </li>
        ))}
      </ul>

      <p className="muted">
        Everyone in a household shares one pantry and one shopping list. Invite someone with a link;
        it works once and lasts seven days.
      </p>
      <button className="button" onClick={() => create.mutate()} disabled={create.isPending}>
        {create.isPending ? "Creating…" : "Create an invitation link"}
      </button>
      {create.isError && <Notice kind="error">{errorMessage(create.error)}</Notice>}

      {created && (
        <div className="status status-ok" role="status">
          <p>
            <strong>Send this link to the person you are inviting.</strong> It is shown only once.
          </p>
          <p className="invite-link">{created.url}</p>
          <button
            className="button button-secondary button-small"
            onClick={() => void copy(created.url)}
          >
            {copied ? "Copied" : "Copy link"}
          </button>
        </div>
      )}

      {pending.length > 0 && (
        <>
          <h2>Invitations not used yet</h2>
          <ul className="scans">
            {pending.map((invite) => (
              <li key={invite.id}>
                <span>
                  From {invite.createdByName}
                  <span className="scan-meta">
                    {" "}
                    · expires {new Date(invite.expiresAt).toLocaleDateString()}
                  </span>
                </span>
                <button
                  className="button button-secondary button-small"
                  onClick={() => revoke.mutate(invite.id)}
                  disabled={revoke.isPending}
                >
                  Cancel
                </button>
              </li>
            ))}
          </ul>
          {revoke.isError && <Notice kind="error">{errorMessage(revoke.error)}</Notice>}
        </>
      )}
    </section>
  );
}
