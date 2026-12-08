# Skins and the Shop

How Thrusterz makes money: a free game, with rocket skins to earn and to buy
with STARBUX, the in-game currency, and the option to open a world early. No ads yet, no loot boxes, nothing that
changes how a rocket flies, and every mission can be reached for free.

## What's built

### Skins (`js/skins.js`)

A rocket's look has five slots. Each item is earned, bought, or standard issue.

| Slot | Earned | Shop (STARBUX) | Gold (STARBUX) |
| --- | --- | --- | --- |
| Hull | Clear every mission in a world: Checkerboard (1), Nebula (2), Hazard (3), Chrome Needle (4); 250 ★ Saturn V | Cadet, Retro Red, Stealth, Tiger, Space Shuttle | Solid Gold |
| Flame | Three stars on every mission in a world: Strontium Red (1), Plasma (2), Boron Green (3), Pulsar (4) | Cold Blue, Sunset, Ghost | Gold Rush |
| Trail | 100 ★ Comet, 300 ★ Aurora | Neon | Gold Leaf |
| Thrusters (RCS puffs) | 200 ★ Ember Sparks | Halo Rings, Neon Dust | Gold Dust |
| Satellite (the craft you fly after delivering one) | 150 ★ Sputnik | Silver Foil, Hubble, ISS, James Webb, Voyager | Gold Standard |

Earned skins are never sold, so they stay a sign of skill. Training earns
no skins; rewards start with the real worlds. Shop skins are
extras, never better versions of earned ones. Gold skins are the same
rockets in gold, priced higher purely for showing off. The Hangar lists each slot as standard issue, then earned, then
Shop, then gold. A rocket carrying a payload wears a fairing in its hull's
accent colour (gold on the Classic hull).

What players see:

- **Hangar** (menu): every skin, how to earn it and progress towards it. Tap to
  equip, or tap a locked one to preview it.
- **World tabs**: each world's two rewards and how close you are.
- **Result screen**: announces a new skin.
- **Leaderboards**: hull and flame beside each name. The server only shows
  skins it has granted (from verified runs or verified purchases).

### STARBUX (`js/economy.js`)

STARBUX is the in-game currency. The Shop sells skins and early world
openings for STARBUX; the App Store sells only STARBUX packs. A new Shop skin
is one line in `js/economy.js` (its rarity), never a new App Store product.
Every number below is a **placeholder** until the economy is settled: change
them in `js/economy.js` (the game and the server both read it).

**Prices, by rarity:**

| Rarity | Price | Skins |
| --- | --- | --- |
| Common | ✦ 100 | Cadet, Retro Red, Cold Blue, Halo Rings, Neon Dust, Silver Foil |
| Rare | ✦ 200 | Stealth, Tiger, Sunset, Ghost, Neon, Hubble, Voyager |
| Epic | ✦ 500 | Space Shuttle, ISS, James Webb |
| Legendary | ✦ 1,000 | The five gold skins |

Opening World 2, 3 or 4 early costs ✦ 400.

**Earning, by flying** (paid once each, from the server's verified runs):

| For | STARBUX |
| --- | --- |
| Clearing a mission for the first time | ✦ 10 |
| Each star on a mission (best run) | ✦ 5 |
| Clearing every mission in a world | ✦ 50 |
| Three stars on every mission in a world | ✦ 150 more |

Training missions pay per mission but have no world bonus. A pilot who
two-stars all of World 1 has about ✦ 590; three-starring the whole game pays
✦ 3,900, against ✦ 8,500 for everything in the Shop. So flying alone buys the
commons and rares and a few epics; gold mostly takes packs. Pilots with stars
from before STARBUX are paid for them the first time the server settles their
account (opening the Shop, or the next run).

**Packs** (consumable App Store products, ids fixed once live; the amounts
can change any time, the server credits whatever a pack gives when bought):

| Product id | STARBUX | Price |
| --- | --- | --- |
| `com.thrusterz.app.starbux.tier1` | 120 | $0.99 |
| `com.thrusterz.app.starbux.tier2` | 650 (Popular) | $4.99 |
| `com.thrusterz.app.starbux.tier3` | 1,400 | $9.99 |
| `com.thrusterz.app.starbux.tier4` | 3,000 (Best value) | $19.99 |

The Shop shows the App Store's localized price when it can reach the store,
and the price above otherwise. Offers (a bonus weekend, a first-purchase
deal) are changes to these packs, not to the skins.

### Shop (menu → Shop, or "Open it now" on a locked world)

The balance shows at the top and on the menu's Shop button; STARBUX earned by
a run show on its result screen. Buying asks once ("Buy for ✦ 200?"). Too few
STARBUX says how many more are needed and points to the packs. On the web,
STARBUX can be earned and spent (they're on the pilot account); packs are
sold in the iOS app only.

### How it flows

**Balance.** The server keeps it (`bux` on the pilot account, with the last
50 changes in `buxLog` for support). Every credit and spend happens on the
server; the game only shows it.

**Earning.** `Economy.flightBux(verified stars)` is the total a pilot has
earned by flying. The server keeps what it has paid (`buxFlown`) and pays the
difference after each verified run, so replays never pay twice and claimed
(unverified) stars never pay.

**Buying a pack:**

1. **Game → app shell** (`js/online.js` → `mobile/App.js`, through
   `expo-iap`/StoreKit 2): `iapBuy` returns the signed transaction (JWS). It
   is kept in `thrusterz.iap.v1` until the server has it, so a purchase made
   offline is never lost.
2. **Server** (`POST /api/purchase { transactions }`, `api/_lib/apple-iap.js`)
   checks it: the certificate chain ends at Apple Root CA - G3 (pinned
   fingerprint) and carries Apple's App Store OIDs; the ES256 signature is
   valid; the bundle id matches and the product is a pack; it hasn't been
   refunded. Each transaction id is recorded (`iaptx:<id>`) and credited once,
   to the first account that claims it. Sandbox transactions (TestFlight, App
   Review) are accepted.
3. **App shell** finishes the transaction (as a consumable) once the server
   lists it as claimed. Unfinished ones replay at launch and are claimed again.

**Spending:** `POST /api/purchase { item }` with a skin id or `world.<n>`.
The server checks the price and balance, takes the STARBUX and adds the skin
to the account (or the world to `owns`).

Consumables can't be restored from the App Store, so there's no Restore
purchases button: STARBUX and everything bought with them live on the pilot
account and come back with it (restore code or Sign in with Apple).

**Local testing:** with `npm run dev`, open `/?shopdev` and buy packs for
free. The server only allows this on its in-memory store, never on a real
deployment.

## To launch it

In App Store Connect, create the four packs above as **Consumable** in-app
purchases with those exact ids, then follow the build, TestFlight and
submission steps in [`APP_STORE.md`](APP_STORE.md). The App Store needs a
screenshot of the Shop for each product's review.

## Not built yet (next steps)

- **Refunds:** subscribe to App Store Server Notifications v2 (`REFUND`) and
  take the refunded pack's STARBUX back off the account (`iaptx:<id>` says
  which account claimed it). Today a refunded transaction is refused if it
  hasn't been claimed yet, but STARBUX already credited stay.
- **Concurrent writes:** the balance is part of the player record, so two
  requests for one pilot at the same instant (a run and a purchase) could
  overwrite each other's change. Rare in practice; an atomic balance key would
  close it.
- **Daily or weekly missions:** a small STARBUX reward for a rotating goal
  (fly three missions, earn a three-star run) would give replays something to
  pay for. Today only new stars pay.
- **Web purchases:** the website shows the Shop with a note that purchases are
  in the iOS app. Stripe Checkout could sell the same STARBUX packs on the
  web, credited to the pilot account in the same way.
- **Android:** `expo-iap` covers Google Play too. It needs Play Console products
  and server-side Play purchase verification.
- **More Shop content:** more real spacecraft (Vostok, Mir, a heavy-lift triple-core rocket,
  Cassini, a lunar lander), seasonal skins. Each is one entry in `js/skins.js`
  and its rarity in `js/economy.js`; no App Store change.
- **Ads (optional, later):** rewarded only (try a Shop skin for three
  missions, or open the next world a few stars early), plus a "Remove ads"
  product. Never during a flight or after a crash. Needs App Tracking
  Transparency and privacy label changes.
