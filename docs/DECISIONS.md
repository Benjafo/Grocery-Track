# Decisions

## Decided

Decided in the planning session on 2026-12-28. Change these only if the owner asks.

| # | Decision | Why |
|---|---|---|
| 1 | **Public product**, not a personal tool. | Owner's choice. Drives accounts, household isolation, rate limits and cost caps. |
| 2 | **React + Postgres + Docker.** A plain React single-page app (Vite), not Next.js; a separate Node API. | Owner's choice of "standard React with Postgres and Docker". |
| 3 | **No recurring cloud bill.** Avoid managed services that charge monthly; prefer things that run in the Compose stack. | Owner's constraint. |
| 4 | **LLM parsing with Claude, paid from the owner's plan API credits.** `claude-haiku-5-5` by default, configurable. | Rule-based parsers make too many errors on real recipe text. At about $0.001 per recipe the cost is small, and hard caps make it bounded. See the cost model in `ARCHITECTURE.md`. |
| 5 | **Offline: tolerate brief drops**, not full offline. | Owner's choice. |
| 6 | **The household owns the data**; users belong to one household in v1. | A pantry is shared by the people who live together. |
| 7 | **User corrections are household overrides, never global writes.** | In a public product one user must not be able to corrupt the shared catalogue. |
| 8 | **Uncertain quantities are shown as uncertain.** Failed unit conversions surface as "check manually". | A wrong number in a shopping list is worse than an honest gap. |
| 9 | **Recipe instructions are not stored or shown.** Ingredients, title and link only. | Keeps the app clear of republishing other sites' content. |
| 10 | **Scanner proof happens in M0.** | Camera scanning on the owner's actual phone is the one thing that cannot be verified from a desk. |
| 11 | **Email and password sign-in only.** No Google or other third-party sign-in in v1. | Owner's choice. Requires verification and password-reset emails, sent through a transactional email provider's free tier. |
| 12 | **Hosted on the owner's existing DigitalOcean droplet.** | Owner's choice. Already paid for, so it adds no new bill. |
| 13 | **Deployment inputs are configuration, not design.** The owner supplies credentials (email provider API key, Anthropic API key, droplet access) at deploy time. The code stays provider-neutral: email goes through one `sendEmail` function with the provider chosen by environment variable. | Owner's choice. Nothing before M8 depends on which email provider or droplet size is used. |
| 14 | **Sign-up does not sign the user in, and answers the same whether or not the email is already registered.** An existing address gets a "you already have an account" email instead. Sign-in and password reset are equally silent about which emails exist. | A public sign-up form must not let anyone test which email addresses have accounts. The cost is one extra step (sign in after signing up). |
| 15 | **Sign-in locks an email address for 15 minutes after 10 attempts**, right password or not, and each IP address gets 30 attempts per 15 minutes. | Stops password guessing. The trade-off: someone who knows a user's email can lock that user out for 15 minutes at a time. Accepted for v1; revisit at M8 if it is abused. |
| 16 | **Cross-site request protection is `SameSite=Lax` cookies plus an Origin-must-match-Host check** on every state-changing request, with no CSRF token. | Enough for a same-site app, and nothing for the client to manage. It requires every proxy in front of the API to pass the `Host` header through unchanged (the Vite dev proxy does; the M8 reverse proxy must). |
| 17 | **API tests run against a real Postgres database** (`grocery_test`, created and migrated automatically on the dev server), not a mock. | Household isolation and the sign-in flows are database behaviour; a mock would not catch a missing household filter. The cost: `npm test` needs the database container running. |
| 18 | **The seed ingredient catalogue is a file synced into the database after every migration run**, not rows written inside a migration. The file wins over database edits for the ingredients it lists; the sync never deletes. | The catalogue will be corrected many times. A file can be edited and re-synced; rows frozen inside an old migration cannot. Not deleting protects household data that points at an ingredient. |
| 19 | **A conversion fact that is not dependable is left out**, so the app says "check manually". Typical values (an onion is about 150 g) are accepted approximations; values that vary too much (a "can" of diced tomatoes, the density of "salt", a "bunch" of herbs) are not stored. | Decision 8 applied to the seed data: a missing fact is visible, a wrong one is not. |
| 20 | **Count has one unit, `each`, plus one counting word per ingredient** (clove, stick, can). Other counting words ("head" of garlic, "pinch") are unknown units and fail. | Keeps count conversions to a single unit weight per ingredient, with no hidden guesses about what a "head" or "handful" weighs. |
| 21 | **A pantry amount is accepted only in a unit that can be compared with the ingredient's default dimension.** Cups of spinach (no density) are refused, with a message naming the units that work; the screen only offers the usable units. | Decision 8 applied at the point of entry. It guarantees every pantry row has a base amount, so the needs report never meets a pantry row it cannot compare. The cost: a user cannot record an amount in a unit the catalogue has no fact for. |
| 22 | **Adding to the pantry keeps the row's existing unit.** 2 cups of flour plus 1 lb shows as 5.62 cups, not 704 g or 1.55 lb. "Set what you have" replaces both amount and unit. | The unit someone first chose is the one they think in for that ingredient. |
| 23 | **An ingredient at zero stays in the pantry, shown as "Out"**, until it is removed on purpose. | Stepping down to zero by accident should be one tap to undo, and a staple that has run out is useful to see. |
| 24 | **Visual style: a grocery shelf.** Amounts are yellow shelf-edge labels in a condensed face (Sofia Sans Condensed, self-hosted); store sections carry a fixed aisle colour; everything else is plain navy on cool paper with hairlines, no cards or shadows. | M3 was to set the style for the rest of the app. The amount is what every screen is about, so it gets the one loud treatment. Self-hosting the font keeps decision 3 (no outside services) and works on a poor connection in a store. |
| 25 | **The amount panel opens from the top of the screen**, not as a bottom sheet. | On a phone the keyboard covers the bottom half; a panel at the top keeps the amount, the unit buttons and the Add button all visible while typing. |
| 26 | **The app runs without a Claude API key.** The server logs one warning at start and never calls the LLM; recipes still import, with each line shown as written and filled in by hand. (Owner, at the start of M4.) | Development, tests and a first deployment should not depend on a paid key, and "no key" is the same path as "over the cap", so it is exercised constantly. |
| 27 | **The model never supplies a density or unit weight.** An ingredient created from a recipe line gets a name, category, dimension and counting word only, and is marked unreviewed. This replaces the earlier plan in ARCHITECTURE ("density or unit weight" from the model). | A guessed density turns into a confident, wrong quantity (rule 3, decision 19). Without facts the ingredient compares as "check manually", which is honest. |
| 28 | **An unreviewed ingredient is searchable only by households that already use it** (in a recipe or the pantry). Recipe resolution can still match it by exact name, so two households importing the same page share one row. | Model output should not appear in every user's search box before a person has looked at it; exact-name reuse stops duplicates piling up. |
| 29 | **Every call to the reader is recorded in `llm_usage`, including failures.** A failure with no token count costs zero but still counts toward the person's daily limit. | A failing call can still be billed, and a loop of failures must not be free to repeat. |
| 30 | **The recipe cache holds the page's ingredient lines and their reading, keyed by address and reader version. Pasted text is never stored outside the household's own recipe.** A page first imported with no key is read once a key exists, without being fetched again; a failed reading is not cached. | The lines are needed to re-read after a prompt change; pasted text is private input with no address to share it under. |
| 31 | **Recipe pages are fetched with an honest User-Agent** (`GroceryTrack/0.1 (recipe import)`), not a browser's. Sites that refuse get "paste the ingredient list instead". | Pretending to be a browser to get past a site's refusal is not something a public product should do, and pasting always works. |
| 32 | **A recipe line keeps the unit the recipe states, even one the app cannot compare for that ingredient** (cups of spinach). The edit panel says so; the needs report will show "check manually". This differs from the pantry (decision 21) on purpose. | The pantry is the person's own estimate and can be asked for in another unit; a recipe says what it says, and changing it would be inventing data. |
| 33 | **The reviewed catalogue's names are sent with every reading**, so the model answers "scallion" where the page says "green onions". Matching then needs an exact name or a similarity of 0.7 or more against a reviewed ingredient. | Far fewer near-duplicate ingredients than resolving free text afterwards. It roughly doubles the input tokens (about 433 names today); switch to a per-recipe shortlist if the catalogue passes a few thousand. |
| 34 | **Limits, all set by environment variables:** 20 automatic readings per person per rolling 24 hours, US$10 of LLM spend per calendar month (UTC) across everyone, and 30 import attempts per person per hour whether or not the LLM is used. Past any of them the import still works, by hand. | The monthly figure is a tenth of the owner's credit; the daily one is A5. A model the price table does not know is costed at the dearest listed price, so the budget errs toward stopping. |
| 35 | **Amounts below 1 are shown to three decimal places** (0.125 tsp, not 0.13), and the edit box holds the stored number, not the rounded one. | An eighth of a teaspoon shown as 0.13, then saved back as 0.13 by pressing Done, is a quietly changed quantity. |

## Assumed, pending the owner's confirmation

These were chosen to keep planning moving. Each is cheap to change before the milestone named.

| # | Assumption | Alternative | Decide before |
|---|---|---|---|
| A1 | **TypeScript**, not plain JavaScript. | Plain JS with JSDoc. | M0 |
| A2 | **Fastify + Drizzle** for the API and database layer. | Express; Prisma or Kysely. | M0 |
| A3 | **Unverified accounts cannot use LLM-backed features.** Built this way in M4: an unconfirmed account can import, but its lines are not read automatically. | Allow everything before verification and rely on caps alone. | Still cheap to change |
| A4 | **US and metric units, English-language recipes.** | Other locales. | M2 |
| A5 | **Per-user caps of 20 recipe imports and 100 new barcodes a day.** The recipe half is built (decision 34, `LLM_RECIPE_READS_PER_USER_PER_DAY`); the barcode half comes with M6. | Tune after real use. | M6 |

## Open

| # | Question | Notes | Needed by |
|---|---|---|---|
| O2 | **Is the plan's API credit linked to the right Claude Console account?** | The app's API key and the plan's monthly credits must be in the same Console organisation. Only a real choice if the owner has more than one. Credits arrive monthly and do not roll over. | Before the owner adds a key (M4 was built without one; decision 26) |
| O3 | **Open Food Facts licence.** | The data is under ODbL. Confirm what attribution and share-alike mean for a cached product table in a public app. | M8 |
| O4 | **Product name and domain.** | "Grocery Track" is the working title. | M8 |
| O5 | **Is there ever a paid tier?** | Not in v1. If yes later, it changes how caps are set per user. | After v1 |
