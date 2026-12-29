# Skins, coins and the Shop

A free game with rocket skins to earn, and ships to buy with coins. Coins
(called AstroGelt in the game) are earned by flying or bought in packs. No
ads, no loot boxes, one currency, and nothing that changes how a rocket flies.
Every mission stays free, and worlds open only with stars.

## Changing the numbers

Everything is in **`js/economy-config.js`**: the currency's name, what flying
pays, what each rarity costs, the packs, and every ship's name and rarity. The
server pays and charges from its own copy, and the game downloads that copy
(`GET /api/shop`) at launch and when the Shop opens. So a change is live for
everyone, app included, once the server is deployed. (The pack descriptions in
App Store Connect name the currency too: change them there.)

Things to know before changing one:

- **Rewards** are paid once per pilot by id (`clear:<mission>`,
  `star:<mission>:<n>`, `mastery:<world>`). Raising an amount pays only
  rewards that haven't been paid yet.
- **The coin picture** is `img/coin.svg`, which the app bundles, so changing it
  needs an app update.
- **Pack ids** must match App Store Connect and can never be reused. `usd` is
  only shown until the App Store's own price loads.
- **Ship ids** are saved on accounts: never rename one. Taking away a ship's
  `rarity` stops selling it, and whoever has it keeps it.
- **A new ship** needs a picture: put `<id>.png` in `tools/skins/src/`, run
  `npm run build:skins`, add it to `ships`, and ship an app update.
- **Mission ids** are part of the reward ids. Renaming one would pay it again.

## Coins

| World | Each clear, and each new star | Three stars on every mission |
| --- | --- | --- |
| Training | 10 | 100, and the Bubblebolt ship |
| 1 | 15 | 1,000 |
| 2 | 20 | 1,250 |
| 3 | 30 | 1,500 |
| 4 | 40 | 1,750 |
| 5 (not built yet) | 50 | 2,000 |

A perfect run through everything built today earns 18,300. Pilots who already
have verified stars are paid for them the first time they come back.

| Rarity | Price | Ships |
| --- | --- | --- |
| Common | 200 | 7 |
| Rare | 500 | 32 |
| Epic | 1,200 | 13 |
| Legendary | 2,500 | 19 |
| Greatest Ship | 7,000 | 1, sold only to pilots with three stars on every mission of its world |

| Product id | Name | Coins | Price | App Store description |
| --- | --- | --- | --- | --- |
| `com.thrusterz.app.coins.tier1` | Puff | 200 | $1.99 | Adds 200 AstroGelt to your pilot account. |
| `com.thrusterz.app.coins.tier2` | Burn | 550 | $4.99 | Adds 550 AstroGelt to your pilot account. |
| `com.thrusterz.app.coins.tier3` | Booster | 1,200 | $9.99 | Adds 1,200 AstroGelt to your pilot account. |
| `com.thrusterz.app.coins.tier4` | Stage | 2,600 | $19.99 | Adds 2,600 AstroGelt to your pilot account. |
| `com.thrusterz.app.coins.tier5` | Heavy Lift | 7,000 | $49.99 | Adds 7,000 AstroGelt to your pilot account. |
| `com.thrusterz.app.coins.tier6` | Mothership | 15,000 | $99.99 | Adds 15,000 AstroGelt to your pilot account. |

Ships are priced only in AstroGelt. The Shop never shows what one is in real
money, because that depends on which pack the coins came from. Only packs have
a real-money price. Buying a ship takes two taps. The Shop opens from the menu
and the Hangar, never from the end of a mission.

## Skins (`js/skins.js`)

A rocket has a hull, flame, trail, thruster puffs and satellite. The earned
ones are never sold: clearing a world earns its hull, three stars on every
mission in it earns its flame, and total stars earn the rest. The Shop's ships
are hulls drawn from pictures (`img/skins.webp`). The Hangar shows the earned
skins and the ships you own.

## How the server keeps it

All in `api/_lib/core.js` and `api/_lib/store.js`.

| Key | What |
| --- | --- |
| `stars:<pilot>` | Best stars per mission, only from runs the server has re-flown |
| `coins:<pilot>` | The balance |
| `ledger:<pilot>` | Every coin earned or spent and every skin gained, oldest first |
| `paid:<pilot>` | Rewards already paid |
| `items:<pilot>` | Skins owned |
| `iaptx:<transaction>` | An App Store transaction already credited, and to whom |

- **Earning.** A submitted run is re-flown (`js/replay.js`). Its stars go into
  `stars:`, and whatever those stars are worth and hasn't been paid is paid.
  Stars a device merely claims in its cloud save never count.
- **Atomic.** Every change to a balance goes through one Redis script
  (`POST_LUA`): it checks the thing hasn't happened before, checks the balance,
  moves the coins and writes the ledger in one step. Two requests at once
  can't spend the same coins or credit a purchase twice.
- **Spending.** The request carries the price the pilot was shown. If the
  server's price is different, nothing is charged.
- **Packs.** StoreKit 2 gives the app a transaction signed by Apple. The
  server checks the signature up to Apple's root certificate, the app and the
  product (`api/_lib/apple-iap.js`), and credits it once, ever. Only then does
  the app finish it with StoreKit. Until then it is kept and sent again, so
  losing the connection or closing the app loses nothing.
- **The phone** only keeps a copy to show. Coins never expire, and follow the
  pilot through the restore code or Sign in with Apple. Coins stay with a
  pilot: switching to another one doesn't move them, and the game says so first.
- **Deleting an account** deletes all of it but `iaptx:`, so a transaction
  can't be credited again to a new account.

Sandbox purchases (TestFlight and App Review) are credited like real ones,
marked `"env": "Sandbox"` in the ledger.

## Trying it

`npm run dev`, then open `/?shopdev`: packs are free there (only ever with the
in-memory store). `npm test` covers the server with that store, and `npm run
test:redis` runs the same tests against a real `redis-server`. Real purchases
need a TestFlight build and a sandbox Apple account: see
[APP_STORE.md](APP_STORE.md).

## Not built

- **Refunds.** A refunded transaction is refused if it hasn't been credited
  yet, but coins already credited stay. Taking them back needs App Store
  Server Notifications.
- Buying packs on the web or on Android. (Coins can be earned and spent there.)
