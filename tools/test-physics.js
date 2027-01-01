// Sanity tests for the physics core: node tools/test-physics.js
'use strict';
const Phys = require('../js/physics.js');
globalThis.Phys = Phys;
const { Mission } = require('../js/flight.js');
const { LEVELS } = require('../js/levels.js');
let failed = 0;
const check = (name, ok, info) => { console.log((ok ? 'ok   ' : 'FAIL ') + name + (info ? '  ' + info : '')); if (!ok) failed++; };

// 1. Circular orbit around a lone planet conserves energy and radius.
{
  const sys = new Phys.System([{ id: 'p', name: 'P', gm: 20000, radius: 50 }]);
  const s = { x: 100, y: 0, vx: 0, vy: Math.sqrt(200) };
  const E0 = 100 - 200;
  let t = 0;
  while (t < 1000) { const dt = Phys.coastDt(sys, s, t, 0.002, 0.25); Phys.rk4(sys, s, t, dt, 0, 0); t += dt; }
  const r = Math.hypot(s.x, s.y), E = (s.vx * s.vx + s.vy * s.vy) / 2 - 20000 / r;
  check('circular orbit energy drift < 0.1%', Math.abs(E - E0) / Math.abs(E0) < 1e-3, `E=${E.toFixed(4)}`);
}

// 2. Rails velocity is the time derivative of rails position (incl. eccentric + reflex).
{
  const L = LEVELS.find(l => l.id === 'comet');
  const sys = new Phys.System(L.bodies.concat([{ id: 'm', name: 'M', gm: 500, radius: 5, orbit: { parent: 'iris', a: 40 } }]));
  let worst = 0;
  for (const t of [0, 13.7, 420, 1999]) {
    const h = 1e-4;
    sys.update(t + h); const ax = Array.from(sys.px), ay = Array.from(sys.py);
    sys.update(t - h); const bx = Array.from(sys.px), by = Array.from(sys.py);
    sys.update(t);
    for (let i = 0; i < sys.bodies.length; i++) {
      worst = Math.max(worst, Math.abs((ax[i] - bx[i]) / (2 * h) - sys.vx[i]), Math.abs((ay[i] - by[i]) / (2 * h) - sys.vy[i]));
    }
  }
  check('rails velocity matches position derivative', worst < 1e-3, `max err ${worst.toExponential(2)}`);
}

// 2b. posAt (one body, no side effects) matches the full update for every body.
{
  let worst = 0;
  for (const L of LEVELS) {
    const sys = new Phys.System(L.bodies), out = [0, 0];
    for (const t of [0, 77.7, 1234.5]) {
      sys.update(t);
      for (let i = 0; i < sys.bodies.length; i++) {
        sys.posAt(i, t, out);
        worst = Math.max(worst, Math.abs(out[0] - sys.px[i]), Math.abs(out[1] - sys.py[i]));
      }
    }
  }
  check('posAt matches update() for every body in every level', worst < 1e-9, `max err ${worst.toExponential(2)}`);
}

// 3. Every orbital level's parking orbit is stable while coasting.
for (const L of LEVELS) {
  if (!L.ship.start.orbit || L.ship.start.orbit.speed || L.ship.sail) continue; // a sail always pushes
  if (L.unstableStart) continue; // the level says why (a moon sweeps past early, on purpose)
  // Radiation levels make parking deadly on purpose: check the orbit alone.
  const m = new Mission(L.bodies.some(b => b.radiation)
    ? Object.assign({}, L, { bodies: L.bodies.map(b => b.radiation ? Object.assign({}, b, { radiation: Object.assign({}, b.radiation, { dose: 1e9 }) }) : b) }) : L);
  const host = m.sys.byId[L.ship.start.orbit.body].index, r0 = L.ship.start.orbit.r;
  let worst = 0;
  while (m.status === 'flying' && m.t < 400) {
    m.advance(0.5, { thrust: false, throttle: 1, rotate: 0 });
    m.sys.update(m.t);
    worst = Math.max(worst, Math.abs(Math.hypot(m.ship.x - m.sys.px[host], m.ship.y - m.sys.py[host]) - r0) / r0);
  }
  // A planet circling a neutron star or pulsar (strong gravity) flexes the
  // orbits round it with its tides: allowed to wobble more, but never decay.
  const hb = m.sys.bodies[host], tidal = hb.orbit && m.sys.bodies[hb.parent].pw ? 0.35 : 0.1;
  check(`${L.id}: parking orbit stable for 400s`, (m.status === 'flying' || m.status === 'timeout') && worst < tidal, `max radius drift ${(worst * 100).toFixed(1)}%`);
}

// 4. Rocket equation: burning the whole tank yields the advertised Δv.
{
  const L = LEVELS.find(l => l.id === 'turn');
  const m = new Mission(L);
  const vx0 = m.ship.vx, vy0 = m.ship.vy, dv0 = m.dv0;
  // Burn in deep space conditions: disable gravity by moving far away.
  m.sys.grav = [];
  while (m.dvRemaining() > 1e-9) m.advance(0.1, { thrust: true, throttle: 1, rotate: 0 });
  const dv = Math.hypot(m.ship.vx - vx0, m.ship.vy - vy0);
  check('full-tank burn gives budgeted Δv', Math.abs(dv - dv0) < 0.05, `dv=${dv.toFixed(3)} budget=${dv0.toFixed(3)}`);
}

// 5. Gyro assist caps the rating at two stars.
{
  const L = LEVELS.find(l => l.id === 'deorbit');
  const fly = (gyro) => {
    const m = new Mission(L);
    m.gyro = gyro;
    const s = m.ship; s.angle += Math.PI;
    while (m.status === 'flying') m.advance(0.05, { thrust: m.t < 2.8, throttle: 1, rotate: 0 });
    return m;
  };
  const plain = fly(false), assisted = fly(true);
  check('unassisted deorbit earns 3 stars', plain.stars() === 3, `status=${plain.status} dv=${plain.dvUsed().toFixed(2)}`);
  check('gyro-assisted run is capped at 2 stars', assisted.status === 'won' && assisted.stars() === 2);
}

// 6. Deploying drops the booster's mass: the payload alone has its own Δv,
//    and the dropped stage keeps flying as debris.
{
  const L = LEVELS.find(l => l.id === 'satellite');
  const m = new Mission(L);
  const total = m.dvRemaining();
  m.landed = null; // pretend we're already flying
  m.stages[0].fuel = 0;
  const before = m.mass();
  const ok = m.deploy();
  const payloadDv = m.dvRemaining();
  check('deploy releases the payload', ok && m.stage === 1 && m.debris.length === 1 && m.mass() < before);
  check('payload keeps its own small tank', Math.abs(payloadDv - m.stageDv0[1]) < 0.01 && payloadDv < total / 2, `payload Δv=${payloadDv.toFixed(2)} of total ${total.toFixed(2)}`);
  check('cannot deploy past the last stage', !m.deploy());
}

// 7. Flying through a fuel canister adds its Δv once.
{
  const L = LEVELS.find(l => l.id === 'test-fuel');
  const m = new Mission(L);
  const can = m.sys.byId.canister;
  m.sys.update(m.t);
  const dv0 = m.dvRemaining();
  Object.assign(m.ship, { x: m.sys.px[can.index], y: m.sys.py[can.index], vx: m.sys.vx[can.index], vy: m.sys.vy[can.index] });
  m._checks(0);
  const gained = m.dvRemaining() - dv0;
  m._checks(0);
  check('canister adds its Δv', Math.abs(gained - can.dv) < 1e-6, `gained ${gained.toFixed(3)}`);
  check('canister is collected only once', Math.abs(m.dvRemaining() - dv0 - can.dv) < 1e-6 && m.collected.size === 1);
  check('pickup Δv is not counted as used', Math.abs(m.dvUsed()) < 1e-6);
}

// 8. Launch levels: a player-like gravity turn (climb, tilt over, keep
//    burning toward the horizon, top up at the high point) reaches a real
//    orbit, and on the satellite level only deploying the payload gets there.
{
  const fly = (L, deploy) => {
    const g = L.goals[0], gm = L.bodies[0].gm, lo = g.rMin + 8, hi = g.rMax - 15;
    const m = new Mission(L); let phase = 0;
    while (m.status === 'flying' && m.t < 900) {
      const s = m.ship, r = Math.hypot(s.x, s.y), radial = Math.atan2(s.y, s.x); let thrust = false;
      const v2 = s.vx * s.vx + s.vy * s.vy, a = 1 / (2 / r - v2 / gm), h = s.x * s.vy - s.y * s.vx;
      const e = Math.sqrt(Math.max(0, 1 - h * h / (gm * a))), pe = a * (1 - e), ap = a > 0 ? a * (1 + e) : Infinity;
      if (m.stageSpec.fuel <= 1e-9 && deploy && m.canDeploy()) m.deploy();
      if (phase === 0) {
        thrust = true;
        if (!m.landed && m.t > 1.25) { s.angle = radial + Math.min(0.6 + (m.t - 1.25) * 0.25, Math.PI / 2); s.omega = 0; }
        if ((!m.landed && (pe >= lo || ap >= hi)) || (m.stageSpec.fuel <= 1e-9 && !m.canDeploy())) phase = 1;
      } else if (phase === 1) { if (pe >= lo) phase = 3; else if (s.x * s.vx + s.y * s.vy <= 0) phase = 2; }
      else if (phase === 2) { s.angle = Math.atan2(s.vy, s.vx); s.omega = 0; thrust = pe < lo && m.stageSpec.fuel > 0; if (!thrust) phase = 3; }
      m.advance(thrust ? 1 / 120 : 0.1, { thrust, throttle: 1, rotate: 0 });
    }
    return m;
  };
  const ro = fly(LEVELS.find(l => l.id === 'reachorbit'), false);
  check('Reach Orbit: a gravity turn makes a real orbit', ro.status === 'won', `${ro.status} dv=${ro.dvUsed().toFixed(2)}`);
  const sat = LEVELS.find(l => l.id === 'satellite');
  const withDeploy = fly(sat, true), boosterOnly = fly(sat, false);
  check('Satellite: deploying reaches orbit', withDeploy.status === 'won', withDeploy.status);
  check('Satellite: the booster alone cannot', boosterOnly.status !== 'won', boosterOnly.status);
}

// 9. Passing through an orbit band on a path that doesn't stay there must not
//    count: a ship coasting on an ellipse that crosses the band never wins.
{
  const L = LEVELS.find(l => l.id === 'turn'); // band 180-230 around Terra
  const m = new Mission(L);
  const s = m.ship, v = Math.hypot(s.vx, s.vy);
  s.vx *= 1.25; s.vy *= 1.25; // ellipse from 90 out past the band
  let inBand = 0;
  while (m.status === 'flying' && m.t < 600) {
    m.advance(0.25, { thrust: false, throttle: 1, rotate: 0 });
    const r = Math.hypot(s.x, s.y); if (r >= 180 && r <= 230) inBand += 0.25;
  }
  check('sweeping through an orbit band does not win', m.status !== 'won' && inBand > 30, `${m.status}, ${inBand.toFixed(0)}s spent inside the band`);
}

// 10. Wrong Way's intended route (climb high, reverse where you're slow, fall
//     back and circularize) wins within the tank. The random search in
//     check-levels.js can't find this three-burn route on its own.
{
  const L = LEVELS.find(l => l.id === 'wrongway');
  const m = new Mission(L), s = m.ship, gm = 20000, apoTarget = 1000;
  let phase = 0;
  while (m.status === 'flying' && m.t < L.tMax) {
    const r = Math.hypot(s.x, s.y), v2 = s.vx * s.vx + s.vy * s.vy, a = 1 / (2 / r - v2 / gm), h = s.x * s.vy - s.y * s.vx;
    const e = Math.sqrt(Math.max(0, 1 - h * h / (gm * a))), apo = a * (1 + e), peri = a * (1 - e);
    let thrust = false;
    if (phase === 0) { s.angle = Math.atan2(s.vy, s.vx); thrust = apo < apoTarget; if (!thrust) phase = 1; }
    else if (phase === 1) { if (r > apoTarget * 0.995) phase = 2; }
    else if (phase === 2) { s.angle = Math.atan2(s.x, -s.y); thrust = true; if (h > 0 && peri > 130) { phase = 3; thrust = false; } }
    else if (phase === 3) { if (r < 135 && h > 0) phase = 4; }
    else if (phase === 4) { s.angle = Math.atan2(s.vy, s.vx) + Math.PI; thrust = apo > 150; if (!thrust) phase = 5; }
    s.omega = 0;
    m.advance(thrust ? 1 / 120 : 0.1, { thrust, throttle: 1, rotate: 0 });
  }
  check('Wrong Way: the climb-high route wins', m.status === 'won', `${m.status} dv=${m.dvUsed().toFixed(2)}`);
}

// 11. World 2 previews.
{
  const orb = (s, gm) => { const r = Math.hypot(s.x, s.y), v2 = s.vx * s.vx + s.vy * s.vy, a = 1 / (2 / r - v2 / gm), h = s.x * s.vy - s.y * s.vx, e = Math.sqrt(Math.max(0, 1 - h * h / (gm * a))); return { r, pe: a * (1 - e), ap: a > 0 ? a * (1 + e) : Infinity }; };

  // Stacks: each stage delivers its advertised Δv with everything above it aboard.
  const stack = new Mission(LEVELS.find(l => l.id === 'threestages'));
  const want = [4.5, 4, 3];
  check('stack: every stage has its own Δv', stack.stageDv0.every((v, k) => Math.abs(v - want[k]) < 1e-6), stack.stageDv0.map(v => v.toFixed(2)).join(' / '));

  // Release Point: drop the pod on a path into the zone, then climb back to orbit.
  const drop = new Mission(LEVELS.find(l => l.id === 'releasepoint'));
  { const m = drop, s = m.ship; let ph = 0;
    while (m.status === 'flying' && m.t < 300) {
      const o = orb(s, 20000); let thrust = false;
      if (ph === 0 && m.t >= 28) ph = 1;
      if (ph === 1) { s.angle = Math.atan2(s.vy, s.vx) + Math.PI; thrust = o.pe > 45; if (!thrust) { m.release(); ph = 2; } }
      else if (ph === 2) { s.angle = Math.atan2(s.vy, s.vx); thrust = o.pe < 70; if (!thrust) ph = 3; }
      s.omega = 0;
      m.advance(thrust ? 1 / 120 : 0.1, { thrust, throttle: 1, rotate: 0 });
    } }
  check('Release Point: pod lands in the zone, ship recovers', drop.status === 'won', `${drop.status} ${drop.message}`);
  const lazy = new Mission(LEVELS.find(l => l.id === 'releasepoint'));
  lazy.release();
  while (lazy.status === 'flying' && lazy.t < 200) lazy.advance(0.25, { thrust: false, throttle: 1, rotate: 0 });
  check('Release Point: a pod dropped from orbit never lands', lazy.status !== 'won', lazy.status);

  // Clear the Station: dropping the booster at once hits the station; burning it first is safe.
  const fly = (careful) => {
    const m = new Mission(LEVELS.find(l => l.id === 'clearstation')), s = m.ship; let ph = careful ? 0 : 1;
    if (!careful) m.deploy();
    while (m.status === 'flying' && m.t < 1200) {
      const o = orb(s, 20000); let thrust = false;
      if (ph === 0) { s.angle = Math.atan2(s.vy, s.vx); thrust = o.ap < 300; if (m.stageSpec.fuel <= 1e-9) { m.deploy(); ph = 1; } else if (!thrust) { m.deploy(); ph = 2; } }
      if (ph === 1) { s.angle = Math.atan2(s.vy, s.vx); thrust = o.ap < 300; if (!thrust) ph = 2; }
      else if (ph === 2) { if (s.x * s.vx + s.y * s.vy <= 0 && o.r > 270) ph = 3; }
      else if (ph === 3) { s.angle = Math.atan2(s.vy, s.vx); thrust = o.pe < 285; if (!thrust) ph = 4; }
      s.omega = 0;
      m.advance(thrust ? 1 / 120 : 0.1, { thrust, throttle: 1, rotate: 0 });
    }
    return m;
  };
  const naive = fly(false), careful = fly(true);
  check('Clear the Station: an early drop hits the station', naive.status === 'crashed' && /station/i.test(naive.message), naive.message);
  check('Clear the Station: burning the booster first is safe', careful.status === 'won', careful.status);
  // A stage that misses on its first pass but whose orbit still crosses the
  // station's would hit it eventually, so the mission fails straight away.
  const cross = new Mission(LEVELS.find(l => l.id === 'clearstation'));
  cross.ship.angle += Math.PI / 4;
  cross.deploy();
  check('Clear the Station: a stage left on a crossing orbit fails', cross.debris[0].fate.kind === 'cross' && cross.status === 'crashed', cross.debris[0].fate.kind + ' ' + cross.message);
}

// 11b. Training (world 0): one new control per mission, each easy to win.
//      Proofs win within par, and win at least 3 times in 4 when flown with
//      a beginner's sloppiness (proof.tol, tools/w4/robust.js).
{
  const AP = require('./autopilot.js');
  const PROOFS = require('./proofs.js');
  const { robust } = require('./w4/robust.js');
  const w0 = LEVELS.filter(l => l.world === 0);
  check('Training comes first and has 7 missions', w0.length === 7 && LEVELS.slice(0, 7).every(l => l.world === 0), w0.map(l => l.id).join(', '));
  check('Point and Burn, Full Stop, Long Coast and Lean Burn are zero-G', ['point', 'stop', 'longcoast', 'leanburn'].every(id => { const L = LEVELS.find(l => l.id === id); return L.zeroG && L.bodies.every(b => b.gm < 1e-3); }));
  const lost = [], tight = [];
  for (const L of w0) {
    const P = PROOFS[L.id];
    const r = P && AP.fly(L, P.script(P.p, AP), P.opts);
    if (!r || !r.won) { lost.push(`${L.id} (${r ? r.status + ': ' + r.message : 'no proof'})`); continue; }
    if (r.dv > L.par) lost.push(`${L.id} (proof Δv ${r.dv.toFixed(2)} over par ${L.par})`);
    const k = robust(L, P, 20);
    if (!k.won || k.fuel < 1.4 || k.win < 0.75) tight.push(`${L.id} (wins ${Math.round(100 * k.win)}%, fuel ×${k.fuel.toFixed(2)})`);
  }
  check('Training: every proof wins within par', lost.length === 0, lost.join('; '));
  check('Training: forgiving when flown by hand', tight.length === 0, tight.join('; '));
  // Lean Burn's lesson: a nudge onto the depot earns ★★★; stopping dead and
  // flying there as in Long Coast still wins, but only ★.
  const lean = LEVELS.find(l => l.id === 'leanburn'), naive = AP.fly(lean, PROOFS.leanburnNaive.script(PROOFS.leanburnNaive.p, AP));
  check('Lean Burn: stopping dead first wins only one star', naive.won && naive.m.stars() === 1, naive.status + ' ' + naive.dv.toFixed(2));
}

// 12. Every World 2 mission has a scripted flight plan that still wins
//     (tools/proofs.js; re-tune with tools/check-scripted.js).
{
  const AP = require('./autopilot.js');
  const PROOFS = require('./proofs.js');
  const w2 = LEVELS.filter(l => l.world === 2);
  const missing = w2.filter(l => !PROOFS[l.id]).map(l => l.id);
  check('every World 2 mission has a proof', missing.length === 0, missing.join(', '));
  const lost = [];
  for (const L of w2) {
    if (!PROOFS[L.id]) continue;
    const r = AP.fly(L, PROOFS[L.id].script(PROOFS[L.id].p, AP), PROOFS[L.id].opts);
    if (!r.won) lost.push(`${L.id} (${r.status}: ${r.message})`);
  }
  check(`World 2: all ${w2.length} proofs win`, lost.length === 0, lost.join('; '));
}

// 13. Recorded runs replay exactly (the leaderboard re-flies submissions).
{
  const Replay = require('../js/replay.js');
  // Fly like the game does: fixed ticks, controls per tick, actions between ticks.
  const flyRecorded = (L, plan) => {
    const m = new Mission(L), rec = new Replay.Recorder(L.id, Replay.levelHash(L));
    for (let n = 0; n < plan.length && m.status === 'flying'; n++) {
      const step = plan[n];
      if (step.action) {
        rec.event(step.action);
        if (step.action === 'deploy') m.deploy(); else if (step.action === 'drop') m.release(); else m.gyro = !m.gyro;
      }
      rec.tick(step.w, step.c);
      m.advance(Replay.WARPS[step.w] * Replay.TICK, step.c);
    }
    return { m, log: JSON.parse(JSON.stringify(rec)) };
  };
  let seed = 3; const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  let mismatches = [];
  for (const id of ['moonshot', 'satellite', 'releasepoint', 'twinprobes', 'granddeploy', 'beltsurvey']) {
    const L = LEVELS.find(l => l.id === id), plan = [];
    let c = { thrust: true, throttle: 1, rotate: 0 }, w = 0;
    for (let n = 0; n < 6000; n++) {
      if (rnd() < 0.02) c = { thrust: rnd() < 0.4, throttle: Math.round(rnd() * 10) / 10 || 0.1, rotate: [-1, 0, 0, 1][Math.floor(rnd() * 4)] };
      if (rnd() < 0.01) w = c.thrust || c.rotate ? 0 : Math.floor(rnd() * 5);
      const action = rnd() < 0.002 ? ['deploy', 'drop', 'gyro'][Math.floor(rnd() * 3)] : null;
      plan.push({ c, w: c.thrust || c.rotate ? 0 : w, action });
    }
    const { m, log } = flyRecorded(L, plan);
    const r = Replay.replay(L, log, Mission);
    const same = r.status === m.status && r.t === m.t && r.ship.x === m.ship.x && r.ship.vy === m.ship.vy && r.dvUsed() === m.dvUsed() && r.goalIndex === m.goalIndex;
    if (!same || !Replay.validLog(log)) mismatches.push(id);
  }
  check('recorded runs replay bit-for-bit', mismatches.length === 0, mismatches.join(', '));
  // A real win (deorbit: turn around, burn) survives the round trip as a win.
  const L = LEVELS.find(l => l.id === 'deorbit');
  let win = null;
  for (let turn = 40; turn <= 140 && !win; turn += 4) for (let burn = 100; burn <= 260 && !win; burn += 20) {
    const plan = [];
    for (let n = 0; n < turn; n++) plan.push({ c: { thrust: false, throttle: 1, rotate: 1 }, w: 0 });
    for (let n = 0; n < turn; n++) plan.push({ c: { thrust: false, throttle: 1, rotate: -1 }, w: 0 });
    for (let n = 0; n < burn; n++) plan.push({ c: { thrust: true, throttle: 1, rotate: 0 }, w: 0 });
    for (let n = 0; n < 4000; n++) plan.push({ c: { thrust: false, throttle: 1, rotate: 0 }, w: 3 });
    const r = flyRecorded(L, plan);
    if (r.m.status === 'won') win = r;
  }
  const again = win && Replay.replay(L, win.log, Mission);
  check('a recorded win replays as the same win', !!win && again.status === 'won' && again.score() === win.m.score() && again.t === win.m.t, win ? `score ${win.m.score()} ticks ${win.log.ticks.length} runs` : 'no win found');
  check('malformed logs are rejected', !Replay.validLog({ v: 1, ticks: [[1, 9, 0, 10, 0]], events: [] }) && !Replay.validLog({ v: 1, ticks: [], events: [[0, 'warp9']] }) && !Replay.validLog(null));
}

// 14. World 3: every mission has a proof that wins, every naive plan in its
//     chapter's "fails" loses, and js/levels.js matches the chapter files.
{
  const AP = require('./autopilot.js');
  const PROOFS = require('./proofs.js');
  const w3 = LEVELS.filter(l => l.world === 3);
  check('World 3 has 30 missions', w3.length === 30, String(w3.length));
  const lost = [], wins = [], stale = [];
  for (const ch of ['ch1', 'ch2', 'ch3', 'ch4', 'ch5']) {
    const C = require('./w3/' + ch);
    for (const L0 of C.levels) {
      const L = LEVELS.find(l => l.id === L0.id);
      if (!L || JSON.stringify(Object.assign({}, L0, { world: 3 })) !== JSON.stringify(L)) stale.push(L0.id);
      for (const f of (C.fails && C.fails[L0.id]) || []) if (AP.fly(L || L0, f.steps(AP), f.opts).won) wins.push(L0.id + ': ' + f.name);
    }
  }
  check('js/levels.js World 3 matches tools/w3 (npm run build:w3)', stale.length === 0, stale.join(', '));
  for (const L of w3) {
    const P = PROOFS[L.id];
    const r = P && AP.fly(L, P.script(P.p, AP), P.opts);
    if (!r || !r.won) lost.push(`${L.id} (${r ? r.status + ': ' + r.message : 'no proof'})`);
    else if (r.dv > L.par) lost.push(`${L.id} (proof Δv ${r.dv.toFixed(2)} over par ${L.par})`);
  }
  check(`World 3: all ${w3.length} proofs win within par`, lost.length === 0, lost.join('; '));
  check('World 3: every naive plan loses (zones, rocks and budgets bite)', wins.length === 0, wins.join('; '));
}

// 14b. World 4, the same checks against tools/w4.
{
  const AP = require('./autopilot.js');
  const PROOFS = require('./proofs.js');
  const w4 = LEVELS.filter(l => l.world === 4);
  check('World 4 has 30 missions', w4.length === 30, String(w4.length));
  const lost = [], wins = [], stale = [], nofail = [];
  for (const ch of ['ch1', 'ch2', 'ch3', 'ch4', 'ch5']) {
    const C = require('./w4/' + ch);
    for (const L0 of C.levels) {
      const L = LEVELS.find(l => l.id === L0.id);
      if (!L || JSON.stringify(Object.assign({}, L0, { world: 4 })) !== JSON.stringify(L)) stale.push(L0.id);
      const fs = (C.fails && C.fails[L0.id]) || [];
      if (!fs.length) nofail.push(L0.id);
      for (const f of fs) if (AP.fly(L || L0, f.steps(AP), f.opts).won) wins.push(L0.id + ': ' + f.name);
    }
  }
  check('js/levels.js World 4 matches tools/w4 (npm run build:w4)', stale.length === 0, stale.join(', '));
  for (const L of w4) {
    const P = PROOFS[L.id];
    const r = P && AP.fly(L, P.script(P.p, AP), P.opts);
    if (!r || !r.won) lost.push(`${L.id} (${r ? r.status + ': ' + r.message : 'no proof'})`);
    else if (r.dv > L.par) lost.push(`${L.id} (proof Δv ${r.dv.toFixed(2)} over par ${L.par})`);
  }
  check(`World 4: all ${w4.length} proofs win within par`, lost.length === 0, lost.join('; '));
  check('World 4: every mission has a naive plan, and every naive plan loses', wins.length === 0 && nofail.length === 0, wins.concat(nofail.map(id => id + ': no naive plan')).join('; '));
  // Difficulty by hand: the proof flown with an average player's errors
  // (proof.tol), then half and a quarter of them. An average player should
  // need several tries, a good one a couple, an expert rarely more than one
  // (tools/w4/robust.js, same 40 seeded samples, so the results match).
  const { robust } = require('./w4/robust.js');
  const off = [];
  for (const L of w4) {
    const P = PROOFS[L.id];
    if (!P) continue;
    const r = robust(L, P, 40);
    const pc = (v) => Math.round(100 * v) + '%';
    if (!r.ok) off.push(`${L.id} (avg ${pc(r.win)}, good ${pc(r.good)}, expert ${pc(r.expert)}${P.tol ? '' : ', no tol'}, dose ${pc(r.dose)}, cargo ${pc(r.cargo)}, fuel ×${r.fuel.toFixed(2)})`);
  }
  check('World 4: every mission sits in the difficulty band (tools/w4/robust.js)', off.length === 0, off.join('; '));
}

// 14c. World 5 (a first draft: no win band yet), the same checks against
// tools/w5, plus the second routes and the packing rules.
{
  const AP = require('./autopilot.js');
  const PROOFS = require('./proofs.js');
  const Replay = require('../js/replay.js');
  const { Mission, packOk } = require('../js/flight.js');
  const w5 = LEVELS.filter(l => l.world === 5);
  check('World 5 has 30 missions', w5.length === 30, String(w5.length));
  const lost = [], wins = [], stale = [], nofail = [], routes = [], heavy = [];
  for (const ch of ['ch1', 'ch2', 'ch3', 'ch4', 'ch5']) {
    const C = require('./w5/' + ch);
    for (const L0 of C.levels) {
      const L = LEVELS.find(l => l.id === L0.id);
      if (!L || JSON.stringify(Object.assign({}, L0, { world: 5 })) !== JSON.stringify(L)) stale.push(L0.id);
      const fs = (C.fails && C.fails[L0.id]) || [], rs = (C.routes && C.routes[L0.id]) || [];
      if (!fs.length) nofail.push(L0.id);
      for (const f of fs) if (AP.fly(L || L0, f.steps(AP), f.opts).won) wins.push(L0.id + ': ' + f.name);
      for (const q of rs) if (!AP.fly(L || L0, q.script(q.p, AP), q.opts).won) routes.push(L0.id + ': ' + q.name);
      if (ch === 'ch5' && !rs.length) routes.push(L0.id + ': only one route');
      const pk = L0.ship.pack;
      if (pk && packOk(L0.ship, pk.items.map(i => i.id)) && pk.items.length > 1) heavy.push(L0.id);
    }
  }
  check('js/levels.js World 5 matches tools/w5 (npm run build:w5)', stale.length === 0, stale.join(', '));
  for (const L of w5) {
    const P = PROOFS[L.id];
    const r = P && AP.fly(L, P.script(P.p, AP), P.opts);
    if (!r || !r.won) lost.push(`${L.id} (${r ? r.status + ': ' + r.message : 'no proof'})`);
    else if (r.dv > L.par) lost.push(`${L.id} (proof Δv ${r.dv.toFixed(2)} over par ${L.par})`);
  }
  check(`World 5: all ${w5.length} proofs win within par`, lost.length === 0, lost.join('; '));
  check('World 5: every mission has a naive plan, and every naive plan loses', wins.length === 0 && nofail.length === 0, wins.concat(nofail).join('; '));
  check('World 5: both routes of every Grand Mission win', routes.length === 0, routes.join('; '));
  check('packing: with several items on offer, they never all fit', heavy.length === 0, heavy.join(', '));
  const L = LEVELS.find(l => l.id === 'packlight'), S = L.ship;
  check('packing: unknown, doubled or too heavy packs are refused', packOk(S, []) && packOk(S, ['kick', 'small']) && !packOk(S, ['kick', 'kick']) && !packOk(S, ['nope']) && !packOk(S, ['long', 'kick']) && !packOk(LEVELS.find(l => l.id === 'firststop').ship, ['kick']));
  const before = JSON.stringify(L), m = new Mission(L, ['kick', 'small']);
  check('packing: a stage goes underneath and a tank on top', m.stages.length === 2 && m.stages[0].name === 'Kick stage' && Math.abs(m.mass() - 0.33 - 1.15) < 1e-9 && JSON.stringify(L) === before, m.mass().toFixed(3));
  // The pack travels in the replay log, so the server flies the same ship.
  const rec = new Replay.Recorder(L.id, Replay.levelHash(L), ['kick', 'small']);
  for (let i = 0; i < 90; i++) { const c = { thrust: true, throttle: 1, rotate: 0 }; rec.tick(0, c); m.advance(Replay.TICK, c); }
  const log = JSON.parse(JSON.stringify(rec.toJSON())), r = Replay.replay(L, log, Mission);
  check('packing: a replay flies the packed ship', Replay.validLog(log) && r.ship.x === m.ship.x && r.mass() === m.mass());
  check('packing: a malformed pack in a log is refused', !Replay.validLog(Object.assign({}, log, { pack: 'kick' })) && !Replay.validLog(Object.assign({}, log, { pack: [1] })));
}

// 15. Side-thruster budgets: proofs that turn honestly stay inside the
//     level's RCS budget, and holding a key really drains a small one.
{
  const AP = require('./autopilot.js');
  const PROOFS = require('./proofs.js');
  const over = LEVELS.filter(l => PROOFS[l.id] && PROOFS[l.id].opts && PROOFS[l.id].opts.turn).filter((L) => {
    const r = AP.fly(L, PROOFS[L.id].script(PROOFS[L.id].p, AP), PROOFS[L.id].opts);
    return !r.won || (L.ship.rcs && r.rcs > L.ship.rcs.fuel * 0.8);
  }).map(l => l.id);
  check('honest-turning proofs win with RCS to spare (≤80% of budget)', over.length === 0, over.join(', '));
  const spin = new Mission(LEVELS.find(l => l.id === 'spinburn'));
  for (let i = 0; i < 120; i++) spin.advance(1 / 120, { thrust: false, throttle: 1, rotate: 1 });
  check('Spin Burn: holding a rotate key for a second empties the side thrusters', spin.rcsFuel < 0.01, spin.rcsFuel.toFixed(2));
  // A tap the other way right after stopping a spin must turn the ship.
  const tap = new Mission(LEVELS.find(l => l.id === 'oneflip'));
  for (let i = 0; i < 10; i++) tap.advance(1 / 120, { thrust: false, throttle: 1, rotate: 1 });
  for (let i = 0; i < 40 && tap.ship.omega !== 0; i++) tap.advance(1 / 120, { thrust: false, throttle: 1, rotate: -1 });
  tap.advance(1 / 120, { thrust: false, throttle: 1, rotate: 0 });
  for (let i = 0; i < 10; i++) tap.advance(1 / 120, { thrust: false, throttle: 1, rotate: -1 });
  check('a tap right after stopping a spin still turns the ship', tap.ship.omega < 0, String(tap.ship.omega));
}

// 17. An orbit only counts if it really goes round: low and high point in
//     the band isn't enough when something sits on the path.
{
  const { ship: mkShip } = require('../js/levels.js');
  const L = {
    id: 'x-orbit', bodies: [{ id: 'terra', name: 'Terra', gm: 20000, radius: 50 }, { id: 'rock', name: 'Rock', kind: 'rock', gm: 0, radius: 8, x: -150, y: 0 }],
    ship: mkShip({ start: { orbit: { body: 'terra', r: 150, angle: 0 } }, dv: 1, accel: 1 }),
    goals: [{ type: 'orbit', body: 'terra', rMin: 100, rMax: 250 }], par: 1, bounds: 3000, tMax: 200,
  };
  const m = new Mission(L);
  while (m.status === 'flying' && m.t < 200) m.advance(0.25, { thrust: false, throttle: 1, rotate: 0 });
  check('an orbit that would hit a rock does not count', m.status === 'crashed' && /hit Rock/.test(m.orbitWarn || ''), m.status + ' ' + m.orbitWarn);
  L.bodies.pop();
  const ok = new Mission(L);
  while (ok.status === 'flying' && ok.t < 200) ok.advance(0.25, { thrust: false, throttle: 1, rotate: 0 });
  check('a clear orbit still counts', ok.status === 'won', ok.status);
}

// 18. A spent stage may not run into your own ship (or cargo) once they've separated.
{
  const { ship: mkShip } = require('../js/levels.js');
  const L = {
    id: 'x-bump', zeroG: true, bodies: [{ id: 'depot', name: 'Depot', gm: 1e-6, radius: 1, x: 5000, y: 0 }],
    ship: mkShip({ start: { free: { x: 0, y: 0 } }, heading: 0, dv: 3, accel: 1, payload: { dv: 2, accel: 1 } }),
    goals: [{ type: 'reach', x: 1e5, y: 0, r: 1 }], par: 1, bounds: 1e5, tMax: 500,
  };
  const m = new Mission(L);
  m.deploy();
  for (let i = 0; i < 40 * 120; i++) m.advance(1 / 120, { thrust: false, throttle: 1, rotate: 0 }); // drift 16 apart
  m.ship.angle = Math.PI; // turn round and fly back into the stage
  for (let i = 0; i < 60 * 120 && m.status === 'flying'; i++) m.advance(1 / 120, { thrust: i < 120, throttle: 1, rotate: 0 });
  check('a spent stage running into your ship ends the mission', /ran into your ship/.test(m.message), m.status + ' ' + m.message);
}

// 19. No pointless stages: every stage a proof drops has done real work
//     first (burned at least 40% of its Δv), never just "deploy at once".
{
  const AP = require('./autopilot.js');
  const PROOFS = require('./proofs.js');
  const idle = [];
  const orig = Mission.prototype.deploy;
  for (const L of LEVELS) {
    if (L.ship.stages.length < 2 || !PROOFS[L.id]) continue;
    Mission.prototype.deploy = function () {
      if (this.canDeploy()) {
        const k = this.stage, used = this.stageDv0[k] - this.stageDv(k);
        if (used < 0.4 * this.stageDv0[k]) idle.push(`${L.id} stage ${k + 1} (${used.toFixed(2)} of ${this.stageDv0[k].toFixed(2)})`);
      }
      return orig.call(this);
    };
    AP.fly(L, PROOFS[L.id].script(PROOFS[L.id].p, AP), PROOFS[L.id].opts);
  }
  Mission.prototype.deploy = orig;
  check('every dropped stage did real work first (≥40% of its Δv)', idle.length === 0, idle.join('; '));
}

// 16. Zones closed to everything: cargo and spent stages may not enter.
{
  const L = JSON.parse(JSON.stringify(LEVELS.find(l => l.id === 'supplyrun')));
  const haven = L.bodies.find(b => b.id === 'haven');
  haven.zone = 'all';
  const AP = require('./autopilot.js');
  const PROOFS = require('./proofs.js');
  const ok = AP.fly(L, PROOFS.supplyrun.script(PROOFS.supplyrun.p, AP), PROOFS.supplyrun.opts);
  check('a pod may enter the zone it is delivered into', ok.won, ok.message);
  L.goals = [{ type: 'reach', x: 1e5, y: 0, r: 1 }]; // nothing to finish: just watch the pod
  const bad = AP.fly(L, PROOFS.supplyrun.script(PROOFS.supplyrun.p, AP), PROOFS.supplyrun.opts);
  check('cargo may not drift into a zone closed to everything', /Pod drifted into/.test(bad.message), bad.message);
}

// 20. Experimental levels: every test level with a proof wins within par,
//     and every naive plan below loses because of the level's mechanic.
{
  const AP = require('./autopilot.js');
  const PROOFS = require('./proofs.js');
  const tests = LEVELS.filter(l => l.test && PROOFS[l.id]);
  const lost = [];
  for (const L of tests) {
    const P = PROOFS[L.id], r = AP.fly(L, P.script(P.p, AP), P.opts);
    if (!r.won) lost.push(`${L.id} (${r.status}: ${r.message})`);
    else if (r.dv > L.par) lost.push(`${L.id} (proof Δv ${r.dv.toFixed(2)} over par ${L.par})`);
  }
  check(`Experimental: all ${tests.length} test-level proofs win within par`, tests.length >= 9 && lost.length === 0, lost.join('; '));
  const lv = (id) => LEVELS.find(l => l.id === id);
  const toward = (x, y) => (m) => Math.atan2(y - m.ship.y, x - m.ship.x);
  const NAIVE = {
    'test-aero': {
      'capture with the engine at the low point': [
        { coast: (m) => AP.orb(m, 'thule').r < 100 || AP.orb(m, 'thule').rising },
        { burn: 'retro', rel: 'thule', until: (m) => { const o = AP.orb(m, 'thule'); return o.bound && o.ap <= 590; } },
        { coast: (m) => !AP.orb(m, 'thule').rising }, { burn: 'pro', rel: 'thule', until: (m) => AP.orb(m, 'thule').pe >= 101 }],
      'dive deep into the air (low point 64)': [{ wait: 8 }, { burn: 1.76, rel: 'thule', until: (m) => AP.orb(m, 'thule').pe <= 64 }],
      'skim too high (low point 79)': [{ wait: 8 }, { burn: 1.76, rel: 'thule', until: (m) => AP.orb(m, 'thule').pe <= 79 }],
    },
    'test-wormhole': {
      'Hohmann to the mouth (high point on it)': [{ wait: 48.3 }, { burn: 'pro', rel: 'terra', until: (m) => AP.orb(m, 'terra').ap >= 262 }],
      'burn the whole tank prograde': [{ burn: 'pro', rel: 'terra' }],
    },
    'test-tether': {
      'burn straight for the gate': [{ burn: toward(-420, 330) }],
      'latch and never let go': [{ coast: (m) => m.tetherInRange() >= 0 }, { fn: (m) => m.toggleTether() }],
    },
    'test-sail': {
      'sail pointing straight away from Sol': [{ control: (m) => { m.ship.angle = AP.orb(m, 'sol').theta; return { thrust: false, dt: 0.5 }; } }],
      'nose left fixed': [],
    },
    'test-horizon': {
      'a modest close pass (Newtonian thinking)': [{ burn: () => Math.PI / 2, max: 0.6 }],
      'dive in close (crosses the horizon)': [{ burn: () => Math.PI / 2, max: 1.1 }],
      'burn straight for the gate': [{ burn: toward(400, -860) }],
    },
    'test-belt': {
      'Hohmann transfer (slow through the belt)': [{ burn: 'pro', until: (m) => AP.orb(m, 'terra').ap >= 355 }, { coast: (m) => !AP.orb(m, 'terra').rising }, { burn: 'pro', until: (m) => AP.orb(m, 'terra').pe >= 345 }],
    },
    'test-shadow': {
      'leave from the sunlit side': [{ wait: 22 }, { burn: 'pro', rel: 'umbra', until: (m) => !AP.orb(m, 'umbra').bound }],
      'linger a few orbits first': [{ wait: 135 }, { burn: 'pro', rel: 'umbra', until: (m) => !AP.orb(m, 'umbra').bound }],
    },
    'test-pulsar': {
      'wait one more lap (the beam arrives)': [{ wait: 66 }, { burn: 'pro', rel: 'haven', until: (m) => !AP.orb(m, 'haven').bound }],
      'wait for the beam to go past': [{ wait: 100 }, { burn: 'pro', rel: 'haven', until: (m) => !AP.orb(m, 'haven').bound }],
    },
    'test-depot': {
      'skip the depot, Hohmann straight up': [{ burn: 'pro', until: (m) => AP.orb(m, 'terra').ap >= 640 }, { coast: (m) => !AP.orb(m, 'terra').rising }, { burn: 'pro', until: (m) => AP.orb(m, 'terra').pe >= 615 }],
    },
    'test-ground': {
      'fall without braking': [{ burn: 'retro', until: (m) => AP.orb(m, 'pebble').pe <= 20 }],
      'skip the landing, go for the orbit': [{ burn: 'pro', until: (m) => AP.orb(m, 'pebble').ap >= 80 }, { coast: (m) => !AP.orb(m, 'pebble').rising }, { burn: 'pro', until: (m) => AP.orb(m, 'pebble').pe >= 72 }],
    },
    'test-air': {
      'dive in steeply': [{ burn: 'retro', until: (m) => AP.orb(m, 'haven').pe <= 30 }],
      'let the air do all of it': [{ burn: 'retro', until: (m) => AP.orb(m, 'haven').pe <= 62 }],
    },
    'test-keep': (() => {
      const P = PROOFS['test-keep'], s = P.script(P.p, AP), drop = { fn: (m) => m.deploy() };
      return {
        'drop the big stage before docking': [...s.slice(0, 3), drop, ...s.slice(3)],
        'drop it at the pump, after filling it': [...s.slice(0, 4), drop, ...s.slice(4)],
        'skip the depot': [s[0], ...s.slice(4)],
      };
    })(),
    'test-softland': {
      'deorbit and fall': [{ burn: 'retro', until: (m) => AP.orb(m, 'dust').pe <= 25 }],
      'stop dead in orbit, then drop': [{ burn: 'retro', until: (m) => AP.orb(m, 'dust').v <= 0.2 }],
    },
    'test-ion': {
      'hold the burn with the nose fixed': [{ control: () => ({ thrust: true, angle: Math.PI / 2 }) }],
    },
    'test-storm': (() => {
      const o = (m) => AP.orb(m, 'halde');
      const down = [{ burn: 'retro', until: (m) => o(m).pe <= 55 }, { coast: (m) => o(m).r < 59 && o(m).rising }, { burn: 'retro', until: (m) => o(m).ap <= 66 }];
      return {
        'stay put': [],
        'wait for the storm, then go down': [{ wait: 76 }, ...down],
        'only lower the low point (orbit keeps crossing the belt)': [down[0]],
        'slow two-step descent through the belt': [{ burn: 'retro', until: (m) => o(m).pe <= 100 }, { coast: (m) => o(m).r < 104 && o(m).rising }, { burn: 'retro', until: (m) => o(m).ap <= 104 }, { wait: 5 }, ...down],
        'climb above the storm': [{ burn: 'pro', until: (m) => o(m).ap >= 260 }, { coast: (m) => !o(m).rising }, { burn: 'pro', until: (m) => o(m).pe >= 250 }],
      };
    })(),
    'test-front': (() => {
      const F = PROOFS['test-front'], go = F.script(F.p, AP);
      return {
        'stay at Cinder Outpost (no magnetosphere)': [],
        'leave a minute later (the front catches you)': [{ wait: 60 }, ...go],
        'a slow cruise (speed 3)': F.script([3, F.p[1], F.p[2]], AP),
      };
    })(),
    'test-shield': (() => {
      const o = (m) => AP.orb(m, 'kiln');
      const up = [{ burn: 'pro', until: (m) => o(m).ap >= 650 }], top = [{ coast: (m) => !o(m).rising }], round = [{ burn: 'pro', until: (m) => o(m).pe >= 640 }];
      return {
        'keep the shield all the way (runs out of fuel)': [...up, ...top, ...round],
        'drop it at once (too much dose)': [{ drop: true }, ...up, ...top, ...round],
        'drop it after the first burn (hot transfer unshielded)': [...up, { drop: true }, ...top, ...round],
      };
    })(),
    'test-slot': (() => {
      const o = (m) => AP.orb(m, 'gauss');
      const P = PROOFS['test-slot'], dock = P.script(P.p, AP)[4];
      const down = (pe, ap) => [{ burn: 'retro', until: (m) => o(m).pe <= pe }, { coast: (m) => o(m).r < pe + 2 && o(m).rising }, { burn: 'retro', until: (m) => o(m).ap <= ap }];
      return {
        'go down at once and catch up in the slot': [...down(100, 104), dock],
        'dip into the inner belt (low point 80)': [{ wait: 24.5 }, ...down(80, 90), dock],
        'phase higher up, past the magnetosphere': [{ burn: 'pro', until: (m) => o(m).ap >= 300 }, { coast: (m) => !o(m).rising }, ...down(100, 104), dock],
        'slow two-step descent through the outer belt': [{ wait: 24.5 }, ...down(150, 154), { wait: 3 }, ...down(100, 104), dock],
      };
    })(),
  };
  const wins = [];
  for (const [id, plans] of Object.entries(NAIVE)) for (const [name, steps] of Object.entries(plans)) if (AP.fly(lv(id), steps).won) wins.push(id + ': ' + name);
  check('Experimental: every naive plan loses', wins.length === 0, wins.join('; '));
  // Plain gravity can't do Whirl at all: the strong-gravity pull is what whips you round.
  const newton = JSON.parse(JSON.stringify(lv('test-horizon'))); delete newton.bodies[0].pw;
  let newtonWin = false;
  for (let b = 0; b <= 1.5 && !newtonWin; b += 0.02) newtonWin = AP.fly(newton, [{ burn: () => Math.PI / 2, max: b }]).won;
  check('Whirl: with Newtonian gravity no sideways burn reaches the gate', !newtonWin);
  // Lagrange goals can sit off the orbit: scale 1.2 behind Umbra is L2-like,
  // and stays in Umbra's shadow.
  {
    const m = new Mission(lv('test-shadow')), g = { type: 'hold', lagrange: { body: 'umbra', lead: 0, scale: 1.2 }, r: 20, hold: 5 };
    const q = m.goalPoint(g, 0), sys = m.sys, U = sys.byId.umbra.index;
    const ru = Math.hypot(sys.px[U] - sys.px[0], sys.py[U] - sys.py[0]), rq = Math.hypot(q.x - sys.px[0], q.y - sys.py[0]);
    const shade = m.radiationAt(q.x, q.y, 0, (i) => [sys.px[i], sys.py[i]]);
    check('lagrange scale: the L2 point lies 1.2× out along the planet\'s line, in its shadow', Math.abs(rq / ru - 1.2) < 1e-9 && shade.rate === 0, `${(rq / ru).toFixed(4)} rate ${shade.rate}`);
  }
  // Cargo with its own dose limit: shielded aboard, exposed once released.
  {
    const L = JSON.parse(JSON.stringify(lv('test-shadow')));
    L.bodies[0].radiation.dose = 1e9;
    L.ship.cargo = [{ id: 'probe', name: 'Probe', mass: 0.2, dose: 3 }];
    const m = new Mission(L);
    for (let k = 0; k < 40 && m.status === 'flying'; k++) m.advance(0.5, { thrust: false, throttle: 1, rotate: 0 });
    const aboard = m.status === 'flying';
    m.release();
    for (let k = 0; k < 400 && m.status === 'flying'; k++) m.advance(0.5, { thrust: false, throttle: 1, rotate: 0 });
    check('cargo dose: shielded aboard, and a released probe that takes over its limit is lost',
      aboard && m.status === 'crashed' && /Probe took too much radiation/.test(m.message) && m.crafts[0].dose > 3, m.message);
  }
  // Radiation sources: inverse-square falloff, shadows, and a pulsar's beams.
  {
    const m = new Mission(lv('test-shadow')), sys = m.sys;
    sys.update(0);
    const pos = (i) => [sys.px[i], sys.py[i]], U = sys.byId.umbra.index;
    const hx = sys.px[0], hy = sys.py[0], ux = sys.px[U] - hx, uy = sys.py[U] - hy, d = Math.hypot(ux, uy);
    // Off to the side of Umbra (not shaded): rate at r and 2r from Helios.
    const a = m.radiationAt(hx, hy + 400, 0, pos).rate, b = m.radiationAt(hx, hy + 800, 0, pos).rate;
    // Straight behind Umbra, as seen from Helios.
    const behind = m.radiationAt(hx + ux * (d + 60) / d, hy + uy * (d + 60) / d, 0, pos);
    const p = new Mission(lv('test-pulsar')), ps = p.sys; ps.update(0);
    const R = ps.bodies[0].radiation, ang = R.beam.phase, ppos = (i) => [ps.px[i], ps.py[i]];
    const vx = ps.px[0], vy = ps.py[0];
    const inBeam = p.radiationAt(vx + 900 * Math.cos(ang + Math.PI), vy + 900 * Math.sin(ang + Math.PI), 0, ppos).rate;
    const outBeam = p.radiationAt(vx + 900 * Math.cos(ang + 0.5), vy + 900 * Math.sin(ang + 0.5), 0, ppos).rate;
    check('radiation: a quarter the dose at twice the distance, none in a shadow, pulsar only in its beams',
      Math.abs(a / b - 4) < 1e-9 && behind.rate === 0 && behind.shade === U && inBeam > 0 && outBeam === 0,
      `ratio ${(a / b).toFixed(3)} shade ${behind.rate} beam ${inBeam.toFixed(3)}/${outBeam}`);
  }
}

// 21. Focused checks, one per experimental mechanic.
{
  const { ship: mkShip } = require('../js/levels.js');
  const coast = (m, T, dt) => { while (m.status === 'flying' && m.t < T) m.advance(dt || 0.25, { thrust: false, throttle: 1, rotate: 0 }); return m; };
  const speed = (o) => Math.hypot(o.vx, o.vy);
  // Atmosphere: drag slows you (and is part of the predicted path); too much heating burns you up.
  {
    const mk = (atmo, vy) => ({ id: 'x-air', bodies: [{ id: 'p', name: 'P', gm: 20000, radius: 50, atmosphere: atmo }],
      ship: mkShip({ start: { free: { x: 65, y: 0, vx: 0, vy } }, heading: 0, dv: 1, accel: 1 }), goals: [{ type: 'reach', x: 1e5, y: 0, r: 1 }], par: 1, bounds: 1e5, tMax: 100 });
    const A = { height: 30, density: 0.02, scale: 10, heatLimit: 1e9 };
    const air = coast(new Mission(mk(A, 20)), 2, 0.05), vac = coast(new Mission(mk(undefined, 20)), 2, 0.05);
    check('atmosphere: drag slows the ship', speed(air.ship) < speed(vac.ship) - 0.5, `${speed(air.ship).toFixed(2)} vs ${speed(vac.ship).toFixed(2)} in vacuum`);
    const pm = new Mission(mk(A, 20)), pred = Phys.predict(pm.sys, pm.ship, 0, 2, { fx: pm.coastFx() });
    check('atmosphere: the predicted path includes drag', Math.abs(pred.end.x - air.ship.x) < 0.05 && Math.abs(pred.end.y - air.ship.y) < 0.05, `${(pred.end.x - air.ship.x).toExponential(1)}`);
    const hot = coast(new Mission(mk(Object.assign({}, A, { heatLimit: 20 }), 20)), 2, 0.05);
    check('atmosphere: heating past the limit burns you up', hot.status === 'crashed' && /burned up/.test(hot.message), hot.message);
    const cool = coast(new Mission(mk(Object.assign({}, A, { heatLimit: 20 }), 2)), 0.5, 0.05);
    check('atmosphere: slow through the air is fine', cool.status === 'flying' && cool.heat > 0, cool.status);
  }
  // Wormhole: entering one mouth puts you outside the other with the same velocity.
  {
    const L = { id: 'x-worm', zeroG: true, bodies: [{ id: 'a', name: 'A', kind: 'wormhole', link: 'b', gm: 0, radius: 10, x: 0, y: 0 }, { id: 'b', name: 'B', kind: 'wormhole', link: 'a', gm: 0, radius: 10, x: 1000, y: 500 }],
      ship: mkShip({ start: { free: { x: -30, y: 2, vx: 3, vy: 0.5 } }, heading: 0, dv: 1, accel: 1 }), goals: [{ type: 'reach', x: 1e5, y: 0, r: 1 }], par: 1, bounds: 1e5, tMax: 100 };
    const m = new Mission(L), pred = Phys.predict(m.sys, m.ship, 0, 20, {});
    coast(m, 20);
    const d = Math.hypot(m.ship.x - 1000, m.ship.y - 500);
    check('wormhole: entering mouth A brings you out of mouth B', m.jumps === 1 && d > 10 && d < 80, `jumps ${m.jumps}, ${d.toFixed(1)} from B`);
    check('wormhole: velocity is kept through the jump', Math.abs(m.ship.vx - 3) < 1e-9 && Math.abs(m.ship.vy - 0.5) < 1e-9);
    check('wormhole: the predicted path follows through', pred.jumps.length === 1 && Math.hypot(pred.end.x - m.ship.x, pred.end.y - m.ship.y) < 2, `${Math.hypot(pred.end.x - m.ship.x, pred.end.y - m.ship.y).toFixed(2)} apart`);
  }
  // Tether: once latched the ship never gets further than the rope, and letting go keeps the swing speed.
  {
    const m = new Mission(LEVELS.find(l => l.id === 'test-tether'));
    while (m.tetherInRange() < 0) m.advance(0.25, { thrust: false, throttle: 1, rotate: 0 });
    const latched = m.toggleTether();
    let worst = 0;
    for (let i = 0; i < 400; i++) { m.advance(0.25, { thrust: i % 40 < 8, throttle: 1, rotate: 0 }); worst = Math.max(worst, Math.hypot(m.ship.x, m.ship.y) - m.tether.L); }
    check('tether: the rope never lets you past its length', latched && worst < 1e-9, `overshoot ${worst.toExponential(1)}`);
    const v = speed(m.ship); m.toggleTether(); coast(m, m.t + 5);
    check('tether: letting go keeps the swing speed', !m.tether && Math.abs(speed(m.ship) - v) < 1e-9, `${v.toFixed(3)} → ${speed(m.ship).toFixed(3)}`);
  }
  // Solar sail: tilted toward prograde it raises the orbit; edge-on or facing the sun it does nothing.
  {
    const L = LEVELS.find(l => l.id === 'test-sail');
    const AP = require('./autopilot.js');
    const AP_orb = (m) => AP.orb(m, 'sol');
    const fly = (off) => { const m = new Mission(L); while (m.t < 100) { m.ship.angle = AP_orb(m).theta + off; m.ship.omega = 0; m.advance(0.25, { thrust: false, throttle: 1, rotate: 0 }); } return AP_orb(m).a; };
    const tilted = fly(0.6), edge = fly(Math.PI / 2), sunward = fly(Math.PI);
    check('solar sail: a tilted sail spirals you outward', tilted > 330, `a ${tilted.toFixed(1)}`);
    check('solar sail: edge-on or facing the sun gives no push', Math.abs(edge - 300) < 0.5 && Math.abs(sunward - 300) < 0.5, `${edge.toFixed(2)} / ${sunward.toFixed(2)}`);
  }
  // Event horizon: crossing it ends the mission, and it's bigger than the body drawn.
  {
    const L = { id: 'x-bh', bodies: [{ id: 'h', name: 'Hole', kind: 'blackhole', gm: 100000, radius: 5, horizon: 40, pw: 40 }],
      ship: mkShip({ start: { free: { x: 300, y: 0, vx: 0, vy: 0 } }, heading: 0, dv: 1, accel: 1 }), goals: [{ type: 'reach', x: 1e5, y: 0, r: 1 }], par: 1, bounds: 1e5, tMax: 100 };
    let rmin = Infinity;
    const m = new Mission(L);
    while (m.status === 'flying' && m.t < 100) { m.advance(0.05, { thrust: false, throttle: 1, rotate: 0 }); rmin = Math.min(rmin, Math.hypot(m.ship.x, m.ship.y)); }
    check('event horizon: crossing it is final', m.status === 'crashed' && /event horizon/.test(m.message) && rmin > 30, `${m.message} at r=${rmin.toFixed(1)}`);
    const sys = new Phys.System(L.bodies), a = [0, 0], n = new Phys.System([Object.assign({}, L.bodies[0], { pw: undefined })]), b = [0, 0];
    sys.accel(120, 0, 0, a); n.accel(120, 0, 0, b);
    check('event horizon: strong gravity pulls harder than Newton close in', a[0] < 2 * b[0] && a[0] < 0, `${a[0].toFixed(2)} vs ${b[0].toFixed(2)}`);
  }
  // Radiation belt: the dose counts only time spent inside it.
  {
    const m = coast(new Mission(LEVELS.find(l => l.id === 'test-belt')), 200);
    check('radiation belt: no dose below the belt', m.dose === 0 && m.status === 'flying');
    const L = JSON.parse(JSON.stringify(LEVELS.find(l => l.id === 'test-belt')));
    L.ship.start.orbit.r = 280;
    const q = coast(new Mission(L), 30);
    check('radiation belt: parked inside it, the dose runs out', q.status === 'crashed' && /Radiation/.test(q.message) && Math.abs(q.t - 17) < 0.5, `${q.message} at ${q.t.toFixed(1)}s`);
  }
  // Magnetospheres: particles are turned away inside the bubble and its
  // tail, light isn't; a storm squeezes the nose in; belts can be listed.
  {
    const L = JSON.parse(JSON.stringify(LEVELS.find(l => l.id === 'test-storm')));
    const m = new Mission(L), sys = m.sys, pos = (i) => [sys.px[i], sys.py[i]];
    sys.update(0);
    const rate = (x, y, t) => m.radiationAt(x, y, t, pos).rate;
    const calm = { nose: rate(-150, 0, 0), tail: rate(600, 0, 0), out: rate(-300, 0, 0) };
    const storm = { nose: rate(-150, 0, 100), side: rate(0, 150, 100) };
    check('magnetosphere: no particles inside, in the tail too; outside you take the wind',
      calm.nose === 0 && calm.tail === 0 && calm.out > 0, JSON.stringify(calm));
    check('magnetosphere: a storm squeezes the nose in past a 150 k orbit, not the flanks',
      storm.nose > 1 && storm.side === 0, JSON.stringify(storm));
    L.bodies[0].radiation.particles = 0.25;
    const half = new Mission(L);
    half.sys.update(0);
    const inside = half.radiationAt(-150, 0, 0, (i) => [half.sys.px[i], half.sys.py[i]]).rate, open = half.radiationAt(-300, 0, 0, (i) => [half.sys.px[i], half.sys.py[i]]).rate;
    // Inside (1350 from the star) only the light share (75%) arrives; outside (1200) all of it.
    check('magnetosphere: only the particle share is stopped (light gets in)', Math.abs(inside / open - 0.75 * (1200 / 1350) ** 2) < 1e-9, inside.toFixed(4) + ' vs ' + open.toFixed(4));
    // A storm with a speed moves out as a shell: at 14 k/s it reaches 1400
    // from Pyre at 100 s and Vale (2400) at about 171 s, and only squeezes
    // Vale's magnetosphere once it's there.
    const F = new Mission(LEVELS.find(l => l.id === 'test-front')), fs = F.sys, pyre = fs.byId.pyre;
    fs.update(0);
    const fpos = (i) => [fs.px[i], fs.py[i]], spF = fpos(pyre.index);
    check('storm front: reaches each distance at distance / speed, and lasts as long as the storm',
      !F.stormOn(pyre, 99, 1400) && F.stormOn(pyre, 101, 1400) && F.stormOn(pyre, 199, 1400) && !F.stormOn(pyre, 201, 1400) && !F.stormOn(pyre, 170, 2400) && F.stormOn(pyre, 172, 2400));
    check('storm front: a magnetosphere is squeezed only once the front reaches its planet',
      F.insideField(800, 0, spF, fpos, pyre, 150) >= 0 && F.insideField(800, 0, spF, fpos, pyre, 200) < 0);
    // A water shield aboard stops 75% of the dose; dropped, it stops nothing.
    const W = new Mission(LEVELS.find(l => l.id === 'test-shield'));
    W.advance(0.5, { thrust: false, throttle: 1, rotate: 0 });
    const shielded = W.radRate;
    W.release(); W.advance(0.5, { thrust: false, throttle: 1, rotate: 0 });
    check('shield: carried, it cuts the dose rate to a quarter; dropped, the full rate is back',
      Math.abs(shielded / W.radRate - 0.25) < 0.01 && W.shieldFactor() === 1, shielded.toFixed(3) + ' vs ' + W.radRate.toFixed(3));
    const S = new Mission(LEVELS.find(l => l.id === 'test-slot'));
    check('belts: a planet can have several, each counted', S.belts.length === 2 && S.doseRateAt(70, 0, 0) === 1 && S.doseRateAt(105, 0, 0) === 0 && S.doseRateAt(150, 0, 0) === 1);
  }
  // Depot: a rendezvous fills the tank, never past its size or the depot's
  // stock; flying past doesn't. The same fuel is worth less to a heavy ship.
  {
    const L = LEVELS.find(l => l.id === 'test-depot');
    const m = new Mission(L), d = m.sys.byId.halley, st = m.stageSpec, size = st.fuel;
    m.sys.update(m.t);
    st.fuel = size * 0.25;
    const dv0 = m.dvRemaining(), offer = m.depotOffer(d);
    Object.assign(m.ship, { x: m.sys.px[d.index] + 3, y: m.sys.py[d.index], vx: m.sys.vx[d.index] + 2, vy: m.sys.vy[d.index] });
    m._checks(0);
    check('depot: passing close but fast does not refuel', m.refuelled.size === 0);
    m.ship.vx -= 1.8; m._checks(0); m._checks(0);
    check('depot: a rendezvous fills the tank to its size and no further', m.refuelled.size === 1 && Math.abs(st.fuel - size) < 1e-12 && m.dvUsed() === 0, `${st.fuel} of ${size}`);
    check('depot: the offer shown is what you get', offer.full && Math.abs(m.dvRemaining() - dv0 - offer.dv) < 1e-9, `+${(m.dvRemaining() - dv0).toFixed(3)}`);
    // One fill a visit; back again after leaving.
    st.fuel = size * 0.5; m._checks(0);
    const same = st.fuel;
    m.ship.x += 100; m._checks(0); m.ship.x -= 100; m._checks(0);
    check('depot: one fill per visit, and another after leaving', same === size * 0.5 && Math.abs(st.fuel - size) < 1e-12);
    // A depot with little left gives only that; fuel is worth less to a heavy ship.
    const give = (cargo) => {
      const L2 = JSON.parse(JSON.stringify(L)); L2.bodies[1].depot.fuel = 0.1; L2.ship.cargo = cargo;
      const q = new Mission(L2), s2 = q.stageSpec; s2.fuel = size * 0.25; q.sys.update(0);
      const o = q.depotOffer(q.sys.byId.halley);
      Object.assign(q.ship, { x: q.sys.px[d.index] + 3, y: q.sys.py[d.index], vx: q.sys.vx[d.index], vy: q.sys.vy[d.index] });
      q._checks(0);
      return { got: s2.fuel - size * 0.25, dv: o.dv, after: q.depotOffer(q.sys.byId.halley).fuel };
    };
    const light = give([]), heavy = give([{ id: 'c', name: 'Load', mass: 1 }]);
    check('depot: never hands out more than it holds', Math.abs(light.got - 0.1) < 1e-12 && light.after < 1e-12);
    check('depot: the same fuel gives a heavy ship less Δv', Math.abs(heavy.got - 0.1) < 1e-12 && heavy.dv < 0.7 * light.dv, `${heavy.dv.toFixed(2)} vs ${light.dv.toFixed(2)}`);
  }
  // Bases: land, fill up, lift off again.
  {
    const AP = require('./autopilot.js'), PROOFS = require('./proofs.js'), lv = (id) => LEVELS.find(l => l.id === id);
    const L = lv('test-ground'), idle = { thrust: false, throttle: 1, rotate: 0 }, burn = { thrust: true, throttle: 1, rotate: 0 };
    const over = (LL, v, h) => { const m = new Mission(LL); m.sys.update(0); Object.assign(m.ship, { x: 30 + h, y: 0, vx: -v, vy: 0.01 * (30 + h), angle: 0 }); m.stageSpec.fuel *= 0.3; return m; };
    const hard = coast(over(L, 3, 0.3), 5, 0.01);
    check('base: hitting the ground too fast is a crash', hard.status === 'crashed' && /too hard/.test(hard.message), hard.message);
    const m = over(L, 0.5, 0.3), size = m.stageSpec.tank;
    for (let i = 0; i < 600 && !m.landed; i++) m.advance(1 / 60, idle);
    check('base: a gentle touchdown lands, fills the tank and finishes the goal', !!m.landed && m.status === 'flying' && m.goalIndex === 1 && Math.abs(m.stageSpec.fuel - size) < 1e-12, m.status);
    m.landHold = true; m.advance(0.5, burn);
    const held = !!m.landed && m.stageSpec.fuel === size;
    m.advance(0.1, idle); m.advance(0.5, burn);
    check('base: the engine must be let go before it can lift you off', held && !m.landed && m.stageSpec.fuel < size);
    for (let i = 0; i < 3000 && !m.landed && m.status === 'flying'; i++) m.advance(1 / 60, idle);
    check('base: a short hop comes back down onto the ground, not into it', !!m.landed && m.status === 'flying' || /too hard/.test(m.message), m.status + ' ' + m.message);
    const dry = JSON.parse(JSON.stringify(L)); dry.bodies[0].base.fuel = 0;
    const P = PROOFS['test-ground'], r = AP.fly(dry, P.script(P.p, AP), P.opts);
    check('base: without its fuel, Touch and Go can\'t be flown', !r.won, r.message);
    const air = JSON.parse(JSON.stringify(lv('test-air'))); air.bodies[0].base.fuel = 0;
    const PA = PROOFS['test-air'], ra = AP.fly(air, PA.script(PA.p, AP), PA.opts);
    check('base: without its fuel, Thick Air can\'t be flown', !ra.won, ra.message);
    const hop = over(L, 0.5, 0.3); hop.level = Object.assign({}, L, { goals: [L.goals[0]] });
    for (let i = 0; i < 600 && hop.status === 'flying'; i++) hop.advance(1 / 60, idle);
    check('base: a landing as the last goal wins', hop.status === 'won');
  }
  // Soft landing: too fast fails, gently wins.
  {
    const L = LEVELS.find(l => l.id === 'test-softland');
    const drop = (v) => { const m = new Mission(L); m.sys.update(0); Object.assign(m.ship, { x: 30.5, y: 0, vx: -v, vy: 0.02 * 30.5 }); m._checks(0); return coast(m, 5, 0.01); };
    const hard = drop(3), soft = drop(0.5);
    check('soft landing: hitting too hard fails', hard.status === 'crashed' && /too hard/.test(hard.message), hard.message);
    check('soft landing: a gentle touchdown wins', soft.status === 'won', soft.status + ' ' + soft.message);
  }
}

// 22. Experimental runs replay bit-for-bit: tether latch/release events and
//     time warp during an ion burn are recorded and re-flown exactly.
{
  const Replay = require('../js/replay.js');
  const flyRec = (L, plan) => {
    const m = new Mission(L), rec = new Replay.Recorder(L.id, Replay.levelHash(L));
    for (const step of plan) {
      if (step.action) { rec.event(step.action); m.toggleTether(); }
      rec.tick(step.w, step.c); m.advance(Replay.WARPS[step.w] * Replay.TICK, step.c);
    }
    return { m, log: JSON.parse(JSON.stringify(rec)) };
  };
  const bad = [];
  const T = LEVELS.find(l => l.id === 'test-tether'), tp = [];
  for (let n = 0; n < 9000; n++) tp.push({ c: { thrust: false, throttle: 1, rotate: 0 }, w: 3, action: n === 4600 || n === 5600 ? 'tether' : null });
  const I = LEVELS.find(l => l.id === 'test-ion'), ip = [];
  for (let n = 0; n < 3000; n++) ip.push({ c: { thrust: n % 700 < 500, throttle: 1, rotate: n % 700 === 600 ? 1 : 0 }, w: n % 700 < 500 ? 3 : 0 });
  for (const [L, plan] of [[T, tp], [I, ip], [LEVELS.find(l => l.id === 'test-aero'), tp.map(s => Object.assign({}, s, { action: null }))]]) {
    const { m, log } = flyRec(L, plan), r = Replay.replay(L, log, Mission);
    if (!(Replay.validLog(log) && r.t === m.t && r.ship.x === m.ship.x && r.ship.vy === m.ship.vy && r.status === m.status)) bad.push(L.id);
  }
  check('experimental runs (tether events, ion warp) replay bit-for-bit', bad.length === 0, bad.join(', '));
}

process.exit(failed ? 1 : 0);
