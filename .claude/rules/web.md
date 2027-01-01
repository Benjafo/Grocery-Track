---
paths:
  - "apps/web/**"
---

# Web conventions (all of `apps/web`)

## Talking to the API

- **Call the API through `api`** in `apps/web/src/api/client.ts` and parse responses with the shared schemas; server data is held with TanStack Query. Wrap signed-in pages in `RequireAuth`.
- **Reached or not** is decided in one place, `request` in `apps/web/src/api/client.ts`: no answer, a timeout, 502/503/504, or a non-JSON success or server error is `ApiError` with status 0 (`isUnreachable`), and reports to `api/connection.ts`. The API must therefore keep answering in JSON, or with 204 and no body. Read the state with `useReachable()`; do not read `navigator.onLine`.
- **The QueryClient uses `networkMode: "always"`** (`main.tsx`): a request is made or fails plainly, never held back and sent later by surprise. What must survive a lost connection goes through the outbox (see `offline.md`).
- **Who is signed in:** `useSignedIn()` for screens and hooks that must work with no connection (it falls back to the person remembered on the phone, decision 64); `useMe()` when only the server's word will do. Neither replaces the server's own check.
- **The Vite proxy must keep `changeOrigin: false`:** the API refuses state-changing requests whose `Origin` does not match `Host`.

## Screens

- **Screens for signed-in users** render inside `AppShell` (`apps/web/src/components/AppShell.tsx`), which adds the bottom tabs. Add a tab there when a milestone adds a top-level screen (Pantry, Recipes, Shopping, Household so far).
- **The page never scrolls on a signed-in screen** (decision 73): `AppShell` is a frame the size of the screen, the content scrolls in `.shell-scroll`, and the tabs sit outside it. Do not go back to `position: fixed` tabs over a scrolling page: an iPhone drags them with the bounce. Read or set scroll position on `.shell-scroll`, not `window`. Pull-to-refresh is the app's own (`components/pullToRefresh.ts`, pure and tested; wired in `usePullToRefresh.ts`) and refetches every query; it does not reload the page.
- **Visual style** is described at the top of `apps/web/src/styles.css`; read it before adding a screen. In short: an amount is a `.tag`; a list is a `.shelf` of `.shelf-row`s under an `.aisle-sign`; yellow is for amounts and the current choice only; something that still needs the person is a `.flag`, never yellow; something already there with nothing to do is a `.mark-ok`; no cards, no shadows; touch targets at least 44px.
- **A panel is a `<Panel>`** (`apps/web/src/components/Panel.tsx`): the dialog frame, title, Cancel, Escape and tap-outside. `AmountPanel`, `LinePanel` and the period panels all use it; do not write another dialog.
- **Entering an amount anywhere reuses `AmountPanel`.** Choosing an ingredient in a panel is `components/IngredientPicker.tsx`.
- **Showing an amount:** `formatQuantity`, `formatAmount`, `unitText` and `adjustStep` from `@grocery-track/shared`, and the `AmountTag` component for the yellow label. Do not format numbers or pluralise units in a component.
- **Pure view logic** for an area is in its `*View.ts` file (`pantryView.ts`, `recipeView.ts`, `periodView.ts`, `reportView.ts`, `shoppingView.ts`), each with tests. It decides what to show; it does no quantity maths (rule 2).
- **`/scan-test`** still exists as throwaway M0 tooling; its product lookup needs a signed-in session.
