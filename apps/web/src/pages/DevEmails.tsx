import { useQuery } from "@tanstack/react-query";
import { Link } from "react-router";
import { z } from "zod";
import { api, errorMessage } from "../api/client";

const devEmailsSchema = z.object({
  emails: z.array(
    z.object({ to: z.string(), subject: z.string(), text: z.string(), sentAt: z.string() }),
  ),
});

const URL_PATTERN = /(https?:\/\/\S+)/g;

/** Links in the email body, made clickable. Same-site links stay inside the app. */
function EmailBody({ text }: { text: string }) {
  const parts = text.split(URL_PATTERN);
  return (
    <p className="email-body">
      {parts.map((part, index) => {
        if (index % 2 === 0) return part;
        let href = part;
        try {
          const url = new URL(part);
          if (url.origin === window.location.origin) href = url.pathname + url.search;
        } catch {
          return part;
        }
        return href.startsWith("/") ? (
          <Link key={index} to={href}>
            {part}
          </Link>
        ) : (
          <a key={index} href={href}>
            {part}
          </a>
        );
      })}
    </p>
  );
}

/**
 * Development only: the emails the API would have sent. In development nothing is
 * really emailed, so this is where verification and reset links are found.
 */
export function DevEmails() {
  const emails = useQuery({
    queryKey: ["dev", "emails"],
    queryFn: () => api.get("/api/dev/emails", devEmailsSchema),
    refetchInterval: 3000,
  });

  return (
    <main className="page">
      <p className="brand">
        <Link to="/">Grocery Track</Link>
      </p>
      <h1>Emails (development)</h1>
      <p className="muted">
        Nothing is really sent in development. Messages appear here, newest first, and are forgotten
        when the API restarts.
      </p>
      {emails.isError && (
        <p className="status status-unreachable" role="alert">
          {errorMessage(emails.error)}
        </p>
      )}
      {emails.data?.emails.length === 0 && <p className="muted">No emails yet.</p>}
      {emails.data?.emails.map((email, index) => (
        <article className="email" key={`${email.sentAt}-${index}`}>
          <p className="scan-meta">
            To {email.to} · {new Date(email.sentAt).toLocaleTimeString()}
          </p>
          <h2>{email.subject}</h2>
          <EmailBody text={email.text} />
        </article>
      ))}
    </main>
  );
}
