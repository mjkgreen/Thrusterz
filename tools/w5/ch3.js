// World 5 · Chapter 3 · Air: braking and landing with an atmosphere.
'use strict';
const { ship, C } = require('../../js/levels.js');
const L = require('./lib.js');
const base = (fuel) => Object.assign({ maxSpeed: 1.5 }, fuel != null ? { fuel } : {});
const land = (body, o) => Object.assign({ type: 'hit', body, maxSpeed: 1.5 }, o);
const thule = { id: 'thule', name: 'Thule', gm: 20000, radius: 50, color: '#6fa8c8', atmosphere: { height: 30, density: 0.02, scale: 10, heatLimit: 35, color: '#8fd0ff' } };
const arriving = (nu, angle) => ({ conic: { body: 'thule', pe: 95, e: 1 + 95 * 16 / 20000, nu, angle } });
const sentry = (id, name, phase) => ({ id, name, gm: 0, radius: 3, color: C.red, kind: 'station', keepOut: 13, orbit: { parent: 'thule', a: 100, phase } });

const levels = [
  {
    id: 'freebrakes', name: 'Free Brakes',
    intro: 'You are arriving at Thule far too fast, and you need your fuel to leave again. So don\'t spend it on stopping. Thule has air: bend your path down until the low point is about 20 k up, cut the engine, and let drag do the braking. Too deep and you burn up, too shallow and you sail past. Lift your low point out of the air at the top, then leave from the bottom, where a burn is worth most.',
    objective: 'Orbit Thule between 50 and 550 k up, then get 1450 k away from it.',
    teaches: 'Braking with air',
    bodies: [thule],
    ship: ship({ start: arriving(-2.4, -0.6), heading: 'retrograde', dv: 3.1, accel: 1 }),
    goals: [{ type: 'orbit', body: 'thule', rMin: 100, rMax: 600 }, { type: 'escape', body: 'thule', r: 1500 }],
    par: 2.8, bounds: 4000, tMax: 2400, predict: 260, view: { x: 0, y: 0, span: 900 },
  },
  {
    id: 'skimpump', name: 'Skim to the Pump',
    intro: 'The tank is nearly dry, and the only depot orbits 250 k up. One dip through the air can do two jobs: slow you down, and leave the top of your path right on the depot\'s orbit. Deeper comes out lower. The depot has to be there when you are, so watch the closest approach marker as you set your depth.',
    objective: 'Rendezvous with Depot Halley (within 8 k, under 0.6 k/s), then orbit Thule between 550 and 650 k up.',
    teaches: 'One dip, two jobs',
    bodies: [thule, { id: 'halley', name: 'Depot Halley', gm: 0, radius: 2, color: C.station, kind: 'station', orbit: { parent: 'thule', a: 300, phase: 4.6 }, depot: { dist: 8, relVel: 0.6 } }],
    ship: L.partFull(ship({ start: arriving(-2.4, -0.6), heading: 'retrograde', dv: 5, accel: 1 }), 0.82),
    goals: [{ type: 'rendezvous', body: 'halley', dist: 8, relVel: 0.6 }, { type: 'orbit', body: 'thule', rMin: 600, rMax: 700 }],
    par: 7.6, bounds: 4000, tMax: 2400, predict: 300, view: { x: 0, y: 0, span: 1000 },
  },
  {
    id: 'thickair', name: 'Thick Air',
    intro: 'Haven has thick air and fuel on the ground. Dip in and let it take almost all your speed: come in shallow, because a steep dive burns you up. Near the ground you fall slowly, so one short burn against your fall is enough. Then the bill: a full tank is heavy, and you have to climb back out through that same air. Lift off, tilt over early, and ease off if the Heat bar fills.',
    objective: 'Land on Haven slower than 1.5 k/s to refuel, then orbit it between 28 and 80 k up.',
    teaches: 'Landing through air · climbing back out',
    bodies: [{ id: 'haven', name: 'Haven', gm: 3000, radius: 50, color: '#d9a066', atmosphere: { height: 25, density: 0.15, scale: 4, heatLimit: 8, color: '#ffd9a0' }, base: base() }],
    ship: ship({ start: { orbit: { body: 'haven', r: 95, angle: 0 } }, heading: 'retrograde', dv: 18.5, accel: 3.6, ve: 30 }),
    goals: [land('haven'), { type: 'orbit', body: 'haven', rMin: 78, rMax: 130 }],
    par: 21, bounds: 2000, tMax: 900, predict: 90, view: { x: 0, y: 0, span: 320 },
  },
  {
    id: 'twodoors', name: 'Two Doors',
    intro: 'The fuel is on Nub, Thule\'s little moon, and you are coming in fast. Going straight to Nub means stopping with the engine, and the tank can\'t. The longer way is cheaper: dip into Thule\'s air first, come out on a path that only just reaches Nub\'s orbit, and land from there. Then go home to a low orbit.',
    objective: 'Land on Nub slower than 1.5 k/s, then orbit Thule between 50 and 130 k up.',
    teaches: 'The long way is cheaper',
    bodies: [thule, { id: 'nub', name: 'Nub', gm: 60, radius: 12, color: C.grey, base: base(), orbit: { parent: 'thule', a: 420, phase: 5.9, reflex: false } }],
    ship: ship({ start: arriving(-2.4, -0.6), heading: 'retrograde', dv: 7.6, accel: 1.5 }),
    goals: [land('nub'), { type: 'orbit', body: 'thule', rMin: 100, rMax: 180 }],
    par: 12, bounds: 4000, tMax: 3000, predict: 300, view: { x: 0, y: 0, span: 1200 },
  },
  {
    id: 'airpatrol', name: 'Air Patrol',
    intro: 'Every lap dips into Thule\'s air and comes out a little lower, which is just what you want: you have no fuel to come down any other way. But three patrols circle just above the air, and you cross their ring twice a lap. A light push at the top changes when you arrive. Get your top under 170 k, then lift your low point clear of the patrols.',
    objective: 'Orbit Thule between 66 and 170 k up, without entering a patrol\'s zone.',
    teaches: 'Several dips · timing the gap',
    bodies: [thule, sentry('p1', 'Patrol 1', 1.57), sentry('p2', 'Patrol 2', 1.57 + L.TAU / 3), sentry('p3', 'Patrol 3', 1.57 + 2 * L.TAU / 3)],
    ship: ship({ start: { conic: { body: 'thule', pe: 69.5, e: 0.8, nu: 2.5, angle: 0 } }, heading: 'prograde', dv: 2.7, accel: 1 }),
    goals: [{ type: 'orbit', body: 'thule', rMin: 116, rMax: 220 }],
    par: 2.5, bounds: 3000, tMax: 2400, predict: 300, view: { x: 0, y: 0, span: 1100 },
  },
  {
    id: 'thinorthick', name: 'Thin or Thick',
    intro: 'Two moons with fuel. Fleece is wrapped in thick air that will land you almost for free. Husk has hardly any air, so landing there costs fuel. It looks like an easy choice, until you think about leaving: Fleece\'s air and pull are waiting on the way up too. You need enough left to go far out and come all the way back.',
    objective: 'Orbit Brume between 1040 and 1240 k up, then come back down to an orbit between 80 and 160 k up. One tank won\'t do both.',
    teaches: 'The easy landing is the hard way out',
    bodies: [
      { id: 'brume', name: 'Brume', gm: 12000, radius: 60, color: C.purple },
      { id: 'fleece', name: 'Fleece', gm: 500, radius: 26, color: '#e8d8c0', atmosphere: { height: 12, density: 0.3, scale: 2, heatLimit: 60, color: '#fff0d8' }, base: base(), orbit: { parent: 'brume', a: 300, phase: 4, reflex: false } },
      { id: 'husk', name: 'Husk', gm: 60, radius: 12, color: C.tan, atmosphere: { height: 5, density: 0.01, scale: 2, heatLimit: 30, color: '#d8b67a' }, base: base(), orbit: { parent: 'brume', a: 480, phase: 0.03, reflex: false } },
    ],
    ship: ship({ start: { orbit: { body: 'brume', r: 96, angle: 0 } }, heading: 'prograde', dv: 8.6, accel: 1.8 }),
    goals: [{ type: 'orbit', body: 'brume', rMin: 1100, rMax: 1300 }, { type: 'orbit', body: 'brume', rMin: 140, rMax: 220 }],
    par: 15.6, bounds: 4000, tMax: 3000, predict: 400, view: { x: 0, y: 0, span: 2700 }, startCam: 'overview',
  },
];

const H = 'thule', B = 'brume';
// Through the air and out again.
const out = (id, r) => ({ coast: (m) => { const o = L.orb(m, id); return o.bound && o.r > r && o.rising; } });
const there = (id) => [L.climbTo(id, 1170), { wait: 5 }, L.down(id, 175), { wait: 20 }, L.bottom(id), L.trim(id, 205)].flat();
const proofs = {
  freebrakes: { p: [71, 105], scale: [2, 4], script: (p) => [L.correct(H, p[0], 300, { tol: 0.3 }), out(H, 110), L.top(H), L.lift(H, p[1]), { wait: 20 }, { coast: (m) => { const o = L.orb(m, H); return !o.rising && o.r < o.pe + 3; } }, { burn: 'pro', rel: H, until: (m) => !L.orb(m, H).bound }, { wait: 30 }] },
  skimpump: { p: [69.75, 650], scale: [1, 10], script: (p) => [L.correct(H, p[0], 300, { tol: 0.1 }), out(H, 110), { burn: (m) => L.orb(m, H).pro + (L.orb(m, H).ap > 300 ? Math.PI : 0), until: (m) => Math.abs(L.orb(m, H).ap - 300) < 2 }, L.near('halley', 6), L.match('halley', { vmax: 1 }), ...L.climbTo(H, p[1])] },
  thickair: { p: [62, 1, 0.8, 92], scale: [3, 0.2, 0.05, 3], script: (p) => [
    { burn: 'retro', until: (m) => L.orb(m, 'haven').pe <= p[0] }, { coast: (m) => L.orb(m, 'haven').r < 58 }, L.touchdown('haven', p[1], p[2]), { wait: 1 },
    L.climbAir('haven', p[3]), ...L.roundOut('haven', 80)] },
  twodoors: { p: [70, 115], scale: [1, 5], script: (p) => [L.correct(H, p[0], 300, { tol: 0.1 }), out(H, 110), { burn: (m) => L.orb(m, H).pro + (L.orb(m, H).ap > 425 ? Math.PI : 0), until: (m) => Math.abs(L.orb(m, H).ap - 425) < 4 }, ...L.arrive(H, 'nub', { T: 160 }), ...L.offMoon(H, 'nub', p[1], 20), L.bottom(H), L.trim(H, 170)] },
  airpatrol: { p: [0.09, 0], scale: [0.3, 0.3], script: (p) => [L.top(H), { burn: p[0] < 0 ? 'retro' : 'pro', until: (() => { let d0 = null; return (m) => { if (d0 == null) d0 = m.dvUsed(); return m.dvUsed() - d0 >= Math.abs(p[0]); }; })() }, { wait: 5 }, { coast: (m) => L.orb(m, H).ap <= 205 && L.orb(m, H).r > 82 }, L.top(H), L.lift(H, 120)] },
  thinorthick: { p: [0, 1170], scale: [0.1, 15], script: (p) => [...L.toMoon(B, 'husk', { off: p[0] }), ...L.offMoon(B, 'husk', p[1], 20), L.top(B), L.lift(B, 1115), { wait: 5 }, L.down(B, 175), { wait: 20 }, L.bottom(B), L.trim(B, 205)] },
};
const fails = {
  freebrakes: [{ name: 'stop with the engine', steps: () => [L.bottom(H), L.trim(H, 590), { wait: 20 }, L.bottom(H), { burn: 'pro', rel: H, until: (m) => !L.orb(m, H).bound }, { wait: 30 }] }, { name: 'dive deep', steps: () => [L.correct(H, 60, 300)] }],
  skimpump: [{ name: 'stop with the engine, then chase', steps: () => [L.bottom(H), L.trim(H, 302), L.near('halley', 6), L.match('halley'), ...L.climbTo(H, 650)] }],
  thickair: [{ name: 'straight up', steps: () => [L.down('haven', 62), { coast: (m) => L.orb(m, 'haven').r < 58 }, L.touchdown('haven', 1, 0.8), { wait: 1 }, { burn: 'out' }] }, { name: 'steep dive', steps: () => [{ burn: 'retro', until: (m) => L.orb(m, 'haven').pe < 2 }] }],
  twodoors: [{ name: 'straight to the moon', steps: () => [...L.arrive(H, 'nub', { T: 160, far: 4 })] }],
  airpatrol: [{ name: 'just let it happen', steps: () => [L.top(H), { coast: (m) => L.orb(m, H).ap <= 205 && L.orb(m, H).r > 82 }, L.top(H), L.lift(H, 120)] }, { name: 'brake with the engine', steps: () => [L.top(H), L.lift(H, 120), { wait: 9 }, L.bottom(H), L.trim(H, 210)] }],
  thinorthick: [{ name: 'the easy landing', steps: () => [...L.toMoon(B, 'fleece'), L.climbAir('fleece', 45), ...L.roundOut('fleece', 42), L.leaveMoon(B, 'fleece', 1170), { wait: 60 }, L.top(B), L.lift(B, 1115), { wait: 5 }, L.down(B, 175), { wait: 20 }, L.bottom(B), L.trim(B, 205)] }, { name: 'out and back on one tank', steps: () => there(B) }],
};
module.exports = { levels, proofs, fails };
