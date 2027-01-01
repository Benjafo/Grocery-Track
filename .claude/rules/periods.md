---
paths:
  - "apps/api/src/periods/**"
  - "apps/web/src/periods/**"
  - "apps/web/src/pages/Period*"
  - "packages/shared/src/needs*"
  - "packages/shared/src/period.ts"
---

# Periods and the needs report (M5)

- **The calculation is `needs` in `packages/shared/src/needs.ts`** (rule 2), with its tests beside it. The API gathers a period's recipes, extras, pantry rows and ingredients and calls it; the web app lays the result out. Neither does arithmetic on amounts. The hand-worked example in `docs/ROADMAP.md` (M5) is repeated in `needs.test.ts` and in the API's `periods/routes.test.ts`; change the behaviour and all three must still agree.
- **The cart is in `needs`** (M6): `cart` and `cartExtraIds` in, and `inCart`, `remaining` and `outstanding` on each row. The API does not take a period's status from the client; the cart and finish routes set it.
- **The phone runs `needs` too** (M7): change what `needs` takes in and `needsPlanSchema` must carry it (see `offline.md`).
- **Rules `needs` follows**, each a decision in `docs/DECISIONS.md`: the pantry is converted afresh from `amount` and `unit`, never read from `base_amount` (37); a row's three amounts share one unit and to buy is their difference as shown (39); any amount that cannot be converted, scaled or read makes the row `check_manually` with no to-buy number (rule 3, 36); a staple is assumed on hand only while the pantry has no row for it (38); nothing is dropped, so unmatched lines, optional lines and free-text extras come back in their own lists (41).
- **Routes** are in `apps/api/src/periods/routes.ts`; schemas are in `packages/shared/src/period.ts`. `PUT /api/periods/:id/recipes/:recipeId` plans a recipe or changes its servings.
- **An extra's unit must be comparable:** check it with `toBaseOrReply` in `apps/api/src/catalogue/comparable.ts`, which answers 400 naming the units that work. A recipe line is the exception and keeps its own unit (decision 32).
- **Web:** `PeriodDetail.tsx` is the plan and also the edit form; `PeriodNeeds.tsx` is the report; panels and hooks are in `apps/web/src/periods`. Pure view logic is in `periods/periodView.ts` (days, servings, reading an extra) and `periods/reportView.ts` (sections, wording), both with tests. The report's wording tests run on rows made by the real `needs`.
- **On the report**, a number to buy is a `.tag`; "Check" and "Fill in" are `.flag`s; "Have" is a `.mark-ok`. A check-manually row shows each amount as stated and never a total.
