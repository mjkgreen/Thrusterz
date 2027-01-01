// Scripted flight plans that prove each World 2 mission can be won.
// World 3's proofs live with their levels in tools/w3/ch*.js and are added at the end.
// p: stored parameters (a known win), scale: search step per parameter.
// script(p, AP) returns the step list for tools/autopilot.js.
'use strict';

const until = {
  apAbove: (id, v) => (m, c, AP) => AP.orb(m, id).ap >= v,
};


module.exports = {
  satellite: {
    p: [59.842, 144.242], scale: [3, 5],
    script: (p) => [{ launch: { body: 'gaia', lo: p[0], hi: p[1] } }],
  },

  burndry: {
    // Climbing to the top of an ellipse whose low point is inside Terra:
    // burn prograde at the top, booster first, before the fall begins.
    p: [-0.584, 199.846, 0.032], scale: [2, 4, 0.1],
    script: (p, AP) => [
      { coast: (m) => AP.orb(m, 'terra').r >= AP.orb(m, 'terra').ap - Math.max(0, -p[0]) || !AP.orb(m, 'terra').rising },
      { wait: Math.max(0, p[0]) },
      { burn: p[2], rel: 'terra', stage: true, until: (m) => AP.orb(m, 'terra').pe >= p[1] },
    ],
  },

  againstspin: {
    p: [81.846, 126.459, 0.162, -0.193], scale: [4, 8, 0.05, 1],
    script: (p) => [{ launch: { body: 'kiri', lo: p[0], hi: p[1], turn: p[2], kick: p[3], dir: -1 } }],
  },

  stationary: {
    p: [129.772, 142.988, 0.656], scale: [2, 2, 0.05],
    script: (p) => [{ launch: { body: 'mira', lo: p[0], hi: p[1], turn: p[2] } }],
  },

  moonprobe: {
    p: [4.37, 420.3, 88.6], scale: [3, 8, 10],
    script: (p, AP) => [
      { wait: p[0] },
      { burn: 'pro', rel: 'terra', until: (m) => AP.orb(m, 'terra').ap >= p[1] },
      { coast: (m) => { const o = AP.orb(m, 'luna'); return o.r < 150 && o.rising; } },
      { burn: 'retro', rel: 'luna', stage: true, until: (m) => { const o = AP.orb(m, 'luna'); return o.bound && o.ap <= p[2]; } },
    ],
  },

  homecoming: {
    p: [-9.791, 68.128], scale: [10, 10],
    script: (p, AP) => [
      { wait: p[0] },
      { burn: 'pro', rel: 'luna', stage: true, until: (m) => AP.orb(m, 'terra').pe <= p[1] },
    ],
  },
  releasepoint: {
    p: [20.159, 49.683, 65.111], scale: [6, 4, 4],
    script: (p, AP) => [
      { wait: p[0] },
      { burn: 'retro', until: (m) => AP.orb(m, 'terra').pe <= p[1] },
      { drop: true },
      { burn: 'pro', until: (m) => AP.orb(m, 'terra').pe >= p[2] },
    ],
  },

  impactor: {
    // Already falling straight at Luna: drop the impactor, sidestep, then
    // brake into orbit at the low point.
    p: [14.126, -1.655, 6.606, 91.267], scale: [5, 0.6, 10, 10],
    script: (p, AP) => [
      { wait: Math.max(0, p[0]) },
      { drop: true },
      { burn: p[1], rel: 'luna', until: (m) => AP.orb(m, 'luna').pe >= p[2] },
      { coast: (m) => AP.orb(m, 'luna').rising },
      { burn: 'retro', rel: 'luna', until: (m) => { const o = AP.orb(m, 'luna'); return o.bound && o.ap <= p[3]; } },
    ],
  },

  relaydrop: {
    p: [284.455, 279.615, 175.021, 175.8], scale: [10, 8, 10, 8],
    script: (p, AP) => [
      { burn: 'pro', until: (m) => AP.orb(m, 'terra').ap >= p[0] },
      { coast: (m) => !AP.orb(m, 'terra').rising },
      { burn: 'pro', until: (m) => AP.orb(m, 'terra').pe >= p[1] },
      { drop: true },
      { burn: 'retro', until: (m) => AP.orb(m, 'terra').pe <= p[2] },
      { coast: (m) => AP.orb(m, 'terra').rising },
      { burn: 'retro', until: (m) => AP.orb(m, 'terra').ap <= p[3] },
    ],
  },

  moonmail: {
    p: [4.651, 431.839, 235.228, 0.57, 0.114], scale: [6, 15, 40, 1.5, 0.4],
    script: (p, AP) => [
      { wait: p[0] },
      { burn: 'pro', until: (m) => AP.orb(m, 'terra').ap >= p[1] },
      { coast: (m) => AP.orb(m, 'luna').r < p[2] },
      { drop: true },
      { burn: p[3], rel: 'luna', max: Math.max(0, p[4]) },
    ],
  },

  twinprobes: {
    p: [11.682, 258.762, -1.86, 455.075, -24.074, -1.262, -0.152, 100, 170], scale: [10, 8, 20, 10, 30, 2, 1.5, 10, 15],
    script: (p, AP) => [
      { wait: p[0] },
      { burn: 'pro', until: (m) => AP.orb(m, 'terra').ap >= p[1] },
      { wait: p[2] },
      { drop: true },
      { burn: 'pro', until: (m) => AP.orb(m, 'terra').ap >= p[3] },
      { wait: p[4] },
      { drop: true },
      { burn: p[6], max: Math.max(0, p[5]) },
      // Then settle the carrier into a safe orbit of its own, below Io's, so
      // neither moon can pull it off.
      { wait: 30 },
      { coast: (m) => !AP.orb(m, 'terra').rising },
      { burn: 'retro', until: (m) => AP.orb(m, 'terra').pe <= p[7] },
      { wait: 10 },
      { coast: (m) => AP.orb(m, 'terra').rising },
      { burn: 'retro', until: (m) => AP.orb(m, 'terra').ap <= p[8] },
    ],
  },

  satnet: {
    // Circularise in the band, drop, then a 4/3-period phasing lap between drops.
    p: [183.727, 183.789, 271.451, 208.95, 305.524, 291.474], scale: [4, 4, 6, 3, 15, 10],
    script: (p, AP) => {
      const lap = [
        { burn: 'pro', until: (m) => AP.orb(m, 'terra').ap >= p[2] },
        { wait: 10 },
        { coast: (m) => !AP.orb(m, 'terra').rising },
        { coast: (m) => AP.orb(m, 'terra').rising },
        { burn: 'retro', until: (m) => AP.orb(m, 'terra').ap <= p[3] },
        { drop: true },
      ];
      return [
        { burn: 'pro', until: (m) => AP.orb(m, 'terra').ap >= p[0] },
        { coast: (m) => !AP.orb(m, 'terra').rising },
        { burn: 'pro', until: (m) => AP.orb(m, 'terra').pe >= p[1] },
        { drop: true },
        ...lap, ...lap.map(st => Object.assign({}, st)),
        // Graveyard orbit for the empty carrier.
        { wait: 5 },
        { burn: 'pro', until: (m) => AP.orb(m, 'terra').ap >= p[4] },
        { wait: 10 },
        { coast: (m) => !AP.orb(m, 'terra').rising },
        { burn: 'pro', until: (m) => AP.orb(m, 'terra').pe >= p[5] },
      ];
    },
  },
  threestages: {
    p: [149.45, 220.29, 0.771], scale: [5, 8, 0.05],
    script: (p) => [{ launch: { body: 'atlas', lo: p[0], hi: p[1], turn: p[2] } }],
  },

  kickstage: {
    p: [365.155, 1.055, 338.486], scale: [8, 15, 6],
    script: (p, AP) => [
      { burn: 'pro', until: (m) => AP.orb(m, 'terra').ap >= p[0] },
      { coast: (m) => { const o = AP.orb(m, 'terra'); return o.r >= o.ap - p[1]; } },
      { burn: 'pro', stage: true, until: (m) => AP.orb(m, 'terra').pe >= p[2] },
    ],
  },

  escapeprobe: {
    p: [0.218, -2.674], scale: [0.1, 1],
    script: (p) => [{ launch: { body: 'gaia', lo: 1e9, hi: 1e9, turn: p[0], kick: p[1] } }],
  },

  sundiverprobe: {
    p: [100.011], scale: [8],
    script: (p, AP) => [{ burn: 'retro', stage: true, until: (m) => AP.orb(m, 'sun').pe <= p[0] }],
  },

  outerplanet: {
    // Arriving at Rust faster than escape speed: brake around the low point,
    // transfer stage first, before Rust flings you back out.
    p: [2, 128], scale: [3, 6],
    script: (p, AP) => [
      { coast: (m) => { const o = AP.orb(m, 'rust'); return o.r < o.pe + Math.max(0, p[0]) || o.rising; } },
      { burn: 'retro', rel: 'rust', stage: true, until: (m) => { const o = AP.orb(m, 'rust'); return o.bound && o.ap <= p[1]; } },
    ],
  },

  splashdown: {
    p: [69.302, 180.392, 0.317, 0.372], scale: [3, 5, 0.05, 0.5],
    script: (p) => [{ launch: { body: 'gaia', lo: p[0], hi: p[1], turn: p[2], kick: p[3] } }],
  },
  clearstation: {
    p: [261.969, 259.75], scale: [10, 5],
    script: (p, AP) => [
      { burn: 'pro', until: (m) => AP.orb(m, 'terra').ap >= p[0] },
      { deploy: true },
      { burn: 'pro', until: (m) => AP.orb(m, 'terra').ap >= p[0] },
      { coast: (m) => !AP.orb(m, 'terra').rising },
      { burn: 'pro', until: (m) => AP.orb(m, 'terra').pe >= p[1] },
    ],
  },

  busyorbit: {
    // Drop the booster while it would still fall back, once the high point is up.
    p: [159.9, 212.2, 0.395, -0.95, 165], scale: [5, 8, 0.05, 0.5, 20],
    script: (p) => [{ launch: { body: 'gaia', lo: p[0], hi: p[1], turn: p[2], kick: p[3], dropWhen: (m, o) => m.stage === 0 && o.ap >= p[4] && o.pe < 30 } }],
  },

  leavenojunk: {
    // Swinging past Terra faster than escape speed: brake at the low point
    // to be captured, then deorbit the upper stage from the top as before.
    p: [9.869, 274.084, 60.845, 220.036], scale: [5, 10, 4, 4],
    script: (p, AP) => [
      { coast: (m) => { const o = AP.orb(m, 'terra'); return o.r < o.pe + Math.max(0, p[0]) || o.rising; } },
      { burn: 'retro', until: (m) => { const o = AP.orb(m, 'terra'); return o.bound && o.ap <= p[1]; } },
      { wait: 5 },
      { coast: (m) => !AP.orb(m, 'terra').rising },
      { burn: 'retro', until: (m) => AP.orb(m, 'terra').pe <= p[2] },
      // Turn prograde first: the separation spring pushes the stage the
      // opposite way from your nose, here further down.
      { fn: (m) => { m.ship.angle = AP.aim(m, 'pro'); } },
      { deploy: true },
      { burn: 'pro', until: (m) => AP.orb(m, 'terra').pe >= p[3] },
    ],
  },

  fueldepot: {
    p: [2.352, 466.321, 419.769], scale: [10, 10, 6],
    script: (p, AP) => [
      { wait: p[0] },
      { burn: 'pro', stage: true, until: (m) => AP.orb(m, 'terra').ap >= p[1] },
      { coast: (m) => !AP.orb(m, 'terra').rising },
      { burn: 'pro', stage: true, until: (m) => AP.orb(m, 'terra').pe >= p[2] },
    ],
  },

  trojanrelay: {
    // Drop at L4, climb a little to drift back to L5, then match L5's motion
    // plus a slow drift toward it, and drop as you arrive.
    p: [1.478, 37.308, 0.374, 0.271, 268.032, 267.893], scale: [0.15, 15, 0.2, 0.1, 20, 15],
    script: (p, AP) => {
      const l5 = (m) => {
        const q = m.goalPoint(m.level.goals[1]), s = m.ship, d = Math.hypot(q.x - s.x, q.y - s.y);
        const wx = q.vx + p[2] * (q.x - s.x) / d - s.vx, wy = q.vy + p[2] * (q.y - s.y) / d - s.vy;
        return { d, w: Math.hypot(wx, wy), wa: Math.atan2(wy, wx) };
      };
      return [
        { drop: true },
        { wait: 1 },
        { burn: 'pro', max: Math.max(0, p[0]) },
        { wait: 100 },
        { coast: (m) => l5(m).d < p[1] },
        // Close in: keep matching L5's motion plus a slow drift toward it.
        { control: (m) => { const q = l5(m); return q.d < 20 ? { done: true } : { thrust: q.w > Math.max(0.05, p[3]), angle: q.wa }; }, max: 400 },
        { drop: true },
        { wait: 2 },
        { burn: 'retro', rel: 'terra', until: (m) => AP.orb(m, 'terra').pe <= p[4] },
        { wait: 5 },
        { coast: (m) => AP.orb(m, 'terra').rising },
        { burn: 'retro', rel: 'terra', until: (m) => AP.orb(m, 'terra').ap <= p[5] },
      ];
    },
  },

  junkyard: {
    // Booster falls back by itself; the upper stage is dropped while its path
    // still reenters, and the satellite finishes the climb.
    p: [229.478, 286.108, 0.266, -1.806, 213.012], scale: [5, 8, 0.05, 0.5, 25],
    script: (p) => [{ launch: { body: 'gaia', lo: p[0], hi: p[1], turn: p[2], kick: p[3], dropWhen: (m, o) => m.stage === 1 && o.ap >= p[4] && o.pe < 30 } }],
  },
  apollo: {
    p: [4.73, 425.5, 83.9, 1.17, 27.9, 79], scale: [3, 8, 25, 0.6, 8, 10],
    script: (p, AP) => [
      { wait: p[0] },
      { burn: 'pro', rel: 'terra', until: (m) => AP.orb(m, 'terra').ap >= p[1] },
      { coast: (m) => AP.orb(m, 'luna').r < p[2] },
      { drop: true },
      { burn: p[3], rel: 'luna', until: (m) => AP.orb(m, 'luna').pe >= p[4] },
      { coast: (m) => AP.orb(m, 'luna').rising },
      { burn: 'retro', rel: 'luna', until: (m) => { const o = AP.orb(m, 'luna'); return o.bound && o.ap <= p[5]; } },
    ],
  },

  cometprobe: {
    p: [25.78, 2.102, 522.7, 1.222, 0.108], scale: [20, 0.8, 100, 1, 0.3],
    script: (p, AP) => [
      { wait: p[0] },
      { burn: 'pro', rel: 'sun', max: Math.max(0, p[1]) },
      { coast: (m) => AP.orb(m, 'iris').r < p[2] },
      { drop: true },
      { burn: p[3], rel: 'sun', max: Math.max(0, p[4]) },
    ],
  },

  voyager: {
    p: [7.026, 215.647], scale: [6, 15],
    script: (p, AP) => [
      { wait: p[0] },
      { burn: 'pro', rel: 'terra', stage: true, until: (m) => AP.orb(m, 'terra').ap >= p[1] },
    ],
  },

  moonnet: {
    p: [2.883, 294.169, 58.19, 48.786, 524.806, 94.761], scale: [3, 8, 4, 30, 15, 10],
    script: (p, AP) => [
      { wait: p[0] },
      { burn: 'pro', rel: 'terra', until: (m) => AP.orb(m, 'terra').ap >= p[1] },
      { coast: (m) => { const o = AP.orb(m, 'luna'); return o.r < 100 && o.rising; } },
      { burn: 'retro', rel: 'luna', until: (m) => { const o = AP.orb(m, 'luna'); return o.bound && o.ap <= p[2]; } },
      { drop: true },
      { wait: p[3] },
      { burn: 'pro', rel: 'luna', until: (m) => AP.orb(m, 'terra').ap >= p[4] },
      { coast: (m) => { const o = AP.orb(m, 'selene'); return o.r < 180 && o.rising; } },
      { burn: 'retro', rel: 'selene', until: (m) => { const o = AP.orb(m, 'selene'); return o.bound && o.ap <= p[5]; } },
      { drop: true },
      { wait: 6 },
      { burn: 'retro', rel: 'selene', until: (m) => AP.orb(m, 'selene').pe <= 8 },
    ],
  },

  beltsurvey: {
    // Already on the way out through the belt: nudge onto Ceres, drop,
    // nudge off it onto Pallas, drop, nudge off that, and coast on out.
    p: [-2.415, 1.67, 0.231, -1.509, -1.098, 0.294, -3.73, 2.022, 0.003], scale: [1, 0.3, 0.1, 2, 0.3, 0.1, 2, 0.5, 0.2],
    script: (p, AP) => [
      { wait: Math.max(0, p[0]) },
      { burn: p[1], rel: 'sun', max: Math.max(0, p[2]) },
      { wait: Math.max(0, p[3]) },
      { drop: true },
      { wait: 1 },
      { burn: p[4], rel: 'sun', max: Math.max(0, p[5]) },
      { wait: Math.max(0, p[6]) },
      { drop: true },
      { wait: 1 },
      { burn: p[7], rel: 'sun', max: Math.max(0, p[8]) },
    ],
  },

  granddeploy: {
    p: [194.087, 188.486, 0.194, -2.645, 249.475, 273.26, 8.219], scale: [4, 4, 0.05, 0.5, 15, 6, 3],
    script: (p, AP) => {
      const lap = [
        { burn: 'pro', until: (m) => AP.orb(m, 'gaia').ap >= p[5] },
        { wait: 20 },
        { coast: (m) => !AP.orb(m, 'gaia').rising },
        { coast: (m) => AP.orb(m, 'gaia').rising },
        { burn: 'retro', until: (m) => { const o = AP.orb(m, 'gaia'); return o.ap - o.pe <= p[6]; } },
        { drop: true },
      ];
      return [
        { launch: { body: 'gaia', lo: p[0], hi: p[1], turn: p[2], kick: p[3], dropWhen: (m, o) => m.stage === 0 && o.ap >= p[4] } },
        // Nose retrograde, so the separation spring pushes the booster up and clear of the lab.
        { fn: (m) => { m.ship.angle = AP.aim(m, 'retro'); } },
        { deploy: true },
        { drop: true },
        ...lap, ...lap.map(st => Object.assign({}, st)),
        { wait: 6 },
        { burn: 'retro', until: (m) => AP.orb(m, 'gaia').pe <= 20 },
      ];
    },
  },
};

// Land gently on a base: burn against the motion over the (turning) ground
// whenever it's faster than you could still stop in the height left, keeping
// v0 at touchdown and using k of the engine's net push.
const touchdown = (id, v0, k) => ({ control: (m) => {
  if (m.landed) return { done: true };
  const sys = m.sys, i = sys.byId[id].index, b = sys.bodies[i];
  sys.update(m.t);
  const dx = m.ship.x - sys.px[i], dy = m.ship.y - sys.py[i], r = Math.hypot(dx, dy);
  const ux = m.ship.vx - sys.vx[i] + b.spin * dy, uy = m.ship.vy - sys.vy[i] - b.spin * dx;
  const net = Math.max(0.05, m.thrustAccel() - b.gm / (r * r));
  const thrust = Math.hypot(ux, uy) > Math.sqrt(v0 * v0 + 2 * k * net * Math.max(0, r - b.radius));
  return thrust ? { thrust: true, angle: Math.atan2(-uy, -ux) } : { thrust: false, dt: 1 / 120 };
} });

// Experimental levels (test: true): one per prototype mechanic.
Object.assign(module.exports, {
  'test-aero': {
    // Lower the low point into the air, let drag capture you, then lift the
    // low point back out at the top of the new orbit.
    p: [7.92, 72.47, 101, 1.762], scale: [5, 1.5, 4, 0.3],
    script: (p, AP) => [
      { wait: Math.max(0, p[0]) },
      // Far out you are falling almost straight in: push against the small
      // sideways part of your motion, not against all of it.
      { burn: p[3], rel: 'thule', until: (m) => AP.orb(m, 'thule').pe <= p[1] },
      { coast: (m) => { const o = AP.orb(m, 'thule'); return o.bound && o.r > 120 && o.rising; } },
      { coast: (m) => !AP.orb(m, 'thule').rising },
      { burn: 'pro', rel: 'thule', until: (m) => AP.orb(m, 'thule').pe >= p[2] },
    ],
  },

  'test-wormhole': {
    // A transfer that crosses Mouth A on the way up, not at its high point,
    // comes out of Mouth B angled toward Elysium.
    p: [48.28, 295], scale: [2, 30],
    script: (p, AP) => [
      { wait: Math.max(0, p[0]) },
      { burn: 'pro', rel: 'terra', until: (m) => AP.orb(m, 'terra').ap >= p[1] },
    ],
  },

  'test-tether': {
    // Latch just past the closest point (the rope is nearly taut, so little
    // speed is lost), swing round, and let go when the path points at the gate.
    p: [0, 0], scale: [0.4, 0.08],
    script: (p, AP) => {
      const rel = (m) => { m.sys.update(m.t); const i = m.sys.byId.post.index; return { x: m.ship.x - m.sys.px[i], y: m.ship.y - m.sys.py[i] }; };
      const toGate = (m) => Math.atan2(330 - m.ship.y, -420 - m.ship.x);
      return [
        { coast: (m) => { const r = rel(m); return m.tetherInRange() >= 0 && r.x * m.ship.vx + r.y * m.ship.vy >= p[0]; } },
        { fn: (m) => m.toggleTether() },
        { wait: 5 },
        { coast: (m) => Math.abs(AP.wrap(Math.atan2(m.ship.vy, m.ship.vx) - toGate(m) - p[1])) < 0.02 },
        { fn: (m) => m.toggleTether() },
      ];
    },
  },

  'test-sail': {
    // Hold the sail p[0] rad off straight-out, on the prograde side. If the
    // orbit gets lopsided (high minus low over p[3]), only sail on the high
    // half. Once it fits, turn the sail edge-on to the light.
    p: [0.6, 462, 508, 20], scale: [0.1, 6, 6, 8],
    script: (p, AP) => [
      { control: (m) => {
        const o = AP.orb(m, 'sol');
        if (o.pe >= p[1] && o.ap <= p[2]) return { done: true };
        const push = o.ap - o.pe < p[3] || o.r > o.a;
        return { thrust: false, angle: o.theta + o.dir * (push ? p[0] : Math.PI / 2), dt: 0.25 };
      } },
      { control: (m) => ({ thrust: false, angle: AP.orb(m, 'sol').theta + Math.PI / 2, dt: 0.25 }) },
    ],
    // Turns with the real side thrusters: the sail is steered by rotation alone.
    opts: { turn: true, turnRate: 0.3 },
  },

  'test-horizon': {
    // Push sideways toward Maw's line for p[0] seconds: the pass drops from
    // about 200 to about 110, inside the unstable ring, and the whirl swings
    // the path round to the gate.
    p: [0.9], scale: [0.01],
    script: (p) => [{ burn: () => Math.PI / 2, max: Math.max(0, p[0]) }],
  },

  'test-belt': {
    // A transfer aimed well past the target orbit (high point p[0]) crosses
    // the belt fast; at radius p[1], brake straight onto a circular orbit.
    p: [420, 362], scale: [20, 4],
    script: (p, AP) => [
      { burn: 'pro', rel: 'terra', until: (m) => AP.orb(m, 'terra').ap >= p[0] },
      { coast: (m) => AP.orb(m, 'terra').r >= p[1] },
      { control: (m) => {
        const o = AP.orb(m, 'terra');
        const vc = Math.sqrt(20000 / o.r), ux = -Math.sin(o.theta) * vc, uy = Math.cos(o.theta) * vc;
        m.sys.update(m.t);
        const dx = ux - m.ship.vx, dy = uy - m.ship.vy;
        if (Math.hypot(dx, dy) < 0.05) return { done: true };
        return { thrust: true, angle: Math.atan2(dy, dx) };
      } },
    ],
  },

  'test-shadow': {
    // Wait in the low orbit until you're coming round Umbra's night side,
    // then burn prograde until you escape: you leave inside Umbra's shadow,
    // heading outward, and are far out before the sunlight catches you.
    p: [28], scale: [1.5],
    script: (p, AP) => [
      { wait: Math.max(0, p[0]) },
      { burn: 'pro', rel: 'umbra', until: (m) => !AP.orb(m, 'umbra').bound },
    ],
  },

  'test-pulsar': {
    // Leave on the first pass, before the beam comes round to Haven: by the
    // time it sweeps your way you're far out, where it's weak.
    p: [28], scale: [1.5],
    script: (p, AP) => [
      { wait: Math.max(0, p[0]) },
      { burn: 'pro', rel: 'haven', until: (m) => !AP.orb(m, 'haven').bound },
    ],
  },

  'test-depot': {
    // Hohmann up to the depot, close in and match its speed, then (tank
    // refilled) Hohmann on up to the high orbit.
    p: [5.35, 198.8, 640, 615], scale: [0.3, 2, 10, 10],
    script: (p, AP) => [
      { wait: Math.max(0, p[0]) },
      { burn: 'pro', rel: 'terra', until: (m) => AP.orb(m, 'terra').ap >= p[1] },
      { coast: (m) => { m.sys.update(m.t); const i = m.sys.byId.halley.index; return Math.hypot(m.ship.x - m.sys.px[i], m.ship.y - m.sys.py[i]) < 12 || m.t > 70; } },
      { control: (m) => {
        if (m.goalIndex > 0) return { done: true };
        m.sys.update(m.t);
        // Aim for a spot 3.5 behind the depot, not the depot itself.
        const i = m.sys.byId.halley.index, u = Math.hypot(m.sys.vx[i], m.sys.vy[i]);
        const dx = m.sys.px[i] - 3.5 * m.sys.vx[i] / u - m.ship.x, dy = m.sys.py[i] - 3.5 * m.sys.vy[i] / u - m.ship.y;
        const d = Math.hypot(dx, dy), k = Math.min(0.3, 0.06 * d) / Math.max(d, 1e-9);
        const ex = m.sys.vx[i] + dx * k - m.ship.vx, ey = m.sys.vy[i] + dy * k - m.ship.vy;
        if (Math.hypot(ex, ey) < 0.05) return { thrust: false, dt: 0.05 };
        return { thrust: true, angle: Math.atan2(ey, ex) };
      } },
      { burn: 'pro', rel: 'terra', until: (m) => AP.orb(m, 'terra').ap >= p[2] },
      { coast: (m) => !AP.orb(m, 'terra').rising },
      { burn: 'pro', rel: 'terra', until: (m) => AP.orb(m, 'terra').pe >= p[3] },
    ],
  },

  'test-ground': {
    // Fall out of orbit, brake late against the ground, fill up, climb out.
    p: [20, 1, 0.7, 85], scale: [3, 0.2, 0.05, 5],
    script: (p, AP) => [
      { burn: 'retro', until: (m) => AP.orb(m, 'pebble').pe <= p[0] },
      touchdown('pebble', p[1], p[2]),
      { wait: 1 },
      { launch: { body: 'pebble', lo: 72, hi: p[3], turn: 0.25, kick: 1.5 } },
    ],
  },

  'test-air': {
    // A shallow dip, one short burn near the ground, then a climb that tilts
    // over early and backs off when it gets hot.
    p: [62, 1, 0.8, 92], scale: [3, 0.2, 0.05, 3],
    script: (p, AP) => [
      { burn: 'retro', until: (m) => AP.orb(m, 'haven').pe <= p[0] },
      { coast: (m) => AP.orb(m, 'haven').r < 58 },
      touchdown('haven', p[1], p[2]),
      { wait: 1 },
      { control: (m) => {
        const o = AP.orb(m, 'haven'), b = m.sys.byId.haven;
        if (!m.landed && o.bound && o.ap >= p[3]) return { done: true };
        if (m.heat > 0.75 * b.atmosphere.heatLimit) return { thrust: false, dt: 1 / 60 };
        return { thrust: true, angle: o.theta + Math.max(0, Math.min(1.3, 0.15 * (o.r - b.radius - 1))) };
      } },
      { coast: (m) => !AP.orb(m, 'haven').rising },
      { burn: (m) => AP.orb(m, 'haven').theta + Math.PI / 2, until: (m) => AP.orb(m, 'haven').pe >= 80 },
    ],
  },

  'test-keep': {
    // Top Up's route, with the nearly empty transfer stage still attached at
    // the pump; it burns dry again on the way up and drops then.
    p: [5.35, 198.8, 930, 880], scale: [0.3, 2, 10, 10],
    script: (p, AP) => [
      ...module.exports['test-depot'].script(p, AP).slice(0, 4),
      { burn: 'pro', rel: 'terra', stage: true, until: (m) => AP.orb(m, 'terra').ap >= p[2] },
      { coast: (m) => !AP.orb(m, 'terra').rising },
      { burn: 'pro', rel: 'terra', stage: true, until: (m) => AP.orb(m, 'terra').pe >= p[3] },
    ],
  },

  'test-softland': {
    // Kill most of the orbital speed, fall, and fire against the motion
    // (relative to the turning ground) whenever it's faster than you could
    // still stop in the height left: √(p[1]² + 2·p[2]·(a − g)·height).
    p: [5.5, 1.1, 0.9], scale: [0.5, 0.1, 0.05],
    script: (p, AP) => [
      { burn: 'retro', rel: 'dust', until: (m) => AP.orb(m, 'dust').v <= Math.max(0, p[0]) },
      { control: (m) => {
        const sys = m.sys, i = sys.byId.dust.index, b = sys.bodies[i];
        sys.update(m.t);
        const dx = m.ship.x - sys.px[i], dy = m.ship.y - sys.py[i], r = Math.hypot(dx, dy), h = r - b.radius;
        const ux = m.ship.vx - sys.vx[i] + b.spin * dy, uy = m.ship.vy - sys.vy[i] - b.spin * dx, v = Math.hypot(ux, uy);
        const brake = Math.max(0.1, m.thrustAccel() - b.gm / (r * r));
        const thrust = v > Math.sqrt(p[1] * p[1] + 2 * p[2] * brake * Math.max(0, h));
        return thrust ? { thrust: true, angle: Math.atan2(-uy, -ux) } : { thrust: false, dt: 1 / 120 };
      } },
    ],
  },

  'test-ion': {
    // Burn prograde the whole way, turning with it: a slow spiral that
    // stays nearly round. Stop once the orbit sits inside the band.
    p: [118, 132], scale: [2, 2],
    script: (p, AP) => [
      { burn: 'pro', rel: 'terra', until: (m) => { const o = AP.orb(m, 'terra'); return o.pe >= p[0] && o.ap <= p[1]; } },
    ],
  },

  'test-storm': {
    // Before the storm: one transfer down from 150 to a low point p[0] under
    // the belt (crossing it near the bottom, where you're fastest), then
    // round off below the belt and sit out the storm there.
    p: [58, 66], scale: [3, 2],
    script: (p, AP) => [
      { burn: 'retro', until: (m) => AP.orb(m, 'halde').pe <= p[0] },
      { coast: (m) => AP.orb(m, 'halde').r < p[0] + 4 && AP.orb(m, 'halde').rising },
      { burn: 'retro', until: (m) => AP.orb(m, 'halde').ap <= p[1] },
    ],
  },

  'test-front': {
    // Head out at once: burn toward a point p[1] to the side of Vale until
    // the speed is p[0], coast, then brake at radius p[2] from Vale into an
    // orbit inside its magnetosphere, well before the front gets there.
    p: [5, 140, 70], scale: [0.5, 15, 10],
    script: (p, AP) => {
      const v = (m) => AP.orb(m, 'vale');
      const aim = (m) => { m.sys.update(m.t); const i = m.sys.byId.vale.index; return Math.atan2(m.sys.py[i] + p[1] - m.ship.y, m.sys.px[i] - m.ship.x); };
      return [
        { burn: aim, until: (m) => Math.hypot(m.ship.vx, m.ship.vy) >= p[0] },
        { coast: (m) => v(m).r < p[2] },
        { burn: 'retro', rel: 'vale', until: (m) => { const o = v(m); return o.bound && o.ap <= 80; } },
        { coast: (m) => !v(m).rising },
        { burn: 'pro', rel: 'vale', until: (m) => v(m).pe >= 45 },
      ];
    },
  },

  'test-shield': {
    // Keep the shield through the hot transfer out from Kiln, drop it at the
    // top, then round off: the empty-handed ship gets far more from its fuel.
    p: [650, 640], scale: [10, 10],
    script: (p, AP) => {
      const o = (m) => AP.orb(m, 'kiln');
      return [
        { burn: 'pro', until: (m) => o(m).ap >= p[0] },
        { coast: (m) => !o(m).rising },
        { drop: true },
        { burn: 'pro', until: (m) => o(m).pe >= p[1] },
      ];
    },
  },

  'test-slot': {
    // Phase above the outer belt for p[0] s (the station needs to be about
    // 3.9 rad ahead), one transfer down through it to a low point p[1] in
    // the slot, round off, then close in on the station and match its speed.
    p: [24.5, 100, 104], scale: [1, 2, 2],
    script: (p, AP) => [
      { wait: Math.max(0, p[0]) },
      { burn: 'retro', until: (m) => AP.orb(m, 'gauss').pe <= p[1] },
      { coast: (m) => AP.orb(m, 'gauss').r < p[1] + 2 && AP.orb(m, 'gauss').rising },
      { burn: 'retro', until: (m) => AP.orb(m, 'gauss').ap <= p[2] },
      { control: (m, c) => {
        if (m.status !== 'flying') return { done: true };
        m.sys.update(m.t);
        const i = m.sys.byId.slot.index, dx = m.sys.px[i] - m.ship.x, dy = m.sys.py[i] - m.ship.y, d = Math.hypot(dx, dy);
        const sp = Math.min(1, 0.1 * Math.max(0, d - 3));
        const ex = m.sys.vx[i] + sp * dx / d - m.ship.vx, ey = m.sys.vy[i] + sp * dy / d - m.ship.vy, e = Math.hypot(ex, ey);
        if (c.b ? e < 0.03 : e < 0.12) { c.b = false; return { thrust: false, dt: 0.05 }; }
        c.b = true;
        return { thrust: true, angle: Math.atan2(ey, ex) };
      } },
    ],
  },
});

// Training (world 0). 0G missions steer by absolute angles: there is no
// gravity to measure prograde against. tol: what a person flying by hand is
// off by (tools/w4/robust.js).
const toward = (id, off, dy) => (m) => { m.sys.update(m.t); const b = m.sys.byId[id].index; return Math.atan2(m.sys.py[b] + (dy || 0) - m.ship.y, m.sys.px[b] - m.ship.x) + (off || 0); };
const backward = (m) => Math.atan2(-m.ship.vy, -m.ship.vx);
const speed = (m) => Math.hypot(m.ship.vx, m.ship.vy);
// Distance still to go toward a station, along the way you're moving.
const ahead = (m, id) => { m.sys.update(m.t); const b = m.sys.byId[id].index, v = speed(m); return ((m.sys.px[b] - m.ship.x) * m.ship.vx + (m.sys.py[b] - m.ship.y) * m.ship.vy) / v; };
// Burn to speed p[0] toward a point 15 k beside a station (flying into it
// would crash), coast, flip and brake to p[2] starting p[1] k later than the
// ideal braking point.
const parkAt = (id) => (p) => [
  { burn: toward(id, 0, 15), until: (m) => speed(m) >= p[0] },
  { coast: (m) => ahead(m, id) <= p[0] * p[0] / 2 + 10 - p[1] },
  { burn: backward, until: (m) => speed(m) <= Math.max(0.05, p[2]) },
];
Object.assign(module.exports, {
  liftoff: {
    // Pebble's escape speed at the surface is about 11.5 k/s.
    p: [16], scale: [1], tol: [3],
    script: (p) => [{ burn: (m) => m.ship.angle, until: (m) => m.dvUsed() >= p[0] }],
  },
  point: {
    p: [1.5, 0], scale: [0.2, 0.05], tol: [0.5, 0.06],
    script: (p) => [{ burn: toward('beacon', p[1]), until: (m) => speed(m) >= p[0] }],
  },
  stop: { p: [1.8, 0, 0.2], scale: [0.2, 5, 0.1], tol: [0.5, 15, 0.3], script: parkAt('buoy') },
  longcoast: { p: [1.6, 0, 0.2], scale: [0.2, 5, 0.1], tol: [0.5, 25, 0.3], script: parkAt('outpost') },
  leanburn: {
    // Nudge sideways (straight up) until the straight-line path passes p[0] k
    // from the depot, then coast and brake as above (p[1], p[2]).
    p: [0, 0, 0.2], scale: [5, 5, 0.1], tol: [25, 15, 0.15],
    script: (p) => [
      { burn: () => Math.PI / 2, until: (m) => { m.sys.update(m.t); const b = m.sys.byId.depot.index, dx = m.sys.px[b] - m.ship.x, dy = m.sys.py[b] - m.ship.y; return (dx * m.ship.vy - dy * m.ship.vx) / speed(m) >= -p[0]; } },
      { coast: (m) => ahead(m, 'depot') <= speed(m) * speed(m) / 2 + 10 - p[1] },
      { burn: backward, until: (m) => speed(m) <= Math.max(0.05, p[2]) },
    ],
  },
  // A naive pilot stops dead, then flies to the depot as in Long Coast.
  leanburnNaive: { p: [1.6, 0, 0.2], script: (p) => [{ burn: backward, until: (m) => speed(m) <= 0.05 }].concat(parkAt('depot')(p)) },
  bigpicture: {
    // Burn prograde until the high point reaches the gate's height.
    p: [1.5, 400], scale: [0.5, 10], tol: [1.5, 25],
    script: (p, AP) => [{ wait: Math.max(0, p[0]) }, { burn: 'pro', rel: 'terra', until: (m) => AP.orb(m, 'terra').ap >= p[1] }],
  },
  movingframe: {
    // Coast to the high point (p[1] s early or late), then raise the low point.
    p: [288, 0], scale: [5, 1], tol: [22, 4],
    script: (p, AP) => [
      { wait: 5 },
      { coast: (m) => !AP.orb(m, 'terra').rising },
      { wait: Math.max(0, p[1]) },
      { burn: 'pro', rel: 'terra', until: (m) => { const o = AP.orb(m, 'terra'); return o.pe >= Math.min(p[0], 298); } },
    ],
  },
});

// World 3: each chapter file keeps its levels, proofs and naive "fails" together.
for (const ch of ['ch1', 'ch2', 'ch3', 'ch4', 'ch5']) Object.assign(module.exports, require('./w3/' + ch).proofs);
for (const ch of ['ch1', 'ch2', 'ch3', 'ch4', 'ch5']) Object.assign(module.exports, require('./w4/' + ch).proofs);
// World 5 the same way (tools/w5/ch*.js).
for (const ch of ['ch1', 'ch2', 'ch3', 'ch4', 'ch5']) Object.assign(module.exports, require('./w5/' + ch).proofs);
