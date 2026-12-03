// World 3 · Chapter 2 · Weaving: threading through moving objects in gravity.
'use strict';
const { ship, C, belt } = require('../../js/levels.js');

// Debris clouds sharing one orbit, evenly spaced: keep-out zones around small rocks.
const cloudRing = (parent, n, a, phase0, keepOut) => Array.from({ length: n }, (_, k) => ({
  id: 'cloud' + k, name: 'Debris Cloud', kind: 'rock', gm: 0, radius: 5, color: C.rock, noRail: k > 0, keepOut,
  orbit: { parent, a, phase: phase0 + k * 2 * Math.PI / n },
}));

// A debris field: one keep-out zone riding an orbit (the small debris you
// can't make out, drawn as a cloud of specks), with a few big rocks
// tumbling slowly inside it. look: { stretch, density } sets the cloud's
// shape (stretch > 1 spreads it along the orbit) and how thick it is.
const debrisField = (id, name, parent, a, phase, keepOut, seed, look) => {
  let r = seed;
  const rnd = () => (r = (r * 16807) % 2147483647) / 2147483647;
  const rocks = [0, 1, 2].map(k => ({
    id: id + 'Rock' + k, name: 'Boulder', kind: 'rock', gm: 0, radius: 6 + Math.round(rnd() * 4), color: C.rock, noRail: true,
    orbit: { parent: id, a: 18 + k * 9 + Math.round(rnd() * 5), n: 0.04 * (k % 2 ? -1 : 1), phase: k * 2.1 + rnd() },
  }));
  return [{ id, name, kind: 'rock', gm: 0, radius: 1, color: C.rock, keepOut, debris: look, orbit: { parent, a, phase } }, ...rocks];
};

// Detour: the relay's starting angle.
const RELAY = 1.6;
// Rubble Survey: where the field and the depot start.
const RUBBLE = 1.96, DEPOT2 = 2.72;

// Close Quarters: the depot's starting angle.
const DEPOT = 1.6;

// Rendezvous with a moving body: steer the velocity toward the body's
// velocity plus a slow approach (k per unit distance, capped at vMax),
// burning only when the error is worth fixing.
function approach(id, k, vMax) {
  return {
    control: (m, ctx) => {
      if (m.status !== 'flying') return { done: true };
      const sys = m.sys; sys.update(m.t);
      const i = sys.byId[id].index, s = m.ship;
      const dx = sys.px[i] - s.x, dy = sys.py[i] - s.y, d = Math.hypot(dx, dy) || 1;
      const sp = Math.min(vMax, k * d);
      const ex = sys.vx[i] + sp * dx / d - s.vx, ey = sys.vy[i] + sp * dy / d - s.vy, e = Math.hypot(ex, ey);
      if (ctx.burning ? e < 0.02 : e < 0.15) { ctx.burning = false; return { thrust: false, angle: null, dt: 0.1 }; }
      ctx.burning = true;
      return { thrust: true, angle: Math.atan2(ey, ex), tol: 0.1 };
    },
  };
}
const distTo = (m, id) => {
  m.sys.update(m.t);
  const i = m.sys.byId[id].index;
  return Math.hypot(m.ship.x - m.sys.px[i], m.ship.y - m.sys.py[i]);
};

const levels = [
  {
    id: 'asteroidrun',
    name: 'Asteroid Run',
    intro: 'A ring of tumbling rocks circles Terra between your low orbit and the one you need. Climb through Gate 1 and Gate 2 in order, then round off your orbit above the rocks. The gates line up with your climb once a lap, but the rocks drift at their own pace: if the dashed path shows a CRASH mark, wait a lap and look again.',
    objective: 'Fly through Gates 1 and 2, then orbit Terra between 230 and 270 k up.',
    teaches: 'Weaving through orbiting rocks',
    bodies: [
      { id: 'terra', name: 'Terra', gm: 20000, radius: 50, color: C.blue },
      ...belt('terra', 16, 180, 260, 23, 'rock'),
    ],
    ship: ship({ start: { orbit: { body: 'terra', r: 110, angle: 0 } }, heading: 'prograde', dv: 8, accel: 1 }),
    goals: [
      { type: 'reach', x: -35, y: 162, r: 25, label: 'Gate 1' },
      { type: 'reach', x: -174, y: 151, r: 25, label: 'Gate 2' },
      { type: 'orbit', body: 'terra', rMin: 280, rMax: 320 },
    ],
    par: 5.5, bounds: 2000, tMax: 600, predict: 200, view: { x: 0, y: 0, span: 760 },
  },
  {
    id: 'debriscloud',
    name: 'Debris Cloud',
    intro: 'Your stretched orbit is about to carry you up into a ring of drifting debris clouds, and no ship may enter one: coast to your high point and you are in one. Use the low point coming up to go for Luna, and pick the moment and the push so your climb crosses the ring in a gap. Watch where the dashed path turns red: a full Moon Shot burn right away runs straight into a cloud.',
    objective: 'Impact Luna before your orbit carries you into a debris cloud.',
    teaches: 'Timing a transfer through a gap',
    bodies: [
      { id: 'terra', name: 'Terra', gm: 20000, radius: 50, color: C.blue },
      { id: 'luna', name: 'Luna', gm: 500, radius: 18, color: C.grey, orbit: { parent: 'terra', a: 400, phase: 2.0 } },
      ...cloudRing('terra', 8, 250, 0.25, 52),
    ],
    ship: ship({ start: { conic: { body: 'terra', pe: 120, e: 0.31, nu: -1, angle: 0 } }, heading: 'prograde', dv: 2, accel: 1 }),
    goals: [{ type: 'hit', body: 'luna' }],
    par: 1.6, bounds: 2500, tMax: 400, predict: 220, view: { x: 0, y: 0, span: 1000 },
  },
  {
    id: 'detour',
    name: 'Detour',
    intro: 'The relay you need to meet shares your orbit, a little way ahead, but a debris field sits on the orbit between you: a few big rocks and a cloud of smaller ones you can\'t see. The usual way to catch up, a lower and faster orbit, takes you up into the field as you come round. Go the long way instead: climb, and let the relay lap round to you from behind.',
    objective: 'Rendezvous with the relay (within 12 k, relative speed under 0.3 k/s) without entering the debris field.',
    teaches: 'The long way round',
    bodies: [
      { id: 'terra', name: 'Terra', gm: 20000, radius: 50, color: C.blue },
      { id: 'relay', name: 'Relay', gm: 0, radius: 4, color: C.station, kind: 'station', orbit: { parent: 'terra', a: 260, phase: RELAY } },
      ...debrisField('field', 'Debris Field', 'terra', 260, RELAY - 0.8, 55, 11, { stretch: 2.4, density: 1 }),
    ],
    ship: ship({ start: { orbit: { body: 'terra', r: 260, angle: 0 } }, heading: 'prograde', dv: 4, accel: 1 }),
    goals: [{ type: 'rendezvous', body: 'relay', dist: 12, relVel: 0.3 }],
    par: 2.6, bounds: 2500, tMax: 900, predict: 260, view: { x: 0, y: 0, span: 900 },
  },
  {
    id: 'rubble',
    name: 'Rubble Survey',
    intro: 'A survey beacon has to go to the heart of a debris field, where your ship can\'t follow: the zone marks a cloud of small debris, and the big rocks inside would smash the beacon too. Climb so your path runs into the middle between the rocks, drop the beacon (E), then burn again to pass above the field and meet the depot at the top of your climb. Your dashed path is exactly where the beacon will go.',
    objective: 'Drop the beacon into the middle of the debris field, then rendezvous with the depot (within 15 k, relative speed under 0.4 k/s) without entering the field yourself.',
    teaches: 'Send it where you can\'t go',
    bodies: [
      { id: 'terra', name: 'Terra', gm: 20000, radius: 50, color: C.blue },
      ...debrisField('rubble', 'Debris Field', 'terra', 260, RUBBLE, 46, 29, { stretch: 1.2, density: 1.3 }),
      { id: 'depot', name: 'Depot', gm: 0, radius: 4, color: C.station, kind: 'station', orbit: { parent: 'terra', a: 340, phase: DEPOT2 } },
    ],
    ship: ship({ start: { orbit: { body: 'terra', r: 140, angle: 0 } }, heading: 'prograde', dv: 6.6, accel: 1, cargo: [{ id: 'beacon', name: 'Beacon', mass: 0.2 }] }),
    goals: [
      { type: 'reach', body: 'rubble', craft: 'beacon', r: 16, label: 'Survey mark' },
      { type: 'rendezvous', body: 'depot', dist: 15, relVel: 0.4 },
    ],
    par: 4.4, bounds: 2500, tMax: 300, predict: 260, view: { x: 0, y: 0, span: 900 },
  },
  {
    id: 'moonmaze',
    name: 'Moon Maze',
    intro: 'Your low, stretched orbit around Goliath swings up into the moons, and a keep-out zone will catch you within two laps. Three zoned moons share the inner ring and two more the next, all moving at different speeds, and Titan far out is open. Leave for Titan as you swing past this low point: watch the dashed path and time the burn so the climb threads both rings. Burn too early or too late and a moon is in the way.',
    objective: 'Get out through the moons and impact Titan without entering any keep-out zone.',
    teaches: 'Threading several moving zones',
    bodies: [
      { id: 'goliath', name: 'Goliath', gm: 30000, radius: 40, color: C.tan },
      ...[['mimas', 'Mimas', C.grey], ['enceladus', 'Enceladus', C.ice], ['tethys', 'Tethys', C.grey]].slice(0, 3).map(([id, name, color], k, all) => (
        { id, name, gm: 100, radius: 9, color, keepOut: 50, orbit: { parent: 'goliath', a: 160, phase: 2.09 + k * 2 * Math.PI / all.length } })),
      ...[['rhea', 'Rhea', C.purple], ['dione', 'Dione', C.grey], ['hyperion', 'Hyperion', C.tan]].slice(0, 2).map(([id, name, color], k, all) => (
        { id, name, gm: 150, radius: 11, color, keepOut: 60, orbit: { parent: 'goliath', a: 330, phase: 3.34 + k * 2 * Math.PI / all.length } })),
      { id: 'titan', name: 'Titan', gm: 600, radius: 18, color: C.ice, orbit: { parent: 'goliath', a: 520, phase: 3.86 } },
    ],
    ship: ship({ start: { conic: { body: 'goliath', pe: 90, e: 0.32, nu: -1, angle: 0.6 } }, heading: 'prograde', dv: 6.5, accel: 1 }),
    goals: [{ type: 'hit', body: 'titan' }],
    par: 4.2, bounds: 3000, tMax: 450, predict: 250, view: { x: 0, y: 0, span: 1100 },
  },
  {
    id: 'closequarters',
    name: 'Close Quarters',
    intro: 'Your orbit tops out in under a minute right behind the depot, inside the keep-out zone of the guard that trails it. A second guard flies just ahead, so the depot is boxed in along its orbit. Retime your orbit now, with a short burn at the low point, so a later high point comes up right under the depot, then burn to match its speed there.',
    objective: 'Get out of the trailing guard\'s way, then rendezvous with the depot (within 12 k, relative speed under 0.3 k/s) without entering either keep-out zone.',
    teaches: 'Retiming an orbit · rendezvous from below',
    bodies: [
      { id: 'terra', name: 'Terra', gm: 20000, radius: 50, color: C.blue },
      { id: 'depot', name: 'Depot', gm: 0, radius: 4, color: C.station, kind: 'station', orbit: { parent: 'terra', a: 260, phase: DEPOT } },
      { id: 'guardA', name: 'Guard A', gm: 0, radius: 4, color: C.station, kind: 'station', keepOut: 35, orbit: { parent: 'terra', a: 260, phase: DEPOT + 0.19 } },
      { id: 'guardB', name: 'Guard B', gm: 0, radius: 4, color: C.station, kind: 'station', keepOut: 35, orbit: { parent: 'terra', a: 260, phase: DEPOT - 0.19 } },
    ],
    ship: ship({ start: { conic: { body: 'terra', pe: 150, e: 0.24, nu: -1.2, angle: 0.85 } }, heading: 'prograde', dv: 4, accel: 1 }),
    goals: [{ type: 'rendezvous', body: 'depot', dist: 12, relVel: 0.3 }],
    par: 2.4, bounds: 2000, tMax: 600, predict: 200, view: { x: 0, y: 0, span: 800 },
  },
];

const proofs = {
  asteroidrun: {
    p: [48.673, 286.436, 279.29], scale: [3, 10, 10],
    script: (p, AP) => [
      { wait: p[0] },
      { burn: 'pro', until: (m) => AP.orb(m, 'terra').ap >= p[1] },
      { coast: (m) => !AP.orb(m, 'terra').rising },
      { burn: 'pro', until: (m) => AP.orb(m, 'terra').pe >= p[2] },
    ],
  },
};

proofs.debriscloud = {
  p: [8.535, 287.026], scale: [1, 10],
  script: (p, AP) => [
    { wait: p[0] },
    { burn: 'pro', until: (m) => AP.orb(m, 'terra').ap >= p[1] },
  ],
};

proofs.detour = {
  // Climb to a slower orbit and drift back two laps while the relay comes
  // round from behind, round off again at the low point, then close in.
  p: [5.356, 382.494, 477.755, 0.014, 1.442], scale: [3, 6, 10, 0.02, 0.3],
  script: (p, AP) => [
    { wait: Math.max(0, p[0]) },
    { burn: 'pro', until: (m) => AP.orb(m, 'terra').ap >= p[1] },
    { coast: (m) => m.t > p[2] && AP.orb(m, 'terra').rising },
    { burn: 'retro', until: (m) => AP.orb(m, 'terra').ap <= 266 },
    approach('relay', p[3], p[4]),
  ],
};

proofs.moonmaze = {
  // Wait for the Titan window where both rings of zones have a gap in the
  // right place, then one long climb.
  p: [17.105, 380.529], scale: [1, 15],
  script: (p, AP) => [
    { wait: p[0] },
    { burn: 'pro', until: (m) => AP.orb(m, 'goliath').ap >= p[1] },
  ],
};

proofs.closequarters = {
  // A short burn (direction p[1] from prograde, p[2] long) after p[0] s
  // retimes the climb so it tops out under the depot, then brake onto it.
  p: [8.382, -0.377, 0.552, 32.844, 0.042, 1.282], scale: [3, 0.6, 0.3, 15, 0.03, 0.3],
  script: (p, AP) => [
    { wait: p[0] },
    { burn: p[1], max: Math.max(0, p[2]) },
    { coast: (m) => distTo(m, 'depot') < p[3] },
    approach('depot', p[4], p[5]),
  ],
};

proofs.rubble = {
  // Climb so the high point lands in the middle of the field, drop the
  // beacon on the way up, raise the high point above the field, round off
  // at the top beside the depot and close in.
  p: [22.123, 280.018, -4.895, 337.054, 328.777, 0.066, 0.971], scale: [2, 4, 8, 6, 8, 0.02, 0.3],
  script: (p, AP) => [
    { wait: Math.max(0, p[0]) },
    { burn: 'pro', until: (m) => AP.orb(m, 'terra').ap >= p[1] },
    { coast: (m) => m.t > p[0] + p[2] },
    { drop: true },
    { burn: 'pro', until: (m) => AP.orb(m, 'terra').ap >= p[3] },
    { coast: (m) => !AP.orb(m, 'terra').rising },
    { burn: 'pro', until: (m) => AP.orb(m, 'terra').pe >= p[4] },
    approach('depot', p[5], p[6]),
  ],
};

const fails = {
  moonmaze: [
    // Coast: your high point swings you into Mimas's zone.
    { name: 'do nothing', steps: () => [] },
    // Burn for Titan straight away, before the low point: a moon is in the way.
    { name: 'burn at once', steps: (AP) => proofs.moonmaze.script([0, 500], AP) },
    // Hold off one more pass: a zone is in the way of that window.
    { name: 'a little later', steps: (AP) => proofs.moonmaze.script([30, 500], AP) },
  ],
  closequarters: [
    // Coast: this high point tops out just behind the depot, in Guard B's zone.
    { name: 'do nothing', steps: () => [] },
    // Chase the depot down on this pass: it has already gone by, so you run into a guard.
    { name: 'chase it on this pass', steps: () => [{ wait: 40 }, approach('depot', 0.2, 4)] },
  ],
  detour: [
    // The usual catch-up: a lower, faster orbit gains on the relay, but
    // comes back up into the field on the way.
    { name: 'catch up from below', steps: (AP) => [
      { burn: 'retro', until: (m) => AP.orb(m, 'terra').pe <= 225 },
      { coast: (m) => m.t > 60 && distTo(m, 'relay') < 60 },
      approach('relay', 0.04, 1.2),
    ] },
    // Chase it straight along the orbit: right through the field.
    { name: 'chase it', steps: () => [approach('relay', 0.05, 1.5)] },
  ],
  debriscloud: [
    // Coast and think about it: your high point carries you into the ring.
    { name: 'do nothing', steps: () => [] },
    // A full Moon Shot burn right away runs into a cloud.
    { name: 'burn for Luna at once', steps: (AP) => proofs.debriscloud.script([0, 400], AP) },
  ],
  rubble: [
    // Fly in with the beacon and let it go at the last moment: you follow it in.
    { name: 'follow it in', steps: (AP) => proofs.rubble.script([23.5, 281, 170, 281, 318, 0.028, 0.4], AP) },
    // Aim the beacon at the field but not at the middle: it hits a big rock.
    { name: 'aim a little high', steps: (AP) => proofs.rubble.script([23, 287, -3, 342.34, 318.503, 0.028, 0.397], AP) },
  ],
  asteroidrun: [
    { name: 'climb at once', steps: (AP) => proofs.asteroidrun.script([0, 290, 285], AP) },
  ],
};

module.exports = { levels, proofs, fails };
