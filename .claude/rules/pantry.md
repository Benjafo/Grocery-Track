---
paths:
  - "apps/api/src/pantry/**"
  - "apps/web/src/pantry/**"
  - "apps/web/src/pages/Pantry.tsx"
  - "packages/shared/src/pantry.ts"
  - "packages/shared/src/stock*"
---

# Pantry (M3)

- **Routes** are in `apps/api/src/pantry/routes.ts` (set, adjust, delete); schemas are in `packages/shared/src/pantry.ts`. `POST /api/pantry/:ingredientId/adjust` adds a signed amount in any comparable unit and locks the row.
- **A pantry amount must be in one of `usableUnits(ingredient)`**; anything else is a 400 (`toBaseOrReply`, see `units-catalogue.md`), never a stored row without a base amount (decision 21). `base_amount` is always in `BASE_UNIT[ingredient.defaultDimension]`.
- **A relative change to the pantry goes through `changePantry`** in `apps/api/src/pantry/change.ts` (adjust, finish, cooked), inside a transaction; it locks the row and uses `pantryAfterChange` from `packages/shared/src/stock.ts` for the sum (decision 53). When changing several ingredients in one transaction, go in ingredient id order.
- **Pure view logic** (section order, which unit to offer first, reading the amount box) is in `apps/web/src/pantry/pantryView.ts`, with tests. It decides what to show; it does no quantity maths.
- Showing and entering amounts (`AmountTag`, `AmountPanel`) and the visual style are in `web.md`.
