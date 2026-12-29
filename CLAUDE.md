# Grocery Track

A public web app for households to track pantry quantities, import the recipes they plan to cook in a shopping period, see what they have versus what they need, and scan barcodes in the store so the remaining-to-buy list updates live.

**Status (2026-12-28): M0 (skeleton, scanner), M1 (accounts, households), M2 (units, ingredient catalogue) and M3 (pantry, visual style) are built.** Next is M4 in `docs/ROADMAP.md`. M0's box stays unticked until the owner rescans real packages on their phone; M3 still wants the owner to try entering a pantry on their phone.

## Read before working

| Doc | What it settles |
|---|---|
| `docs/PRODUCT.md` | Who it is for, the core flows, what v1 includes and excludes |
| `docs/ARCHITECTURE.md` | Stack, services, external data sources, LLM use, offline, security |
| `docs/DATA_MODEL.md` | Postgres tables, units and quantity rules, the needs calculation |
| `docs/ROADMAP.md` | Milestones with acceptance criteria; tick them off as they land |
| `docs/DECISIONS.md` | Decisions already made (do not relitigate) and questions still open |

## Stack

- **Web:** React + Vite + TypeScript, installable as a PWA
- **API:** Node + Fastify + TypeScript
- **Database:** Postgres, accessed through Drizzle ORM with SQL migrations
- **Shared:** a `packages/shared` workspace holding zod schemas, unit conversion and the needs calculation, imported by both web and API
- **Runtime:** Docker Compose for Postgres, API and web; npm workspaces (pnpm and bun are not installed on the dev machine)

## Layout

```
apps/web          React client (Vite). Scanner code is in src/scanner
apps/api          Fastify server. Drizzle schema in src/db, SQL migrations in drizzle/
packages/shared   Types, zod schemas, units, needs calculation (pure functions)
docs/             Planning docs listed above
Dockerfile        One development image used by both api and web
docker-compose.yml
```

`packages/shared` is consumed as TypeScript source (no build step). Import it as `@grocery-track/shared`.

## Commands

Run from the repository root.

| Command | What it does |
|---|---|
| `npm run dev` | Builds and starts Postgres, API and web in Docker. The API applies pending migrations to the dev database on start. |
| `npm run down` | Stops the stack. The database volume is kept. |
| `npm test` | Vitest in all three workspaces. The API tests need Postgres running (`docker compose up -d db`); they create and migrate their own `grocery_test` database and never touch the dev data. |
| `npm run typecheck` | `tsc --noEmit` in all three workspaces |
| `npm run lint` | ESLint |
| `npm run format` | Prettier (write). `npm run format:check` to verify only. |
| `npm run db:generate` | Generate a migration from changes to `apps/api/src/db/schema.ts` |
| `npm run db:new-migration -- --name=<name>` | Create an empty SQL migration to fill in by hand |
| `npm run db:migrate` | Apply migrations to the database in `DATABASE_URL`, then sync the seed ingredient catalogue into it (host use; Compose does this itself on start) |
| `npm run db:seed` | Create (or reset) the development test account, `test@example.com` / `Password123!`, already verified. Refuses to run when `NODE_ENV=production`. Test data never goes in a migration: migrations also run in production. |

Run one workspace's tests with `npm test -w @grocery-track/api` (or `web`, `shared`).

## Local URLs

| What | URL |
|---|---|
| Web app | `https://localhost:5173` (self-signed certificate; accept the browser warning) |
| Web app from a phone | `https://<this-computer's-LAN-IP>:5173`, same network |
| API | `http://localhost:3000/api/health` (also proxied at `/api` on the web URL) |
| Postgres | `localhost:5432`, user, password and database all `grocery` |

These are the standard ports, by the owner's choice. Another project on the owner's machine (`leviiio`) also uses port 3000; the owner has said its containers may be stopped when they conflict. All three host ports can be overridden; see `.env.example`.

After changing any `package.json`, rebuild the image: dependencies live inside it, and only source folders are mounted.

## Environment notes

- The project path contains a space (`Grocery Track`). Quote it in shell commands, and use `fileURLToPath` rather than `URL.pathname` when turning `import.meta.url` into a path.
## Rules that apply to every change

1. **Household scoping.** Every household-owned row carries `household_id`, and every query for such a table goes through a helper that requires it. A query on a household table without that filter is a bug. Each new endpoint gets a test proving another household cannot read or write the data.
2. **Quantity maths lives in `packages/shared` only.** Unit conversion and the needs calculation are pure functions with unit tests. The web app and API both import them; neither reimplements them.
3. **Never show a silently wrong quantity.** When two amounts cannot be converted to a common unit, the result is an explicit "check manually" state, not a guess.
4. **The Anthropic API key stays on the server.** The client never calls an LLM directly. Every LLM call is metered into `llm_usage` and checked against the per-user and global caps first.
5. **Load the `claude-api` skill before writing or changing any code that calls Claude.** Do not write SDK calls from memory.
6. **Server-side URL fetching goes through the single guarded fetch helper** (SSRF checks, size and time limits). No other code fetches user-supplied URLs.
7. **Store recipe ingredients, title and source link only.** Do not store or display a recipe's instructions; link to the source instead.

## Working conventions

- At the end of a milestone, tick it in `docs/ROADMAP.md` and record any new decision in `docs/DECISIONS.md`.
- Camera access needs HTTPS. The Vite dev server serves a self-signed certificate for that; set `DEV_HTTPS=0` to turn it off.
- All camera scanning goes through the `Scanner` interface in `apps/web/src/scanner`. Screens never call a barcode library directly.
- Raw decoder reads are never trusted directly. Pass them through `createScanFilter` (three agreeing reads, compared as GTINs) and act only on the `accepted` outcome. Store and compare product numbers only in the 14-digit form from `normalizeGtin`.
- `/scan-test` and the API's `/api/dev/scan-log` routes are throwaway M0 tooling. The dev routes are not registered when `NODE_ENV=production`.

## Pantry and visual style (M3)

- **Pantry routes** are in `apps/api/src/pantry/routes.ts`: `GET /api/pantry`, `PUT /api/pantry/:ingredientId` (set), `POST /api/pantry/:ingredientId/adjust` (add a signed amount in any comparable unit; locks the row), `DELETE`. Schemas are in `packages/shared/src/pantry.ts`.
- **A pantry amount must be in one of `usableUnits(ingredient)`**; anything else is a 400, never a stored row without a base amount (decision 21). `base_amount` is always in `BASE_UNIT[ingredient.defaultDimension]`.
- **Showing an amount:** `formatQuantity`, `formatAmount`, `unitText` and `adjustStep` from `@grocery-track/shared`. Do not format numbers or pluralise units in a component.
- **Screens for signed-in users** render inside `AppShell` (`apps/web/src/components/AppShell.tsx`), which adds the bottom tabs. Add a tab there when a milestone adds a top-level screen.
- **Visual style** is described at the top of `apps/web/src/styles.css`; read it before adding a screen. In short: an amount is a `.tag` (yellow shelf label, `--font-display`); a list is a `.shelf` of `.shelf-row`s under an `.aisle-sign` whose colour comes from `data-section`; yellow is for amounts and the current choice only; corners are `--radius`; no cards, no shadows; touch targets at least 44px. Entering an amount anywhere reuses `AmountPanel`.
- Pure view logic for the pantry (section order, which unit to offer first, reading the amount box) is in `apps/web/src/pantry/pantryView.ts`, with tests. It decides what to show; it does no quantity maths.

## Units and the ingredient catalogue (M2)

- **Amounts** are `{ amount, unit }` with `unit` one of `UNITS` from `@grocery-track/shared`. Convert only with `convertToDimension` / `convertToUnit`, passing the ingredient's facts from `conversionFactsOf(ingredient)`. Both return `{ ok: false, reason }` when a fact is missing: show "check manually", never a fallback number. Read typed amounts with `parseQuantity(text, ingredient.countLabel)`. Round with `roundAmount` before storing.
- **The catalogue is global and read-only to users.** `ingredients` and `ingredient_aliases` have no `household_id`; no request handler writes to them on a user's say-so (household corrections are overrides, decision 7).
- **Seed data** is `apps/api/src/catalogue/seedIngredients.ts`, one ingredient per line (the file is excluded from Prettier to keep it that way). Change an ingredient there, then run `npm run db:migrate` to sync; a direct database edit to a seed ingredient is overwritten. Leave a density or unit weight out unless it is dependable (decision 19). `seedIngredients.test.ts` checks the file: unique names and aliases, lower case, plausible numbers.
- **Finding an ingredient** by text goes through `searchIngredients` in `apps/api/src/catalogue/search.ts` (exact, prefix, then trigram similarity). Do not write another matcher.
- The API tests read the real seed catalogue from the test database. `resetDb` leaves it in place; a test that adds catalogue rows names them `zz-test ...` and removes them.

## Accounts, sessions and households (M1)

- **Who is calling** comes only from `request.auth` (`userId`, `householdId`, `emailVerified`), which `apps/api/src/auth/context.ts` fills from the session cookie. Protect a route with `{ preHandler: requireSession }` and read it with `authOf(request)`. Never take a user or household id from the request body, query or path.
- **Household filter:** build it with `ownedBy(table, auth.householdId)` from `apps/api/src/household/scope.ts`. Do not write the `eq` by hand; searching for queries without `ownedBy(` is how isolation is reviewed.
- **Request bodies** are validated with a zod schema from `packages/shared` through `parseOrReply` (`apps/api/src/http/validate.ts`), which answers 400 with per-field messages the web forms display.
- **Email** goes through the `sendEmail` function passed into `buildApp`. In development nothing is sent: messages are printed in the API log and listed at `https://localhost:5173/dev/emails`. Anyone on the same network can open that page, so use only made-up accounts in development.
- **Responses never reveal whether an email has an account** (sign-up, sign-in, forgot password). Keep it that way when touching those routes; the tests check it.
- **Tests that need accounts** use `createHarness()` from `apps/api/test/harness.ts` (real app, test database, captured emails, movable clock). Every new household-owned endpoint gets a test that a user from another household gets nothing back, modelled on `apps/api/src/household/routes.test.ts`. Add each new table to `resetDb` in `apps/api/test/testDb.ts`.
- **Web:** call the API through `api` in `apps/web/src/api/client.ts` and parse responses with the shared schemas; server data is held with TanStack Query; `useMe()` gives the signed-in user; wrap signed-in pages in `RequireAuth`.
- The Vite proxy must keep `changeOrigin: false`: the API refuses state-changing requests whose `Origin` does not match `Host`.
