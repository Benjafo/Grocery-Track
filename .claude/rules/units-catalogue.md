---
paths:
  - "packages/shared/src/units/**"
  - "packages/shared/src/ingredient.ts"
  - "apps/api/src/catalogue/**"
---

# Units and the ingredient catalogue (M2)

- **Amounts** are `{ amount, unit }` with `unit` one of `UNITS` from `@grocery-track/shared`. Convert only with `convertToDimension` / `convertToUnit`, passing the ingredient's facts from `conversionFactsOf(ingredient)`. Both return `{ ok: false, reason }` when a fact is missing: show "check manually", never a fallback number. Read typed amounts with `parseQuantity(text, ingredient.countLabel)`. Round with `roundAmount` before storing.
- **A unit someone chooses must be comparable** (pantry amounts, extras): check it with `toBaseOrReply` in `apps/api/src/catalogue/comparable.ts`, which answers 400 naming the units that work. A recipe line is the exception and keeps its own unit (decision 32).
- **The catalogue is global and read-only to users.** `ingredients` and `ingredient_aliases` have no `household_id`; no request handler writes to them on a user's say-so (household corrections are overrides, decision 7). The one writer besides the seed is recipe import, which may add an unreviewed ingredient from checked model output (M4).
- **Seed data** is `apps/api/src/catalogue/seedIngredients.ts`, one ingredient per line (the file is excluded from Prettier to keep it that way). Change an ingredient there, then run `npm run db:migrate` to sync; a direct database edit to a seed ingredient is overwritten. Leave a density or unit weight out unless it is dependable (decision 19). `seedIngredients.test.ts` checks the file: unique names and aliases, lower case, plausible numbers.
- **Finding an ingredient** by text goes through `findIngredients` in `apps/api/src/catalogue/search.ts` (exact, prefix, then trigram similarity), or `searchIngredients`, which wraps it for a household's search box: it takes the household id and hides unreviewed ingredients that household has not used (decision 28). Do not write another matcher.
