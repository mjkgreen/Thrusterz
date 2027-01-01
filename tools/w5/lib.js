// Flight helpers shared by World 5's proofs. Each returns one or more script
// steps for tools/autopilot.js. They steer by what a player sees (the path,
// closest approach, relative speed), so a proof still wins when an earlier
// step was a little off.
'use strict';
const AP = require('../autopilot.js');
const TAU = 2 * Math.PI;

// Ship relative to a body.
function rel(m, id, o) {
  const s = o || m.ship, sys = m.sys; sys.update(m.t);
  const i = sys.byId[id].index, x = s.x - sys.px[i], y = s.y - sys.py[i], vx = s.vx - sys.vx[i], vy = s.vy - sys.vy[i];
  return { x, y, vx, vy, r: Math.hypot(x, y), v: Math.hypot(vx, vy), b: sys.bodies[i], i };
}
const orb = AP.orb;
const up = (id, r, o) => Object.assign({ burn: 'pro', rel: id, until: (m) => orb(m, id).ap >= r }, o);
const down = (id, r, o) => Object.assign({ burn: 'retro', rel: id, until: (m) => orb(m, id).pe <= r }, o);
const lift = (id, r, o) => Object.assign({ burn: 'pro', rel: id, until: (m) => orb(m, id).pe >= r }, o);
const trim = (id, r, o) => Object.assign({ burn: 'retro', rel: id, until: (m) => { const q = orb(m, id); return q.bound && q.ap <= r; } }, o);
const top = (id) => ({ coast: (m) => !orb(m, id).rising });
const bottom = (id) => ({ coast: (m) => orb(m, id).rising });
// Go up (or down) to a round orbit at r.
const climbTo = (id, r, o) => [up(id, r, o), { coast: (m) => orb(m, id).rising }, top(id), lift(id, r * 0.985, o)];

// Wait until the target is where a half-orbit transfer will meet it (off:
// extra lead in radians). Works for a target above or below, either way round.
const window_ = (about, target, off) => {
  let prev = null;
  return { coast: (m) => {
    const s = rel(m, about), sys = m.sys, b = sys.byId[target], p = sys.byId[about];
    const r2 = b.orbit.a, dir = s.x * s.vy - s.y * s.vx > 0 ? 1 : -1, th = Math.PI * Math.sqrt(((s.r + r2) / 2) ** 3 / p.gm);
    const q = { x: sys.px[b.index] - sys.px[p.index], y: sys.py[b.index] - sys.py[p.index] };
    const ahead = dir * (Math.atan2(q.y, q.x) - Math.atan2(s.y, s.x));
    const d = AP.wrap(ahead - (Math.PI - b.orbit.n * (b.orbit.dir < 0 ? -1 : 1) * dir * th) - (off || 0));
    const hit = prev != null && Math.abs(d) < 0.6 && Math.abs(prev) < 0.6 && Math.sign(d) !== Math.sign(prev);
    prev = d;
    return hit || Math.abs(d) < 0.004;
  } };
};

// Close in on a station and match its speed, aiming for a spot gap away on your side, until it
// refuels you, finishes the goal, or (for a plain meeting) within reach.
const match = (id, o) => {
  o = o || {};
  let g0 = null, f0 = null;
  return { max: o.max || 400, control: (m) => {
    if (g0 == null) { g0 = m.goalIndex; f0 = m.events.filter(e => e.type === 'refuel').length; }
    if (m.goalIndex > g0 || (o.fuel && m.events.filter(e => e.type === 'refuel').length > f0)) return { done: true };
    const q = rel(m, id), gap = (o.gap == null ? 5 : o.gap) / q.r;
    const dx = gap * q.x - q.x, dy = gap * q.y - q.y, d = Math.hypot(dx, dy);
    const k = Math.min(o.vmax || 0.3, 0.06 * d) / Math.max(d, 1e-9);
    const ex = dx * k - q.vx, ey = dy * k - q.vy;
    return Math.hypot(ex, ey) < 0.05 ? { thrust: false, dt: 0.05 } : { thrust: true, angle: Math.atan2(ey, ex) };
  } };
};
// Coast until it's time to start matching speed with a target.
const near = (id, pad) => { let best = Infinity; return { coast: (m) => {
  const q = rel(m, id), closing = q.x * q.vx + q.y * q.vy < 0;
  best = Math.min(best, q.r);
  return q.r < (pad || 8) + q.v * q.v / (2 * m.thrustAccel()) || (!closing && best < 60 && q.r > best + 1);
} }; };
// Signed miss distance to a body on the predicted path over the next T s: how
// far to one side it passes (0: straight at it). What the closest approach
// marker shows, plus a side.
function missOf(m, id, T, dvx, dvy, vac) {
  const sys = m.sys, s = m.ship, i = sys.byId[id].index, a = [0, 0], b = [0, 0];
  const p = globalThis.Phys.predict(sys, { x: s.x, y: s.y, vx: s.vx + (dvx || 0), vy: s.vy + (dvy || 0) }, m.t, T, Object.assign({ maxSteps: 4000, heat: false }, vac ? { fx: null } : {}));
  let best = Infinity, at = 1;
  for (let k = 1; k < p.ts.length; k++) { sys.posAt(i, p.ts[k], a); const d = (p.xs[k] - a[0]) ** 2 + (p.ys[k] - a[1]) ** 2; if (d < best) { best = d; at = k; } }
  sys.posAt(i, p.ts[at], a); sys.posAt(i, p.ts[at - 1], b);
  const dt = Math.max(1e-6, p.ts[at] - p.ts[at - 1]), x = p.xs[at] - a[0], y = p.ys[at] - a[1];
  const vx = (x - (p.xs[at - 1] - b[0])) / dt, vy = (y - (p.ys[at - 1] - b[1])) / dt;
  sys.update(m.t);
  return { s: (x * vy - y * vx) / (Math.hypot(vx, vy) || 1), d: Math.sqrt(best), t: p.ts[at], hit: p.hit };
}
// A small correction burn until the path passes `want` to the side of a body
// (positive: round it counter-clockwise), the cheapest way there. vac: aim
// as if there were no air.
const correct = (id, want, T, o) => {
  let n = 0, left = 0, dir = 0, last = null;
  const cap = (o || {}).cap || 3, tol = (o || {}).tol || 1;
  return { max: 120, control: (m) => {
    if (left > 0) { left -= m.dvUsed() - last; last = m.dvUsed(); if (left > 0) return { thrust: true, angle: dir, dt: Math.min(1 / 60, Math.max(1e-3, left / m.thrustAccel())) }; }
    if (n++ >= 5) return { done: true };
    const e = 0.02, miss = (a, b) => missOf(m, id, T, a, b, (o || {}).vac), q = miss(0, 0);
    if (Math.abs(q.s - want) < tol && q.d < Math.abs(want) + 60) return { done: true };
    const gx = (miss(e, 0).s - miss(-e, 0).s) / (2 * e), gy = (miss(0, e).s - miss(0, -e).s) / (2 * e), g2 = gx * gx + gy * gy;
    if (!(g2 > 1e-9)) return { done: true };
    const k = (want - q.s) / g2, dv = Math.hypot(k * gx, k * gy);
    dir = Math.atan2(k * gy, k * gx); left = Math.min(cap, dv); last = m.dvUsed();
    if (left < 0.004) { left = 0; return { done: true }; }
    return { thrust: true, angle: dir, dt: Math.min(1 / 60, left / m.thrustAccel()) };
  } };
};
// Time a half-orbit transfer about `about` between the ship and a body takes.
const fixFor = (about, id, want, share, o) => { let c = null; return { max: 120, control: (m) => {
  if (!c) { const q = orb(m, about), t = m.sys.byId[id].orbit.a; c = correct(id, want || 0, (share || 1.3) * Math.PI * Math.sqrt(((Math.min(q.pe, q.r) + Math.max(t, Math.min(q.ap, 2 * t))) / 2) ** 3 / m.sys.byId[about].gm), o); }
  return c.control(m);
} }; };
// The whole trip to a station: window, transfer burn, close in, match.
const meet = (about, target, o) => {
  o = o || {};
  const out = [];
  if (!o.now) out.push(window_(about, target, o.off));
  out.push({ burn: (m) => { const q = orb(m, about), t = m.sys.byId[target].orbit.a; return q.pro + (q.r < t ? 0 : Math.PI); }, stage: o.stage,
    until: (m) => { const q = orb(m, about), t = m.sys.byId[target].orbit.a; return q.r < t ? q.ap >= t + (o.over || 0) : q.pe <= t + (o.over || 0); } });
  out.push({ wait: 5 });
  if (o.fix) out.push(fixFor(about, target, 4));
  out.push(near(target, o.pad), match(target, o));
  return out;
};

// Steer at a body: cancel the sideways part of the closing speed, so the path
// runs into it, while further than `far` radii out.
const home = (id, o) => { o = o || {}; return { max: o.max || 2000, control: (m) => {
  const q = rel(m, id);
  if (q.r < (o.far || 4) * q.b.radius) return { done: true };
  const ux = -q.x / q.r, uy = -q.y / q.r, c = q.vx * ux + q.vy * uy, sx = q.vx - c * ux, sy = q.vy - c * uy;
  const want = o.close || 0, ex = -sx + (c < want ? (want - c) * ux : 0), ey = -sy + (c < want ? (want - c) * uy : 0);
  return Math.hypot(ex, ey) > (o.eps || 0.15) ? { thrust: true, angle: Math.atan2(ey, ex) } : { thrust: false, dt: 0.1 };
} }; };

// Touch down gently on a base: burn against the motion over the ground when
// it is faster than you could still stop in the height left.
const touchdown = (id, v0, k, under) => ({ control: (m) => {
  if (m.landed) return { done: true };
  const q = rel(m, id), b = q.b;
  if (under && q.r > b.radius + under) return { thrust: false, dt: 0.05 };
  const ux = q.vx + b.spin * q.y, uy = q.vy - b.spin * q.x;
  const net = Math.max(0.05, m.thrustAccel() - b.gm / (q.r * q.r));
  const thrust = Math.hypot(ux, uy) > Math.sqrt(v0 * v0 + 2 * k * net * Math.max(0, q.r - b.radius));
  return thrust ? { thrust: true, angle: Math.atan2(-uy, -ux) } : { thrust: false, dt: 1 / 120 };
} });
// Land from orbit round a body with no air.
const landOn = (id, pe) => [down(id, pe), touchdown(id, 1, 0.7), { wait: 1 }];
// Lift off and round out an orbit between lo and hi.
const launch = (id, lo, hi, o) => ({ launch: Object.assign({ body: id, lo, hi, turn: 0.25, kick: 1.5 }, o) });
// Climb out through air: tilt over early, ease off when hot.
const climbAir = (id, ap) => ({ control: (m) => {
  const o = orb(m, id), b = m.sys.byId[id];
  if (!m.landed && o.bound && o.ap >= ap) return { done: true };
  if (m.heat > 0.75 * b.atmosphere.heatLimit) return { thrust: false, dt: 1 / 60 };
  return { thrust: true, angle: o.theta + Math.max(0, Math.min(1.3, 0.15 * (o.r - b.radius - 1))) };
} });
const roundOut = (id, pe) => [top(id), { burn: (m) => orb(m, id).theta + Math.PI / 2 * orb(m, id).dir, until: (m) => orb(m, id).pe >= pe }];
// Off an airless ground, flat and quick: just enough upward push to keep
// rising, the rest sideways, until the far side of the path reaches r; then
// round off there.
const ascend = (id, r) => ({ control: (m) => {
  if (m.canDeploy() && m.stageSpec.fuel < 1e-6) m.deploy();
  const q = rel(m, id), R = q.b.radius, ux = q.x / q.r, uy = q.y / q.r, vr = q.vx * ux + q.vy * uy, vt = q.vy * ux - q.vx * uy;
  if (!m.landed && q.r > 1.05 * R && orb(m, id).ap >= r) return { done: true };
  const up = (q.b.gm / (q.r * q.r) - vt * vt / q.r + 1.5 * ((q.r < 1.15 * R ? 1.2 : 0.3) - vr)) / m.thrustAccel();
  const s = m.landed || q.r < 1.01 * R ? 1 : Math.max(0, Math.min(1, up)), c = Math.sqrt(1 - s * s);
  return { thrust: true, angle: Math.atan2(s * uy + c * ux, s * ux - c * uy) };
} });
const launchTo = (id, r) => [ascend(id, r), { wait: 2 }, top(id), lift(id, 0.97 * r)];
// Leave a moon straight up until it lets go, then drift clear of it.
const leave = (id, clear, extra) => [
  { burn: (m) => orb(m, id).theta, until: (m) => { const o = orb(m, id); return !o.bound && !m.landed && o.v * o.v / 2 - m.sys.byId[id].gm / o.r > (extra || 0.1); } },
  { coast: (m) => rel(m, id).r > clear },
];
// From orbit about `about` to a landing on one of its moons: window, transfer,
// fall towards it, straighten the fall, brake. leg: skip the window (now), aim
// past its orbit (over).
const toMoon = (about, moon, o) => {
  o = o || {};
  const far = o.far || 5, out = [];
  if (!o.now) out.push(window_(about, moon, o.off));
  out.push({ burn: (m) => { const q = orb(m, about), t = m.sys.byId[moon].orbit.a; return q.pro + (q.r < t ? 0 : Math.PI); }, stage: o.stage,
    until: (m) => { const q = orb(m, about), t = m.sys.byId[moon].orbit.a; return q.r < t ? q.ap >= t + (o.over || 0) : q.pe <= t + (o.over || 0); } });
  return out.concat(arrive(about, moon, o));
};
// On the way to a moon: correct the path, fall in, straighten up, land.
const arrive = (about, moon, o) => {
  o = o || {};
  let best = Infinity;
  const out = [];
  out.push({ wait: 3 }, o.T ? correct(moon, 0, o.T) : fixFor(about, moon, 0), { coast: (m) => { const q = rel(m, moon); best = Math.min(best, q.r); return q.r < (o.start || 7) * q.b.radius || (best < 12 * q.b.radius && q.r > best + 1); } });
  out.push(home(moon, { far: o.stop || 2.2, close: o.close || 0.5 }), touchdown(moon, 1, 0.7), { wait: 1 });
  return out;
};
// Off a moon and on round its parent: straight up first, then forward along
// the moon's own way until the far side of the new path reaches r.
const boost = (about, moon, r, o) => ({ stage: (o || {}).stage, control: (m) => {
  const q = rel(m, moon), a = orb(m, about), w = m.sys, i = q.i, j = w.byId[about].index;
  const ux = q.x / q.r, uy = q.y / q.r, mv = Math.hypot(w.vx[i] - w.vx[j], w.vy[i] - w.vy[j]), s = (o || {}).back ? -1 : 1;
  const px = s * (w.vx[i] - w.vx[j]) / mv, py = s * (w.vy[i] - w.vy[j]) / mv;
  if (!m.landed && q.r > 3 * q.b.radius && (s > 0 ? a.ap >= r : a.pe <= r)) return { done: true };
  const k = q.r < 1.3 * q.b.radius ? 50 : Math.max(0, 1.2 - (px * ux + py * uy));
  if (!m.landed && q.r <= 3 * q.b.radius && q.v * q.v / 2 - q.b.gm / q.r > ((o || {}).vinf || 0.5) ** 2 / 2 && q.r > 1.3 * q.b.radius && (s > 0 ? a.ap >= r : a.pe <= r)) return { thrust: false, dt: 0.1 };
  return { thrust: true, angle: Math.atan2(py + k * uy, px + k * ux) };
} });
// Orbit about `about` of a predicted end state.
function endOrb(m, about, p) { const t = m.t; const o = orb({ sys: m.sys, t: p.tEnd, ship: p.end }, about); m.sys.update(t); return o; }
// From orbit round a moon: find the point of this lap where the smallest
// forward burn sends you out to r round the parent (or in to r, when r is
// below the moon), wait for it, and burn. ok: another test of the orbit you
// come out on.
const leaveMoon = (about, moon, r, o) => { let plan = null; return { max: 4000, control: (m) => {
  const sys = m.sys, a = sys.byId[moon].orbit.a, out = r > a;
  if (!plan) {
    const q = orb(m, moon), s = m.ship, lap = globalThis.Phys.predict(sys, { x: s.x, y: s.y, vx: s.vx, vy: s.vy }, m.t, q.period, { dtMax: q.period / 48 });
    const i = sys.byId[moon].index, T = (o || {}).T || 0.12 * 2 * Math.PI * Math.sqrt(a ** 3 / sys.byId[about].gm);
    let best = null;
    for (let k = 4; k < lap.ts.length - 1; k += Math.max(1, Math.round(lap.ts.length / ((o || {}).n || 40)))) {
      const t = lap.ts[k], h = lap.ts[k + 1] - t, vx = (lap.xs[k + 1] - lap.xs[k - 1]) / (lap.ts[k + 1] - lap.ts[k - 1]), vy = (lap.ys[k + 1] - lap.ys[k - 1]) / (lap.ts[k + 1] - lap.ts[k - 1]);
      sys.update(t); const ux = vx - sys.vx[i], uy = vy - sys.vy[i], u = Math.hypot(ux, uy);
      for (let dv = Math.max(0.3, Math.floor(8 * (Math.sqrt(2 * sys.byId[moon].gm / Math.hypot(lap.xs[k] - sys.px[i], lap.ys[k] - sys.py[i])) - u)) / 10); dv < (best ? best.dv : 8); dv += 0.1) {
        const p = globalThis.Phys.predict(sys, { x: lap.xs[k], y: lap.ys[k], vx: vx + dv * ux / u, vy: vy + dv * uy / u }, t, T, {});
        if (p.hit >= 0) continue;
        const e = endOrb({ sys, t }, about, p), g = orb({ sys, t: p.tEnd, ship: p.end }, moon);
        if (!g.bound && e.dir > 0 && ((o || {}).ok ? o.ok(e) : out ? e.ap >= r : e.pe <= r)) { best = { dv, t }; break; }
      }
    }
    sys.update(m.t);
    plan = best || { dv: 0, t: m.t };
  }
  const half = plan.dv / m.thrustAccel() / 2;
  if (plan.from == null && m.t < plan.t - half) return { thrust: false, dt: Math.min(0.25, Math.max(0.01, plan.t - half - m.t)) };
  if (plan.from == null) plan.from = m.dvUsed();
  const left = plan.dv - (m.dvUsed() - plan.from);
  return left > 1e-3 ? { thrust: true, angle: orb(m, moon).pro, dt: Math.min(1 / 60, left / m.thrustAccel()) } : { done: true };
} }; };
// Off a moon's ground and away: low orbit, then leave from the right point.
const offMoon = (about, moon, r, R, o) => [...launchTo(moon, R), { wait: 1 }, leaveMoon(about, moon, r, o), { coast: (m) => rel(m, moon).r > 4 * R }];
const drop = { drop: true }, deploy = { deploy: true };
// Start a stage part full: its tank keeps the size the ship was built with.
const partFull = (ship, share, k) => { const st = ship.stages[k || 0]; st.tank = st.fuel; st.fuel *= share; return ship; };
// Where a target on a round orbit must start to be met by a transfer that
// leaves angle th0 (round `gm`, from r1 to r2) at time t0.
const phaseFor = (gm, r1, r2, th0, t0, dir) => th0 + Math.PI - (dir || 1) * Math.sqrt(gm / r2 ** 3) * (t0 + Math.PI * Math.sqrt(((r1 + r2) / 2) ** 3 / gm));

module.exports = { AP, TAU, rel, orb, up, down, lift, trim, top, bottom, climbTo, window_, match, near, meet, home, touchdown, landOn, launch, launchTo, ascend, correct, fixFor, missOf, toMoon, arrive, leaveMoon, offMoon, boost, climbAir, roundOut, leave, drop, deploy, partFull, phaseFor };
