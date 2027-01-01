---
paths:
  - "apps/api/src/llm/**"
  - "apps/api/src/recipes/importRecipe.ts"
  - "apps/api/src/products/service.ts"
---

# Calling Claude (M4 line reader, M6 product mapper)

Load the `claude-api` skill before writing or changing any of this (rule 5). No key is configured, so the real model has never been called; see M4 and M6 in `docs/ROADMAP.md`.

- **No API key is normal.** `ANTHROPIC_API_KEY` is optional. Without it the server warns once at start, `lineReader` is null, and nothing can call the LLM (decision 26). Never make a code path that needs the key to work.
- **Reading recipe lines:** only `createClaudeLineReader` in `apps/api/src/llm/lineReader.ts`, and only through `readLines` in `recipes/importRecipe.ts`, which checks the key, the verified flag and `recipeReadAllowance` first and always calls `recordUsage` afterwards (rule 4). Change the prompt or the output schema and you must raise `READER_VERSION`, or cached readings from the old prompt are reused.
- **Mapping a product:** only `createClaudeProductMapper` in `apps/api/src/llm/productMapper.ts`, and only from the product service (`products/service.ts`), which checks the key, the verified flag and `productMapAllowance` first and always calls `recordUsage` (rule 4). Change the prompt or the output schema and you must raise `MAPPER_VERSION`.
- **The model's answer is untrusted input.** For the reader, `entriesByLine` bounds every value; the model never supplies a density or unit weight (decision 27), so do not add those fields to its schema. For the mapper, `checkMatch` accepts only an exact reviewed catalogue name and only a bounded size; the mapper never creates an ingredient.
- **Prices and limits** are in `apps/api/src/llm/usage.ts` and the `LLM_*` variables in `.env.example`. Add a model to `PRICES` before using it; an unknown one is costed at the dearest price.
- **Tests never use the network or the LLM**; the harness takes stand-ins (see `api.md`).
