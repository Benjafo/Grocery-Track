# Phone test steps

## Setup

1. On the computer, run `npm run dev`, then `npm run db:seed`.
2. On the phone (same Wi-Fi), open the address you used for the scan test,
   probably `https://192.168.0.128:5173`, and accept the certificate warning.
3. Sign in as `test@example.com` / `Password123!`.

## A. Pantry (M3)

1. Tap the **Pantry** tab, tap **Add or find an ingredient**, and type `flo`.
2. Tap **all-purpose flour**. Check: does the number pad appear without tapping
   the amount box?
3. Type `2`, tap the `cup` unit button, then tap the wide button at the bottom.
4. Check: is the search box focused again with the keyboard still up?
5. Add eleven more the same way, varying the unit buttons: egg, milk,
   butter, olive oil, yellow onion, garlic, spinach, white rice, chicken
   breast, sugar, cheddar.
6. On one of them enter `1.5`, then try `1 1/2` on another. The box asks for the
   number pad, so note whether your phone can type a fraction or a unit at
   all.
7. Search `flour` again, tap it, tap **Add more**, enter `1`, tap `lb`, then
   **Add to pantry**. Expect *"You now have 5.62 cups."*
8. Open **spinach** and confirm `cups` is not among the unit buttons.
9. Tap **−** and **+** on any row; the amount should move one step each time.
10. Tap a row, tap **About half left**, then **Save amount**; the amount should
    halve.
11. Tap **−** on a row until it reads **Out**; it should stay listed. Then tap the
    row and **Remove from pantry**.

## B. Recipes (M4, once the key is set)

1. Tap the **Recipes** tab, then **Add a recipe**.
2. With **Web address** selected, paste an address and tap **Read the recipe**. If
   it says automatic reading is not set up, the key is not loaded.
3. On **Check the recipe**, compare every line with the source: ingredient,
   amount, unit. Count the wrong ones.
4. Tap a wrong line to fix it, then **Done**. Check **Name** and **Serves**, then tap
   **Save recipe**.
5. Write down the address and the wrong lines for me.
6. Do ten: eight by address and two with **Pasted ingredients** and **Read the
   ingredients**. At least one should be on the phone; the rest can be on the
   desktop at `https://localhost:5173`.
7. Import one address a second time; it should come back at once, since the
   cache means no second model call.

## C. Plan a week (M5)

1. Tap the **Shopping** tab, then **Plan a shop**.
2. Fill in **Name**, **First day** and **Last day** (check the date pickers work), then
   tap **Start planning**.
3. Tap **Add recipes**, tap **Add** on three or four, then **Done**.
4. Tap **+** on one recipe's servings. Then tap another recipe, change its
   servings and tap **Save servings**.
5. Tap **Add an extra**, type `eggs`, pick `egg`, enter `6`, and tap **Add to this
   period**.
6. Tap **Add an extra**, type `paper towels`, tap **Not an ingredient: listed to
   buy, not checked against the pantry**, then **Add to this period**.
7. Tap **See what to buy** and check the report:
   - Pick two or three rows and confirm *required*, *on hand* and *to buy* add up
     against the pantry from part A.
   - `Salt` should be under **Assumed on hand**.
   - `Paper towels` should be under **Other items**.
   - Anything under **Check manually** should show no number to buy.
8. Don't tap **Mark as cooked**; it changes the pantry and **cannot be undone**.

---

For each part, tell me where it dragged or looked wrong.
