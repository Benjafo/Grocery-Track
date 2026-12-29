import { createHash, randomBytes } from "node:crypto";

/** A 256-bit random secret, safe to put in a URL or cookie. */
export function generateToken(): string {
  return randomBytes(32).toString("base64url");
}

/**
 * What gets stored for a session, email link or invite. The secret itself only ever
 * exists in the cookie or link, so a leaked database cannot be used to sign in.
 */
export function hashToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}
