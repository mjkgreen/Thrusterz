// Rocket skins: hull, engine flame, trail and side-thruster (RCS) puffs.
// Some are earned: clearing every mission in a world earns its hull, three
// stars on every mission earns its flame, and total-star milestones earn
// trails and thruster puffs. The ships in js/economy-config.js are hulls too,
// drawn from pictures (img/skins.webp); most of those are sold in the Shop.
// Shared by the game (drawing, the Hangar, the Shop) and the server, which
// keeps what each pilot really has, so the leaderboards only show real ones.
// Skins are looks only: nothing here touches the physics.
(function (root) {
  'use strict';
  const node = typeof module !== 'undefined' && module.exports;
  const SHIPS = (node ? require('./economy-config.js') : root.EconomyConfig).ships;
  const ATLAS = node ? require('./skin-atlas.js') : root.SkinAtlas;

  const TAU = Math.PI * 2;

  // How an item is earned: { world, need: 'clear' | 'three' } finishes a
  // world; { stars: n } is n stars in total; { shop: true } is bought in
  // the Shop, or no longer sold.
  // No rule: standard issue.

  // Hulls. `fill` is the hull's top-to-bottom gradient; `pattern` is painted
  // over it, clipped to the hull. `shape: 'needle'` is a longer nose and
  // bigger fins.
  const HULLS = [
    { id: 'classic', name: 'Classic', desc: 'The white rocket every pilot starts with.', cap: '#e8c45a', capLine: '#8a6a1a', fill: ['#ffffff', '#eef2fa', '#b9c4dc'], line: '#7f8aa8', fin: '#d9e0ee', nozzle: '#3a4a72' },
    { id: 'checker', name: 'Checkerboard', desc: 'Black and white checks, like 1940s test rockets painted so the cameras could see them roll.', world: 1, need: 'clear', fill: ['#ffffff', '#f2f4f8', '#c9cfdc'], line: '#3a3f4c', fin: '#262a33', finLine: '#0e1015', nozzle: '#262a33', pattern: 'checker', ink: '#262a33' },
    { id: 'nebula', name: 'Nebula', desc: 'Deep violet, dusted with stars.', world: 2, need: 'clear', fill: ['#f0c8ff', '#a45cf0', '#4b1f8f'], line: '#2e1260', fin: '#f78cff', finLine: '#7a2a90', nozzle: '#241046', pattern: 'stars', ink: '#ffffff' },
    { id: 'hazard', name: 'Hazard', desc: 'Caution yellow with black stripes, built for the no-fly zones.', world: 3, need: 'clear', fill: ['#ffe97a', '#ffcc33', '#c89400'], line: '#5a4300', fin: '#1e1e22', finLine: '#000000', nozzle: '#1e1e22', pattern: 'hazard', ink: '#1e1e22' },
    { id: 'saturnv', name: 'Saturn V', desc: 'The Moon rocket: three white stages with black roll markings, the Apollo spacecraft and its red escape tower. In multi-stage missions it drops its stages one by one.', stars: 250, custom: 'saturn', line: '#4a4f5c', fin: '#1c1e24' },
    { id: 'chrome', name: 'Chrome Needle', desc: 'A longer nose, bigger swept fins and a mirror finish.', world: 4, need: 'clear', shape: 'needle', fill: ['#ffffff', '#9aa6bd', '#eef2fa', '#5d6a85'], line: '#4a5570', fin: '#c8a8ff', finLine: '#5b3f99', nozzle: '#2a3150', pattern: 'pinstripe', ink: '#8cf0ff' },
  ];

  // The picture ships. One whose picture isn't in the atlas is left out.
  for (const [id, sh] of Object.entries(SHIPS)) {
    if (!Object.hasOwn(ATLAS, id)) continue;
    HULLS.push(Object.assign({ id, name: sh.name, desc: '', sprite: ATLAS[id], facing: sh.facing || 'up' }, sh.earn || { shop: true }));
  }

  // Flames: outer plume, pale core, and the exhaust particles' colour from
  // `hot` (just out of the nozzle) to `cool` (fading). `pulse` throbs.
  const FLAMES = [
    { id: 'standard', name: 'Standard', desc: 'Orange and gold: the classic burn.', outer: [[255, 200, 70, 0.95], [255, 122, 26, 0.85], [255, 90, 20, 0]], core: [[255, 248, 200, 0.95], [255, 230, 140, 0]], hot: [255, 250, 60], cool: [255, 150, 0] },
    { id: 'crimson', name: 'Strontium Red', desc: 'Deep red, the colour strontium burns in a flame test.', world: 1, need: 'three', outer: [[255, 110, 110, 0.95], [220, 20, 50, 0.85], [160, 0, 40, 0]], core: [[255, 225, 225, 0.95], [255, 140, 150, 0]], hot: [255, 200, 200], cool: [210, 20, 50] },
    { id: 'plasma', name: 'Plasma', desc: 'A hot magenta plume.', world: 2, need: 'three', outer: [[255, 150, 255, 0.95], [190, 60, 255, 0.85], [110, 30, 255, 0]], core: [[255, 240, 255, 0.95], [255, 170, 255, 0]], hot: [255, 220, 255], cool: [170, 60, 255] },
    { id: 'boron', name: 'Boron Green', desc: 'Bright green, the colour boron burns in a flame test.', world: 3, need: 'three', outer: [[190, 255, 120, 0.95], [60, 220, 80, 0.85], [20, 160, 60, 0]], core: [[240, 255, 225, 0.95], [190, 255, 160, 0]], hot: [230, 255, 190], cool: [40, 200, 70] },
    { id: 'pulsar', name: 'Pulsar', desc: 'White-hot and pulsing, like the star it\'s named for.', world: 4, need: 'three', pulse: true, outer: [[140, 245, 255, 0.95], [120, 120, 255, 0.85], [200, 120, 255, 0]], core: [[255, 255, 255, 1], [190, 250, 255, 0]], hot: [235, 255, 255], cool: [170, 110, 255] },
  ];

  // Trails: the line behind the ship showing where it has been. `fade`
  // dims the older end; `rainbow` cycles colour along it; `glow` adds a
  // soft wide stroke under it.
  const TRAILS = [
    { id: 'faint', name: 'Standard', desc: 'A faint amber line.', color: [255, 190, 110], alpha: 0.35, width: 1.5 },
    { id: 'comet', name: 'Comet', desc: 'A bright cyan tail that glows, then fades behind you.', stars: 100, color: [120, 230, 255], alpha: 0.85, width: 2, fade: true, glow: true },
    { id: 'aurora', name: 'Aurora', desc: 'Shifts through every colour along your path.', stars: 300, color: [140, 255, 200], alpha: 0.8, width: 2.2, fade: true, glow: true, rainbow: true },
  ];

  // Side-thruster puffs: `kind` 'puff' (small squares), 'spark' (longer,
  // streaky) or 'ring' (little circles).
  const RCSES = [
    { id: 'puff', name: 'Standard', desc: 'Small white puffs.', color: [220, 235, 255], kind: 'puff', life: 0.18, size: 1.6 },
    { id: 'sparks', name: 'Ember Sparks', desc: 'Orange sparks that hang in the air a little longer.', stars: 200, color: [255, 150, 60], kind: 'spark', life: 0.35, size: 1.8 },
  ];

  // Satellites (the craft you fly once a rocket has delivered one). `shape`:
  // 'box' (body with two solar panels) or 'sphere' (a ball trailing four long
  // antennas).
  const SATS = [
    { id: 'foil', name: 'Gold Foil', desc: 'A foil-wrapped box with two blue solar panels.', shape: 'box', body: '#e8c45a', bodyLine: '#8a6a1a', panel: '#4f7fd8', panelLine: '#9fc0ff' },
    { id: 'sputnik', name: 'Sputnik', desc: 'A polished ball trailing four long antennas, like the very first satellite in 1957.', stars: 150, shape: 'sphere', body: '#e6e9ef', bodyLine: '#7b8496', panel: '#c9ced8', panelLine: '#c9ced8' },
  ];

  // Slots in a look, and the items each takes: standard issue first, then
  // the ones earned by flying (worlds, then stars), then the Shop's.
  const rank = (it) => (it.shop ? 2 : it.stars != null ? 1.5 : it.world != null ? 1 : 0);
  for (const list of [HULLS, FLAMES, TRAILS, RCSES, SATS]) list.sort((a, b) => rank(a) - rank(b)); // stable: keeps the order within each group
  const SLOTS = { hull: HULLS, flame: FLAMES, trail: TRAILS, rcs: RCSES, sat: SATS };
  const TABLE = Object.fromEntries(Object.entries(SLOTS).map(([k, list]) => [k, Object.fromEntries(list.map(it => [it.id, it]))]));
  const HULL = TABLE.hull, FLAME = TABLE.flame, TRAIL = TABLE.trail, RCS = TABLE.rcs, SAT = TABLE.sat;
  const DEFAULT = Object.fromEntries(Object.entries(SLOTS).map(([k, list]) => [k, list[0].id]));
  const ALL = [].concat(...Object.values(SLOTS));
  const SLOT_OF = Object.fromEntries(Object.entries(SLOTS).flatMap(([k, list]) => list.map(it => [it.id, k])));
  const byId = (id) => (Object.hasOwn(SLOT_OF, id) ? TABLE[SLOT_OF[id]][id] : null);
  const slotOf = (id) => (Object.hasOwn(SLOT_OF, id) ? SLOT_OF[id] : null);
  const standard = (it) => it.world == null && it.stars == null && !it.shop;

  // ------------------------------------------------------------- unlocks
  const worldOf = (L) => (L.world != null ? L.world : 1);
  // How far a pilot is towards an item: missions cleared (or three-starred)
  // out of the world's missions, or stars out of the milestone. `stars` is
  // { levelId: best stars }.
  function progressOf(item, stars, levels) {
    if (item.shop) return { have: 0, of: 0, done: false };
    if (item.stars != null) {
      const have = levels.reduce((a, l) => a + (l.test ? 0 : stars[l.id] || 0), 0);
      return { have: Math.min(have, item.stars), of: item.stars, done: have >= item.stars };
    }
    if (item.world == null) return { have: 0, of: 0, done: true };
    const ls = levels.filter(l => !l.test && worldOf(l) === item.world);
    const min = item.need === 'three' ? 3 : 1;
    const have = ls.filter(l => (stars[l.id] || 0) >= min).length;
    return { have, of: ls.length, done: ls.length > 0 && have === ls.length };
  }
  // Every item these stars have earned (standard issue included).
  function earned(stars, levels) {
    return ALL.filter(it => progressOf(it, stars || {}, levels).done).map(it => it.id);
  }
  // A look made only of real items; anything unknown falls back to standard.
  function cleanLook(look) {
    const l = look && typeof look === 'object' ? look : {};
    return Object.fromEntries(Object.keys(SLOTS).map(k => [k, TABLE[k][l[k]] ? l[k] : DEFAULT[k]]));
  }
  // The parts of a look its owner has actually earned or bought.
  function shownLook(look, owned) {
    const l = cleanLook(look), has = (id) => standard(byId(id)) || (owned || []).includes(id);
    return Object.fromEntries(Object.keys(SLOTS).map(k => [k, has(l[k]) ? l[k] : DEFAULT[k]]));
  }

  // ------------------------------------------------------------- drawing
  // The rocket points along +x with its middle at the origin, matching the
  // app icon. L is the half-length (9 in flight).
  function hullPath(g, L, hull) {
    const needle = hull.shape === 'needle', W = needle ? 3 : 3.4, tail = -L + 1, nose = L + (needle ? 8 : 4);
    g.beginPath();
    g.moveTo(nose, 0);
    g.bezierCurveTo(nose - 3, -W * 0.85, L * 0.2, -W * 1.08, -L * 0.3, -W);
    g.lineTo(tail, -W * 0.86);
    g.lineTo(tail, W * 0.86);
    g.lineTo(-L * 0.3, W);
    g.bezierCurveTo(L * 0.2, W * 1.08, nose - 3, W * 0.85, nose, 0);
    return { W, tail, nose };
  }

  function paintPattern(g, L, hull, d) {
    const { W, tail, nose } = d, ink = hull.ink;
    g.save(); g.clip();
    if (hull.pattern === 'checker') {
      const s = W;
      for (let x = tail, i = 0; x < nose; x += s * 1.4, i++) {
        g.fillStyle = ink;
        g.fillRect(x, i % 2 ? -W * 1.2 : 0, s * 1.4, W * 1.2);
      }
    } else if (hull.pattern === 'hazard') {
      g.strokeStyle = ink; g.lineWidth = 1.3;
      for (let x = tail - W * 2; x < L * 0.2; x += 3) { g.beginPath(); g.moveTo(x, W * 1.2); g.lineTo(x + W * 2.4, -W * 1.2); g.stroke(); }
    } else if (hull.pattern === 'stars') {
      g.fillStyle = ink;
      for (const [x, y, r] of [[-L * 0.6, -W * 0.4, 0.45], [-L * 0.1, W * 0.45, 0.35], [L * 0.55, -W * 0.3, 0.3], [-L * 0.35, W * 0.1, 0.25], [L * 0.75, W * 0.35, 0.25]]) {
        g.beginPath(); g.arc(x, y, r, 0, TAU); g.fill();
      }
    } else if (hull.pattern === 'pinstripe') {
      g.strokeStyle = ink; g.lineWidth = 0.6;
      g.beginPath(); g.moveTo(tail, 0); g.lineTo(nose, 0); g.stroke();
    }
    g.restore();
  }

  // ------------------------------------------------- real-rocket shapes
  // A cylinder along x from x0 to x1 at height y, radius r, shaded top to
  // bottom, with a pointed nose `nose` long (0: flat).
  function cylinder(g, x0, x1, y, r, colors, line, nose) {
    const gr = g.createLinearGradient(0, y - r, 0, y + r);
    gr.addColorStop(0, colors[0]); gr.addColorStop(0.5, colors[1]); gr.addColorStop(1, colors[2]);
    g.fillStyle = gr; g.strokeStyle = line; g.lineWidth = 0.6;
    g.beginPath(); g.moveTo(x0, y - r); g.lineTo(x1, y - r);
    if (nose) g.quadraticCurveTo(x1 + nose * 0.7, y - r * 0.8, x1 + nose, y); else g.lineTo(x1, y + r);
    if (nose) g.quadraticCurveTo(x1 + nose * 0.7, y + r * 0.8, x1, y + r);
    g.lineTo(x0, y + r); g.closePath(); g.fill(); g.stroke();
  }
  // A taper from radius r0 at x0 to r1 at x1.
  function frustum(g, x0, r0, x1, r1, fill, line) {
    g.fillStyle = fill; g.strokeStyle = line; g.lineWidth = 0.6;
    g.beginPath(); g.moveTo(x0, -r0); g.lineTo(x1, -r1); g.lineTo(x1, r1); g.lineTo(x0, r0); g.closePath(); g.fill(); g.stroke();
  }
  const WHITE = ['#ffffff', '#eef1f6', '#b9c0ce'];
  // Rockets drawn as a stack of pieces, bottom first. When a mission drops
  // stages, the rocket sheds pieces to match (see view()), and each dropped
  // stage is drawn as the pieces it took away. Each piece: its extent along
  // x (x0, x1), where its engines fire from (tail, engines: y offsets), and
  // draw(g, t, payload, hull, bottom): t is the stack's tail x; `bottom`
  // is true when nothing is below it (so its nozzles show).
  const CUSTOM = {
    // Saturn V: S-IC, S-II, then S-IVB with the Apollo spacecraft and escape
    // tower.
    saturn: {
      scale: 1.2,
      pieces: [
        { x0: -1.6, x1: 7, tail: 0, engines: [-1.6, 0, 1.6], draw(g, t, payload, hull) {
          const ink = '#16181d';
          g.fillStyle = ink;
          for (const sgn of [-1, 1]) { g.beginPath(); g.moveTo(t + 2.5, sgn * 2.6); g.lineTo(t - 0.4, sgn * 4.4); g.lineTo(t, sgn * 2.6); g.closePath(); g.fill(); }
          g.fillStyle = '#2a2d36'; for (const y of [-1.6, 0, 1.6]) g.fillRect(t - 1.4, y - 0.5, 1.4, 1);
          cylinder(g, t, t + 7, 0, 2.6, WHITE, hull.line, 0);
          g.fillStyle = ink; g.fillRect(t + 0.3, -2.6, 2.2, 2.6); g.fillRect(t + 2.5, 0, 2.2, 2.6); g.fillRect(t + 6.3, -2.6, 0.7, 5.2);
        } },
        { x0: 5.6, x1: 15, tail: 7, engines: [-1.2, 0, 1.2], draw(g, t, payload, hull, bottom) {
          if (bottom) { g.fillStyle = '#2a2d36'; for (const y of [-1.2, 0, 1.2]) g.fillRect(t + 5.8, y - 0.4, 1.2, 0.8); }
          cylinder(g, t + 7, t + 13.6, 0, 2.6, WHITE, hull.line, 0);
          frustum(g, t + 13.6, 2.6, t + 15, 2, '#f1f3f7', hull.line);
        } },
        { x0: 14, x1: 26.8, tail: 15, engines: [0], draw(g, t, payload, hull, bottom) {
          const ink = '#16181d';
          if (bottom) { g.fillStyle = '#2a2d36'; g.fillRect(t + 14, -0.6, 1, 1.2); }
          cylinder(g, t + 15, t + 18.4, 0, 2, WHITE, hull.line, 0);
          g.fillStyle = ink; g.fillRect(t + 16.6, -2, 1.8, 2);
          frustum(g, t + 18.4, 2, t + 20.4, 1.6, '#d5dae4', hull.line);
          frustum(g, t + 20.4, 1.6, t + 22.8, 0.35, '#c9ced8', hull.line);
          g.strokeStyle = ink; g.lineWidth = 0.7; g.beginPath(); g.moveTo(t + 22.6, 0); g.lineTo(t + 25.4, 0); g.stroke();
          g.fillStyle = '#c0392b'; g.fillRect(t + 24.6, -0.75, 2.2, 1.5);
        } },
      ],
    },
  };
  // Which pieces show while flying stage `stage` of `rockets` rocket stages
  // (satellite stages don't count): a one-stage mission shows the whole
  // stack; otherwise the pieces are shared out so the last rocket stage is
  // the top piece alone. Returns [from, to) piece indices.
  function piecesFor(hull, stage, rockets) {
    const n = CUSTOM[hull.custom].pieces.length;
    const start = (k) => (rockets <= 1 ? 0 : Math.round(Math.min(k, rockets - 1) * (n - 1) / (rockets - 1)));
    // The last rocket stage, dropped (releasing a satellite), takes all
    // that is left of the stack with it.
    const last = stage >= rockets - 1;
    return { ship: [start(stage), n], dropped: [start(stage), last ? n : Math.max(start(stage) + 1, start(stage + 1))] };
  }
  // How to place pieces [from, to) of a stack: scaled, and shifted so the
  // pieces flying now are centred on the ship. `shownFrom` is the bottom
  // piece of the stack the ship had when these pieces were on it.
  // What is left after dropping stages is enlarged to the whole stack's
  // length, so an upper stage flies full size; `grow` (0..1) eases it there
  // just after a drop.
  const span = (ps) => [Math.min(...ps.map(p => p.x0)), Math.max(...ps.map(p => p.x1))];
  function stackXform(hull, L, shownFrom, grow) {
    const c = CUSTOM[hull.custom], t = -L + 1, [x0, x1] = span(c.pieces.slice(shownFrom)), [a0, a1] = span(c.pieces);
    const fit = (a1 - a0) / (x1 - x0), g = grow == null ? 1 : grow;
    return { k: c.scale * (1 + (fit - 1) * g), dx: -(t + (x0 + x1) / 2), t };
  }
  function drawStack(g, L, payload, hull, from, to, shownFrom, grow) {
    const c = CUSTOM[hull.custom], f = from == null ? 0 : from, e = to == null ? c.pieces.length : to;
    const x = stackXform(hull, L, shownFrom == null ? f : shownFrom, grow);
    g.save(); g.scale(x.k, x.k); g.translate(x.dx, 0);
    for (let i = f; i < e; i++) c.pieces[i].draw(g, x.t, payload && i === c.pieces.length - 1, hull, i === f);
    g.restore();
    g.lineWidth = 1;
  }
  // Where a whole stack's nose and tail end up (for fitting icons).
  function stackRight(hull, L) { const c = CUSTOM[hull.custom], x = stackXform(hull, L, 0); return (x.t + Math.max(...c.pieces.map(p => p.x1)) + x.dx) * x.k + 0.5; }
  // Engines of a stack showing from piece `from` up: { x, y } of each.
  function stackEngines(hull, L, from, grow) {
    const c = CUSTOM[hull.custom], x = stackXform(hull, L, from, grow);
    const out = [];
    for (const p of c.pieces.slice(from)) for (const y of p.engines) out.push({ x: (x.t + p.tail + x.dx) * x.k, y: y * x.k });
    return { list: out, k: x.k };
  }

  // Is a #rrggbb colour dark (so a seam on it should be light)?
  function dark(hex) {
    const n = parseInt(String(hex).slice(1, 7), 16);
    return 0.299 * (n >> 16) + 0.587 * ((n >> 8) & 255) + 0.114 * (n & 255) < 110;
  }

  // ------------------------------------------------------ picture ships
  // The atlas is only fetched once something needs it (the page's
  // <img id="skin-atlas" data-src>), and until it has loaded a picture ship
  // is drawn as the classic rocket.
  let atlasImg = null;
  const waiting = new Map(); // canvas -> what to draw on it when the pictures arrive
  function atlas() {
    if (!atlasImg && typeof document !== 'undefined') {
      atlasImg = document.getElementById('skin-atlas');
      if (atlasImg && !atlasImg.src) {
        atlasImg.onload = () => { for (const [c, args] of waiting) drawIcon(c, ...args); waiting.clear(); };
        atlasImg.src = atlasImg.dataset.src;
      }
    }
    return atlasImg && atlasImg.complete && atlasImg.naturalWidth ? atlasImg : null;
  }
  // A picture ship's size in flight: { len } along its nose, { wide } across.
  // Its longer side is 32, so it reads about as big as the other rockets.
  const SPRITE_SIZE = 32;
  function spriteBox(hull) {
    const [, , w, h] = hull.sprite, k = SPRITE_SIZE / Math.max(w, h);
    return hull.facing === 'right' ? { len: w * k, wide: h * k } : { len: h * k, wide: w * k };
  }
  // Drawn with the nose along +x and the middle at the origin. False if the
  // picture isn't there yet.
  function drawSprite(g, hull) {
    const img = atlas();
    if (!img) return false;
    const [x, y, w, h] = hull.sprite, k = SPRITE_SIZE / Math.max(w, h);
    g.save();
    if (hull.facing !== 'right') g.rotate(Math.PI / 2);
    g.imageSmoothingQuality = 'high';
    g.drawImage(img, x, y, w, h, -w * k / 2, -h * k / 2, w * k, h * k);
    g.restore();
    return true;
  }

  // The rocket body. `payload`: the nose is the gold fairing holding cargo
  // (the same for every skin: it tells you there's something to drop).
  // from, to, shownFrom, grow: for stacked rockets, which pieces to draw
  // (see piecesFor) and how far they've grown since the last drop; other
  // hulls ignore them.
  function drawRocket(g, L, payload, hull, from, to, shownFrom, grow) {
    hull = hull || HULLS[0];
    if (hull.sprite) { if (drawSprite(g, hull)) return; hull = HULLS[0]; }
    if (hull.custom) { drawStack(g, L, payload, hull, from, to, shownFrom, grow); return; }
    const needle = hull.shape === 'needle', W = needle ? 3 : 3.4, tail = -L + 1;
    // Fins (behind the hull)
    g.fillStyle = hull.fin; g.strokeStyle = hull.finLine || hull.line; g.lineWidth = 0.8;
    const fl = needle ? 5.6 : 4.2, sweep = needle ? 3.6 : 2.6;
    for (const sgn of [-1, 1]) {
      g.beginPath();
      g.moveTo(-L * 0.15, sgn * W * 0.9);
      g.lineTo(tail - sweep, sgn * (W + fl));
      g.lineTo(tail - sweep + 0.4, sgn * (W + 1.6));
      g.lineTo(tail + 1, sgn * W);
      g.closePath(); g.fill(); g.stroke();
    }
    // Hull
    // Three colours: lit top, body, shaded underside. More: evenly spaced (a sheen).
    const gr = g.createLinearGradient(0, -W, 0, W), n = hull.fill.length;
    hull.fill.forEach((c, i) => gr.addColorStop(n === 3 ? [0, 0.55, 1][i] : i / (n - 1), c));
    g.fillStyle = gr; g.strokeStyle = hull.line; g.lineWidth = 0.9;
    const d = hullPath(g, L, hull);
    g.fill();
    if (hull.pattern) paintPattern(g, L, hull, d);
    hullPath(g, L, hull); g.stroke();
    // Nozzle
    g.fillStyle = hull.nozzle;
    g.fillRect(tail - 1.6, -W * 0.62, 1.8, W * 1.24);
    if (payload) {
      // The fairing over the payload, in the hull's accent colour (gold on
      // the classic rocket), with a seam so it reads as a separate cap.
      const cap = hull.cap || hull.fin, nose = d.nose;
      g.fillStyle = cap; g.strokeStyle = hull.capLine || hull.finLine || hull.line;
      g.beginPath();
      g.moveTo(nose, 0); g.bezierCurveTo(nose - 3, -W * 0.85, L * 0.45, -W * 1.06, L * 0.15, -W * 1.04);
      g.lineTo(L * 0.15, W * 1.04); g.bezierCurveTo(L * 0.45, W * 1.06, nose - 3, W * 0.85, nose, 0);
      g.fill(); g.stroke();
      g.strokeStyle = dark(cap) ? 'rgba(255,255,255,0.45)' : 'rgba(0,0,0,0.35)';
      g.beginPath(); g.moveTo(L * 0.15, -W); g.lineTo(L * 0.15, W); g.stroke();
      g.lineWidth = 1;
      return;
    }
    // Porthole
    g.fillStyle = '#0b1338'; g.beginPath(); g.arc(L * 0.3, 0, 2.1, 0, TAU); g.fill();
    g.fillStyle = hull.window || '#2fb8d8'; g.beginPath(); g.arc(L * 0.3, 0, 1.45, 0, TAU); g.fill();
    g.fillStyle = 'rgba(220,250,255,0.9)'; g.beginPath(); g.arc(L * 0.3 + 0.5, -0.5, 0.5, 0, TAU); g.fill();
    g.lineWidth = 1;
  }

  // A satellite, facing +x (its antenna or aperture forward).
  function drawSatellite(g, sat) {
    sat = sat || SATS[0];
    const panels = (y0) => {
      g.fillStyle = sat.panel; g.strokeStyle = sat.panelLine; g.lineWidth = 0.8;
      for (const y of [y0, -y0 - 8]) {
        g.fillRect(-2.5, y, 5, 8); g.strokeRect(-2.5, y, 5, 8);
        g.lineWidth = 0.4; g.beginPath(); g.moveTo(-2.5, y + 4); g.lineTo(2.5, y + 4); g.moveTo(0, y); g.lineTo(0, y + 8); g.stroke(); g.lineWidth = 0.8;
      }
    };
    if (sat.shape === 'sphere') {
      g.strokeStyle = sat.panelLine; g.lineWidth = 0.7;
      g.beginPath();
      for (const y of [-1.6, -0.6, 0.6, 1.6]) { g.moveTo(-1, y); g.lineTo(-13, y * 4.5); }
      g.stroke();
      const gr = g.createRadialGradient(1.2, -1.4, 0.5, 0, 0, 4.4);
      gr.addColorStop(0, '#ffffff'); gr.addColorStop(0.5, sat.body); gr.addColorStop(1, sat.bodyLine);
      g.fillStyle = gr; g.strokeStyle = sat.bodyLine; g.lineWidth = 0.8;
      g.beginPath(); g.arc(0, 0, 4.2, 0, TAU); g.fill(); g.stroke();
    } else {
      panels(5);
      g.fillStyle = sat.body; g.strokeStyle = sat.bodyLine; g.lineWidth = 1;
      g.beginPath(); g.rect(-4, -4.5, 8, 9); g.fill(); g.stroke();
      g.fillStyle = '#c9ced8'; g.beginPath(); g.moveTo(-4, -2); g.lineTo(-6.5, -3); g.lineTo(-6.5, 3); g.lineTo(-4, 2); g.fill();
      g.strokeStyle = '#e9edf7'; g.beginPath(); g.moveTo(4, 0); g.lineTo(7, 0); g.stroke();
    }
    g.lineWidth = 1;
  }

  const rgba = (c, a) => `rgba(${c[0]},${c[1]},${c[2]},${a == null ? c[3] : a})`;
  // How hard a pulsing flame is throbbing at time t (seconds): 0..1.
  const throb = (t) => 0.5 + 0.5 * Math.sin(t * 14);

  // The main engine's flame behind the nozzle; f is its size (throttle with
  // flicker), t the time in seconds (for pulsing flames).
  function drawFlame(g, L, f, flame, t, hull, from, grow) {
    flame = flame || FLAMES[0];
    // A picture ship's flame starts at its tail.
    if (hull && hull.sprite && atlas()) {
      g.save(); g.translate(L + 1.5 - spriteBox(hull).len / 2, 0);
      drawFlame(g, L, f, flame, t);
      g.restore();
      return;
    }
    // Stacked rockets fire from each engine of the pieces still attached,
    // with a slimmer flame from each.
    if (hull && hull.custom) {
      const e = stackEngines(hull, L, from || 0, grow), x0 = -L - 0.5;
      for (const { x, y } of e.list) { g.save(); g.translate(x - x0 + 0.5 * e.k, y); g.scale(1, 0.55 * e.k); drawFlame(g, L, f * 0.85, flame, t); g.restore(); }
      return;
    }
    if (flame.pulse) f *= 0.8 + 0.45 * throb(t || 0);
    const x0 = -L - 0.5, len = 24 * f, o = flame.outer, c = flame.core;
    const gr = g.createLinearGradient(x0, 0, x0 - len, 0);
    gr.addColorStop(0, rgba(o[0])); gr.addColorStop(0.55, rgba(o[1])); gr.addColorStop(1, rgba(o[2]));
    g.fillStyle = gr;
    g.beginPath(); g.moveTo(x0, -2.6); g.quadraticCurveTo(x0 - len * 0.35, -2.4, x0 - len, 0); g.quadraticCurveTo(x0 - len * 0.35, 2.4, x0, 2.6); g.fill();
    const cg = g.createLinearGradient(x0, 0, x0 - len * 0.6, 0);
    cg.addColorStop(0, rgba(c[0])); cg.addColorStop(1, rgba(c[1]));
    g.fillStyle = cg;
    g.beginPath(); g.moveTo(x0, -1.3); g.quadraticCurveTo(x0 - len * 0.25, -1.1, x0 - len * 0.6, 0); g.quadraticCurveTo(x0 - len * 0.25, 1.1, x0, 1.3); g.fill();
  }

  // Exhaust particle colour, k from 1 (new) to 0 (gone).
  function sparkColor(flame, k, alpha) {
    const h = flame.hot, c = flame.cool, mix = (i) => Math.floor(c[i] + (h[i] - c[i]) * k);
    return `rgba(${mix(0)},${mix(1)},${mix(2)},${alpha})`;
  }

  // The trail through screen points pts ([x, y] or null for a gap), oldest
  // first. Drawn in chunks so it can fade and change colour along its length.
  function drawTrail(g, pts, trail, t) {
    trail = trail || TRAILS[0];
    const n = pts.length, CH = trail.fade || trail.rainbow ? 24 : 1;
    if (n < 2) return;
    const c = trail.color;
    // Rainbow trails shift hue along their length and slowly over time.
    const colorAt = (u, a) => (trail.rainbow ? `hsla(${Math.round(u * 300 + (t || 0) * 40) % 360},90%,72%,${a})` : `rgba(${c[0]},${c[1]},${c[2]},${a})`);
    for (const pass of trail.glow ? [0, 1] : [1]) {
      for (let ch = 0; ch < CH; ch++) {
        const i0 = Math.floor(ch * (n - 1) / CH), i1 = Math.floor((ch + 1) * (n - 1) / CH);
        if (i1 <= i0) continue;
        const u = (ch + 1) / CH, a = trail.alpha * (trail.fade ? 0.15 + 0.85 * u : 1);
        g.strokeStyle = colorAt(u, pass ? a : a * 0.25);
        g.lineWidth = pass ? trail.width : trail.width * 4;
        g.beginPath();
        let open = false;
        for (let i = i0; i <= i1; i++) {
          const p = pts[i];
          if (!p) { open = false; continue; }
          if (open) g.lineTo(p[0], p[1]); else { g.moveTo(p[0], p[1]); open = true; }
        }
        g.stroke();
      }
    }
    g.lineWidth = 1;
  }

  // One side-thruster particle at screen (x, y), k from 1 (new) to 0.
  function drawRcsParticle(g, x, y, k, rcs) {
    const c = rcs.color;
    g.fillStyle = g.strokeStyle = `rgba(${c[0]},${c[1]},${c[2]},${k * 0.9})`;
    if (rcs.kind === 'ring') { g.lineWidth = 1; g.beginPath(); g.arc(x, y, rcs.size * (1.6 - k), 0, TAU); g.stroke(); }
    else if (rcs.kind === 'spark') { const s = rcs.size * (0.6 + k); g.fillRect(x - s / 2, y - s / 2, s, s); }
    else g.fillRect(x - rcs.size / 2, y - rcs.size / 2, rcs.size, rcs.size);
  }

  // A rocket picture on a small canvas (Hangar tiles, leaderboard rows):
  // the hull pointing right with its flame lit. The canvas's CSS size sets
  // the picture's size.
  function drawIcon(canvas, look, opts) {
    opts = opts || {};
    const dpr = Math.min((typeof window !== 'undefined' && window.devicePixelRatio) || 1, 2);
    const w = canvas.clientWidth || canvas.width, h = canvas.clientHeight || canvas.height;
    if (canvas.width !== Math.round(w * dpr)) { canvas.width = Math.round(w * dpr); canvas.height = Math.round(h * dpr); }
    const g = canvas.getContext('2d'), l = cleanLook(look), hull = HULL[l.hull], flame = FLAME[l.flame];
    const L = 9, show = opts.show || 'flame', flameOn = show === 'flame' && opts.flame !== false;
    if (hull.sprite && !atlas()) waiting.set(canvas, [look, opts]);
    if (show === 'sat') {
      // Just the satellite, upright so its panels spread sideways.
      const s = Math.min(w / 32, h / 18) * 0.95;
      g.setTransform(dpr, 0, 0, dpr, 0, 0);
      g.clearRect(0, 0, w, h);
      g.translate(w / 2, h / 2); g.scale(s, s); g.rotate(-Math.PI / 2 + Math.sin((opts.t || 0) * 0.8) * 0.15);
      drawSatellite(g, SAT[l.sat]);
      return;
    }
    // A picture ship on a tile: the right way up, filling the height.
    if (opts.upright && hull.sprite) {
      g.setTransform(dpr, 0, 0, dpr, 0, 0);
      g.clearRect(0, 0, w, h);
      const [, , sw, sh] = hull.sprite, k = Math.min(w / sw, h / sh) * 0.95 * Math.max(sw, sh) / SPRITE_SIZE;
      g.translate(w / 2, h / 2); g.scale(k, k);
      if (hull.facing !== 'right') g.rotate(-Math.PI / 2);
      drawSprite(g, hull);
      return;
    }
    // The picture spans from the flame's tip to the nose.
    const box = hull.sprite && spriteBox(hull);
    const left = box ? -box.len / 2 - (flameOn ? 20 : 0) : -L - (flameOn ? 22 : 4), right = box ? box.len / 2 : hull.custom ? stackRight(hull, L) : L + (hull.shape === 'needle' ? 8 : 4), tall = box ? box.wide : 2 * (3.4 + 4.6);
    const s = Math.min(w / (right - left), h / tall) * 0.95;
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.clearRect(0, 0, w, h);
    g.translate(w / 2 - (left + right) / 2 * s, h / 2); g.scale(s, s);
    if (flameOn) drawFlame(g, L, opts.f != null ? opts.f : 0.9, flame, opts.t, hull);
    if (show === 'trail') {
      // A gently curving path up to the tail.
      const pts = [];
      const ph = (opts.t || 0) * 3;
      for (let i = 0; i <= 40; i++) { const x = -L - 22 + i * 0.5; pts.push([x, Math.sin((x + L) * 0.25 + ph) * 1.6 * (1 - i / 40)]); }
      g.save(); g.scale(1 / s, 1 / s);
      drawTrail(g, pts.map(([x, y]) => [x * s, y * s]), TRAIL[l.trail], opts.t);
      g.restore();
    }
    drawRocket(g, L, false, hull);
    if (show === 'rcs') {
      const r = RCS[l.rcs];
      g.save(); g.scale(1 / s, 1 / s);
      // Nose and tail firing opposite ways, as when turning: puffs stream
      // out and fade (moving when the picture is animated).
      const ph = ((opts.t || 0) * 2) % 1;
      for (const sgn of [1, -1]) {
        for (let i = 0; i < 3; i++) {
          const u = (i + ph) / 3, d = 3.6 + u * 4.2;
          drawRcsParticle(g, sgn * (5 + d * 0.4) * s, -sgn * d * s, 1 - u * 0.8, Object.assign({}, r, { size: r.size * s * 0.7 }));
        }
      }
      g.restore();
    }
  }

  const Skins = {
    HULLS, FLAMES, TRAILS, RCSES, SATS, SLOTS, HULL, FLAME, TRAIL, RCS, SAT, ALL, DEFAULT,
    byId, slotOf, standard, progressOf, earned, cleanLook, shownLook,
    drawRocket, drawFlame, drawTrail, drawSatellite, piecesFor, drawRcsParticle, sparkColor, drawIcon,
  };
  if (node) module.exports = Skins;
  else root.Skins = Skins;
})(typeof window !== 'undefined' ? window : globalThis);
