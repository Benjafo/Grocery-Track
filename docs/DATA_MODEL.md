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
| Column | Type | Notes |
|---|---|---|
| gtin | char(14), primary key | Normalised, zero-padded |
| name | text | |
| brand | text, null | |
| package_amount | numeric, null | |
| package_unit | text, null | |
| ingredient_id | uuid, null | Null until mapped |
| source | enum | off, usda, llm |
| raw | jsonb | Original lookup response |
| fetched_at | timestamptz | |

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

`base_amount` is calculated when the row is written, so it can be out of date after a catalogue correction. The needs report does not read it: it converts `amount` and `unit` afresh (decision 37).

### `product_overrides`
A household's own answer for a barcode. Wins over `products`.

`household_id`, `gtin` (composite primary key), `ingredient_id`, `package_amount`, `package_unit`, `confirmed_at`.

A row here also records that the household has confirmed this barcode, so later scans skip the confirmation prompt.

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

`status` starts as planning and is not accepted from the client. Nothing changes it until M6.

### `period_recipes`
| Column | Type | Notes |
|---|---|---|
| period_id, recipe_id | uuid | Composite primary key: a recipe is planned once per period. Deleting either deletes the row (decision 43) |
| household_id | uuid | The same household as the period, repeated so queries go through `ownedBy` |
| servings | numeric, null | The target, used to scale. Null means as written. Only accepted when the recipe states its own servings (decision 36) |
| cooked_at | timestamptz, null | Null until cooked. Nothing sets it until M6 |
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
Append-only record of what went in the cart.

| Column | Type | Notes |
|---|---|---|
| id | uuid | Generated on the client; doubles as the idempotency key |
| period_id, household_id | | |
| ingredient_id | uuid, null | Null only for free-text extras |
| gtin | char(14), null | Null for manual entry |
| packages | int | Number of packages scanned, default 1 |
| amount, unit | | Total for this row (packages × package size, or as typed) |
| added_by | uuid | User |
| removed_at | timestamptz, null | Soft delete for "took it back out" |

## Metering

### `llm_usage`
`id`, `user_id`, `household_id`, `kind` (recipe_parse, product_map), `model`, `input_tokens`, `output_tokens`, `cost_micro_usd`, `created_at`. Read before each call to enforce the per-user daily caps and the global monthly budget.

One row per attempt, written after the call whether it succeeded or not (decision 29). `user_id` and `household_id` become null when the account or household is deleted, so the month's spending total survives. Cost is worked out from the price table in `apps/api/src/llm/usage.ts`.

## The needs calculation

A pure function in `packages/shared`:

```
needs({ recipes, extras, pantry, ingredients }, options) → { rows, unmatched, otherItems, optionalSkipped }
```

It lives in `packages/shared/src/needs.ts`. `GET /periods/:id/needs` gathers the four lists for one household and calls it; the web app only lays the result out.

For each ingredient:

1. **required** = sum over the period's uncooked recipes of each line's amount × (target servings ÷ recipe servings), plus extras, converted to the ingredient's default dimension. No target means × 1.
2. **on hand** = the pantry's amount and unit, converted afresh (decision 37).
3. **to buy** = max(required − on hand, 0), in the unit the row is shown in (decision 39).
4. **in cart** = sum of non-removed cart rows. _Not built: M6._
5. **remaining** = max(to buy − in cart, 0). _Not built: M6._
6. **status** = covered, partly covered, missing, check manually, or assumed on hand.

Any failed conversion makes the row "check manually": it has no to-buy number, and each amount is kept as it was stated (`parts`), with the reason it could not be counted. The same goes for an amount that cannot be scaled (decision 36) or read.

Besides the rows:

- **unmatched**: recipe lines with no ingredient chosen, with the scale that would apply.
- **otherItems**: free-text extras.
- **optionalSkipped**: optional lines, which are left out of the sums unless `includeOptional` is set.

An ingredient needed in no stated amount has `required` null and `unquantified` true (decision 40). A staple with no pantry row is "assumed on hand" (decision 38).

## State changes

| Event | Effect |
|---|---|
| Scan or manual add | Insert a `cart_items` row |
| Finish trip | For each ingredient, add the cart total to `pantry_items`; set period status to done |
| Mark recipe cooked | Subtract the scaled recipe amounts from `pantry_items`, never below zero; set `cooked_at` |
| Edit pantry | Set: overwrite the row. Add or quick adjust: add a signed amount, in any comparable unit, to the row (see `pantry_items`) |
