---
paths:
  - "apps/api/**"
---

# API conventions (all of `apps/api`)

## Accounts, sessions and households (M1)

- **Who is calling** comes only from `request.auth` (`userId`, `householdId`, `emailVerified`), which `apps/api/src/auth/context.ts` fills from the session cookie. Protect a route with `{ preHandler: requireSession }` and read it with `authOf(request)`. Never take a user or household id from the request body, query or path.
- **Household filter:** build it with `ownedBy(table, auth.householdId)` from `apps/api/src/household/scope.ts`. Do not write the `eq` by hand; searching for queries without `ownedBy(` is how isolation is reviewed.
- **Request bodies** are validated with a zod schema from `packages/shared` through `parseOrReply` (`apps/api/src/http/validate.ts`), which answers 400 with per-field messages the web forms display.
- **Every answer is JSON, or 204 with no body.** The web client treats a non-JSON success or server error as "not reached" (see `web.md`).
- **Email** goes through the `sendEmail` function passed into `buildApp`. In development nothing is sent: messages are printed in the API log and listed at `https://localhost:5173/dev/emails`. Anyone on the same network can open that page, so use only made-up accounts in development.
- **Responses never reveal whether an email has an account** (sign-up, sign-in, forgot password). Keep it that way when touching those routes; the tests check it.
- **The `/api/dev/scan-log` routes** are throwaway M0 tooling. The dev routes are not registered when `NODE_ENV=production`.

## Tests

- **Tests that need accounts** use `createHarness()` from `apps/api/test/harness.ts` (real app, test database, captured emails, movable clock). `h.verify(user)` confirms an email address (the recipe reader is skipped for unconfirmed accounts).
- **Every new household-owned endpoint gets a test that a user from another household gets nothing back**, modelled on `apps/api/src/household/routes.test.ts`. Add each new table to `resetDb` in `apps/api/test/testDb.ts`.
- **Tests never use the network or the LLM.** The harness takes stand-ins: `createHarness({ recipes: { fetchPage, lineReader } })` and `createHarness({ products: { sources, mapper } })` (the defaults are no sources and no mapper).
- **`apps/api/test/kitchen.ts`** builds recipes, a pantry and a period for a test in a few lines.
- **The tests read the real seed catalogue** from the test database. `resetDb` leaves it in place and deletes unreviewed ingredients; a test that adds catalogue rows names them `zz-test ...` and removes them.
