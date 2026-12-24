// The in-game economy: what a pilot's verified stars have earned, what ships
// cost and what packs give. Pure logic over js/economy-config.js, shared by
// the game (to show it) and the server (to do it).
(function (root) {
  'use strict';
  const node = typeof module !== 'undefined' && module.exports;
  let C = node ? require('./economy-config.js') : root.EconomyConfig;

  // The game replaces its built-in numbers with the server's, so prices on
  // screen are the ones that will be charged. Anything malformed is ignored.
  function configure(cfg) {
    const ok = cfg && cfg.currency && typeof cfg.currency.name === 'string' && cfg.rewards && cfg.rarities && Array.isArray(cfg.packs) && cfg.ships;
    if (ok) C = cfg;
    return !!ok;
  }

  const own = (o, k) => (typeof k === 'string' && Object.hasOwn(o, k) ? o[k] : null);
  const worldOf = (L) => (L.world != null ? L.world : 1);
  const pack = (id) => C.packs.find(p => p.id === id) || null;

  // A ship that's for sale, or null.
  function item(id) {
    const ship = own(C.ships, id), rarity = ship && own(C.rarities, ship.rarity);
    if (!rarity) return null;
    return { id, name: ship.name, rarity: ship.rarity, price: rarity.price, masterWorld: rarity.mastery ? ship.masterWorld : null };
  }
  const items = () => Object.keys(C.ships).map(item).filter(Boolean);

  // Has every mission in a world got three stars? `stars`: { levelId: best }.
  function mastered(world, stars, levels) {
    const ls = levels.filter(L => !L.test && worldOf(L) === world);
    return ls.length > 0 && ls.every(L => stars[L.id] >= 3);
  }

  // Every reward these stars are worth. Each has an id that is paid at most
  // once per pilot, so this can be recomputed from scratch at any time.
  function rewards(stars, levels) {
    const out = [], worlds = new Set();
    for (const L of levels) {
      if (L.test) continue;
      const w = worldOf(L), pay = C.rewards[w], n = Math.max(0, Math.min(3, stars[L.id] | 0));
      worlds.add(w);
      if (!pay || !n) continue;
      out.push({ id: 'clear:' + L.id, amount: pay.each });
      for (let k = 1; k <= n; k++) out.push({ id: 'star:' + L.id + ':' + k, amount: pay.each });
    }
    for (const w of worlds) if (C.rewards[w] && mastered(w, stars, levels)) out.push({ id: 'mastery:' + w, amount: C.rewards[w].mastery });
    return out;
  }

  // Roughly what an item costs in real money, at the rate of the pack that
  // covers it. `store`: the App Store's own prices, { packId: { price,
  // currency } }, used when they're known.
  function estimate(id, store) {
    const it = item(id), p = it && pack(C.rarities[it.rarity].pack);
    if (!p) return '';
    const live = store && store[p.id], known = live && live.price > 0 && live.currency;
    const amount = it.price * (known ? live.price : p.usd) / p.coins;
    try { return '≈ ' + amount.toLocaleString(undefined, { style: 'currency', currency: known ? live.currency : 'USD' }); } catch (e) { return ''; }
  }

  const fmt = (n) => C.currency.symbol + ' ' + Math.round(n || 0).toLocaleString('en-US');

  const Economy = {
    configure, item, items, pack, mastered, rewards, estimate, fmt,
    get config() { return C; },
    get name() { return C.currency.name; },
    get rarities() { return C.rarities; },
    get packs() { return C.packs; },
  };
  if (node) module.exports = Economy;
  else root.Economy = Economy;
})(typeof window !== 'undefined' ? window : globalThis);
