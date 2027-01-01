# Grocery Track

A public web app for households to track pantry quantities, import the recipes they plan to cook in a shopping period, see what they have versus what they need, and scan barcodes in the store so the remaining-to-buy list updates live.

**Status:** M0 to M7 are built; next is M8. `docs/ROADMAP.md` has the detail under "Status", including the phone checks that still wait on the owner. **No Claude API key is configured, so the real model has never been called**, by the recipe reader or the product mapper; see M4 and M6 in the roadmap before touching either.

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
apps/web          React client (Vite). Scanner code is in src/scanner; the service worker and its build step are in pwa/
apps/api          Fastify server. Drizzle schema in src/db, SQL migrations in drizzle/
packages/shared   Types, zod schemas, units, needs calculation (pure functions)
docs/             Planning docs listed above
.claude/rules/    Conventions for each area, loaded when its files are opened (see the end of this file)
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

After changing any `package.json`, rebuild the image: dependencies live inside it, and only source folders are mounted. The same goes for `apps/web/vite.config.ts` and `apps/web/pwa`, which are not mounted either (`npm run dev` rebuilds).

## Local URLs

| What | URL |
|---|---|
| Web app | `https://localhost:5173` (self-signed certificate; accept the browser warning) |
| Web app from a phone | `https://<this-computer's-LAN-IP>:5173`, same network |
| API | `http://localhost:3000/api/health` (also proxied at `/api` on the web URL) |
| Postgres | `localhost:5432`, user, password and database all `grocery` |

These are the standard ports, by the owner's choice. Another project on the owner's machine (`leviiio`) also uses port 3000; the owner has said its containers may be stopped when they conflict. All three host ports can be overridden; see `.env.example`.

Camera access needs HTTPS. The Vite dev server serves a self-signed certificate for that; set `DEV_HTTPS=0` to turn it off.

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

- At the end of a milestone, tick it in `docs/ROADMAP.md`, update the "Status" section there, and record any new decision in `docs/DECISIONS.md`.
- A new convention for one area goes in that area's file under `.claude/rules/`, not here. This file holds only what applies to every change.

## Conventions by area

The detailed conventions are in `.claude/rules/`. Each file loads by itself when a file under its paths is opened. A plan made before any such file is opened will not have them, so **read the file for an area before planning work in it.**

| File | Loads for | Covers |
|---|---|---|
| `api.md` | `apps/api` | `request.auth`, `requireSession`, `ownedBy`, `parseOrReply`, email, the test harness |
| `web.md` | `apps/web` | the API client, reached or not, who is signed in, `AppShell`, `Panel`, visual style, showing amounts |
| `units-catalogue.md` | shared units, `apps/api/src/catalogue` | converting and reading amounts, the global catalogue, seed data, finding an ingredient |
| `pantry.md` | pantry code in all three workspaces | usable units, `changePantry`, pantry view logic |
| `recipes.md` | recipe code, `apps/api/src/net` | import, the guarded fetch, reading a page, matching names |
| `llm.md` | `apps/api/src/llm` and its two callers | the line reader, the product mapper, metering, versions, untrusted answers |
| `periods.md` | period code, `needs` | the needs calculation and its rules, the report |
| `shopping.md` | shopping, products, scanner | the scan filter, confirming a product, the lookup chain, cart, finish, cooked |
| `offline.md` | shopping, offline storage, the service worker | the trip answer, the outbox, what the phone keeps, the service worker |
