# Architecture

## Overview

```
 Phone / desktop browser
 ┌──────────────────────────┐
 │ React PWA (apps/web)     │
 │  - camera barcode scan   │
 │  - local cache + outbox  │
 └────────────┬─────────────┘
              │ HTTPS, JSON, session cookie
 ┌────────────▼─────────────┐      ┌─────────────────────┐
 │ Fastify API (apps/api)   ├──────► Postgres            │
 │  - auth, household scope │      └─────────────────────┘
 │  - recipe fetch + parse  ├──────► Recipe sites (guarded fetch)
 │  - product lookup        ├──────► Open Food Facts, USDA FoodData Central
 │  - LLM calls + metering  ├──────► Claude API
 └──────────────────────────┘
```

Everything runs from one `docker-compose.yml`: `db` (Postgres), `api`, `web`. In production the web build is static files served behind a reverse proxy that also terminates HTTPS and forwards `/api` to the API container.

## Components

### Web (`apps/web`)
- React + Vite + TypeScript, React Router, TanStack Query for server state.
- PWA: service worker caches the app shell; installable to the home screen.
- Scanning sits behind one `Scanner` interface with two implementations: the browser's native `BarcodeDetector` where it exists, and a ZXing-based library as the fallback. Formats: UPC-A, UPC-E, EAN-13, EAN-8.
- Camera access requires HTTPS, including during development on a phone.

### API (`apps/api`)
- Fastify + TypeScript, request and response validation with zod schemas from `packages/shared`.
- Drizzle ORM; migrations are SQL files checked into the repo.
- Session cookie auth (see below).

### Shared (`packages/shared`)
- zod schemas and TypeScript types for every API payload.
- Units: parsing, conversion, normalisation to base units.
- The needs calculation as a pure function, used by the API for the report and by the web app to update the list instantly while offline.
- GTIN utilities: check-digit validation, UPC-E expansion, normalisation to 14 digits, detection of store-internal variable-weight codes.

## Authentication and tenancy

- **Sign-in:** email and password only. Passwords are hashed with argon2id; minimum length 10, no composition rules.
- **Email verification:** sign-up sends a verification link. An unverified account can sign in but cannot use LLM-backed features (recipe import, new-barcode mapping), which keeps throwaway sign-ups from spending the API budget.
- **Password reset:** emailed single-use link, valid for one hour; using it ends all of that user's sessions.
- **Sending email:** a transactional email provider's free tier over its HTTP API, behind one `sendEmail` function. DigitalOcean blocks outbound SMTP ports on droplets by default, so sending mail directly from the server is not an option. In development, emails are printed to the API log instead of sent.
- **Abuse limits:** sign-up, sign-in and reset requests are rate-limited per IP and per email; responses never reveal whether an email is registered.
- **Sessions:** opaque session id in an `HttpOnly`, `Secure`, `SameSite=Lax` cookie; session rows in Postgres.
- **Tenancy:** a user belongs to one household in v1. All pantry, recipe, period and cart data is owned by the household. The API resolves the household from the session, never from the request body, and every household-table query goes through helpers that require it.
- **Invites:** a household member generates a single-use link; the invited user signs in and joins.

## Shared catalogues versus household data

Two kinds of data, with different trust rules:

| Kind | Tables | Who writes |
|---|---|---|
| Global catalogue | ingredients, aliases, products (by barcode), recipe source cache | The server only: seed data, lookups, LLM output |
| Household data | pantry, recipes, periods, cart, product overrides | Members of that household |

A user's correction (for example "this barcode is actually oat milk") is stored as a **household override**, which wins for that household. It does not change the global catalogue, so one user's mistake or abuse cannot affect others. Promoting widely agreed overrides to global is a later feature.

## Recipe import pipeline

1. User submits a URL.
2. **Cache check** on the hash of the normalised URL plus reader version (`recipe_sources`). A hit skips steps 3–5 for every user. A row whose lines were never read (no key, or a cap, at the time) skips 3–4 and is read at step 5.
3. **Guarded fetch** on the server (`apps/api/src/net/guardedFetch.ts`, the only code that opens a user-supplied address): HTTPS on the default port only, no credentials in the address, every resolved address must be public and the connection is pinned to the address that was checked, each redirect is checked again (five at most), 10 second deadline, 2 MB cap after decompression, HTML only, fixed honest User-Agent. A refused private address is reported to the user exactly like an unreachable one.
4. **Extract** the `schema.org/Recipe` JSON-LD block (it may be nested in `@graph` or an array): title, image, servings, ingredient lines. If there is none, ask the user to paste the ingredient list instead.
5. **Read the lines with Claude** (`apps/api/src/llm/lineReader.ts`) into structured entries: amount, unit, ingredient name (singular, generic, preferring a name from the catalogue list sent with the request), preparation note, optional flag, and for an ingredient the catalogue lacks, a category, dimension and counting word. One line may give several entries ("salt and pepper") or none (a heading). The lines are sent as data inside the request, with an instruction not to follow anything written in them. Every value in the answer is checked and bounded before use.
   This step is skipped, and the lines are left as written for the person to fill in, when: no API key is configured; the account's email is unconfirmed; the person is over the daily limit; the app is over the monthly budget; or the call fails, is refused or is cut off. The response says which (`readingSkipped`).
6. **Resolve** each name to a canonical ingredient (`apps/api/src/recipes/resolve.ts`): an exact name or alias, then a reviewed ingredient at trigram similarity 0.7 or above, otherwise a new ingredient marked unreviewed. A new ingredient takes its name, category, dimension and counting word from the model and **no density or unit weight** (decision 27).
7. The user sees a **review screen** and can correct any line before saving. Only then is anything stored for the household.

Pasted text joins at step 5 and is never cached. A recipe typed by hand goes straight to step 7.

## Product lookup pipeline (barcode scan)

1. Normalise the scanned code to a 14-digit GTIN and validate the check digit.
2. If it is a store-internal variable-weight code (UPC-A starting with 2), skip lookup and open manual entry.
3. Household override → global `products` table → Open Food Facts → USDA FoodData Central (optional, free key).
4. On a first-time hit, Claude maps the product name to a canonical ingredient (given a shortlist of trigram candidates) and normalises the package size. The result is cached globally.
5. On a miss everywhere, the user names the ingredient and package size; this is saved as a household override.
6. The first scan of any barcode in a household shows a one-tap confirmation of ingredient and package size. Later scans go straight to the cart.

## LLM use

- **Where:** recipe line parsing, and product-name-to-ingredient mapping. Nothing else.
- **Model:** `claude-haiku-5-5`, set by the `LLM_MODEL` environment variable. Both tasks are short structured extraction, which is what that tier is for. Use structured outputs with a zod schema and low effort.
- **SDK:** `@anthropic-ai/sdk` on the server. Load the `claude-api` skill before writing this code.
- **Failure handling:** a refusal, schema failure or error falls back to showing the raw lines for manual entry. The import never fails outright because the model did.
- **No key:** `ANTHROPIC_API_KEY` is optional (decision 26). Without it the server logs a warning at start and no reader is built, so no code path can call the LLM.
- **The call:** `client.messages.parse` with a zod output format, `effort: "low"`, thinking left at the model's default, a 45 second timeout and one retry. Haiku 5.5 has no server-side fallback model, so a refusal is simply a failed reading.

### Cost model

Prices as of 2026-12-10: Haiku 5.5 is $0.10 per million input tokens and $0.50 per million output tokens.

| Call | Tokens (in / out) | Cost |
|---|---|---|
| Parse one recipe (15–20 lines) | ~3,000 / ~1,500 (estimate, not yet measured) | about $0.001 |
| Map one new barcode | ~500 / ~300 | about $0.0002 |
| One household, one month (30 recipes, 20 new barcodes), no cache hits | | about $0.04–$0.07 |

Global caching by URL and by barcode means popular recipes and products are paid for once across all users.

The input figure for a recipe includes the catalogue's reviewed names (decision 33), which is most of it. These are estimates: no real call has been made yet. `llm_usage` records the actual tokens of every call once a key is in use.

### Cost controls (all required before public sign-up opens)

- Per-user daily caps: 20 recipe imports (built, `LLM_RECIPE_READS_PER_USER_PER_DAY`), 100 new-barcode resolutions (M6).
- Global monthly budget read from `llm_usage` (built, `LLM_MONTHLY_BUDGET_USD`, default 10); when it is reached, LLM features switch to manual entry until the next month.
- 30 import attempts per person per hour, counted in memory, whether or not the LLM is used: this bounds outbound page fetches.
- A spend limit on the Console workspace, and auto-reload left off, so prepaid credits are the ceiling.
- Input size limits: at most 60 ingredient lines and 200 characters per line sent to the model.

## Offline behaviour: tolerate brief drops

- The period's shopping list, the household's known barcodes and the ingredient names needed for search are cached on the device when shopping mode opens.
- Scans and manual adds are written to a local **outbox** and applied to the on-screen list immediately using the shared needs calculation.
- Each outbox entry carries a client-generated id. The API treats that id as an idempotency key, so replays after reconnect are safe.
- A barcode that is unknown while offline is queued as "unresolved" and resolved when the connection returns.
- Two shoppers stay in step by refetching the cart every few seconds while shopping mode is open. Cart rows are append-only, so there are no write conflicts.

## API surface (v1)

| Area | Endpoints |
|---|---|
| Auth | `POST /auth/signup`, `POST /auth/login`, `POST /auth/logout`, `POST /auth/verify-email`, `POST /auth/resend-verification`, `POST /auth/forgot-password`, `POST /auth/reset-password`, `GET /me` |
| Household | `GET /household`, `POST /household/invites`, `GET /household/invites`, `DELETE /household/invites/:id`, `GET /invites/:token` (no session; the secret link is the access check), `POST /invites/:token/accept` |
| Ingredients | `GET /ingredients?q=` |
| Pantry | `GET /pantry`, `PUT /pantry/:ingredientId` (set the amount), `POST /pantry/:ingredientId/adjust` (add or take away, in any comparable unit), `DELETE /pantry/:ingredientId` |
| Recipes | `POST /recipes/import`, `POST /recipes`, `GET /recipes`, `GET/PUT/DELETE /recipes/:id` |
| Periods | `POST /periods`, `GET /periods`, `GET/PUT/DELETE /periods/:id`, `PUT/DELETE /periods/:id/recipes/:recipeId` (PUT plans the recipe or changes its servings, so a repeated tap is harmless), `POST /periods/:id/extras`, `PUT/DELETE /periods/:id/extras/:extraId` |
| Report | `GET /periods/:id/needs` |
| Shopping | `GET /products/:gtin`, `PUT /products/:gtin/override`, `POST /periods/:id/cart`, `GET /periods/:id/cart`, `DELETE /periods/:id/cart/:itemId`, `POST /periods/:id/finish` |
| Cooking | `POST /periods/:id/recipes/:recipeId/cooked` |

All routes are under `/api`. All except auth require a session.

## Security checklist for a public product

- SSRF guard on recipe fetch (above).
- Rate limiting per IP and per user on every route; stricter on import, lookup and auth.
- CSRF: `SameSite=Lax` cookies plus an origin check on state-changing requests.
- Household isolation tests on every endpoint.
- Secrets only in environment variables; `.env` is git-ignored; a `.env.example` documents the names.
- Account deletion and data export before public launch.

## External services

| Service | Use | Cost | Notes |
|---|---|---|---|
| Open Food Facts | Barcode → product | Free | Send an identifying User-Agent, respect rate limits, show attribution. Data is under ODbL; confirm what its share-alike terms mean for the cached `products` table before public launch. |
| USDA FoodData Central | Barcode → product (US fallback) | Free with API key | Public-domain data. Optional. |
| Claude API | Parsing and mapping | Prepaid credits | See cost model. |
| Transactional email provider | Verification and password-reset emails | Free tier | Any provider with an HTTP API; the owner supplies the API key at deploy time. Needs a sending domain with SPF and DKIM records. |

## Hosting

The owner's existing DigitalOcean droplet, running the production Compose profile: Postgres, API, and a reverse proxy that serves the static web build and terminates HTTPS with an automatically renewed certificate.

- **Build images off the droplet.** Building the web and API images needs more memory than a small droplet has. Build locally or in CI, push to a container registry, and have the droplet pull.
- **Check the droplet's size before M8.** The running stack fits in 1 GB of RAM with swap enabled; 2 GB is comfortable.
- **Postgres data lives on a named volume** with a nightly `pg_dump` copied off the droplet.
- **Firewall:** only ports 80 and 443 open publicly, SSH restricted; Postgres is never exposed outside the Compose network.
