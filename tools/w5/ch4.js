// World 5 · Chapter 4 · Stages and Packing: what to keep, what to drop, what
// to take along in the first place.
'use strict';
const { ship, C } = require('../../js/levels.js');
const L = require('./lib.js');
const terra = { id: 'terra', name: 'Terra', gm: 20000, radius: 50, color: C.blue };
const depot = (a, phase, o) => Object.assign({ id: 'halley', name: 'Depot Halley', gm: 0, radius: 2, color: C.station, kind: 'station', orbit: { parent: 'terra', a, phase }, depot: Object.assign({ dist: 8, relVel: 0.6 }, (o || {}).depot) }, (o || {}).body);
const dock = { type: 'rendezvous', body: 'halley', dist: 8, relVel: 0.6 };
const low = { orbit: { body: 'terra', r: 120, angle: 0 } };
// A bare ship for the packing missions: a small last stage with a fixed engine.
const bare = (o) => ({ start: o.start, heading: o.heading || 'prograde', cargo: [], canRotate: true, rcs: Object.assign({ fuel: 60, accel: 1.2, maxRate: 1.6 }, o.rcs),
  stages: [{ name: o.name || 'Lander', sprite: 'satellite', dryMass: o.dry, fuel: o.fuel, thrust: o.thrust, ve: o.ve || 10 }], pack: o.pack });
const deadweight = ship({ start: low, heading: 'prograde', stack: [{ name: 'Transfer stage', dry: 1.2, dv: 2.9, accel: 1 }, { name: 'Lander', dry: 0.3, dv: 6, accel: 1.2 }] });
L.partFull(deadweight, 0.3, 1);

const levels = [
  {
    id: 'emptytank', name: 'Empty Tank',
    intro: 'Your big transfer stage has just enough fuel to reach Depot Halley. Once it is nearly empty it is dead weight, and the habit is to drop it (E). But a depot can only fill the tanks you still have, and your lander has a small one. The orbit you need is far out: decide what to bring to the pump.',
    objective: 'Rendezvous with Depot Halley (within 8 k, under 0.6 k/s), then orbit Terra between 800 and 950 k up.',
    teaches: 'Keep the empty stage',
    bodies: [terra, depot(200, 1.26)],
    ship: ship({ start: low, heading: 'prograde', stack: [{ name: 'Transfer stage', dry: 0.8, dv: 3.6, accel: 1 }, { name: 'Lander', dry: 0.3, dv: 2, accel: 1 }] }),
    goals: [dock, { type: 'orbit', body: 'terra', rMin: 850, rMax: 1000 }],
    par: 8, bounds: 3500, tMax: 2000, predict: 260, view: { x: 0, y: 0, span: 2200 }, startCam: 'overview',
  },
  {
    id: 'deadweight', name: 'Dead Weight',
    intro: 'It looks like the last mission, but this depot has only a small drop left. In the big transfer stage it would hardly be felt. In the lander, which left with its tank nearly empty, the same drop goes a long way. The pump fills whatever stage you are flying, so let go of the big one before you arrive.',
    objective: 'Rendezvous with Depot Halley (within 8 k, under 0.6 k/s), then orbit Terra between 800 and 950 k up.',
    teaches: 'Drop it before the pump',
    bodies: [terra, depot(200, 1.26, { depot: { fuel: 0.18 } })],
    ship: deadweight,
    goals: [dock, { type: 'orbit', body: 'terra', rMin: 850, rMax: 1000 }],
    par: 8.4, bounds: 3500, tMax: 2000, predict: 260, view: { x: 0, y: 0, span: 2200 }, startCam: 'overview',
  },
  {
    id: 'cleanpump', name: 'Clean Pump',
    intro: 'You are on your way up, on a path that falls back into Terra, and the crew on Depot Halley want no junk near them. A stage dropped up there stays on an orbit that crosses theirs. Dropped now, while the path still ends in the ground, it takes itself away. So burn the booster dry on the way up, let it go at once, and do the rest on the upper stage.',
    objective: 'Rendezvous with Depot Halley (within 8 k, under 0.6 k/s), then orbit Terra between 550 and 650 k up, leaving no spent stage on an orbit that reaches the depot.',
    teaches: 'Drop it while it still falls',
    bodies: [terra, depot(230, 2.24, { body: { protect: true, protectRadius: 10 } })],
    ship: ship({ start: { conic: { body: 'terra', pe: 42, e: 78 / 162, nu: 1.5, angle: 0 } }, heading: 'prograde', stack: [{ name: 'Booster', dry: 0.8, dv: 2.1, accel: 1.4 }, { name: 'Upper stage', dry: 0.4, dv: 5.6, accel: 1.4 }] }),
    goals: [dock, { type: 'orbit', body: 'terra', rMin: 600, rMax: 700 }],
    par: 11, bounds: 3000, tMax: 2000, predict: 240, view: { x: 0, y: 0, span: 1500 },
  },
  {
    id: 'packlight', name: 'Pack Light',
    intro: 'First time you choose what to fly. The rack carries 1.2, and the three items weigh more than that together. The long tank is the most fuel you can take, but it stays with you to the end, empty. The kick stage holds less, and you can drop it. Look at the Δv as you tick the boxes, not at the fuel.',
    objective: 'Orbit Terra between 850 and 1000 k up.',
    teaches: 'Packing · fuel is not Δv',
    bodies: [terra],
    ship: bare({ start: low, dry: 0.3, fuel: 0.03, thrust: 0.9, pack: { limit: 1.2, items: [
      { id: 'long', name: 'Long tank', note: 'The most fuel. The empty tank stays on.', mass: 1.1, fuel: 0.62 },
      { id: 'kick', name: 'Kick stage', note: 'Its own engine. Drop it when it is dry.', mass: 0.8, stage: { name: 'Kick stage', sprite: 'booster', dryMass: 0.35, fuel: 0.45, thrust: 1.5, ve: 10 } },
      { id: 'small', name: 'Small tank', note: 'A little more for the last stage.', mass: 0.35, fuel: 0.2 },
    ] } }),
    goals: [{ type: 'orbit', body: 'terra', rMin: 900, rMax: 1050 }],
    par: 7.6, bounds: 3500, tMax: 2000, predict: 260, view: { x: 0, y: 0, span: 2200 }, startCam: 'overview',
  },
  {
    id: 'launchempty', name: 'Launch Empty',
    intro: 'You start on the ground of Slate, and the engine only lifts so much. Depot Halley is in low orbit above you with all the fuel you want. A full big tank never leaves the ground. The small one lifts off easily and runs dry before it gets there. There is a third way to pack.',
    objective: 'Rendezvous with Depot Halley (within 8 k, under 0.6 k/s), then orbit Slate between 560 and 760 k up.',
    teaches: 'Take the tank, leave the fuel',
    bodies: [{ id: 'terra', name: 'Slate', gm: 1600, radius: 40, color: C.grey }, depot(70, 3.923)],
    ship: bare({ start: { landed: { body: 'terra', angle: 0 } }, heading: 'up', dry: 0.4, fuel: 0.1, ve: 20, thrust: 1.95, pack: { limit: 1.55, items: [
      { id: 'full', name: 'Big tank, full', note: 'Holds 1.1.', mass: 1.5, fuel: 1.1 },
      { id: 'part', name: 'Big tank, part full', note: 'Holds 1.1, leaves with 0.5.', mass: 0.9, fuel: 0.5, tank: 1.1 },
      { id: 'small', name: 'Small tank, full', note: 'Holds 0.12.', mass: 0.18, fuel: 0.12 },
    ] } }),
    goals: [dock, { type: 'orbit', body: 'terra', rMin: 600, rMax: 800 }],
    par: 14.2, bounds: 3000, tMax: 2400, predict: 260, view: { x: 0, y: 0, span: 500 },
  },
  {
    id: 'shieldorfuel', name: 'Shield or Fuel',
    intro: 'You are coming in at Thule faster than ever. At this speed the air burns a bare ship before it has slowed it. Extra fuel would let you brake with the engine instead. A heat shield weighs just as much, and lets you go deep enough for the air to do it. There is room for one of them.',
    objective: 'Orbit Thule between 50 and 450 k up.',
    teaches: 'Packing a heat shield',
    bodies: [{ id: 'thule', name: 'Thule', gm: 20000, radius: 50, color: '#6fa8c8', atmosphere: { height: 30, density: 0.02, scale: 10, heatLimit: 35, color: '#8fd0ff' } }],
    ship: bare({ start: { conic: { body: 'thule', pe: 80, e: 1 + 80 * 170 / 20000, nu: -2.05, angle: -0.6 } }, heading: 'retrograde', name: 'Ship', dry: 0.8, fuel: 0.2, thrust: 1.5, pack: { limit: 0.5, items: [
      { id: 'shield', name: 'Heat shield', note: 'Takes three times the heat.', mass: 0.4, cargo: { id: 'shield', name: 'Heat shield', heat: 3 } },
      { id: 'fuel', name: 'Extra fuel', note: 'A bigger tank, full.', mass: 0.4, fuel: 0.13 },
    ] } }),
    goals: [{ type: 'orbit', body: 'thule', rMin: 100, rMax: 500 }],
    par: 1.6, bounds: 4000, tMax: 1500, predict: 260, view: { x: 0, y: 0, span: 900 },
  },
];

const T = 'terra', H = 'thule';
const out = (id, r) => ({ coast: (m) => { const o = L.orb(m, id); return o.bound && o.r > r && o.rising; } });
const proofs = {
  emptytank: { p: [0, 930], scale: [0.05, 10], script: (p) => [...L.meet(T, 'halley', { off: p[0] }), ...L.climbTo(T, p[1], { stage: true })] },
  deadweight: { p: [0, 930], scale: [0.05, 10], script: (p) => [...L.meet(T, 'halley', { off: p[0] }).slice(0, 2), L.deploy, { wait: 4 }, L.near('halley', 6), L.match('halley'), ...L.climbTo(T, p[1])] },
  cleanpump: { p: [650], scale: [10], script: (p) => [{ burn: 'pro', rel: T }, L.deploy, { wait: 3 }, L.correct('halley', 4, 90), L.near('halley', 6), L.match('halley'), ...L.climbTo(T, p[0])] },
  packlight: { p: [975], scale: [10], opts: { pack: ['kick', 'small'] }, script: (p) => L.climbTo(T, p[0], { stage: true }) },
  launchempty: { p: [0, 700], scale: [30, 10], opts: { pack: ['part'] }, script: (p) => [{ wait: p[0] }, L.ascend(T, 70), L.near('halley', 6), L.match('halley', { vmax: 1 }), ...L.climbTo(T, p[1])] },
  shieldorfuel: { p: [66.2, 105], scale: [2, 4], opts: { pack: ['shield'] }, script: (p) => [L.correct(H, p[0], 200, { tol: 0.1, vac: true }), out(H, 90), L.top(H), L.lift(H, p[1])] },
};
const fails = {
  emptytank: [{ name: 'drop it when it is nearly dry', steps: () => [...L.meet(T, 'halley').slice(0, 2), L.deploy, { wait: 4 }, L.near('halley', 6), L.match('halley'), ...L.climbTo(T, 930)] }],
  deadweight: [{ name: 'keep it, as last time', steps: () => [...L.meet(T, 'halley'), ...L.climbTo(T, 930, { stage: true })] }],
  cleanpump: [{ name: 'drop it on arrival', steps: () => [{ burn: 'pro', rel: T, until: (m) => L.orb(m, T).ap >= 229 }, L.near('halley', 6), L.match('halley'), L.deploy] }],
  packlight: [{ name: 'the most fuel', opts: { pack: ['long'] }, steps: () => L.climbTo(T, 975, { stage: true }) }, { name: 'stage alone', opts: { pack: ['kick'] }, steps: () => L.climbTo(T, 975, { stage: true }) }, { name: 'nothing', steps: () => L.climbTo(T, 975) }],
  launchempty: [{ name: 'the big tank, full', opts: { pack: ['full'] }, steps: () => [L.ascend(T, 70), L.near('halley', 6), L.match('halley', { vmax: 1 }), ...L.climbTo(T, 700)] }, { name: 'the small one', opts: { pack: ['small'] }, steps: () => [L.ascend(T, 70), L.near('halley', 6), L.match('halley', { vmax: 1 }), ...L.climbTo(T, 700)] }],
  shieldorfuel: [{ name: 'extra fuel, and stop with the engine', opts: { pack: ['fuel'] }, steps: () => [L.bottom(H), L.trim(H, 290)] }, { name: 'extra fuel, through the air', opts: { pack: ['fuel'] }, steps: () => [L.correct(H, 70, 200, { tol: 0.2 }), out(H, 90), L.trim(H, 290), L.top(H), L.lift(H, 110)] }, { name: 'nothing', steps: () => [L.correct(H, 64, 200), out(H, 90), L.top(H), L.lift(H, 110)] }],
};
module.exports = { levels, proofs, fails };
