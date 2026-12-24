// Every number and name in the in-game economy. This is the only file to edit
// to change the currency's name, what flying pays, what ships cost or what a
// pack gives. js/economy.js reads it; docs/SHOP.md explains it.
//
// The server is the authority: it pays, prices and credits from its own copy,
// and the game downloads that copy (GET /api/shop) when it starts and when the
// Shop opens. So a change goes live for everyone, app included, as soon as
// the server is deployed. (A new ship also needs its picture, so an app
// update.)
(function (root) {
  'use strict';
  const EconomyConfig = {
    // What the currency is called in the game. Not settled: change it here.
    // (App Store product ids below deliberately don't contain it.)
    currency: { name: 'Gravs', symbol: '✦' },

    // What flying pays, by world (0 is Training). `each` is paid the first
    // time a mission is cleared, and again for the first time each of its
    // three stars is earned. `mastery` is paid once, when every mission in
    // the world has three stars. Replays pay nothing.
    rewards: {
      0: { each: 10, mastery: 100 },
      1: { each: 15, mastery: 1000 },
      2: { each: 20, mastery: 1250 },
      3: { each: 30, mastery: 1500 },
      4: { each: 40, mastery: 1750 },
      5: { each: 50, mastery: 2000 },
    },

    // What ships cost, by rarity. `pack` is the pack that covers one: the
    // Shop's real-money estimate uses that pack's rate. `mastery: true`:
    // the ship is only sold to pilots with three stars on every mission of
    // the ship's `masterWorld`, however many coins they have.
    rarities: {
      common: { name: 'Common', price: 200, pack: 'com.thrusterz.app.coins.tier1' },
      rare: { name: 'Rare', price: 500, pack: 'com.thrusterz.app.coins.tier2' },
      epic: { name: 'Epic', price: 1200, pack: 'com.thrusterz.app.coins.tier3' },
      legendary: { name: 'Legendary', price: 2500, pack: 'com.thrusterz.app.coins.tier4' },
      greatest: { name: 'Greatest Ship', price: 7000, pack: 'com.thrusterz.app.coins.tier5', mastery: true },
    },

    // Coin packs: consumable App Store products. The ids must match App Store
    // Connect and can never be changed or reused once created; names and coin
    // amounts can change any time. `usd` must match the price set there (it's
    // shown only until the App Store's own localized price loads).
    packs: [
      { id: 'com.thrusterz.app.coins.tier1', name: 'Puff', coins: 200, usd: 1.99 },
      { id: 'com.thrusterz.app.coins.tier2', name: 'Burn', coins: 550, usd: 4.99 },
      { id: 'com.thrusterz.app.coins.tier3', name: 'Booster', coins: 1200, usd: 9.99 },
      { id: 'com.thrusterz.app.coins.tier4', name: 'Stage', coins: 2600, usd: 19.99 },
      { id: 'com.thrusterz.app.coins.tier5', name: 'Heavy Lift', coins: 7000, usd: 49.99 },
      { id: 'com.thrusterz.app.coins.tier6', name: 'Mothership', coins: 15000, usd: 99.99 },
    ],

    // Ships (hull skins) with a picture in img/skins.webp. Ids are saved on
    // accounts, so never rename one; names can change. With a `rarity` the
    // ship is for sale; with `earn` it's a reward and never sold. Removing a
    // rarity takes a ship off sale without taking it from anyone who has it.
    // `facing: 'right'`: the picture's nose points right rather than up.
    ships: {
      // Rewards
      'bubblebolt': { name: 'Bubblebolt', earn: { world: 0, need: 'three' } },
      // Common
      'flying-saucer': { name: 'Flying Saucer', rarity: 'common' },
      'needle': { name: 'Needle', rarity: 'common' },
      'atomic-age': { name: 'Atomic Age', rarity: 'common' },
      'spore-cap': { name: 'Spore Cap', rarity: 'common' },
      'pixel-raider': { name: 'Pixel Raider', rarity: 'common' },
      'koi-spirit': { name: 'Koi Spirit', rarity: 'common', facing: 'right' },
      'neon-jelly': { name: 'Neon Jelly', rarity: 'common' },
      // Rare
      'cube-core': { name: 'Cube Core', rarity: 'rare' },
      'ion-saucer': { name: 'Ion Saucer', rarity: 'rare' },
      'solar-saucer': { name: 'Solar Saucer', rarity: 'rare' },
      'nova-saucer': { name: 'Nova Saucer', rarity: 'rare' },
      'toxin-saucer': { name: 'Toxin Saucer', rarity: 'rare' },
      'ultraviolet-saucer': { name: 'Ultraviolet Saucer', rarity: 'rare' },
      'stage-one': { name: 'Stage One', rarity: 'rare' },
      'spaceshuttle-model-1': { name: 'Spaceshuttle Model 1', rarity: 'rare' },
      'moo-rocket': { name: 'Moo Rocket', rarity: 'rare' },
      'hornet': { name: 'Hornet', rarity: 'rare' },
      'sky-zeppelin': { name: 'Sky Zeppelin', rarity: 'rare', facing: 'right' },
      'moon-shell': { name: 'Moon Shell', rarity: 'rare' },
      'deepdiver': { name: 'Deepdiver', rarity: 'rare', facing: 'right' },
      'neon-corsair': { name: 'Neon Corsair', rarity: 'rare' },
      'ion-skiff': { name: 'Ion Skiff', rarity: 'rare' },
      'cyber-pulse': { name: 'Cyber Pulse', rarity: 'rare' },
      'glacier-lance': { name: 'Glacier Lance', rarity: 'rare' },
      'cyber-wolf': { name: 'Cyber Wolf', rarity: 'rare' },
      'manta-ruby': { name: 'Manta Ruby', rarity: 'rare' },
      'manta-jade': { name: 'Manta Jade', rarity: 'rare' },
      'manta-aurum': { name: 'Manta Aurum', rarity: 'rare' },
      'manta-frost': { name: 'Manta Frost', rarity: 'rare' },
      'manta-sapphire': { name: 'Manta Sapphire', rarity: 'rare' },
      'volt-striker': { name: 'Volt Striker', rarity: 'rare' },
      'arc-lancer': { name: 'Arc Lancer', rarity: 'rare' },
      'photon-bolt': { name: 'Photon Bolt', rarity: 'rare' },
      'thunder-kite': { name: 'Thunder Kite', rarity: 'rare' },
      'twin-fang': { name: 'Twin Fang', rarity: 'rare' },
      'crescent': { name: 'Crescent', rarity: 'rare' },
      'warp-arrow': { name: 'Warp Arrow', rarity: 'rare' },
      'the-scarab': { name: 'The Scarab', rarity: 'rare' },
      'lucky-cat': { name: 'Lucky Cat', rarity: 'rare' },
      // Epic
      'manta': { name: 'Manta', rarity: 'epic' },
      'void-squid': { name: 'Void Squid', rarity: 'epic' },
      'booster-bot': { name: 'Booster Bot', rarity: 'epic' },
      'red-star-rocket': { name: 'Red Star Rocket', rarity: 'epic' },
      'tardigrade': { name: 'Tardigrade', rarity: 'epic' },
      'phantom': { name: 'Phantom', rarity: 'epic' },
      'maple': { name: 'Maple', rarity: 'epic' },
      'disco-ball': { name: 'Disco Ball', rarity: 'epic' },
      'sky-longship': { name: 'Sky Longship', rarity: 'epic', facing: 'right' },
      'quadra-orbital': { name: 'Quadra-orbital', rarity: 'epic' },
      'midas-blush': { name: 'Midas Blush', rarity: 'epic' },
      'mechamoth': { name: 'MechaMoth', rarity: 'epic' },
      'jade-dragon': { name: 'Jade Dragon', rarity: 'epic', facing: 'right' },
      // Legendary
      'halo-runner': { name: 'Halo Runner', rarity: 'legendary' },
      'star-dart': { name: 'Star Dart', rarity: 'legendary' },
      'liberty': { name: 'Liberty', rarity: 'legendary' },
      'prism': { name: 'Prism', rarity: 'legendary' },
      'phoenix': { name: 'Phoenix', rarity: 'legendary' },
      'eclipse': { name: 'Eclipse', rarity: 'legendary' },
      'midas': { name: 'Midas', rarity: 'legendary' },
      'giant-robot-head': { name: 'Giant Robot Head', rarity: 'legendary' },
      'darkside-of-the-moon': { name: 'Darkside of the Moon', rarity: 'legendary' },
      'ark': { name: 'Ark', rarity: 'legendary' },
      'midas-platinum': { name: 'Midas Platinum', rarity: 'legendary' },
      'midas-diamond': { name: 'Midas Diamond', rarity: 'legendary' },
      'golden-halo': { name: 'Golden Halo', rarity: 'legendary' },
      'coil-wing': { name: 'Coil Wing', rarity: 'legendary' },
      'magnetar': { name: 'Magnetar', rarity: 'legendary' },
      'stormcell-cruiser': { name: 'Stormcell Cruiser', rarity: 'legendary' },
      'blue-whale': { name: 'Blue Whale', rarity: 'legendary', facing: 'right' },
      'ashfall': { name: 'Ashfall', rarity: 'legendary' },
      'spacecrane': { name: 'SpaceCrane', rarity: 'legendary' },
      // Greatest
      'broadside': { name: 'Broadside', rarity: 'greatest', facing: 'right', masterWorld: 4 },
    },
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = EconomyConfig;
  else root.EconomyConfig = EconomyConfig;
})(typeof window !== 'undefined' ? window : globalThis);
