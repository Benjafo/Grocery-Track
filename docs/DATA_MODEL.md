# Data model

Postgres. Primary keys are UUIDs unless stated. Amounts are `numeric(12,3)`. Every table has `created_at`; mutable tables also have `updated_at`. Enable the `pg_trgm` extension for ingredient matching.

## Units and quantities

### Three dimensions

| Dimension | Base unit | Accepted units |
|---|---|---|
| mass | gram (`g`) | g, kg, oz, lb |
| volume | millilitre (`ml`) | ml, l, tsp, tbsp, fl oz, cup, pint, quart, gallon (US measures) |
| count | each | The only count unit is `each`. What is being counted is the ingredient's **count label** (clove, egg, bunch, can), one per ingredient. "2 cloves" is understood for garlic because its label is "clove"; "1 head" of garlic is an unknown unit and is not guessed at. |

### Rules

1. Every stored amount is a pair `(amount, unit)` plus the same value normalised to its dimension's base unit.
2. Each ingredient has a **default dimension**. Pantry totals, required totals and cart totals are compared in that dimension.
3. Converting between dimensions needs per-ingredient facts:
   - mass ↔ volume uses `density_g_per_ml` (flour is about 0.53, water 1.0).
   - count ↔ mass uses `unit_weight_g` (one medium onion is about 150 g).
   - count ↔ volume goes through mass, so it needs both facts (one stick of butter is about 8 tbsp).
4. If a needed fact is missing, the conversion **fails explicitly**. The affected row in the needs report gets the status "check manually" and shows both amounts in their original units.
5. Phrases with no quantity ("salt to taste", "oil for frying") are stored with a null amount and count as required-but-unquantified: the report lists the ingredient as needed if the pantry has none.
6. All of this is implemented once, in `packages/shared/src/units`, with unit tests covering each conversion path and each failure path. `convertToDimension` and `convertToUnit` return either an amount or the reason they failed (`invalid_amount`, `missing_density`, `missing_unit_weight`); `parseQuantity` reads typed text such as "1 1/2 cups" and fails with `empty`, `invalid_amount` or `unknown_unit`. Ranges ("2-3") and decimal commas ("1,5") are refused, not interpreted.
7. A fact that is zero, negative or absent counts as unknown. A typical-value fact (an onion's weight) is an accepted approximation; a fact that varies too much to be typical (the weight of "a can" of diced tomatoes, the density of "salt") is left out so the conversion fails.

## Global catalogue tables

Written only by the server (seed data, lookups, LLM output).

### `ingredients`
| Column | Type | Notes |
|---|---|---|
| id | uuid | |
| name | text, unique | Singular, generic: "yellow onion", "all-purpose flour" |
| category | text | Store section: produce, dairy, meat, bakery, pantry, frozen, household, other |
| default_dimension | enum | mass, volume, count |
| count_label | text, null | "clove", "bunch"; only for count-capable ingredients |
| density_g_per_ml | numeric, null | |
| unit_weight_g | numeric, null | |
| assume_on_hand | boolean | Default true for salt, water, black pepper and similar |
| reviewed | boolean | False when created automatically from LLM output |

### `ingredient_aliases`
| Column | Type | Notes |
|---|---|---|
| alias | text, primary key | Lower-cased: "scallion", "green onion", "spring onion" |
| ingredient_id | uuid | |

Trigram index on `alias` and on `ingredients.name`. Both columns are constrained to lower case, and an alias belongs to exactly one ingredient. An ingredient's own name is not repeated as an alias; search looks in both places.

**Seed data.** The starting catalogue is `apps/api/src/catalogue/seedIngredients.ts`. `syncCatalogue` copies it into the database every time migrations run (`npm run db:migrate`, and so on every start of the dev stack and every deploy). For seed ingredients the file is the source of truth: a database edit to one is overwritten on the next sync, so change the file instead. The sync never deletes anything, and leaves alone ingredients and aliases that are not in the file.

**Search** (`GET /api/ingredients?q=`) ranks an exact name or alias first, then names starting with the query, then names where a later word starts with it, then anything with trigram similarity of 0.3 or more. Each ingredient is returned once, with `matchedAlias` set when it was found by another name.

### `products`
What an outside product database said about a barcode, and what the product mapper made of it. Shared by every household; written only by the lookup chain, never on a user's say-so.

| Column | Type | Notes |
|---|---|---|
| gtin | text, primary key | 14 digits, as `normalizeGtin` gives it (a check constraint enforces the form) |
| name, brand | text, null | As the source gives them |
| quantity_text | text, null | The package size as printed: "38 oz" |
| ingredient_id | uuid, null | The mapper's choice. Null: not mapped yet, or mapped to nothing |
| package_amount, package_unit | null allowed | The mapper's package size, kept for when `quantity_text` cannot be read by rule |
| mapper_version | int, null | `MAPPER_VERSION` of the mapping. Null until the mapper has answered; an older number means it is asked again |
| source | enum | open_food_facts, usda |
| raw | jsonb | The fields kept from the source's answer |
| fetched_at | timestamptz | |

A store-printed code is never stored here (decision 46). A barcode no source knows gets no row; a household's own answer for it lives in `product_overrides`.

### `recipe_sources`
Global cache of recipe pages that have been fetched, and of how their lines were read. Never holds a recipe's method, and never holds pasted text.

| Column | Type | Notes |
|---|---|---|
| url_hash | text, primary key | SHA-256 of the reader version (`READER_VERSION`) and the normalised URL (fragment, credentials and tracking parameters removed) |
| url | text | The normalised URL |
| title, image_url | text | `image_url` is stored but not shown anywhere yet |
| servings | numeric, null | |
| lines | jsonb | The page's ingredient lines as written (array of strings) |
| parsed | jsonb, null | The reader's answer: per line, a list of entries or null. Null until a reading succeeds, so a page fetched with no key or over a cap is read later without another fetch |
| fetched_at | timestamptz | |

## Accounts

### `users`
`id`, `email` (unique, stored lower-cased), `password_hash` (argon2id), `email_verified_at` (null until verified), `display_name`, `household_id`.

### `sessions`
`id` (SHA-256 of the random token in the cookie), `user_id`, `expires_at`. Sessions last 30 days.

### `email_tokens`
Single-use links for verification and password reset. Only the hash of the token is stored.

`token_hash` (primary key), `user_id`, `kind` (verify_email, reset_password), `expires_at`, `used_at`.

### `households`
`id`, `name`.

### `household_invites`
`id` (primary key), `token_hash` (unique), `household_id`, `created_by`, `expires_at`, `used_at`.

The secret in the link is shown once, when the invitation is created; only its hash is stored. The separate `id` is what the app uses to list and cancel invitations, so the secret never has to be sent again. Invitations last seven days and work once. Accepting one moves the user to the inviting household and deletes the household they left if it has no members.

## Household tables

All carry `household_id` and are only reachable through household-scoped query helpers.

### `pantry_items`
One row per ingredient per household.

| Column | Type | Notes |
|---|---|---|
| household_id, ingredient_id | | Composite primary key |
| amount, unit | | As last entered, for display. Never negative. |
| base_amount | numeric | The same amount in the base unit of the ingredient's default dimension (g, ml or each). Never null, never negative. |

A pantry amount is only accepted in a unit that can be converted to the ingredient's default dimension (`usableUnits(ingredient)` in the shared package). Spinach has no density, so cups of spinach are refused with a message naming the units that work. This is what lets `base_amount` be non-null and every pantry row be comparable.

Adding to a row (`POST /pantry/:ingredientId/adjust`) converts the added amount to the base unit, adds it to `base_amount`, and rewrites `amount` in the unit the row already had. The row is locked while this happens, so two people adjusting at once both count. The result stops at zero. A row at zero stays in the pantry, shown as "Out", until it is removed.

Finishing a trip and marking a recipe cooked change the pantry the same way, through the same function (`changePantry`, decision 53). It trusts `base_amount` only while it still agrees with `amount` and `unit`.

`base_amount` is calculated when the row is written, so it can be out of date after a catalogue correction. The needs report does not read it: it converts `amount` and `unit` afresh (decision 37).

### `product_overrides`
A household's own answer for a barcode. Wins over `products`.

`household_id`, `gtin` (composite primary key), `ingredient_id`, `package_amount`, `package_unit`, `confirmed_at`.

A row here also records that the household has confirmed this barcode, so later scans skip the confirmation prompt. Without a row, the cart refuses a scan of that barcode (decision 44). The package size must be in a unit that can be compared for the ingredient, like a pantry amount. Saving one never changes `products` (decision 45).

### `recipes`
`id`, `household_id`, `title`, `source_url` (null for manual), `image_url`, `servings`, `notes`, `created_at`, `updated_at`. No instructions column, on purpose (rule 7).

### `recipe_ingredients`
| Column | Type | Notes |
|---|---|---|
| id | uuid | |
| recipe_id | uuid | Deleting the recipe deletes its lines |
| household_id | uuid | The same household as the recipe. Repeated here so every query on this table goes through `ownedBy` like any other household table |
| position | int | Order on the page |
| raw_text | text | The original line, always kept |
| ingredient_id | uuid, null | Null if unresolved |
| amount, unit | null allowed | Both null means unquantified ("salt, to taste"); a check constraint keeps them null together, and `amount` above zero. The unit is the recipe's own and may be one that cannot be compared for this ingredient (decision 32) |
| preparation | text, null | "finely diced" |
| optional | boolean | Optional lines are excluded from the report by default |

### `periods`
`id`, `household_id`, `name`, `starts_on`, `ends_on` (dates, the last not before the first), `status` (planning, shopping, done), `created_at`, `updated_at`.

`status` starts as planning and is not accepted from the client. Putting anything in the cart sets it to shopping; finishing the trip sets it to done. Adding to the cart of a done period sets it back to shopping.

### `period_recipes`
| Column | Type | Notes |
|---|---|---|
| period_id, recipe_id | uuid | Composite primary key: a recipe is planned once per period. Deleting either deletes the row (decision 43) |
| household_id | uuid | The same household as the period, repeated so queries go through `ownedBy` |
| servings | numeric, null | The target, used to scale. Null means as written. Only accepted when the recipe states its own servings (decision 36) |
| cooked_at | timestamptz, null | Null until cooked. Set once by `POST .../cooked`, never cleared (decision 52) |
| created_at | timestamptz | Order on the plan screen |

### `period_extras`
Non-recipe items.

| Column | Type | Notes |
|---|---|---|
| id | uuid | |
| period_id, household_id | uuid | As above |
| ingredient_id | uuid, null | Null for a free-text item |
| label | text, null | The free text. A check constraint requires exactly one of `ingredient_id` and `label` |
| amount, unit | null allowed | Null together. Only for an ingredient, and only in a unit that can be compared for it (decision 42) |

### `cart_items`
What went in the cart on a trip. Rows are added, marked removed, or marked stocked; never changed otherwise and never deleted (decision 50).

| Column | Type | Notes |
|---|---|---|
| id | uuid | Generated on the client; doubles as the idempotency key |
| period_id, household_id | uuid | The household repeated so queries go through `ownedBy` |
| ingredient_id | uuid, null | Null only for a free-text extra |
| extra_id | uuid, null | The free-text extra this row ticks off. A check constraint requires exactly one of `ingredient_id` and `extra_id` |
| gtin | text, null | The barcode scanned. Null when typed in |
| packages | int | Number of packages, 1 to 99 |
| amount, unit | null allowed | The row's total (packages × package size, or as typed), in a unit comparable for the ingredient. Null only for a free-text extra |
| added_by | uuid, null | User. Null once that person's account is gone |
| removed_at | timestamptz, null | Set when it was taken back out |
| stocked_at | timestamptz, null | Set when finishing the trip moved it to the pantry |
| created_at | timestamptz | Order in the cart, newest first |

The cart a shopper sees is the rows with neither time set. At most 1,000 rows per period.

## Metering

### `llm_usage`
`id`, `user_id`, `household_id`, `kind` (recipe_parse, product_map), `model`, `input_tokens`, `output_tokens`, `cost_micro_usd`, `created_at`. Read before each call to enforce the per-user daily caps and the global monthly budget.

One row per attempt, written after the call whether it succeeded or not (decision 29). `user_id` and `household_id` become null when the account or household is deleted, so the month's spending total survives. Cost is worked out from the price table in `apps/api/src/llm/usage.ts`.

## The needs calculation

A pure function in `packages/shared`:

```
needs({ recipes, extras, pantry, ingredients, cart, cartExtraIds }, options) → { rows, unmatched, otherItems, optionalSkipped }
```

It lives in `packages/shared/src/needs.ts`. `GET /periods/:id/needs` gathers the lists for one household and calls it; the web app only lays the result out.

For each ingredient:

1. **required** = sum over the period's uncooked recipes of each line's amount × (target servings ÷ recipe servings), plus extras, converted to the ingredient's default dimension. No target means × 1.
2. **on hand** = the pantry's amount and unit, converted afresh (decision 37).
3. **to buy** = max(required − on hand, 0), in the unit the row is shown in (decision 39).
4. **in cart** = sum of the cart rows that are neither removed nor already moved to the pantry, in the row's unit.
5. **remaining** = max(to buy − in cart, 0), from the amounts as shown.
6. **status** = covered, partly covered, missing, check manually, or assumed on hand. The cart does not change it.
7. **outstanding** = whether the shopper still has something to do about the row: true while remaining is above zero, and always for "check manually" (decision 54).

Any failed conversion makes the row "check manually": it has no to-buy number, and each amount is kept as it was stated (`parts`), with the reason it could not be counted. The same goes for an amount that cannot be scaled (decision 36) or read.

Besides the rows:

- **unmatched**: recipe lines with no ingredient chosen, with the scale that would apply.
- **otherItems**: free-text extras, each with `inCart` true once it has been ticked off on a trip (it stays ticked after the trip is finished).
- **optionalSkipped**: optional lines, which are left out of the sums unless `includeOptional` is set.

An ingredient needed in no stated amount has `required` null and `unquantified` true (decision 40); any of it in the cart is enough. A staple with no pantry row is "assumed on hand" (decision 38). A cart amount that cannot be converted makes the row "check manually" like any other amount. An ingredient that is in the cart but not on the plan has no row: the cart screen lists it, and finishing the trip stocks it.

The shopping screen does not ask for this report. It asks for the trip (`GET /api/periods/:id/trip`): the inputs above, less the cart, as `plan`; the cart as the rows the screen shows; and `stockedExtraIds`, the extras ticked on trips already finished. The phone adds its own unsent changes to the cart and calls the same function (`tripReport` in `packages/shared/src/trip.ts`, decision 57). An amount that could not be read is `NaN` in the calculation and `null` beside a unit in JSON; `needsPlanSchema` restores it (decision 58).

## Kept on the phone

Nothing here is in Postgres. It is the browser's local storage for the site, under the prefix `grocery-track:v1:`, and exists so that a shopping trip survives a lost connection (M7, decision 62). Each value is checked against its schema when read; one that does not fit is treated as absent.

| Key | Holds | Removed |
|---|---|---|
| `me` | The `/api/me` answer for whoever last signed in here | At sign-out, or when the server says the session has ended |
| `<user>.<household>:trip:<period>` | The last trip answer for the one period being shopped, and when it was fetched. Opening another period's shopping screen replaces it | At sign-out |
| `<user>.<household>:confirmed` | The household's confirmed barcodes, as `GET /api/products/confirmed` gave them (at most 2,000, most recent first), plus any confirmed since | At sign-out |
| `<user>.<household>:outbox` | Cart changes not yet answered by the server, in order; barcodes scanned with no connection; refusals not yet dismissed | Each entry when the server answers for it. Kept through sign-out, and sent only when the same person is signed in again (decision 63). Removed if the person joins another household |

An outbox entry is either an add (the request body exactly as it will be sent, and the cart row as shown meanwhile) or a removal (the row's id and name). Both carry the period id and the cart row id, which is the idempotency key (decision 50).

## State changes

| Event | Effect |
|---|---|
| Confirm a barcode | Upsert the household's `product_overrides` row |
| Scan or manual add | Insert a `cart_items` row; set the period's status to shopping. A scan needs the override; its amount is packages × the override's package size |
| Take back out | Set `removed_at` on the row |
| Finish trip | In one transaction: for each ingredient, add the cart total to `pantry_items` (creating the row in the cart's unit if there is none); set `stocked_at` on those rows and on ticked extras; set status to done. Rows that cannot be converted are left in the cart and reported (decision 51) |
| Mark recipe cooked | In one transaction: subtract the scaled recipe amounts from `pantry_items`, never below zero and never creating a row; set `cooked_at`. Lines that took nothing are reported with the reason (decision 52) |
| Edit pantry | Set: overwrite the row. Add or quick adjust: add a signed amount, in any comparable unit, to the row (see `pantry_items`) |
