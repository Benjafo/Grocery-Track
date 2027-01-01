# Roadmap

Nine milestones, in order. Each is sized to be one working session and ends with something that runs. Tick the box when its acceptance criteria pass.

A milestone is done only when its tests pass and the acceptance criteria have been checked by hand in the running app.

## Status (2027-01-01)

M0 (skeleton, scanner), M1 (accounts, households), M2 (units, ingredient catalogue), M3 (pantry, visual style), M4 (recipes), M5 (periods, needs report), M6 (shopping mode) and M7 (offline tolerance, PWA) are built. Next is M8. M0's phone rescan passed on 2027-01-01. Four checks wait on the owner: M3 (try entering a pantry on a phone; the same goes for planning a week, M5), M4, whose box stays unticked until ten real recipes have been imported with a Claude API key set, M6, which needs a real shopping trip of 20 or more items, and M7, which needs two minutes of airplane mode mid-trip on a phone. The service worker has run only on this computer: a phone will not accept one from the development server's self-signed certificate, so that part waits for hosting (M8). **No key is configured, so the real model has never been called**, by the recipe reader or the product mapper; see M4 and M6 below before touching either.

---

## [x] M0 — Scaffold and scanner proof

Stand up the skeleton and test the riskiest device-dependent piece first.

- Git repository, npm workspaces: `apps/web`, `apps/api`, `packages/shared`
- `docker-compose.yml` with Postgres, API and web; one command starts everything
- Drizzle wired up with an empty first migration
- Vitest in all three workspaces; ESLint and Prettier
- `.env.example`, `.gitignore`
- Dev HTTPS so a phone on the same network can open the app and use the camera
- A throwaway `/scan-test` page with the `Scanner` interface and both implementations, printing each decoded barcode

**Accept when:** `GET /api/health` returns ok through Docker; the scan-test page reads UPC and EAN barcodes off real packages on the owner's phone; `CLAUDE.md` lists the real run, test and migrate commands.

**Progress (2026-12-28):** everything is built. Verified: type checks, lint, 14 unit tests, production web build, health endpoint through Docker (direct and via the web proxy), and the bundled WebAssembly decoder reading a synthetic EAN-13 from a fake camera in headless Chrome in 0.7 s. **First phone test (2026-12-28):** the camera and decoder worked, but one ketchup bottle (a short UPC-E code on a curved, glossy label) produced four different numbers. In response the scanner now normalises every read to a 14-digit GTIN and accepts a product only after three agreeing reads within 1.5 seconds (`apps/web/src/scanner/filter.ts`). The scan-test page posts its results to a dev-only endpoint, readable with `curl http://localhost:3000/api/dev/scan-log`. **Done (2027-01-01):** the owner rescanned real packages on their phone; the ketchup bottle that had produced several different numbers now scans only as the correct product. The work is committed to git. The first migration (`0000_init.sql`, enables `pg_trgm`) was applied to the dev database on 2026-12-28.

## [x] M1 — Accounts and households

- Email and password sign-up and sign-in (argon2id), session cookies, logout, `GET /me`
- Email verification and password reset through single-use emailed links
- One `sendEmail` function: prints to the API log in development, calls the chosen provider in production
- Rate limits on sign-up, sign-in and reset
- Household created on sign-up; invite link; accept invite
- The household-scoped query helper and the cross-household test pattern every later milestone reuses

**Accept when:** a new user can sign up, verify, sign out, reset their password and sign back in; two test users in different households cannot see each other's household; an invited user joins the inviter's household.

**Done (2026-12-28).** All three criteria pass twice over: as API tests against a real Postgres test database (`apps/api/src/auth/routes.test.ts`, `auth/protections.test.ts`, `household/routes.test.ts`), and as a 28-step walk through the real screens in headless Chrome against the Docker stack (sign up, verify by emailed link, sign out, reset, sign back in, invite, second person joins). The owner has not yet clicked through it personally. Migration `0001_accounts.sql` was applied to the dev database on 2026-12-28.

Notes for later milestones:

- Nothing is really emailed yet. In development, emails are printed in the API log and listed at `/dev/emails` in the web app. The API refuses to start with `NODE_ENV=production` until M8 wires in the real provider.
- Rate limits here are in memory and cover only the auth routes. M8 adds limits on every route and must use a shared store if the API ever runs as more than one process.
- Expired sessions are removed when their owner next signs in; expired email tokens and invitations are not removed at all. M8 should add a periodic clean-up.
- The email-verified flag is on `request.auth.emailVerified`, ready for M4 and M6 to gate LLM-backed features (assumption A3).

## [x] M2 — Units and ingredient catalogue

- `packages/shared/units`: parse, convert, normalise, with explicit failure results
- GTIN utilities: check digit, UPC-E expansion, 14-digit normalisation, variable-weight detection (**done early, during M0**, in `packages/shared/src/gtin.ts`)
- `ingredients` and `ingredient_aliases` tables with trigram indexes
- Seed file of roughly 300 common ingredients with category, dimension, density or unit weight, aliases and staple flags
- `GET /ingredients?q=` with alias and fuzzy matching

**Accept when:** unit tests cover every conversion path and every failure path; searching "scallion", "green onions" and "sping onion" all return the same ingredient.

**Done (2026-12-28).** Both criteria pass. Units: `packages/shared/src/units` with 187 tests covering all nine dimension pairs, every unit's factor, and each failure (bad amount, missing density, missing unit weight, unreadable number, unknown unit). Search: the three acceptance searches all return scallion first, checked as an API test against the real seed data in Postgres and again over HTTP against a running server. There is no screen for this yet; the pantry in M3 is the first to use it.

Notes for later milestones:

- `npm run db:migrate` (and a stack restart) now also loads the seed catalogue.
- The seed has 433 ingredients, not 300. Its densities and unit weights are typical values written from general knowledge of USDA household measures and baking weight charts. **They have not been checked row by row against a source.** Where a value was not dependable it was left out, so the app says "check manually" instead. Worth a review pass before public launch (M8).
- M4 resolves LLM-parsed ingredient names with the same `searchIngredients` function, with a stricter similarity cut-off than search-as-you-type uses, and creates unreviewed ingredients when nothing matches. Validate what the model supplies (category, dimension, positive facts) before inserting.
- M3 needs a way to show an amount in a sensible unit (1500 g as 1.5 kg, or as cups for a volume ingredient). That display helper belongs in `packages/shared/src/units` too. (M3 added `formatQuantity` and friends in `units/format.ts`; they show an amount in the unit it is stored in. Choosing a better unit automatically is still not built, and M5's report will want it. M5 chose the report's unit inside `needs`, decision 39; the pantry and recipe screens still show the unit as stored.)

## [x] M3 — Pantry

- Pantry list grouped by category, add by search, edit amount and unit, quick adjust, remove
- Mobile-first layout; this screen sets the visual style for the rest of the app

**Accept when:** a pantry of 40 items can be entered on a phone without friction, and amounts entered in different units for the same ingredient combine correctly.

**Done (2026-12-28), with one check left for the owner.**

- _Units combine:_ passes. API tests add weight to volume (2 cups of flour + 1 lb = 5.62 cups), volume to weight, weight to a count, a count to weight, and metric to imperial, against the real seed data. The same flour case was repeated through the screen in a browser.
- _40 items on a phone:_ checked in headless Chrome at phone size (390 × 844, touch): 40 different ingredients entered by search, amount, save, with typed units ("1 gallon", "500 ml"), bare numbers and fractions; all 40 were accepted first time. Each entry is: type a few letters, tap the result, type a number, tap Add; the search box is then focused again. **Not yet tried on a real phone.** The owner should enter a dozen items on their own phone and say where it drags. Two things a desktop browser cannot show: whether the number pad opens by itself when the panel appears, and whether the keyboard stays up between items on iOS.

Notes for later milestones:

- Migrations `0002_ingredients.sql` and `0003_pantry.sql` reached the dev database when the owner restarted the stack on 2026-12-28 (the API container migrates on start), and the rebuilt image has the font package the web app gained.
- `pantry_items.base_amount` is calculated when the row is written. If an ingredient's density, unit weight or default dimension is later corrected in the seed file, existing rows keep the old base amount until they are next edited. Before the needs report (M5) relies on `base_amount`, either recompute it from `amount` and `unit` when reading, or recompute affected rows in `syncCatalogue`. Recomputing on read is simpler and cannot go stale.
- The visual style is described at the top of `apps/web/src/styles.css` and in `CLAUDE.md`. The aisle colours in `.aisle[data-section]` are meant to be reused for the shopping list's store sections (M5).
- The amount panel (`apps/web/src/pantry/AmountPanel.tsx`) is the pattern for M6's "how much did you put in the cart" entry: same input, same unit buttons, same refusal of units that cannot be compared.
- "Finish trip" (M7) and "mark recipe cooked" (M5/M7) should add and subtract through the same logic as `POST /api/pantry/:ingredientId/adjust`. Move that transaction into a function both can call rather than copying it.

## [ ] M4 — Recipes

- Guarded server-side fetch with SSRF tests
- JSON-LD extraction, tested against saved HTML fixtures from at least eight different recipe sites
- Claude line parsing with structured output; ingredient resolution; automatic creation of unreviewed ingredients
- `recipe_sources` cache; `llm_usage` metering; per-user and global caps
- Review-and-correct screen; paste-text import; manual entry; recipe list and detail

**Accept when:** ten real recipe URLs import with at most two wrong lines each; a second import of the same URL makes no LLM call; exceeding the cap degrades to manual entry with a clear message.

**Built (2026-12-29). Two of three criteria pass; the first has not been run, so the box stays unticked.**

- _Ten real URLs, at most two wrong lines each:_ **not run.** No Claude API key is configured, by the owner's choice for now, so the real model has never read a line. Everything around the call is tested with a stand-in reader, and the request itself is type-checked against the installed SDK, but the prompt in `apps/api/src/llm/lineReader.ts` is untried. To run it: put `ANTHROPIC_API_KEY` in `.env`, restart the stack, import ten recipes, and count the lines that need correcting on the review screen. Expect a round of prompt tuning; raise `READER_VERSION` with each prompt change so cached readings are not reused.
- _Second import makes no LLM call:_ passes. An API test imports one address three times (twice by one household, once by another with tracking parameters added) and sees one reader call, one page fetch and one `llm_usage` row. Repeated in a browser against a stand-in API.
- _Over the cap, manual entry with a clear message:_ passes. API tests cover the per-person daily limit, the monthly budget, an unconfirmed email address, a reader failure and no key at all: each returns the recipe with its lines as written and a reason, and none fails the import. The no-key case was walked in a browser at phone size against the real server: the server warns once at start, the import opens with "Automatic reading of ingredient lines is not set up on this server", and each line is filled in by hand.

What exists: guarded fetch (78 tests, including redirects to private addresses and DNS answers that mix public and private); JSON-LD extraction against reduced fixtures from 18 sites (50 tests); the reader, metering, caps and cache; recipe list, add (web address, pasted list, or typed by hand), review-and-correct, detail, edit and delete. 673 tests in all (API 340, web 60, shared 273).

Notes for later milestones:

- **Sites that refuse automated readers.** In a survey of 24 recipe sites through the real fetcher, Serious Eats, Simply Recipes and Cookie and Kate answered 403, and Allrecipes did so intermittently. The app keeps an honest User-Agent (decision 31); those sites get "paste the ingredient list instead", and the pasted recipe still links to the page.
- **Not tried on a real phone.** The review screen was walked in headless Chrome at 390 × 844. The owner should import or paste one recipe on their phone.
- **Unreviewed ingredients have no review path yet.** The reader can create catalogue rows with `reviewed = false` and no conversion facts. They are hidden from other households' search (decision 28) and compare as "check manually" until someone adds facts. Before public launch (M8) there needs to be a way to list, correct, merge and approve them; for now that is a SQL query and an edit to the seed file.
- **For M5:** a recipe line may be in a unit that cannot be compared for its ingredient (cups of spinach; decision 32), may have no amount ("salt, to taste"), or may have no ingredient at all. All three must land in "check manually" or be listed separately, never dropped. `canCompare` in `apps/web/src/recipes/recipeView.ts` is only a hint on the edit panel; the report must decide through `convertToDimension`.
- **Amounts read as decimals.** A tag shows "0.5 cups" for the recipe's "½ cup". Showing common fractions would be a change to `formatAmount` in `packages/shared`; worth doing once the report (M5) shows many amounts side by side.
- `searchIngredients` now takes the household id (it hides other households' unreviewed ingredients). M6's product mapping should call `findIngredients`, as recipe resolution does.
- Recipe images: `image_url` is stored but nothing shows it. Showing another site's image means hot-linking it; decide with the licence questions in M8.

## [x] M5 — Periods and the needs report

- Create and edit periods; add recipes with target servings; add extras
- The `needs` function in `packages/shared` with thorough unit tests
- Report screen: required, on hand, to buy, with status per row and separate sections for "check manually" and "assumed on hand"

**Accept when:** for a hand-worked example of three recipes against a known pantry, the report matches the hand calculation exactly, including one row that correctly lands in "check manually".

**Done (2026-12-29).** The example below is checked in three places: a unit test of `needs` with made-up catalogue facts, an API test against the real seed catalogue, and a walk through the screens in headless Chrome at phone size (390 × 844), where every row's text was compared with the hand calculation. **Not yet tried on a real phone.**

The example. Three recipes, two extras, a pantry of seven:

| Recipe | Serves | Planned for | Scale | Lines |
|---|---|---|---|---|
| Pancakes | 4 | 6 | × 1.5 | 2 cups flour, 2 eggs, 1½ cups milk, 2 tbsp butter, salt |
| Spinach rice | 2 | 2 | × 1 | 1 cup white rice, 2 cups spinach, 1 onion, 2 cloves garlic, 1 tbsp olive oil, salt to taste, 2 tbsp parmesan (optional) |
| Tomato chicken | 4 | 2 | × 0.5 | 1 lb chicken breast, 1 onion, 4 cloves garlic, 200 g spinach, 2 tbsp olive oil, 100 g flour, "1 (28 oz) can crushed tomatoes" (no ingredient chosen) |

Extras: 6 eggs, and "paper towels" as free text. Pantry: flour 0.5 lb, eggs 4, milk 1 gallon, butter 1 stick, yellow onion 1, spinach 150 g, olive oil 1 cup.

| Ingredient | By hand | Required | On hand | To buy | Status |
|---|---|---|---|---|---|
| All-purpose flour | 3 cups × 236.59 ml × 0.53 g/ml = 376.2 g, plus 50 g, is 426.2 g | 0.94 lb | 0.5 lb | 0.44 lb | Partly covered |
| Egg | 2 × 1.5 + 6 | 9 | 4 | 5 | Partly covered |
| Milk | 1.5 cups × 1.5; a gallon is 16 cups | 2.25 cups | 16 cups | none | Covered |
| Butter | 3 tbsp × 14.79 ml × 0.96 g/ml = 42.6 g; a stick is 113 g | 0.377 sticks | 1 stick | none | Covered |
| Olive oil | 1 tbsp + 2 tbsp × 0.5; a cup is 16 tbsp | 2 tbsp | 16 tbsp | none | Covered |
| Yellow onion | 1 + 1 × 0.5 | 1.5 | 1 | 0.5 | Partly covered |
| Garlic | 2 + 4 × 0.5 | 4 cloves | none | 4 cloves | Missing |
| White rice | 1 cup | 1 cup | none | 1 cup | Missing |
| Chicken breast | 1 lb × 0.5 | 0.5 lb | none | 0.5 lb | Missing |
| Spinach | 2 cups (no density for spinach, so cups cannot be counted) and 200 g × 0.5 = 100 g | shown as stated | 150 g | no number | **Check manually** |
| Salt | a staple with no pantry row | not compared | | | Assumed on hand |

Also listed, outside the rows: the crushed tomatoes line under "Not matched to an ingredient" (× 0.5), paper towels under "Other items", and the parmesan under "Optional, not counted". The report's headline reads "7 to buy, 2 to check, 3 covered".

What exists: `needs` (49 tests); period routes with the report endpoint (37 tests, including a 401 for each of the 11 routes and another household getting nothing from any of them); the Shopping tab with the period list, new and edit form, plan screen (recipe picker, servings stepper and panel, extras by ingredient or as free text) and the report screen (33 tests of its view logic). 792 tests in all (API 377, web 93, shared 322). Migration `0005_periods.sql` only adds tables and was applied to the dev database on 2026-12-29.

Notes for later milestones:

- **Done in M6: the cart is in `needs`.** As written at the time: Steps 4 and 5 of the calculation in `DATA_MODEL.md` (in cart, remaining) were left for the milestone that creates `cart_items`. Add a `cart` list to `NeedsInput` and `inCart` and `remaining` to each row; a cart amount that cannot be converted makes the row "check manually" like any other.
- **Done in M6: period status changes.** As written at the time: Every period is `planning`. The API does not accept a status from the client; starting to shop and finishing the trip should set it.
- **Done in M6: cooked recipes.** As written at the time: `period_recipes.cooked_at` exists and `needs` already leaves a cooked recipe out, but nothing sets it. See the M3 note on sharing the pantry adjustment.
- **Amounts still read as decimals.** The report shows "0.5 onions" and "0.377 sticks". The M4 note on fractions stands, and a count to buy could reasonably round up to a whole one; neither was done, so that what is shown is exactly what was calculated.
- **No "close enough" threshold.** Needing 0.94 lb with 0.93 lb on hand is "partly covered, buy 0.01 lb". Decide with real use whether a small shortfall should count as covered.
- **Optional lines are always left out.** `needs` takes `includeOptional`, but no screen sets it.
- **Not tried on a real phone.** The owner should plan one real week on their phone. The date boxes are the browser's own, so their look differs between iOS and Android.
- **Done in M6: the remaining list** reuses `layoutReport`. As written at the time: it should reuse `layoutReport` in `apps/web/src/periods/reportView.ts`, which already groups what is to buy by store section in walking order.

## [ ] M6 — Shopping mode

- Product lookup chain: override, global table, Open Food Facts, optional USDA
- Claude product-to-ingredient mapping, cached globally
- First-scan confirmation, then one-scan add
- Manual add by ingredient search for produce and unbarcoded items
- Cart view, remove from cart, remaining list grouped by store section
- Cart refetch so two shoppers stay in step
- Finish trip moves the cart to the pantry; mark cooked deducts from the pantry
- Carried over from M5: add the cart to `needs` (in cart, remaining), and move a period from planning to shopping to done

**Accept when:** a real shopping trip of 20 or more items is completed with the app, including at least one unknown barcode, one produce item and one variable-weight item.

**Built (2026-12-29); the box stays unticked until the owner has done that trip.** Everything in the list above exists and is tested, but the acceptance is a real trip in a real shop with a phone, which only the owner can do. Two things have also never happened: **the product mapper has never called the real model** (no API key is configured; it is tested with stand-ins, like the recipe reader in M4), and **USDA has never been asked** (no `USDA_API_KEY`; its reader is tested against the response shape in its documentation).

What was checked instead: a walk through the screens in headless Chrome at phone size (390 × 844) with a fake camera feed showing a barcode, against a stand-in product database, so nothing left the machine. In order: start shopping from the plan; add produce by tapping its row; scan a known barcode for the first time (the panel suggests the ingredient by name match and the package size read from the label), confirm it, scan it again (straight into the cart, no panel, product database not asked a second time); undo; tick, untick and tick a free-text extra; add to a check-manually row and see it stay "Check" with no verdict; add without scanning by search; have an amount in an incomparable unit refused; see a second shopper's add arrive within five seconds with no reload; scan a barcode nothing knows, name it, scan it again; scan a store-printed label, enter its weight, and be asked again on the next scan; remove a row; finish the trip and read the pantry (eggs 1 + 12 = 13, the rest as bought); mark Pancakes cooked and read the pantry again (flour 5 lb less 2 cups is 4.447 lb, eggs 11, milk 0.906 gallons). 91 checks, all passing.

What exists: the cart in `needs` (61 tests there); `totalsByIngredient`, `recipeUse` and `pantryAfterChange` in `packages/shared/src/stock.ts`; `parsePackageSize`; product routes and the lookup chain (26 route tests, 14 for the two outside sources, the mapper's answer checking); cart, finish and cooked routes (37 tests, including a 401 for each and another household getting nothing); the shopping screen with its view logic (20 tests). 916 tests in all (API 446, web 114, shared 356). Migration `0006_shopping.sql` only adds tables and was applied to the dev database on 2026-12-29.

For the owner's trip:

- Open the app on the phone at `https://<this computer's LAN IP>:5173`, plan a period, and press **Start shopping** on it. The phone must stay on the same network as this computer, which a shop will not allow: either tether the computer to the phone, or wait for hosting (M8). A dry run at home with 20 packages from the cupboard exercises everything except the walking.
- With no API key, a barcode Open Food Facts knows is suggested an ingredient only when its name closely matches a catalogue name; otherwise the panel asks. That is one search per product, once per household.
- Set `USDA_API_KEY` (free, from api.data.gov) to try the second source. `docker compose up -d` after changing `.env`.

Notes for later milestones:

- **Offline (M7).** A cart add is already idempotent: the row id comes from the phone and a repeat is answered with the cart as it stands. The outbox can replay adds as they are. A scan of an unconfirmed barcode needs the network once (to look it up and to save the confirmation); the list of confirmed barcodes is what M7 should cache when shopping mode opens. The web app keeps confirmed lookups in memory for the session only.
- **Polling, not push.** Both the list and the cart refetch every five seconds while the screen is open and the tab is visible. Two shoppers adding the same thing in the same five seconds both succeed, and both rows show; nothing warns them.
- **Lookups are rate-limited in memory** (300 an hour per person), like imports. The not-found memory for outside sources (ten minutes) is in memory too. Both reset when the API restarts and are per-process; revisit with hosting (M8).
- **A cooked recipe cannot be un-cooked, and a finished trip cannot be un-finished.** Both say so before they act. Fixing a mistake means editing the pantry by hand.
- **Cooking does not know about substitutions or leftovers.** It takes exactly what the recipe states, scaled. A line that could not be taken out is listed with the reason so the person can adjust by hand.
- **A period goes back to `shopping` if something is added after the trip was finished,** and to `done` when finished again. There is no way to set status by hand, and nothing yet hides or archives a done period.
- **Open Food Facts quantity text is free text.** `parsePackageSize` reads the common forms ("38 oz", "6 x 330 ml", "1 lb 4 oz") and returns nothing for the rest, so the person types the size. Real packages will show which forms are missing.
- **Product names are shown as the outside database gives them,** including odd capitalisation and languages. Nothing cleans them.
- **The M5 notes on decimals and "close enough" still stand,** and matter more in the shop: 0.44 lb of flour left to get is satisfied by any bag.

## [ ] M7 — Offline tolerance and PWA

- Service worker and web manifest; installable
- Shopping data cached when shopping mode opens
- Outbox with idempotent replay; unresolved-scan queue
- Visible connection state

**Accept when:** with the phone in airplane mode for two minutes mid-trip, known items still scan to the cart, and everything syncs without duplicates on reconnect.

**Built (2026-12-29); the box stays unticked until the owner has done that on a phone.** Everything in the list above exists and is tested, but the acceptance names a phone in airplane mode, which only the owner can do. One part cannot be tried on a phone at all until hosting (M8): **a browser will not run a service worker from a site whose certificate it does not trust**, and the development server's certificate is self-signed. So on the owner's phone today the app carries on through a lost connection, but cannot be reopened or reloaded without one. The service worker was checked on this computer only, against the production build.

What was checked instead: two walks in headless Chrome at phone size with a fake camera, the browser's network switched off and on the way airplane mode does, against a stand-in product database, so nothing left the machine. After each step the server's cart was read from outside the browser and compared with the screen.

- **Development server, as the owner's phone will use it (61 checks, all passing).** Open shopping mode with a connection (the trip, the confirmed barcodes and who is signed in are kept on the phone). Add a row; scan a barcode the household confirmed before. Network off: the screen says so within seconds and says how old the list is; the same barcode scans straight into the cart; a row is added by tapping it on the list; a free-text extra is ticked; a row the server holds is taken out; a row is added and undone. The list follows all of it, each unsent row says "Not sent yet", the strip counts four changes, and the server has heard none of them. Search says it needs a connection. Network on: everything is sent, the server's cart is exactly what the phone showed (four rows, four ids, the amounts entered), and the trip can be finished. Then the case that makes duplicates: the server acts on an add but its answer is dropped on the way back. The phone sends the same change again; the server has it once. Finish the trip: flour 10 lb, eggs 13, milk 1.5 cups, each bought thing in the pantry once.
- **Production build with the service worker (87 checks, all passing).** All of the above, and: the worker keeps the app's files (the barcode reader among them) and nothing from the API; the page is reloaded with no connection and comes back with the same list, cart and unsent changes; the browser is closed, and the app is opened with no connection at all, as the person who was signed in; a barcode nobody has confirmed is scanned, kept, survives a reload, is looked up when the connection returns, is named by the person, and goes in the cart under the id it was kept with; the manifest reads cleanly, the icons are the sizes they claim, and Chrome reports no installability errors.

The walks found three faults, all fixed: the app sat on "Loading…" when the request asking who is signed in hung instead of failing (it now opens at once for the person last signed in, and that request has a time limit); the barcode decoder was downloaded only when the camera first opened, so losing the signal before the first scan meant no scanning (it is now fetched as shopping mode opens, and kept for the life of the page); and one person's unsent changes could have been sent under the next person's session on a shared phone (an outbox now sends only while its owner is the one signed in).

What exists: `GET /api/periods/:id/trip` and `GET /api/products/confirmed` (13 new API tests, including the phone's list agreeing row for row with `/needs`, repeats of every change being harmless, a 401 for each and another household getting nothing); `tripReport` and `needsPlanSchema` in `packages/shared/src/trip.ts` and `needs.ts` (7 tests); in the web app, the connection state, the API client's "no answer" rule (10 tests), what is kept on the phone (8), the outbox (29), the cart row shown before the server has it and the connection wording (8 more view tests), and the service worker (10 tests, run against stand-ins for the browser's cache). 1,001 tests in all (API 459, web 179, shared 363). No migration: nothing in the database changed.

For the owner's test:

- On the phone, open `https://<this computer's LAN IP>:5173`, plan a period, press **Start shopping**, and scan and confirm two or three packages. Then airplane mode. Scan the same packages again, tap a row on the list to add it, tick an extra, take something out. Wait two minutes. Airplane mode off (the phone must rejoin this computer's network). Within a few seconds the strip above the tabs goes and "Not sent yet" leaves every row. Compare the cart with what you did.
- **Do not reload or close the page while in airplane mode.** With the development server there is no service worker (see above), so the page cannot be loaded again until the connection is back. Nothing is lost if you do: the unsent changes are kept and sent the next time the page opens with a connection.
- When the connection returns, the development server reloads the page by itself (its live-reload client does that). That is expected, and the trip comes back as it was.
- A barcode scanned for the first time in airplane mode is listed under "Scanned with no connection". When the connection is back, tap it to say what it is.

Notes for later milestones:

- **Hosting (M8) is what turns the service worker on for a phone.** `npm run build -w @grocery-track/web` writes `apps/web/dist` with `sw.js` in it. The production server must answer every screen's address with `index.html`, and must not let `sw.js` or `index.html` be cached for long (the files under `assets/` have their contents in their names and can be cached for ever). Then repeat the airplane-mode test on the hosted site, including closing the app and opening it with no connection.
- **An old copy of the app can talk to a newer server.** A new version is fetched in the background and takes over only when every window of the app has been closed (decision 67). Until then the old pages call the new API. Keep API changes compatible with the previous web version, or add a version check, before the first real deploy after launch.
- **Only shopping works without a connection.** The pantry, recipes, the plan and the report need the server and show their usual error without it. Finishing a trip and marking a recipe cooked need a connection by design (decision 66).
- **No ingredient search without a connection** (decision 65): tap the row on the list instead. Something not on the list cannot be added by hand until the connection is back.
- **Storage is the browser's, and a browser may clear it.** What is kept is small (one trip, up to 2,000 confirmed barcodes, the unsent changes). iOS keeps a home-screen app's storage separate from Safari's, so the person signs in again after installing, and may clear a site's storage after weeks without use; unsent changes that old would go with it.
- **Two tabs share one outbox loosely.** Each notices the other's changes, and a change sent twice is harmless, but two tabs editing the same trip with no connection is not a case that was tested. A phone has one.
- **The screen asks for the trip every five seconds whether or not there is a connection.** Without one the request fails at once and costs nothing; on a weak signal it is given eight seconds.
- **A finished trip's request has no time limit.** On a hanging connection the button waits. Finishing twice adds nothing the second time (decision 51), so pressing again is safe.

## [ ] M8 — Public launch readiness

- Rate limiting on all routes; origin checks
- Account deletion and data export
- Privacy policy and terms pages; Open Food Facts attribution
- Production Compose profile with reverse proxy and HTTPS; error logging
- Deploy to the owner's DigitalOcean droplet: images built off the droplet and pulled, firewall rules, nightly database backup copied off the droplet
- Email provider account, sending domain with SPF and DKIM, real verification and reset emails
- Spend limit set on the Claude Console workspace
- Carried into v1 by the owner on 2027-01-01, not built yet: scan a package into the pantry (decision 69); amounts as fractions and whole counts (decision 70); a shortfall of 10% or less shown as "just short" and counted as covered (decision 71); rename what people see to Pocket Pantry, at `pantry.benjafo.com` (decision 72)

**Accept when:** the app runs on its public URL, a stranger can sign up and complete flows 1–5 from `PRODUCT.md`, and the security checklist in `ARCHITECTURE.md` is fully ticked.

---

## After v1 (not planned in detail)

- PLU sticker lookup for produce
- Promoting widely agreed product overrides to the global catalogue
- LLM extraction for recipe pages with no structured data
- Google or Apple sign-in alongside email and password
- Server-sent events instead of polling for the shared cart
- Multiple households per user
