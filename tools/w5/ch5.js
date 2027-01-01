// World 5 · Chapter 5 · Grand Missions: pack, pick a route, refuel on the way.
// Every mission has two routes that win (proofs, and the others in routes).
'use strict';
const { ship, C } = require('../../js/levels.js');
const L = require('./lib.js');
const base = (fuel) => Object.assign({ maxSpeed: 1.5 }, fuel != null ? { fuel } : {});
const land = (body, o) => Object.assign({ type: 'hit', body, maxSpeed: 1.5 }, o);
const depot = (id, name, parent, a, phase, o) => Object.assign({ id, name, gm: 0, radius: 2, color: C.station, kind: 'station', orbit: Object.assign({ parent, a, phase }, (o || {}).orbit), depot: Object.assign({ dist: 8, relVel: 0.6 }, (o || {}).depot) }, (o || {}).body);
const dock = (body) => ({ type: 'rendezvous', body, dist: 8, relVel: 0.6 });
const pack = (s, limit, items) => Object.assign(s, { pack: { limit, items } });
const stage = (name, dryMass, fuel, thrust) => ({ name, sprite: 'booster', dryMass, fuel, thrust, ve: 10 });
const terra = { id: 'terra', name: 'Terra', gm: 20000, radius: 50, color: C.blue };
const thule = { id: 'thule', name: 'Thule', gm: 20000, radius: 50, color: '#6fa8c8', atmosphere: { height: 30, density: 0.02, scale: 10, heatLimit: 35, color: '#8fd0ff' } };
const low = (body, r) => ({ orbit: { body, r, angle: 0 } });
const SAT = (id, name) => ({ id, name, mass: 0.1 });

const levels = [
  {
    id: 'depotchain', name: 'Chain of Depots',
    intro: 'Three satellites for three orbits, each further out, and a depot on the way to each. Fly light and stop at both pumps, or strap on the long tank and sail past them. Stopping takes careful flying; the tank makes you so heavy that every burn is long.',
    objective: 'Drop Sat 1 in orbit 125 to 175 k above Terra, Sat 2 at 325 to 400 k and Sat 3 at 650 to 800 k.',
    teaches: 'Two stops, or one big tank',
    bodies: [terra, depot('sip', 'Sip', 'terra', 200, 1.26, { depot: { fuel: 0.6 } }), depot('gulp', 'Gulp', 'terra', 400, 0.534)],
    ship: pack(ship({ start: low('terra', 120), heading: 'prograde', dv: 4.2, accel: 1.3, cargo: [SAT('s1', 'Sat 1'), SAT('s2', 'Sat 2'), SAT('s3', 'Sat 3')] }), 2.6, [
      { id: 'long', name: 'Long tank', note: 'Enough to skip the pumps, and slow to get moving.', mass: 2.6, fuel: 2.3 },
    ]),
    goals: [{ type: 'orbit', craft: 's1', body: 'terra', rMin: 175, rMax: 225 }, { type: 'orbit', craft: 's2', body: 'terra', rMin: 375, rMax: 450 }, { type: 'orbit', craft: 's3', body: 'terra', rMin: 700, rMax: 850 }],
    par: 8.6, bounds: 3500, tMax: 3000, predict: 260, view: { x: 0, y: 0, span: 1900 }, startCam: 'overview',
  },
  {
    id: 'pulsarstop', name: 'Pulsar Stop',
    intro: 'The only depot sits close in to Talon, and its beams sweep across it every minute or two. Your orbit dips far too close, so lift it at the top. Carry a water tank and you can sit out a sweep, heavy and slow. Or go light, arrive between two sweeps, and be gone before the next one. Drop the water (E) when you no longer need it.',
    objective: 'Rendezvous with Hollow Dock (within 8 k, under 0.6 k/s), then orbit Talon between 560 and 760 k up, taking under 5.5 Sv.',
    teaches: 'Shielded and slow, or light and quick',
    bodies: [{ id: 'talon', name: 'Talon', gm: 30000, radius: 8, color: '#e4dcff', kind: 'pulsar', radiation: { rate: 0.4, at: 250, dose: 5.5, beam: { width: 0.25, period: 160, phase: 1.69 } } }, depot('hollow', 'Hollow Dock', 'talon', 250, 0.279)],
    ship: pack(ship({ start: { conic: { body: 'talon', pe: 60, e: 440 / 560, nu: 2.9, angle: 0 } }, heading: 'retrograde', dv: 6.6, accel: 1.2 }), 0.5, [
      { id: 'water', name: 'Water tank', note: 'Stops three quarters of the radiation.', mass: 0.4, cargo: { id: 'water', name: 'Water tank', shield: 0.75 } },
      { id: 'fuel', name: 'Extra fuel', note: 'Leave sooner, climb faster.', mass: 0.4, fuel: 0.33 },
    ]),
    goals: [dock('hollow'), { type: 'orbit', body: 'talon', rMin: 568, rMax: 768 }],
    par: 9, bounds: 4000, tMax: 2600, predict: 260, view: { x: 0, y: 0, span: 1700 },
  },
  {
    id: 'blockadestop', name: 'Blockade Stop',
    intro: 'Your path runs into the ground, so climb first. Then choose a pump. Near Dock sits just outside a ring of four patrols: you can reach it light, but you have to stop right above them. Far Dock is well clear of them, and only with the extra tank will you have enough left to stop there. Either way you cross the ring, so leave when the gap will be there.',
    objective: 'Orbit Terra between 850 and 1000 k up, then come down to an orbit between 450 and 550 k up, without entering a patrol\'s zone. You will need a depot on the way.',
    teaches: 'The near pump or the far one',
    bodies: [terra, depot('near', 'Near Dock', 'terra', 240, 5.665), depot('far', 'Far Dock', 'terra', 560, 0.429)].concat([0, 1, 2, 3].map(k => ({ id: 'g' + (k + 1), name: 'Patrol ' + (k + 1), gm: 0, radius: 3, color: C.red, kind: 'station', keepOut: 22, orbit: { parent: 'terra', a: 180, phase: 0.3 + k * L.TAU / 4 } }))),
    ship: pack(ship({ start: { conic: { body: 'terra', pe: 45, e: 65 / 155, nu: Math.PI - 0.7, angle: 0 } }, heading: 'prograde', dv: 7.9, accel: 1.3 }), 0.9, [
      { id: 'tank', name: 'Extra tank', note: 'The long way to Far Dock.', mass: 0.9, fuel: 0.82 },
    ]),
    goals: [{ type: 'orbit', body: 'terra', rMin: 900, rMax: 1050 }, { type: 'orbit', body: 'terra', rMin: 500, rMax: 600 }],
    par: 14, bounds: 4000, tMax: 2600, predict: 260, view: { x: 0, y: 0, span: 2200 },
  },
  {
    id: 'moonbase', name: 'Moon Base',
    intro: 'The base on Brink needs its hab module today, and Brink has no fuel. Its sister Tarn has plenty. Land at Tarn first and fill up, or bolt on a descent stage and go to Brink directly. Either way you have to come home with what is left.',
    objective: 'Land on Brink slower than 1.5 k/s, then orbit Ward between 100 and 240 k up.',
    teaches: 'Stop for fuel, or bring a stage',
    bodies: [{ id: 'ward', name: 'Ward', gm: 12000, radius: 60, color: C.blue },
      { id: 'tarn', name: 'Tarn', gm: 14, radius: 8, color: C.green, base: base(), orbit: { parent: 'ward', a: 400, phase: 1, reflex: false } },
      { id: 'brink', name: 'Brink', gm: 160, radius: 14, color: C.grey, base: base(0), orbit: { parent: 'ward', a: 720, phase: 3.693, reflex: false } }],
    ship: pack(ship({ start: low('ward', 90), heading: 'prograde', dv: 14.2, accel: 1.8 }), 1.6, [
      { id: 'descent', name: 'Descent stage', note: 'Brakes you all the way down to Brink.', mass: 1.6, stage: stage('Descent stage', 0.3, 1.3, 8) },
    ]),
    goals: [land('brink'), { type: 'orbit', body: 'ward', rMin: 160, rMax: 300 }],
    par: 20, bounds: 4000, tMax: 4000, predict: 400, view: { x: 0, y: 0, span: 1700 }, startCam: 'overview',
  },
  {
    id: 'towhome', name: 'Tow Home',
    intro: 'Courier 7 is stuck on a wide orbit round Thule, going the other way from you, and its crew want to go home to a low one. Your own path ends in the air, so climb. Then turn round where you are slow and meet the Courier on its way. Coming home is the choice: pack a tank and brake with the engine, or go light and let the air bring you down, a little every lap.',
    objective: 'Rendezvous with Courier 7, which orbits clockwise (within 8 k, under 0.6 k/s), then orbit Thule clockwise between 50 and 100 k up.',
    teaches: 'Home on fuel, or home through the air',
    bodies: [thule, { id: 'courier', name: 'Courier 7', gm: 0, radius: 2, color: C.station, kind: 'station', orbit: { parent: 'thule', a: 500, phase: 3.33, dir: -1 } }],
    ship: pack(ship({ start: { conic: { body: 'thule', pe: 75, e: 325 / 475, nu: 1.4, angle: 0 } }, heading: 'prograde', dv: 11.6, accel: 1.1 }), 0.9, [
      { id: 'fuel', name: 'Extra tank', note: 'Enough to brake with the engine.', mass: 0.9, fuel: 0.85 },
    ]),
    goals: [dock('courier'), { type: 'orbit', body: 'thule', rMin: 100, rMax: 150, dir: -1 }],
    par: 12, bounds: 5000, tMax: 5000, predict: 1400, view: { x: 0, y: 0, span: 3600 },
  },
  {
    id: 'farthestshore', name: 'Farthest Shore',
    intro: 'The last one. Shore is the outermost moon of Brume. Its air will land you almost for free, but there is no fuel down there, so whatever gets you off again you have to bring. Nothing you can pack does that in one go. Two roads: Depot Lantern, high and hard to catch, or the little moon Husk, with fuel on the ground and a tank to spend on landing there. Your path ends in Brume, so start by climbing.',
    objective: 'Land on Shore slower than 1.5 k/s, then orbit Brume between 840 and 1240 k up.',
    teaches: 'Everything',
    bodies: [{ id: 'brume', name: 'Brume', gm: 12000, radius: 60, color: C.purple },
      { id: 'husk', name: 'Husk', gm: 14, radius: 8, color: C.tan, base: base(), orbit: { parent: 'brume', a: 330, phase: 1, reflex: false } },
      depot('lantern', 'Depot Lantern', 'brume', 480, 1.215),
      { id: 'shore', name: 'Shore', gm: 160, radius: 22, color: '#5fbf9f', atmosphere: { height: 12, density: 0.12, scale: 2.5, heatLimit: 14, color: '#c8ffe8' }, base: base(0), orbit: { parent: 'brume', a: 1000, phase: 5.24, reflex: false } }],
    ship: pack(ship({ start: { conic: { body: 'brume', pe: 55, e: 65 / 175, nu: 2.3, angle: 0 } }, heading: 'prograde', dv: 9.6, accel: 1.8 }), 0.7, [
      { id: 'tank', name: 'Extra tank', note: 'Holds 0.5 more, at every stop.', mass: 0.6, fuel: 0.5 },
      { id: 'shield', name: 'Heat shield', note: 'Takes twice the heat at Shore.', mass: 0.3, cargo: { id: 'shield', name: 'Heat shield', heat: 2 } },
    ]),
    goals: [land('shore'), { type: 'orbit', body: 'brume', rMin: 900, rMax: 1300 }],
    par: 19, bounds: 4000, tMax: 5000, predict: 400, view: { x: 0, y: 0, span: 2300 }, startCam: 'overview',
  },
];

const T = 'terra', K = 'talon', W = 'ward', H = 'thule', B = 'brume';
const st = { stage: true };
const dropAt = (r) => [...L.climbTo(T, r, st), { fn: (m) => { while (m.stage < m.stages.length - 1 && m.stageSpec.fuel < 1e-6) m.deploy(); } }, { wait: 1 }];
// Turn round far out, going the other way with a low point at pe.
const turn = (id, pe) => ({ burn: (m) => L.orb(m, id).theta - Math.PI / 2, until: (m) => { const o = L.orb(m, id); return o.dir < 0 && o.pe >= pe; } });
const proofs = {
  depotchain: { p: [0, 0, 770], scale: [0.05, 0.05, 20], opts: { pack: [] }, script: (p) => [...L.meet(T, 'sip', { off: p[0], fuel: 1 }), L.lift(T, 190), { wait: 1 }, L.drop, { wait: 10 }, ...L.meet(T, 'gulp', { off: p[1], fuel: 1 }), L.lift(T, 390), { wait: 1 }, L.drop, { wait: 10 }, ...L.climbTo(T, p[2]), { wait: 1 }, L.drop] },
  pulsarstop: { p: [0, 660], scale: [30, 10], opts: { pack: ['water'] }, script: (p) => [{ wait: p[0] }, L.top(K), L.lift(K, 249), L.near('hollow', 6), L.match('hollow', { vmax: 0.8 }), L.drop, ...L.climbTo(K, p[1])] },
  blockadestop: { p: [0, 975], scale: [0.1, 10], opts: { pack: [] }, script: (p) => [L.top(T), L.lift(T, 100), ...L.meet(T, 'near', { off: p[0], fuel: 1 }), ...L.climbTo(T, p[1]), { wait: 5 }, L.down(T, 540), { wait: 20 }, L.bottom(T), L.trim(T, 580)] },
  moonbase: { p: [0], scale: [0.1], opts: { pack: [] }, script: (p) => [...L.toMoon(W, 'tarn', { off: p[0] }), ...L.offMoon(W, 'tarn', 720, 14), ...L.arrive(W, 'brink', { T: 700 }), ...L.offMoon(W, 'brink', 250, 22), L.bottom(W), L.trim(W, 290)] },
  towhome: { p: [1500, 500, 77], scale: [200, 3, 2], opts: { pack: [] }, script: (p) => [L.up(H, p[0]), L.top(H), turn(H, p[1]), { coast: (m) => L.orb(m, H).r < 800 }, L.near('courier', 8), L.match('courier', { vmax: 1 }), L.down(H, p[2]), { wait: 20 }, { coast: (m) => { const o = L.orb(m, H); return o.bound && o.ap < 148 && o.r > 82; } }, L.top(H), L.lift(H, 105)] },
  farthestshore: { p: [0, 27], scale: [0.1, 2], opts: { pack: ['tank'] }, script: (p) => [L.top(B), L.lift(B, 115), ...L.toMoon(B, 'husk', { off: p[0] }), ...L.offMoon(B, 'husk', 1000, 14), ...shore(p[1])] },
};
// The last leg: aim to graze Shore's air, then a short burn near the ground.
function shore(pe) { return [{ wait: 3 }, L.correct('shore', pe, 900, { vac: true }), { coast: (m) => L.rel(m, 'shore').r < 120 }, L.correct('shore', pe, 200, { vac: true, tol: 0.3 }), { coast: (m) => L.rel(m, 'shore').r < 27 }, L.touchdown('shore', 1, 0.7), { wait: 1 }, L.climbAir('shore', 50), ...L.roundOut('shore', 38), { wait: 1 }, L.leaveMoon(B, 'shore', 1090, { T: 450, n: 14, ok: (e) => e.bound && e.pe > 905 && e.ap < 1290 })]; }
const routes = {
  depotchain: [{ name: 'long tank, no stops', p: [], opts: { pack: ['long'] }, script: () => [...dropAt(200), L.drop, { wait: 8 }, ...dropAt(410), L.drop, { wait: 8 }, ...dropAt(770), L.drop] }],
  pulsarstop: [{ name: 'light, between sweeps', p: [0, 660], opts: { pack: ['fuel'] }, script: (p) => [{ wait: p[0] }, L.top(K), L.lift(K, 249), L.near('hollow', 6), L.match('hollow', { vmax: 1 }), ...L.climbTo(K, p[1])] }],
  blockadestop: [{ name: 'extra tank, the far dock', p: [0, 975], opts: { pack: ['tank'] }, script: (p) => [L.top(T), L.lift(T, 100), ...L.meet(T, 'far', { off: p[0], fuel: 1 }), ...L.climbTo(T, p[1]), { wait: 5 }, L.down(T, 540), { wait: 20 }, L.bottom(T), L.trim(T, 580)] }],
  moonbase: [{ name: 'descent stage, straight there', p: [0], opts: { pack: ['descent'] }, script: (p) => [...L.toMoon(W, 'brink', { off: p[0], stage: true }), ...L.offMoon(W, 'brink', 250, 22), L.bottom(W), L.trim(W, 290)] }],
  towhome: [{ name: 'extra tank, brake with the engine', p: [1500, 500], opts: { pack: ['fuel'] }, script: (p) => [L.up(H, p[0]), L.top(H), turn(H, p[1]), { coast: (m) => L.orb(m, H).r < 800 }, L.near('courier', 8), L.match('courier', { vmax: 1 }), L.down(H, 115), { wait: 20 }, L.bottom(H), L.trim(H, 145)] }],
  farthestshore: [{ name: 'by way of the depot', p: [0, 27], opts: { pack: [] }, script: (p) => [L.top(B), L.lift(B, 115), ...L.meet(B, 'lantern', { off: p[0], fix: 1, fuel: 1 }), window_(B, 'shore'), L.up(B, 1000), ...shore(p[1])] }],
};
const window_ = L.window_;
const fails = {
  depotchain: [{ name: 'light, no stops', steps: () => [...dropAt(200), L.drop, { wait: 8 }, ...dropAt(410), L.drop, { wait: 8 }, ...dropAt(770), L.drop] }],
  pulsarstop: [{ name: 'light, and stay a while', opts: { pack: ['fuel'] }, steps: () => [L.top(K), L.lift(K, 249), L.near('hollow', 6), L.match('hollow', { vmax: 1 }), { wait: 150 }, ...L.climbTo(K, 660)] }, { name: 'leave the orbit as it is', opts: { pack: ['water'] }, steps: () => [] }],
  blockadestop: [{ name: 'no stop at all', opts: { pack: ['tank'] }, steps: () => [L.top(T), L.lift(T, 100), ...L.climbTo(T, 975), { wait: 5 }, L.down(T, 540), { wait: 20 }, L.bottom(T), L.trim(T, 580)] }],
  moonbase: [{ name: 'straight there, nothing packed', steps: () => [...L.toMoon(W, 'brink'), ...L.offMoon(W, 'brink', 250, 22), L.bottom(W), L.trim(W, 290)] }],
  towhome: [{ name: 'nothing packed', steps: () => [L.up(H, 1500), L.top(H), turn(H, 500), { coast: (m) => L.orb(m, H).r < 800 }, L.near('courier', 8), L.match('courier', { vmax: 1 }), L.down(H, 115), { wait: 20 }, L.bottom(H), L.trim(H, 145)] }],
  farthestshore: [{ name: 'skip the stops', opts: { pack: ['tank'] }, steps: () => [L.top(B), L.lift(B, 115), window_(B, 'shore'), L.up(B, 1000), ...shore(27)] }],
};
module.exports = { levels, proofs, routes, fails };
