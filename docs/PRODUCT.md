# Product scope

## Who it is for

Households that cook from recipes and shop roughly weekly for 2–4 people. It is a public product: anyone can sign up. The unit of ownership is the **household**, which one or more users belong to and which owns one pantry.

## The problem

Before a shopping trip, people cross-check several recipes against what is in the kitchen by hand, then lose track in the store of what is already in the cart. Grocery Track does the cross-check and keeps the list current as items are scanned.

## Core flows

### 1. Keep a pantry
- Add an ingredient with an amount and unit, by search or by scanning a package.
- Adjust amounts quickly (plus/minus, set to zero, "about half left").
- The pantry is approximate by design. The app makes correcting it fast; it does not expect every tablespoon to be logged.

### 2. Plan a shopping period
- Create a period (for example "Week of 4 Jan").
- Import recipes by pasting a URL, pasting ingredient text, or typing them in.
- Review the parsed ingredient lines and fix any the parser got wrong.
- Set servings per recipe; quantities scale.
- Add non-recipe extras (milk, coffee, paper towels).

### 3. See the needs report
For each ingredient across the period's recipes and extras:

| Column | Meaning |
|---|---|
| Required | Total across recipes and extras |
| On hand | Current pantry amount |
| To buy | Required minus on hand, never below zero |

Each row has a status: **covered**, **partly covered**, **missing**, **check manually** (units cannot be compared), or **assumed on hand** (staples such as salt and water, listed separately so they are not bought every week).

### 4. Shop with the phone
- Open the period in shopping mode. The list shows what is still to buy, grouped by store section.
- Scan a barcode. The app identifies the product, links it to an ingredient, adds the package amount to the cart, and reduces what remains.
- The first time a barcode is seen, the user confirms which ingredient it is and the package size. The app remembers.
- For loose produce and anything without a usable barcode, search the ingredient and type the amount.
- Two household members can shop the same period at once and see each other's cart.
- Finishing the trip moves the cart into the pantry.

### 5. Cook
- Marking a recipe as cooked deducts its quantities from the pantry.

## In scope for v1

- Accounts, households, inviting a second member
- Pantry, recipe import, shopping periods, needs report, shopping mode with scanning
- Brief loss of signal in the store (see `ARCHITECTURE.md`, Offline)
- US-style packaging and units, plus metric

## Out of scope for v1

- Native iOS or Android apps
- Prices, budgets, store-specific aisle maps, coupons
- Nutrition tracking, meal suggestions, expiry dates
- PLU sticker lookup for produce (manual entry instead)
- Reading weight or price out of store-printed variable-weight barcodes
- Recipe instructions inside the app (the app links to the source)
- Full offline operation with no signal for the whole trip
- Billing or paid tiers

## What "good" looks like

- Importing a typical recipe needs corrections on at most one or two lines.
- A repeat product scans to cart in under two seconds with no prompts.
- The report never shows a confident number that is wrong; uncertain rows say so.
