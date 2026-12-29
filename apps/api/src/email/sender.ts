export interface Email {
  to: string;
  subject: string;
  /** Plain text body. */
  text: string;
}

/** The one way the API sends email. Swap the implementation, not the callers. */
export type EmailSender = (email: Email) => Promise<void>;

export interface SentEmail extends Email {
  sentAt: string;
}

export interface DevOutbox {
  send: EmailSender;
  /** Most recent first. */
  list(): SentEmail[];
}

/**
 * Development and test sender: nothing leaves the machine. Each email is kept in
 * memory (readable at /api/dev/emails) and passed to `log` so it also shows in the
 * API log. Milestone M8 adds the real provider for production.
 */
export function createDevOutbox(log: (email: Email) => void = () => {}, max = 50): DevOutbox {
  const emails: SentEmail[] = [];
  return {
    async send(email) {
      emails.unshift({ ...email, sentAt: new Date().toISOString() });
      emails.length = Math.min(emails.length, max);
      log(email);
    },
    list: () => [...emails],
  };
}
