# Grocery Track

A public web app for households to track pantry quantities, import the recipes they plan to cook in a shopping period, see what they have versus what they need, and scan barcodes in the store so the remaining-to-buy list updates live.

**Status (2026-12-29): M0 (skeleton, scanner), M1 (accounts, households), M2 (units, ingredient catalogue), M3 (pantry, visual style), M4 (recipes), M5 (periods, needs report), M6 (shopping mode) and M7 (offline tolerance, PWA) are built.** Next is M8 in `docs/ROADMAP.md`. M0's phone rescan passed on 2027-01-01. Four checks wait on the owner: M3 (try entering a pantry on a phone; the same goes for planning a week, M5), M4, whose box stays unticked until ten real recipes have been imported with a Claude API key set, M6, which needs a real shopping trip of 20 or more items, and M7, which needs two minutes of airplane mode mid-trip on a phone. The service worker has run only on this computer: a phone will not accept one from the development server's self-signed certificate, so that part waits for hosting (M8). **No key is configured, so the real model has never been called**, by the recipe reader or the product mapper; see M4 and M6 in the roadmap before touching either.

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

After changing any `package.json`, rebuild the image: dependencies live inside it, and only source folders are mounted. The same goes for `apps/web/vite.config.ts` and `apps/web/pwa`, which are not mounted either (`npm run dev` rebuilds).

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

## Offline and PWA (M7)

- **Only shopping mode works without a connection** (decision 5: tolerate brief drops). Do not add a second offline path for another screen without a decision.
- **The shopping screen draws from one answer:** `GET /api/periods/:id/trip` (`apps/api/src/shopping/routes.ts`; the inputs are gathered by `gatherPlan` in `periods/gather.ts`, which `/needs` uses too). The phone works the list out with `tripReport` from `packages/shared/src/trip.ts`, which calls the real `needs` (rule 2). Change what `needs` takes in and `needsPlanSchema` must carry it; the API test "the trip in one answer" holds the phone's list equal to `/needs`.
- **An unreadable amount is `NaN` in the calculation and `null` beside a unit over JSON** (decision 58). `needsPlanSchema` restores it. Do not "tidy" that into a plain nullable number: the row would stop being "check manually" on the phone (rule 3).
- **Every cart change goes through the outbox** (`apps/web/src/shopping/outbox.ts`, pure and tested; wired to React in `shopping/useShopping.ts` as `useCartActions`). Do not post to the cart from a component. A change is shown at once from a row built by `scanChange`, `ingredientChange` or `extraChange` in `shoppingView.ts`, and leaves the outbox only when the server has answered (decision 60). The server's side of the bargain is decision 50: a repeated add or removal changes nothing. Keep it that way for any new cart route.
- **An outbox sends only while its owner is signed in** (`canSend`, decision 63).
- **Reached or not** is decided in one place, `request` in `apps/web/src/api/client.ts`: no answer, a timeout, 502/503/504, or a non-JSON success or server error is `ApiError` with status 0 (`isUnreachable`), and reports to `api/connection.ts`. The API must therefore keep answering in JSON, or with 204 and no body. Read the state with `useReachable()`; do not read `navigator.onLine`.
- **Requests made while shopping carry `timeoutMs`**, because a weak signal hangs more often than it fails. A request with no limit can leave a screen waiting for ever.
- **The QueryClient uses `networkMode: "always"`** (`main.tsx`): a request is made or fails plainly, never held back and sent later by surprise. What must survive a lost connection goes through the outbox.
- **What the phone keeps** is in `apps/web/src/offline/storage.ts` (`STORED`, `readStored`, `forgetPerson`) and listed in `docs/DATA_MODEL.md`. Read it back only through `readStored` with a schema. Add a new key under the person's prefix so sign-out removes it (decision 62).
- **Who is signed in:** `useSignedIn()` for screens and hooks that must work with no connection (it falls back to the person remembered on the phone, decision 64); `useMe()` when only the server's word will do. Neither replaces the server's own check.
- **A scan with no connection** goes in the cart only from the household's confirmed barcodes (`useConfirmedProducts`, `useProductLookup`); anything else is kept with `scanLater` and sorted out on reconnect (decision 61). Do not add a path that guesses.
- **Finish and cooked need a connection** and, for finish, an empty outbox (`finishBlocker`, decision 66).
- **The service worker** is `apps/web/pwa/sw.js`, plain JavaScript, filled in by `pwa/plugin.ts` at the end of `vite build` with the list of files actually built. It never answers for or stores `/api` (decision 67); `pwa/sw.test.ts` runs it against stand-ins and checks that. It is registered only in a production build (`src/pwa/register.ts`). Do not add `skipWaiting`.
- **Trying the production build:** `npm run build -w @grocery-track/web`, then `DEV_HTTPS=0 npx vite preview` in `apps/web` and open `http://localhost:4173` (plain localhost is an origin a browser trusts for a service worker; the self-signed certificate is not).
- **Icons** are `apps/web/public/icon.svg` and three PNGs rasterised from it (192, 512, and 180 for iOS). Change the SVG and the PNGs must be made again.
- **The barcode decoder is fetched when the shopping screen opens** (`prepareScanner`, called by `ScanView`), not when the camera does (decision 68).

## Shopping mode (M6)

- **A scan is a suggestion until the household confirms it.** `GET /api/products/:gtin` suggests; `PUT /api/products/:gtin/override` is the confirmation; the cart answers 409 (`CART_UNCONFIRMED`) to a scan with no override (decision 44). Do not add a path that puts a scanned product in the cart on a product database's or the model's word alone.
- **The lookup chain is `createProductService`** in `apps/api/src/products/service.ts`: store-printed code, household override, shared `products` table, outside sources, mapper, name match. The outside sources are `createProductSources` in `products/sources.ts` (Open Food Facts, then USDA when `USDA_API_KEY` is set); they call fixed hosts with a validated product number, never a user's address (rule 6 is about those). Routes are in `products/routes.ts`.
- **Calling Claude for a product:** only `createClaudeProductMapper` in `apps/api/src/llm/productMapper.ts`, and only from the service, which checks the key, the verified flag and `productMapAllowance` first and always calls `recordUsage` (rule 4). Change the prompt or the output schema and you must raise `MAPPER_VERSION`. `checkMatch` treats the answer as untrusted: only an exact reviewed catalogue name, only a bounded size. The mapper never creates an ingredient. Load the `claude-api` skill first (rule 5).
- **A store-printed label** (`isStoreInternalCode`) is never looked up, stored or remembered (decision 46).
- **Cart, finish and cooked routes** are in `apps/api/src/shopping/routes.ts`: `GET/POST /api/periods/:id/cart`, `DELETE /api/periods/:id/cart/:itemId`, `POST /api/periods/:id/finish`, `POST /api/periods/:id/recipes/:recipeId/cooked`. Schemas are in `packages/shared/src/cart.ts` and `product.ts`.
- **Cart rows are added, marked removed or marked stocked, nothing else** (decision 50). The id comes from the client and a repeated add must stay harmless: M7's offline outbox depends on it.
- **A relative change to the pantry goes through `changePantry`** in `apps/api/src/pantry/change.ts` (adjust, finish, cooked), inside a transaction; it locks the row and uses `pantryAfterChange` from `packages/shared/src/stock.ts` for the sum (decision 53). `totalsByIngredient` and `recipeUse` there work out what a trip adds and a recipe takes (rule 2). When changing several ingredients in one transaction, go in ingredient id order.
- **Finishing and cooking report what they could not do** (`notStocked`, `notUsed` with a reason) and never guess (rule 3). Neither can be undone; both screens say so before acting.
- **Tests:** `createHarness({ products: { sources, mapper } })` takes stand-ins (the defaults are no sources and no mapper). `apps/api/test/kitchen.ts` builds recipes, a pantry and a period for a test in a few lines.
- **Web:** the screen is `apps/web/src/pages/PeriodShop.tsx` (`/periods/:id/shop`); the camera is `shopping/ScanView.tsx`, the one panel for confirming, adding by hand and store labels is `shopping/CartPanel.tsx` (it reads its amount with the pantry's `readAmountEntry` and `unitChoices`, as `AmountPanel` does), hooks are in `shopping/useShopping.ts`, and wording and layout are in `shopping/shoppingView.ts`, with tests. The trip (list and cart in one answer, M7) is asked for again every five seconds (`LIVE_REFETCH_MS`). Choosing an ingredient in a panel is `components/IngredientPicker.tsx`.
- **On the shopping list**, the yellow tag is what is left to get, not the whole amount to buy; a ticked extra is a `.mark-ok` "Got it"; a check-manually row never gets a verdict (decision 54).
- `/scan-test` still exists as M0 tooling; its product lookup now needs a signed-in session.

## Periods and the needs report (M5)

- **The calculation is `needs` in `packages/shared/src/needs.ts`** (rule 2), with its tests beside it. The API gathers a period's recipes, extras, pantry rows and ingredients and calls it; the web app lays the result out. Neither does arithmetic on amounts. The hand-worked example in `docs/ROADMAP.md` (M5) is repeated in `needs.test.ts` and in the API's `periods/routes.test.ts`; change the behaviour and all three must still agree.
- **The cart is in `needs`** (M6): `cart` and `cartExtraIds` in, and `inCart`, `remaining` and `outstanding` on each row. The API does not take a period's status from the client; the cart and finish routes set it.
- **Rules `needs` follows**, each a decision in `docs/DECISIONS.md`: the pantry is converted afresh from `amount` and `unit`, never read from `base_amount` (37); a row's three amounts share one unit and to buy is their difference as shown (39); any amount that cannot be converted, scaled or read makes the row `check_manually` with no to-buy number (rule 3, 36); a staple is assumed on hand only while the pantry has no row for it (38); nothing is dropped, so unmatched lines, optional lines and free-text extras come back in their own lists (41).
- **Routes** are in `apps/api/src/periods/routes.ts`: `GET/POST /api/periods`, `GET/PUT/DELETE /api/periods/:id`, `PUT/DELETE /api/periods/:id/recipes/:recipeId` (PUT plans a recipe or changes its servings), `POST /api/periods/:id/extras`, `PUT/DELETE /api/periods/:id/extras/:extraId`, `GET /api/periods/:id/needs`. Schemas are in `packages/shared/src/period.ts`.
- **A unit someone chooses must be comparable** (pantry amounts, extras): check it with `toBaseOrReply` in `apps/api/src/catalogue/comparable.ts`, which answers 400 naming the units that work. A recipe line is the exception and keeps its own unit (decision 32).
- **Web:** screens are `apps/web/src/pages/Periods.tsx`, `PeriodNew.tsx`, `PeriodDetail.tsx` (the plan; also the edit form) and `PeriodNeeds.tsx` (the report), with panels and hooks in `apps/web/src/periods`. Pure view logic is in `periods/periodView.ts` (days, servings, reading an extra) and `periods/reportView.ts` (sections, wording), both with tests. The report's wording tests run on rows made by the real `needs`.
- **On the report**, a number to buy is a `.tag`; "Check" and "Fill in" are `.flag`s; "Have" is a `.mark-ok`. A check-manually row shows each amount as stated and never a total.
- **A panel is a `<Panel>`** (`apps/web/src/components/Panel.tsx`): the dialog frame, title, Cancel, Escape and tap-outside. `AmountPanel`, `LinePanel` and the period panels all use it; do not write another dialog.

## Recipes and the line reader (M4)

- **No API key is normal.** `ANTHROPIC_API_KEY` is optional. Without it the server warns once at start, `lineReader` is null, and nothing can call the LLM (decision 26). Never make a code path that needs the key to work.
- **Routes** are in `apps/api/src/recipes/routes.ts`: `POST /api/recipes/import` (a web address or pasted text in, a draft out; stores nothing for the household), `GET/POST /api/recipes`, `GET/PUT/DELETE /api/recipes/:id`. Schemas are in `packages/shared/src/recipe.ts`.
- **An import never fails because of the LLM.** When lines are not read, the draft still comes back with `readingSkipped` set to one of `READING_SKIPPED_REASONS`; the web app has a message for each in `READING_SKIPPED_MESSAGES`. Add a reason in both places.
- **Fetching a user's address:** only `createGuardedFetch` in `apps/api/src/net/guardedFetch.ts` (rule 6). Report a blocked address the same way as an unreachable one.
- **Reading a page:** `extractRecipe` in `apps/api/src/recipes/extract.ts` takes the title, servings, image address and ingredient lines from JSON-LD and nothing else. Fixtures in `apps/api/src/recipes/fixtures` are reduced copies of real pages with the method removed; keep new ones that way (rule 7).
- **Calling Claude:** only `createClaudeLineReader` in `apps/api/src/llm/lineReader.ts`, and only through `readLines` in `recipes/importRecipe.ts`, which checks the key, the verified flag and `recipeReadAllowance` first and always calls `recordUsage` afterwards (rule 4). Change the prompt or the output schema and you must raise `READER_VERSION`, or cached readings from the old prompt are reused. Load the `claude-api` skill first (rule 5).
- **The model's answer is untrusted input.** `entriesByLine` bounds every value. The model never supplies a density or unit weight (decision 27); do not add those fields to its schema.
- **Matching a name to the catalogue:** `resolveEntry` in `apps/api/src/recipes/resolve.ts`, which uses `findIngredients` from `catalogue/search.ts`. `searchIngredients` (what the search box uses) takes the household id and hides unreviewed ingredients that household has not used (decision 28).
- **Prices and limits** are in `apps/api/src/llm/usage.ts` and the `LLM_*` variables in `.env.example`. Add a model to `PRICES` before using it; an unknown one is costed at the dearest price.
- **Tests never use the network or the LLM.** `createHarness({ recipes: { fetchPage, lineReader } })` takes stand-ins; `h.verify(user)` confirms an email address (the reader is skipped for unconfirmed accounts). `resetDb` deletes unreviewed ingredients; name any that a test creates `zz-test ...`.
- **Web:** screens are `apps/web/src/pages/Recipes.tsx`, `RecipeNew.tsx` and `RecipeDetail.tsx`; the review form is `recipes/RecipeEditor.tsx` and one line is edited in `recipes/LinePanel.tsx`. Pure view logic is in `recipes/recipeView.ts`, with tests. A recipe line keeps the recipe's own unit even when it cannot be compared (decision 32); a line that still needs the person gets a `.flag`, never yellow. Put a stored amount in an edit box with `amountForEditing`, not `formatAmount` (decision 35).

## Pantry and visual style (M3)

- **Pantry routes** are in `apps/api/src/pantry/routes.ts`: `GET /api/pantry`, `PUT /api/pantry/:ingredientId` (set), `POST /api/pantry/:ingredientId/adjust` (add a signed amount in any comparable unit; locks the row), `DELETE`. Schemas are in `packages/shared/src/pantry.ts`.
- **A pantry amount must be in one of `usableUnits(ingredient)`**; anything else is a 400, never a stored row without a base amount (decision 21). `base_amount` is always in `BASE_UNIT[ingredient.defaultDimension]`.
- **Showing an amount:** `formatQuantity`, `formatAmount`, `unitText` and `adjustStep` from `@grocery-track/shared`, and the `AmountTag` component for the yellow label. Do not format numbers or pluralise units in a component.
- **Screens for signed-in users** render inside `AppShell` (`apps/web/src/components/AppShell.tsx`), which adds the bottom tabs. Add a tab there when a milestone adds a top-level screen (Pantry, Recipes, Shopping, Household so far).
- **The page never scrolls on a signed-in screen** (decision 73): `AppShell` is a frame the size of the screen, the content scrolls in `.shell-scroll`, and the tabs sit outside it. Do not go back to `position: fixed` tabs over a scrolling page: an iPhone drags them with the bounce. Read or set scroll position on `.shell-scroll`, not `window`. Pull-to-refresh is the app's own (`components/pullToRefresh.ts`, pure and tested; wired in `usePullToRefresh.ts`) and refetches every query; it does not reload the page.
- **Visual style** is described at the top of `apps/web/src/styles.css`; read it before adding a screen. In short: an amount is a `.tag` (yellow shelf label, `--font-display`); a list is a `.shelf` of `.shelf-row`s under an `.aisle-sign` whose colour comes from `data-section`; yellow is for amounts and the current choice only; corners are `--radius`; no cards, no shadows; touch targets at least 44px. Entering an amount anywhere reuses `AmountPanel`.
- Pure view logic for the pantry (section order, which unit to offer first, reading the amount box) is in `apps/web/src/pantry/pantryView.ts`, with tests. It decides what to show; it does no quantity maths.

## Units and the ingredient catalogue (M2)

- **Amounts** are `{ amount, unit }` with `unit` one of `UNITS` from `@grocery-track/shared`. Convert only with `convertToDimension` / `convertToUnit`, passing the ingredient's facts from `conversionFactsOf(ingredient)`. Both return `{ ok: false, reason }` when a fact is missing: show "check manually", never a fallback number. Read typed amounts with `parseQuantity(text, ingredient.countLabel)`. Round with `roundAmount` before storing.
- **The catalogue is global and read-only to users.** `ingredients` and `ingredient_aliases` have no `household_id`; no request handler writes to them on a user's say-so (household corrections are overrides, decision 7). The one writer besides the seed is recipe import, which may add an unreviewed ingredient from checked model output (M4).
- **Seed data** is `apps/api/src/catalogue/seedIngredients.ts`, one ingredient per line (the file is excluded from Prettier to keep it that way). Change an ingredient there, then run `npm run db:migrate` to sync; a direct database edit to a seed ingredient is overwritten. Leave a density or unit weight out unless it is dependable (decision 19). `seedIngredients.test.ts` checks the file: unique names and aliases, lower case, plausible numbers.
- **Finding an ingredient** by text goes through `findIngredients` in `apps/api/src/catalogue/search.ts` (exact, prefix, then trigram similarity), or `searchIngredients`, which wraps it for a household's search box. Do not write another matcher.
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
