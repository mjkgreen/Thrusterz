// World 5 · Chapter 1 · Depots: refuelling in orbit.
'use strict';
const { ship, C } = require('../../js/levels.js');
const L = require('./lib.js');

const terra = { id: 'terra', name: 'Terra', gm: 20000, radius: 50, color: C.blue };
const depot = (id, name, a, phase, o) => {
  o = o || {};
  return { id, name, gm: 0, radius: 2, color: C.station, kind: 'station', orbit: Object.assign({ parent: 'terra', a, phase }, o.orbit), depot: Object.assign({ dist: 8, relVel: 0.6 }, o.depot) };
};
const guard = (id, name, a, phase, keepOut, dir) => ({ id, name, gm: 0, radius: 3, color: C.red, kind: 'station', keepOut, orbit: { parent: 'terra', a, phase, dir: dir || 1 } });
const dock = (body) => ({ type: 'rendezvous', body, dist: 8, relVel: 0.6 });

const levels = [
  {
    id: 'firststop', name: 'First Stop',
    intro: 'The orbit you need is out of reach of a full tank. Depot Halley is on the way: wait until it is a little over a quarter turn ahead, burn prograde until the closest approach marker touches it, and match its speed when you arrive. It fills your tank to the brim, and a full tank from up here is enough.',
    objective: 'Rendezvous with Depot Halley (within 8 k, under 0.6 k/s) to refuel, then orbit Terra between 550 and 650 k up.',
    teaches: 'Refuelling depots',
    bodies: [terra, depot('halley', 'Depot Halley', 200, L.phaseFor(20000, 120, 200, 0, 12))],
    ship: ship({ start: { orbit: { body: 'terra', r: 120, angle: 0 } }, heading: 'prograde', dv: 5.4, accel: 1 }),
    goals: [dock('halley'), { type: 'orbit', body: 'terra', rMin: 600, rMax: 700 }],
    par: 7.8, bounds: 3000, tMax: 1500, predict: 200, view: { x: 0, y: 0, span: 1500 }, startCam: 'overview',
  },
  {
    id: 'farside', name: 'Far Side',
    intro: 'The depot is on your own orbit, but on the far side of Terra, and your tank is a third full. Chasing it gets you nowhere: speed up and you climb, and a higher lap takes longer. Use that. Burn prograde a little so your lap takes a quarter longer than the depot\'s; after two laps it has come round to you. Then match its speed.',
    objective: 'Rendezvous with Depot Halley (within 8 k, under 0.6 k/s), then orbit Terra between 430 and 530 k up.',
    teaches: 'Phasing to a depot',
    bodies: [terra, depot('halley', 'Depot Halley', 120, Math.PI)],
    ship: L.partFull(ship({ start: { orbit: { body: 'terra', r: 120, angle: 0 } }, heading: 'prograde', dv: 7, accel: 1 }), 0.33),
    goals: [dock('halley'), { type: 'orbit', body: 'terra', rMin: 480, rMax: 580 }],
    par: 8.4, bounds: 3000, tMax: 1500, predict: 260, view: { x: 0, y: 0, span: 1100 },
  },
  {
    id: 'runningdry', name: 'Running Dry',
    intro: 'Your path ends in the ground, and the tank is low. Saving yourself costs nearly all you have. But Depot Halley is coming up behind you and passes just as you reach the top of your climb. Be ready: as it draws level, burn prograde to match its speed. That one burn catches the depot, fills the tank and stops you falling.',
    objective: 'Rendezvous with Depot Halley (within 8 k, under 0.6 k/s), then orbit Terra between 600 and 700 k up.',
    teaches: 'Catch it now',
    bodies: [terra, depot('halley', 'Depot Halley', 200, -0.64)],
    ship: L.partFull(ship({ start: { conic: { body: 'terra', pe: 45, e: 155 / 245, nu: Math.PI - 0.37, angle: Math.PI } }, heading: 'prograde', dv: 6, accel: 1.4 }), 0.75),
    goals: [dock('halley'), { type: 'orbit', body: 'terra', rMin: 650, rMax: 750 }],
    par: 9.2, bounds: 3000, tMax: 1500, predict: 200, view: { x: 0, y: 0, span: 1500 },
  },
  {
    id: 'twopumps', name: 'Two Pumps',
    intro: 'Two depots. The low one, Sip, is close but nearly empty. The high one, Gulp, has all you need, and you can\'t reach it on what you have. So the small drink buys the big one: stop at Sip, go on to Gulp, then climb to the far orbit.',
    objective: 'Orbit Terra between 850 and 1000 k up.',
    teaches: 'Two depots · which first',
    bodies: [terra, depot('sip', 'Sip', 170, L.phaseFor(20000, 120, 170, 0, 15), { depot: { fuel: 0.2 } }), depot('gulp', 'Gulp', 330, 3.5)],
    ship: L.partFull(ship({ start: { orbit: { body: 'terra', r: 120, angle: 0 } }, heading: 'prograde', dv: 4.4, accel: 1 }), 0.75),
    goals: [{ type: 'orbit', body: 'terra', rMin: 900, rMax: 1050 }],
    par: 9.3, bounds: 4000, tMax: 2400, predict: 260, view: { x: 0, y: 0, span: 2200 }, startCam: 'overview',
  },
  {
    id: 'guardedpump', name: 'Guarded Pump',
    intro: 'Your orbit dips into the ground, and the only fuel is behind a ring of three sentries. Lift your low point first. Then watch the sentries: they lap faster than the depot, so a gap sweeps past it. Leave so that your path crosses their ring in the gap, and refuel before the next one comes by.',
    objective: 'Rendezvous with Depot Halley (within 8 k, under 0.6 k/s), then orbit Terra between 450 and 550 k up, without entering a sentry\'s zone.',
    teaches: 'Depots behind patrols',
    bodies: [terra, depot('halley', 'Depot Halley', 230, 3.35), guard('g1', 'Sentry 1', 165, 0.4, 26), guard('g2', 'Sentry 2', 165, 0.4 + L.TAU / 3, 26), guard('g3', 'Sentry 3', 165, 0.4 + 2 * L.TAU / 3, 26)],
    ship: L.partFull(ship({ start: { conic: { body: 'terra', pe: 45, e: 65 / 155, nu: Math.PI - 0.7, angle: 0 } }, heading: 'prograde', dv: 7.8, accel: 1 }), 0.9),
    goals: [dock('halley'), { type: 'orbit', body: 'terra', rMin: 500, rMax: 600 }],
    par: 11.2, bounds: 3000, tMax: 2000, predict: 200, view: { x: 0, y: 0, span: 1300 },
  },
  {
    id: 'againsttraffic', name: 'Against Traffic',
    intro: 'You are on your way out of the system, and the only depot goes round the other way. Meeting it head on would take ten k/s. But far out you are slow, and turning round there costs next to nothing. Brake a little so you stay, climb to the top, reverse, and come back down going the depot\'s way.',
    objective: 'Rendezvous with Depot Halley, which orbits clockwise (within 8 k, under 0.6 k/s), then orbit Terra clockwise between 150 and 250 k up.',
    teaches: 'Turn round where it\'s cheap',
    bodies: [terra, depot('halley', 'Depot Halley', 500, 0.17, { orbit: { dir: -1 } })],
    ship: L.partFull(ship({ start: { conic: { body: 'terra', pe: 120, e: 1.03, nu: 1.6, angle: 0 } }, heading: 'retrograde', dv: 6.5, accel: 1 }), 0.95),
    goals: [dock('halley'), { type: 'orbit', body: 'terra', rMin: 200, rMax: 300, dir: -1 }],
    par: 10, bounds: 5000, tMax: 3500, predict: 1400, view: { x: 0, y: 0, span: 4000 }, startCam: 'overview',
  },
];

const T = 'terra';
const proofs = {
  firststop: { p: [640, 0], scale: [10, 0.03], script: (p) => [...L.meet(T, 'halley', { off: p[1] }), ...L.climbTo(T, p[0])] },
  farside: { p: [1.245, 535], scale: [0.01, 10], script: (p) => [
    { burn: 'pro', until: (m) => L.orb(m, T).period >= p[0] * 2 * Math.PI * Math.sqrt(120 ** 3 / 20000) },
    { wait: 60 }, L.near('halley', 6), L.match('halley'), ...L.climbTo(T, p[1])] },
  runningdry: { p: [700], scale: [10], script: (p) => [L.near('halley', 2), L.match('halley', { vmax: 1 }), ...L.climbTo(T, p[0])] },
  twopumps: { p: [0, 0, 975], scale: [0.03, 0.03, 10], script: (p) => [...L.meet(T, 'sip', { off: p[0], fuel: 1 }), ...L.meet(T, 'gulp', { off: p[1], fuel: 1 }), ...L.climbTo(T, p[2])] },
  guardedpump: { p: [0, 0, 550], scale: [60, 0.1, 10], script: (p) => [L.top(T), L.lift(T, 100), { wait: Math.max(0, p[0]) }, ...L.meet(T, 'halley', { off: p[1] }), ...L.climbTo(T, p[2])] },
  againsttraffic: { p: [1800, 500, 250], scale: [500, 3, 5], script: (p) => [
    L.trim(T, p[0]), L.top(T),
    { burn: (m) => L.orb(m, T).theta - Math.PI / 2, until: (m) => { const o = L.orb(m, T); return o.dir < 0 && o.pe >= p[1]; } },
    { coast: (m) => L.orb(m, T).r < 800 }, L.near('halley', 8), L.match('halley', { vmax: 1 }),
    L.down(T, p[2]), { wait: 20 }, L.bottom(T), L.trim(T, p[2] + 15)] },
};

const fails = {
  firststop: [{ name: 'burn straight for it', steps: () => L.climbTo(T, 640) }],
  farside: [{ name: 'chase it at once', steps: () => [{ burn: 'pro' }] }, { name: 'skip it', steps: () => L.climbTo(T, 530) }],
  runningdry: [{ name: 'climb first', steps: () => [L.lift(T, 120), ...L.climbTo(T, 700)] }, { name: 'wait for the low point', steps: () => [{ wait: 40 }] }],
  twopumps: [{ name: 'straight to the big one', steps: () => [...L.meet(T, 'gulp', { fuel: 1 }), ...L.climbTo(T, 975)] }, { name: 'only the near one', steps: () => [...L.meet(T, 'sip', { fuel: 1 }), ...L.climbTo(T, 975)] }],
  guardedpump: [{ name: 'skip the depot', steps: () => [L.top(T), L.lift(T, 100), ...L.climbTo(T, 550)] }],
  againsttraffic: [{ name: 'keep going', steps: () => [] }, { name: 'turn round at once', steps: () => [{ burn: 'retro' }] }],
};
module.exports = { levels, proofs, fails };
