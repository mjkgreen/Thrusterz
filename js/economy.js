// STARBUX: the in-game currency. Players buy STARBUX packs from the App
// Store (the only in-app purchases), earn a few by flying, and spend them in
// the Shop on skins and on opening a world early. Adding a skin to the Shop
// is one line in RARITY below: no new App Store product.
//
// Every number here is a placeholder until the economy is settled. The
// server reads this same file, so balances, prices and rewards always agree
// between the game and the server. See docs/SHOP.md.
(function (root) {
  'use strict';
  const Skins = typeof module !== 'undefined' && module.exports ? require('./skins.js') : root.Skins;

  const NAME = 'STARBUX';
  const SYMBOL = '✦';

  // ------------------------------------------------------------- prices
  // What each rarity costs, in STARBUX.
  const RARITIES = {
    common: { name: 'Common', price: 100 },
    rare: { name: 'Rare', price: 200 },
    epic: { name: 'Epic', price: 500 },
    legendary: { name: 'Legendary', price: 1000 },
  };
  // Every Shop skin (skins with `shop: true` in js/skins.js) and its rarity.
  // A Shop skin missing here is priced as common.
  const RARITY = {
    // Hulls
    cadet: 'common', retro: 'common', stealth: 'rare', tiger: 'rare', shuttle: 'epic', gold: 'legendary',
    // Flames
    blue: 'common', sunset: 'rare', ghost: 'rare', goldflame: 'legendary',
    // Trails
    neon: 'rare', goldtrail: 'legendary',
    // Thrusters
    rings: 'common', neondust: 'common', golddust: 'legendary',
    // Satellites
    silver: 'common', hubble: 'rare', voyager: 'rare', iss: 'epic', jwst: 'epic', goldsat: 'legendary',
  };
  // Opening a world early, without waiting for the stars it needs.
  const WORLD_PRICE = 400;

  // ------------------------------------------------------------- earning
  // STARBUX for flying, paid once each from the server's verified runs, so
  // replaying a mission never pays twice:
  //   clear: the first time a mission is cleared
  //   star: each star earned on a mission (best run)
  //   worldClear: every mission in a world cleared
  //   worldThree: three stars on every mission in a world
  const EARN = { clear: 10, star: 5, worldClear: 50, worldThree: 150 };

  // ------------------------------------------------------------- packs
  // The STARBUX packs sold through the App Store: consumable in-app
  // purchases, so they can be bought again. The ids are the App Store Connect
  // product ids and must not change once live; the amounts can change at any
  // time (the server credits whatever the pack gives when it's bought).
  // `price` is a fallback label: the App Store's localized price is shown
  // whenever the store can be reached.
  const P = 'com.thrusterz.app.starbux.';
  const PACKS = [
    { id: P + 'tier1', bux: 120, price: '$0.99', name: 'Handful' },
    { id: P + 'tier2', bux: 650, price: '$4.99', name: 'Pouch', tag: 'Popular' },
    { id: P + 'tier3', bux: 1400, price: '$9.99', name: 'Crate' },
    { id: P + 'tier4', bux: 3000, price: '$19.99', name: 'Vault', tag: 'Best value' },
  ];
  const PACK = Object.fromEntries(PACKS.map(p => [p.id, p]));

  // ------------------------------------------------------------- the shop
  // What can be bought with STARBUX. Ids: a skin id, or 'world.<n>'.
  const WORLD_ITEM = /^world\.(\d+)$/;
  function item(id) {
    const s = typeof id === 'string' ? id : '';
    const w = WORLD_ITEM.exec(s);
    if (w) return +w[1] >= 2 ? { id: s, kind: 'world', world: +w[1], price: WORLD_PRICE } : null;
    const it = Skins.byId(s);
    if (!it || !it.shop) return null;
    const rarity = RARITIES[RARITY[s]] ? RARITY[s] : 'common';
    return { id: s, kind: 'skin', skin: it, rarity, price: RARITIES[rarity].price };
  }
  const SHOP_SKINS = Skins.ALL.filter(it => it.shop).map(it => item(it.id));
  const priceOf = (id) => { const it = item(id); return it ? it.price : null; };
  // Worlds opened early, from the ids on a pilot's account.
  const worldsOwned = (owns) => (owns || []).map(id => WORLD_ITEM.exec(id)).filter(Boolean).map(m => +m[1]);

  // STARBUX earned by flying, from best stars per mission ({ levelId: stars }).
  // A total, not a delta: the server pays the difference from what it has
  // already paid.
  function flightBux(stars, levels) {
    const s = stars || {}, worlds = {};
    let total = 0;
    for (const L of levels) {
      if (L.test) continue;
      const n = Math.max(0, Math.min(3, s[L.id] | 0)), w = L.world != null ? L.world : 1;
      if (n) total += EARN.clear + n * EARN.star;
      const k = worlds[w] || (worlds[w] = { missions: 0, cleared: 0, three: 0 });
      k.missions++; if (n) k.cleared++; if (n === 3) k.three++;
    }
    for (const [w, k] of Object.entries(worlds)) {
      if (+w < 1 || !k.missions) continue; // Training pays per mission only
      if (k.cleared === k.missions) total += EARN.worldClear;
      if (k.three === k.missions) total += EARN.worldThree;
    }
    return total;
  }

  const fmt = (n) => SYMBOL + ' ' + Math.round(n || 0).toLocaleString('en-US');

  const Economy = { NAME, SYMBOL, RARITIES, RARITY, WORLD_PRICE, EARN, PACKS, PACK, SHOP_SKINS, item, priceOf, worldsOwned, flightBux, fmt };
  if (typeof module !== 'undefined' && module.exports) module.exports = Economy;
  else root.Economy = Economy;
})(typeof window !== 'undefined' ? window : globalThis);
