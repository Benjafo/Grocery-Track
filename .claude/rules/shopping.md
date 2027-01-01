---
paths:
  - "apps/api/src/shopping/**"
  - "apps/api/src/products/**"
  - "apps/web/src/shopping/**"
  - "apps/web/src/scanner/**"
  - "apps/web/src/pages/PeriodShop.tsx"
  - "apps/web/src/pages/ScanTest.tsx"
  - "packages/shared/src/cart.ts"
  - "packages/shared/src/product*"
  - "packages/shared/src/gtin*"
---

# Shopping mode and scanning (M0, M6)

Working without a connection is in `offline.md`; calling Claude for a product is in `llm.md`.

## Scanning

- **All camera scanning goes through the `Scanner` interface** in `apps/web/src/scanner`. Screens never call a barcode library directly.
- **Raw decoder reads are never trusted directly.** Pass them through `createScanFilter` (three agreeing reads, compared as GTINs) and act only on the `accepted` outcome. Store and compare product numbers only in the 14-digit form from `normalizeGtin`.
- **A store-printed label** (`isStoreInternalCode`) is never looked up, stored or remembered (decision 46).

## Products

- **A scan is a suggestion until the household confirms it.** `GET /api/products/:gtin` suggests; `PUT /api/products/:gtin/override` is the confirmation; the cart answers 409 (`CART_UNCONFIRMED`) to a scan with no override (decision 44). Do not add a path that puts a scanned product in the cart on a product database's or the model's word alone.
- **The lookup chain is `createProductService`** in `apps/api/src/products/service.ts`: store-printed code, household override, shared `products` table, outside sources, mapper, name match. The outside sources are `createProductSources` in `products/sources.ts` (Open Food Facts, then USDA when `USDA_API_KEY` is set); they call fixed hosts with a validated product number, never a user's address (rule 6 is about those). Routes are in `products/routes.ts`.
- **The mapper** is called only from the service, after the key, verified flag and allowance checks, and is always metered (rule 4; details in `llm.md`).

## Cart, finish and cooked

- **Routes** are in `apps/api/src/shopping/routes.ts` (cart, finish, cooked, and the trip); schemas are in `packages/shared/src/cart.ts` and `product.ts`.
- **Cart rows are added, marked removed or marked stocked, nothing else** (decision 50). The id comes from the client and a repeated add or removal must stay harmless: M7's offline outbox depends on it. Keep it that way for any new cart route.
- **Finish and cooked change the pantry only through `changePantry`** (`apps/api/src/pantry/change.ts`, decision 53), inside a transaction and in ingredient id order. `totalsByIngredient` and `recipeUse` in `packages/shared/src/stock.ts` work out what a trip adds and a recipe takes (rule 2).
- **Finishing and cooking report what they could not do** (`notStocked`, `notUsed` with a reason) and never guess (rule 3). Neither can be undone; both screens say so before acting.

## Web

- **The screen** is `apps/web/src/pages/PeriodShop.tsx` (`/periods/:id/shop`); the camera is `shopping/ScanView.tsx`; the one panel for confirming, adding by hand and store labels is `shopping/CartPanel.tsx` (it reads its amount with the pantry's `readAmountEntry` and `unitChoices`, as `AmountPanel` does); hooks are in `shopping/useShopping.ts`; wording and layout are in `shopping/shoppingView.ts`, with tests.
- **The trip** (list and cart in one answer, M7) is asked for again every five seconds (`LIVE_REFETCH_MS`).
- **On the shopping list**, the yellow tag is what is left to get, not the whole amount to buy; a ticked extra is a `.mark-ok` "Got it"; a check-manually row never gets a verdict (decision 54).
