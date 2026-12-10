# Floor guide — Asiaway menu

For the people working the floor. The phones show the menu; you take the order.
There is no staff app and nothing to sign in to.

## What the guest does

1. **Scans the card on the table.** It opens the menu with the table number
   already shown at the top.
2. **Chooses how to read the menu:** *Classic*, which turns pages like the
   printed menu, or *Modern*, one long list with photos. Both have the same
   dishes, in English, German or Vietnamese.
3. **Adds dishes to the cart.** The cart says plainly that nothing has been
   ordered yet and that a waiter will come.
4. **Shows you the cart.** Dish numbers are printed large: key those into the
   POS.
5. **Pays at the counter** when finished. Their phone shows the table number to
   give at the counter, and then invites them to review us on Google.

## Taking the order

- The guest's cart is a wish list, not an order. Nothing reaches the kitchen
  until you key it into the POS.
- If a dish is not available today, tell the guest; their phone does not know.
- Special requests are spoken, not typed: ask, and add them in the POS as usual.

## Paying

- **Winterthur:** at the counter in front of the stairs.
- **Oerlikon:** at the counter.

The guest gives their table number; find the bill in the POS by it.

## Table cards

Each table has a fold-over card with its QR code on both sides. Print new ones
with `npm run qr -- winterthur` or `npm run qr -- oerlikon` (see
[Deployment](DEPLOYMENT.md#table-cards)). Older cards with a different-looking
code still work.

## If something goes wrong

- **A card does not scan:** the guest can open the restaurant's address in the
  browser instead; the menu opens without the table number. Replace the card.
- **"This code is not active":** the card is from a table that no longer
  exists. Replace it with a new card.
- **The menu does not load:** check the internet connection on the phone, then
  `/api/health` on the site. Paper menus are the fallback, as the card says.

## The staff screen (Winterthur and Oerlikon)

Open `/staff` on the restaurant's address (for example
`https://asiaway-winterthur.vercel.app/staff`) and add it to the phone's home
screen. Tap your name and type the PIN; the sign-in lasts 12 hours.

- **New orders** at the top of the board lists every table whose guests have
  **sent** their order, or asked to **order with a waiter**, the longest
  waiting first. The phone beeps (once you have tapped anything on the screen)
  and the tab shows how many, e.g. "(2) Asiaway · Staff".
- **Tables with orders** below lists every other table with something in its
  cart, the most recently changed first: **Still choosing** (the guests have not
  sent anything yet), **To confirm** (dishes you added and have not confirmed)
  or **✓ Confirmed**. The board updates every few seconds.
- Everyone at a table shares **one cart**: whatever any phone at the table adds,
  every phone there sees, and so do you.
- Tap a table to see its list, by dish number. Each dish says **n sent · to
  confirm**, **n not sent yet** or **✓ Confirmed**. Change a quantity with −
  and +, or remove a line. For a guest ordering from the printed menu, open
  their table (under **All tables**) and add the dish by number or name.
- Guests choose for each dish: **1 Starter**, **2 Main course** or **3 Dessert**
  (each dish starts in its own; drinks have none), or the table chooses **all
  at once**. They can type a **special request** on a dish and one for the
  whole table; you can type them too, for a guest ordering from the printed
  menu.
- **Guests sending their order:** when the table is ready, a guest taps
  **Confirm and send the order** in the cart. It appears under **New orders**.
  Open the table, check it, and tap **Confirm the order (n sent)** (green): it
  is confirmed and goes to the kitchen. If the guests have added dishes they
  have not sent, they stay unconfirmed; once you have checked them with the
  guests, **Also confirm the n not sent** confirms them too.
- **Ordering again:** each time a table sends, it comes back to the top of the
  board under **New orders** ("Ordered again"), and the table's page opens with
  a **Type into the POS** box: only what is new since the last confirmation
  (one more spring roll, not all three), as quantity and dish number, with any
  new request. Type those into the POS, then tap **Confirm the order**: the box
  clears until the next round. (For now the POS is typed in by hand; a SumUp
  link would replace this step.)
- Once sent, a dish is yours to change: the guests can add more of it (which
  waits to be sent and confirmed again) but cannot lower or remove it.
- **Guests ordering with a waiter:** a table can just read the menu and tap
  **Order with a waiter instead** (on the start screen or in the cart). The
  board shows **Wants to order with a waiter**. Open the table and tap **On my
  way**, then take the order at the table: add the dishes (or let the guests
  add them) and tap **Confirm with the guests**.
- **Which menu a table gets** (Winterthur) follows the day: Monday, Friday and
  Saturday Vietnamese only; Tuesday to Thursday 1xx Vietnamese, 2xx both, 3xx
  Thai; Sunday Thai only (`menuSchedule` in `src/config/restaurant.ts`). On a
  table's page, **Menu for this table** sets it to Vietnamese, Thai or both for
  those guests; only staff can, and clearing the table returns it to the plan.
- Then enter the confirmed order in the POS, as before: this screen has no link
  to the kitchen. Starters and drinks go now; release the main course, then
  the dessert, as each course before it is cleared (SOP-01).
- When the table has paid, tap **Paid — clear table**. The list empties on the
  guests' phones too, ready for the next guests.
- **End of the day:** once every table has paid, **Clear all tables (end of
  day)** at the bottom of the board clears every table in one step, as clearing
  each would, and returns every table's menu to the schedule.
- **At midnight** (Zurich time) every table still open is cleared by itself,
  the same way, so the next day always starts with empty tables. It happens on
  the first visit after midnight, from a guest or a staff screen; a table
  cleared like that shows "midnight" as who cleared it. It is switched on for
  both restaurants (`clearAtMidnight` in `src/config/restaurant.ts`).
- **Manage tables** adds a table, sets inside or outside, or removes one (a
  table with dishes on it must be cleared first). A removed table can be
  brought back and its printed card works again.

The staff lists are `staff` in `src/config/restaurant.ts`, one per restaurant
(Oerlikon: Belle); the PIN is each project's `STAFF_PIN` setting on Vercel.
A table added to `data/<restaurant>-tables.json` is in service after the next
deploy. A table card for a table the restaurant does not have still opens the
menu, with a cart on that phone only. After ten wrong PINs from one
phone, or thirty overall, within 15 minutes, sign-in pauses for a while.
