// World 5 · Chapter 2 · Down and Back: fuel on the ground of airless moons.
'use strict';
const { ship, C } = require('../../js/levels.js');
const L = require('./lib.js');
const base = (fuel) => Object.assign({ maxSpeed: 1.5 }, fuel != null ? { fuel } : {});
const land = (body, o) => Object.assign({ type: 'hit', body, maxSpeed: 1.5 }, o);

const levels = [
  {
    id: 'touchandgo', name: 'Touch and Go',
    intro: 'Pebble has fuel on the ground and no air, so the engine does all the braking. Burn retrograde until your path touches the surface, then point against your fall and tap BURN to keep the speed down: under 1.5 k/s at the ground and you stand on it with a full tank. Watch the LANDING line for when to brake. Then let go, hold BURN to lift off, and tilt over into orbit.',
    objective: 'Land on Pebble slower than 1.5 k/s to refuel, then orbit it between 40 and 80 k up.',
    teaches: 'Landing for fuel',
    bodies: [{ id: 'pebble', name: 'Pebble', gm: 600, radius: 30, color: C.grey, base: base() }],
    ship: ship({ start: { orbit: { body: 'pebble', r: 55, angle: 0 } }, heading: 'retrograde', dv: 9, accel: 1.8 }),
    goals: [land('pebble'), { type: 'orbit', body: 'pebble', rMin: 70, rMax: 110 }],
    par: 14.4, bounds: 2000, tMax: 900, predict: 120, view: { x: 0, y: 0, span: 260 },
  },
  {
    id: 'deepwell', name: 'Deep Well',
    intro: 'Ward has two moons with fuel. Boulder is the near one, but it pulls hard: landing there takes nearly all you have, and so does climbing back out. Pebble is further away and barely holds you. Both fill the tank, so what counts is how much is left once you are off the ground again, and you need enough to go out and come all the way back.',
    objective: 'Orbit Ward between 1040 and 1240 k up, then come back down to an orbit between 80 and 160 k up. One tank won\'t do both.',
    teaches: 'Fuel minus the climb out',
    bodies: [
      { id: 'ward', name: 'Ward', gm: 12000, radius: 60, color: C.blue },
      { id: 'boulder', name: 'Boulder', gm: 450, radius: 24, color: C.rock, base: base(), orbit: { parent: 'ward', a: 300, phase: 2.09, reflex: false } },
      { id: 'pebble', name: 'Pebble', gm: 60, radius: 12, color: C.grey, base: base(), orbit: { parent: 'ward', a: 480, phase: 4.19, reflex: false } },
    ],
    ship: ship({ start: { orbit: { body: 'ward', r: 100, angle: 0 } }, heading: 'prograde', dv: 8.6, accel: 1.8 }),
    goals: [{ type: 'orbit', body: 'ward', rMin: 1100, rMax: 1300 }, { type: 'orbit', body: 'ward', rMin: 140, rMax: 220 }],
    par: 15.6, bounds: 4000, tMax: 3000, predict: 400, view: { x: 0, y: 0, span: 2200 }, startCam: 'overview',
  },
  {
    id: 'turningfield', name: 'Turning Field',
    intro: 'The only fuel on Turnstile is at one field, and the moon is spinning: the field comes round every 75 seconds. A guard circles above it too. Work out how long your descent takes, and start down when the field will be under you as you arrive. You also have to match the ground as it moves, so come in the way it turns.',
    objective: 'Land on the marked field on Turnstile slower than 1.5 k/s, then orbit it between 110 and 150 k up, without entering the guard\'s zone.',
    teaches: 'Landing on a turning moon',
    bodies: [
      { id: 'turn', name: 'Turnstile', gm: 600, radius: 30, color: C.tan, spin: L.TAU / 75, base: base() },
      { id: 'guard', name: 'Guard', gm: 0, radius: 2, color: C.red, kind: 'station', keepOut: 16, orbit: { parent: 'turn', a: 92, phase: 2 } },
    ],
    ship: ship({ start: { orbit: { body: 'turn', r: 60, angle: 0 } }, heading: 'retrograde', dv: 6.6, accel: 1.8 }),
    goals: [land('turn', { site: { angle: 1.2, width: 0.5 }, label: 'Field' }), { type: 'orbit', body: 'turn', rMin: 140, rMax: 180 }],
    par: 9.6, bounds: 2000, tMax: 1500, predict: 160, view: { x: 0, y: 0, span: 400 },
  },
  {
    id: 'lastdrops', name: 'Last Drops',
    intro: 'You are falling past Pebble with one good braking burn in the tank and only a few seconds of side thrusters. There is no fuel to get into orbit first and land later: every burn high up is fuel you need at the bottom. Bend your path into the ground with a nudge, turn once to face your fall, and save everything for a single late burn.',
    objective: 'Land on Pebble slower than 1.5 k/s, then orbit it between 40 and 120 k up.',
    teaches: 'One burn, as late as you dare',
    bodies: [{ id: 'pebble', name: 'Pebble', gm: 600, radius: 30, color: C.grey, base: base() }],
    ship: L.partFull(ship({ start: { conic: { body: 'pebble', pe: 32, e: 1.35, nu: -2.05, angle: 0 } }, heading: 'retrograde', dv: 11, accel: 2, rcs: { fuel: 10 } }), 0.78),
    goals: [land('pebble'), { type: 'orbit', body: 'pebble', rMin: 70, rMax: 150 }],
    par: 15.4, bounds: 2000, tMax: 900, predict: 160, view: { x: 0, y: 0, span: 500 },
  },
  {
    id: 'landlight', name: 'Land Light',
    intro: 'You carry a heavy relay that belongs in a high orbit round Pebble, and the fuel is on the ground. Everything you take down has to be braked, and lifted again. So deliver first: climb, round off, drop the relay (E), and only then go down for fuel, empty and light.',
    objective: 'Put the relay in orbit 60 to 110 k above Pebble, land slower than 1.5 k/s, then orbit Pebble between 150 and 200 k up.',
    teaches: 'Drop it before you go down',
    bodies: [{ id: 'pebble', name: 'Pebble', gm: 600, radius: 30, color: C.grey, base: base() }],
    ship: ship({ start: { orbit: { body: 'pebble', r: 50, angle: 0 } }, heading: 'prograde', dv: 7.2, accel: 2.2, cargo: [{ id: 'relay', name: 'Relay', mass: 0.8 }] }),
    goals: [{ type: 'orbit', craft: 'relay', body: 'pebble', rMin: 90, rMax: 140 }, land('pebble'), { type: 'orbit', body: 'pebble', rMin: 180, rMax: 230 }],
    par: 16, bounds: 2000, tMax: 1800, predict: 220, view: { x: 0, y: 0, span: 560 },
  },
  {
    id: 'hopscotch', name: 'Hopscotch',
    intro: 'Your path ends in Ward\'s surface and Outpost is three moons out. Each tankful buys one hop. Lift your low point first. Then choose: Anvil is next door, but its pull eats a tank. Skip it and go from Feather to Outpost, and use each full tank to the end.',
    objective: 'Land on Outpost slower than 1.5 k/s.',
    teaches: 'One tank, one hop',
    bodies: [
      { id: 'ward', name: 'Ward', gm: 12000, radius: 60, color: C.blue },
      { id: 'anvil', name: 'Anvil', gm: 500, radius: 24, color: C.red, base: base(), orbit: { parent: 'ward', a: 260, phase: 3.14, reflex: false } },
      { id: 'feather', name: 'Feather', gm: 60, radius: 12, color: C.grey, base: base(), orbit: { parent: 'ward', a: 440, phase: 3.14, reflex: false } },
      { id: 'outpost', name: 'Outpost', gm: 130, radius: 14, color: C.green, base: base(), orbit: { parent: 'ward', a: 1000, phase: 0, reflex: false } },
    ],
    ship: ship({ start: { conic: { body: 'ward', pe: 55, e: 65 / 175, nu: 2.3, angle: 0 } }, heading: 'prograde', dv: 9, accel: 1.8 }),
    goals: [land('outpost')],
    par: 16.2, bounds: 4000, tMax: 3600, predict: 400, view: { x: 0, y: 0, span: 2300 }, startCam: 'overview',
  },
];

const P = 'pebble', W = 'ward';
const proofs = {
  touchandgo: { p: [20, 90], scale: [3, 5], script: (p) => [...L.landOn(P, p[0]), ...L.launchTo(P, p[1])] },
  deepwell: { p: [0, 1170], scale: [0.1, 15], script: (p) => [...L.toMoon(W, P, { off: p[0] }), ...L.offMoon(W, P, p[1], 20), L.top(W), L.lift(W, 1115), { wait: 5 }, L.down(W, 175), { wait: 20 }, L.bottom(W), L.trim(W, 205)] },
  turningfield: { p: [142, 20, 160], scale: [60, 4, 5], script: (p) => [{ wait: p[0] }, ...L.landOn('turn', p[1]), ...L.launchTo('turn', p[2])] },
  lastdrops: { p: [20, 100], scale: [4, 10], script: (p) => [L.down(P, p[0]), L.touchdown(P, 1, 0.8), { wait: 1 }, ...L.launchTo(P, p[1])] },
  landlight: { p: [105, 15, 200], scale: [5, 5, 5], script: (p) => [...L.climbTo(P, p[0]), { wait: 1 }, L.drop, { wait: 8 }, ...L.landOn(P, p[1]), ...L.launchTo(P, p[2])] },
  hopscotch: { p: [0, 0], scale: [0.1, 0.1], script: (p) => [L.top(W), L.lift(W, 115), ...L.toMoon(W, 'feather', { off: p[0] }), ...L.offMoon(W, 'feather', 1000, 20), ...L.arrive(W, 'outpost', { T: 900, far: 5 })] },
};
const fails = {
  touchandgo: [{ name: 'brake too late', steps: () => [L.down(P, 20), { coast: (m) => L.orb(m, P).r < 31.5 }, { burn: 'retro' }] }, { name: 'skip the landing', steps: () => L.climbTo(P, 90) }],
  deepwell: [{ name: 'fill up on the big one', steps: () => [...L.toMoon(W, 'boulder'), ...L.offMoon(W, 'boulder', 1170, 32), L.top(W), L.lift(W, 1115), { wait: 5 }, L.down(W, 175), { wait: 20 }, L.bottom(W), L.trim(W, 205)] }, { name: 'out and back on one tank', steps: () => [...L.climbTo(W, 1170), { wait: 5 }, L.down(W, 175), { wait: 20 }, L.bottom(W), L.trim(W, 205)] }],
  turningfield: [{ name: 'land where you are', steps: () => L.landOn('turn', 20) }],
  lastdrops: [{ name: 'into orbit first', steps: () => [L.bottom(P), { burn: 'retro', until: (m) => { const o = L.orb(m, P); return o.bound && o.ap < 60; } }, { wait: 30 }, ...L.landOn(P, 20)] }],
  landlight: [{ name: 'carry it down first', steps: () => [...L.landOn(P, 15), ...L.launchTo(P, 105), { wait: 1 }, L.drop, { wait: 8 }, ...L.landOn(P, 15), ...L.launchTo(P, 200)] }],
  hopscotch: [{ name: 'nearest first', steps: () => [L.top(W), L.lift(W, 115), ...L.toMoon(W, 'anvil'), ...L.offMoon(W, 'anvil', 1000, 32), ...L.arrive(W, 'outpost', { T: 900 })] }, { name: 'past them all', steps: () => [L.top(W), L.lift(W, 115), ...L.toMoon(W, 'outpost')] }],
};
module.exports = { levels, proofs, fails };
