import { hash, verify } from "@node-rs/argon2";

/** Hashes with argon2id at the library defaults (19 MiB, 2 passes), the OWASP baseline. */
export function hashPassword(password: string): Promise<string> {
  return hash(password);
}

/** True when `password` matches `passwordHash`. A malformed hash counts as no match. */
export async function verifyPassword(passwordHash: string, password: string): Promise<boolean> {
  try {
    return await verify(passwordHash, password);
  } catch {
    return false;
  }
}

let decoyHash: Promise<string> | null = null;

/**
 * Spends the same time as a real check when the account does not exist, so the
 * response time of a sign-in attempt does not reveal whether an email is registered.
 */
export async function verifyAgainstDecoy(password: string): Promise<void> {
  decoyHash ??= hash("decoy-password-never-matches");
  await verifyPassword(await decoyHash, password);
}
