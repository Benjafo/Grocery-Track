# Grocery Track

A public web app for households to track pantry quantities, import the recipes they plan to cook in a shopping period, see what they have versus what they need, and scan barcodes in the store so the remaining-to-buy list updates live.

**Status (2026-12-28): planning complete, no code yet.** Start with milestone M0 in `docs/ROADMAP.md`.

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
| `npm test` | Vitest in all three workspaces |
| `npm run typecheck` | `tsc --noEmit` in all three workspaces |
| `npm run lint` | ESLint |
| `npm run format` | Prettier (write). `npm run format:check` to verify only. |
| `npm run db:generate` | Generate a migration from changes to `apps/api/src/db/schema.ts` |
| `npm run db:new-migration -- --name=<name>` | Create an empty SQL migration to fill in by hand |
| `npm run db:migrate` | Apply migrations to the database in `DATABASE_URL` (host use; Compose does this itself) |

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
