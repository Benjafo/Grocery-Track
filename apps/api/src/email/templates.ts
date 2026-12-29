import type { Email } from "./sender";

const SIGN_OFF = "\n\nGrocery Track";

export function verifyEmailMessage(to: string, name: string, link: string): Email {
  return {
    to,
    subject: "Confirm your email for Grocery Track",
    text:
      `Hi ${name},\n\n` +
      `Confirm this email address to finish setting up your account:\n\n${link}\n\n` +
      "The link works once and expires in 24 hours. " +
      "If you did not create an account, you can ignore this email." +
      SIGN_OFF,
  };
}

export function resetPasswordMessage(to: string, link: string): Email {
  return {
    to,
    subject: "Reset your Grocery Track password",
    text:
      `Use this link to choose a new password:\n\n${link}\n\n` +
      "The link works once and expires in 1 hour. " +
      "If you did not ask for this, you can ignore this email; your password has not changed." +
      SIGN_OFF,
  };
}

export function alreadyRegisteredMessage(to: string, loginLink: string, resetLink: string): Email {
  return {
    to,
    subject: "You already have a Grocery Track account",
    text:
      "Someone, probably you, tried to create a Grocery Track account with this email address, " +
      "but one already exists.\n\n" +
      `Sign in: ${loginLink}\n` +
      `Forgot your password? ${resetLink}\n\n` +
      "If this was not you, no action is needed." +
      SIGN_OFF,
  };
}
