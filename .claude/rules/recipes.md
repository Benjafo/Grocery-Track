---
paths:
  - "apps/api/src/recipes/**"
  - "apps/api/src/net/**"
  - "apps/web/src/recipes/**"
  - "apps/web/src/pages/Recipe*"
  - "packages/shared/src/recipe.ts"
---

# Recipes (M4)

Calling Claude to read lines is covered in `llm.md`; read it before touching `importRecipe.ts` or the reader.

- **Routes** are in `apps/api/src/recipes/routes.ts`; schemas are in `packages/shared/src/recipe.ts`. `POST /api/recipes/import` takes a web address or pasted text and returns a draft; it stores nothing for the household.
- **An import never fails because of the LLM.** When lines are not read, the draft still comes back with `readingSkipped` set to one of `READING_SKIPPED_REASONS`; the web app has a message for each in `READING_SKIPPED_MESSAGES`. Add a reason in both places.
- **Fetching a user's address:** only `createGuardedFetch` in `apps/api/src/net/guardedFetch.ts` (rule 6). Report a blocked address the same way as an unreachable one.
- **Reading a page:** `extractRecipe` in `apps/api/src/recipes/extract.ts` takes the title, servings, image address and ingredient lines from JSON-LD and nothing else. Fixtures in `apps/api/src/recipes/fixtures` are reduced copies of real pages with the method removed; keep new ones that way (rule 7).
- **Matching a name to the catalogue:** `resolveEntry` in `apps/api/src/recipes/resolve.ts`, which uses `findIngredients` from `catalogue/search.ts`. `searchIngredients` (what the search box uses) takes the household id and hides unreviewed ingredients that household has not used (decision 28).
- **Web:** the review form is `recipes/RecipeEditor.tsx` and one line is edited in `recipes/LinePanel.tsx`. Pure view logic is in `recipes/recipeView.ts`, with tests. A recipe line keeps the recipe's own unit even when it cannot be compared (decision 32); a line that still needs the person gets a `.flag`, never yellow. Put a stored amount in an edit box with `amountForEditing`, not `formatAmount` (decision 35).
