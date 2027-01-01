---
paths:
  - "apps/web/src/shopping/**"
  - "apps/web/src/offline/**"
  - "apps/web/src/pwa/**"
  - "apps/web/pwa/**"
  - "apps/web/public/**"
  - "apps/web/src/pages/PeriodShop.tsx"
  - "apps/web/src/auth/**"
  - "apps/api/src/shopping/**"
  - "apps/api/src/periods/gather.ts"
  - "packages/shared/src/trip*"
---

# Offline and PWA (M7)

Reachability (`useReachable`), `networkMode: "always"` and `useSignedIn` apply to every screen and are in `web.md`.

## Shopping without a connection

- **Only shopping mode works without a connection** (decision 5: tolerate brief drops). Do not add a second offline path for another screen without a decision.
- **The shopping screen draws from one answer:** `GET /api/periods/:id/trip` (`apps/api/src/shopping/routes.ts`; the inputs are gathered by `gatherPlan` in `periods/gather.ts`, which `/needs` uses too). The phone works the list out with `tripReport` from `packages/shared/src/trip.ts`, which calls the real `needs` (rule 2). Change what `needs` takes in and `needsPlanSchema` must carry it; the API test "the trip in one answer" holds the phone's list equal to `/needs`.
- **An unreadable amount is `NaN` in the calculation and `null` beside a unit over JSON** (decision 58). `needsPlanSchema` restores it. Do not "tidy" that into a plain nullable number: the row would stop being "check manually" on the phone (rule 3).
- **Every cart change goes through the outbox** (`apps/web/src/shopping/outbox.ts`, pure and tested; wired to React in `shopping/useShopping.ts` as `useCartActions`). Do not post to the cart from a component. A change is shown at once from a row built by `scanChange`, `ingredientChange` or `extraChange` in `shoppingView.ts`, and leaves the outbox only when the server has answered (decision 60). The server's side of the bargain is decision 50: a repeated add or removal changes nothing. Keep it that way for any new cart route.
- **An outbox sends only while its owner is signed in** (`canSend`, decision 63).
- **Requests made while shopping carry `timeoutMs`**, because a weak signal hangs more often than it fails. A request with no limit can leave a screen waiting for ever.
- **What the phone keeps** is in `apps/web/src/offline/storage.ts` (`STORED`, `readStored`, `forgetPerson`) and listed in `docs/DATA_MODEL.md`. Read it back only through `readStored` with a schema. Add a new key under the person's prefix so sign-out removes it (decision 62).
- **A scan with no connection** goes in the cart only from the household's confirmed barcodes (`useConfirmedProducts`, `useProductLookup`); anything else is kept with `scanLater` and sorted out on reconnect (decision 61). Do not add a path that guesses.
- **Finish and cooked need a connection** and, for finish, an empty outbox (`finishBlocker`, decision 66).
- **The barcode decoder is fetched when the shopping screen opens** (`prepareScanner`, called by `ScanView`), not when the camera does (decision 68).

## Service worker and install

- **The service worker** is `apps/web/pwa/sw.js`, plain JavaScript, filled in by `pwa/plugin.ts` at the end of `vite build` with the list of files actually built. It never answers for or stores `/api` (decision 67); `pwa/sw.test.ts` runs it against stand-ins and checks that. It is registered only in a production build (`src/pwa/register.ts`). Do not add `skipWaiting`.
- **Trying the production build:** `npm run build -w @grocery-track/web`, then `DEV_HTTPS=0 npx vite preview` in `apps/web` and open `http://localhost:4173` (plain localhost is an origin a browser trusts for a service worker; the self-signed certificate is not).
- **Icons** are `apps/web/public/icon.svg` and three PNGs rasterised from it (192, 512, and 180 for iOS). Change the SVG and the PNGs must be made again.
- `apps/web/pwa` and `apps/web/vite.config.ts` are not mounted into the container; rebuild the image after changing them (`npm run dev` rebuilds).
