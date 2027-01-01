// Level definitions. Each level introduces or combines a mechanic.
(function (root) {
  'use strict';
  const DM = root.DMath || (typeof require !== 'undefined' ? require('./dmath.js') : null);

  const VE = 10; // exhaust velocity for all stock engines

  // Ship sized for a Δv budget and a starting acceleration. With `payload`,
  // the ship is a booster carrying a lighter second stage (a satellite with a
  // tiny tank of its own): o.dv is the booster's Δv with the payload aboard,
  // payload.dv the payload's own Δv once the booster is dropped.
  // o.ve: exhaust velocity (defaults to VE). Launch vehicles use a higher one
  // so a climb from the surface lasts long enough to steer.
  // o.stack: [{ name, dv, accel, dry?, ve?, sprite? }, ...] from the bottom
  // stage up; each stage's Δv is with everything above it still attached.
  // o.cargo: [{ id, name, mass, sprite? }] engineless items dropped with E.
  function ship(o) {
    let stages;
    const ve = o.ve || VE;
    const cargoMass = (o.cargo || []).reduce((a, c) => a + c.mass, 0);
    if (o.stack) {
      stages = new Array(o.stack.length);
      let above = cargoMass;
      for (let k = o.stack.length - 1; k >= 0; k--) {
        const st = o.stack[k], sve = st.ve || ve, dry = st.dry != null ? st.dry : 1;
        const fuel = (dry + above) * (DM.exp(st.dv / sve) - 1);
        stages[k] = { id: st.id, name: st.name, sprite: st.sprite || (k === o.stack.length - 1 ? 'satellite' : 'booster'), dryMass: dry, fuel, thrust: st.accel * (dry + fuel + above), ve: sve };
        above += dry + fuel;
      }
    } else if (o.payload) {
      const p = o.payload, pDry = p.dry || 0.25, pve = p.ve || ve;
      const pFuel = pDry * (DM.exp(p.dv / pve) - 1), pMass = pDry + pFuel;
      const bFuel = (1 + pMass) * (DM.exp(o.dv / ve) - 1); // booster dry mass 1
      stages = [
        { name: o.name || 'Booster', sprite: 'booster', dryMass: 1, fuel: bFuel, thrust: o.accel * (1 + bFuel + pMass), ve },
        { name: p.name || 'Satellite', sprite: 'satellite', dryMass: pDry, fuel: pFuel, thrust: p.accel * pMass, ve: pve },
      ];
    } else {
      const fuel = (1 + cargoMass) * (DM.exp(o.dv / ve) - 1); // dry mass 1, Δv with cargo aboard
      stages = [{ dryMass: 1, fuel, thrust: o.accel * (1 + fuel + cargoMass), ve }];
    }
    return {
      start: o.start,
      heading: o.heading,
      stages,
      cargo: o.cargo || [],
      rcs: o.rcs === false ? null : Object.assign({ fuel: 60, accel: 1.2, maxRate: 1.6 }, o.rcs || {}),
      canRotate: o.rcs !== false,
    };
  }

  const C = {
    rock: '#a89f91', green: '#5fbf7f', blue: '#4f8fe0', grey: '#b8bcc6',
    red: '#d9694a', sun: '#ffcf5a', sun2: '#ff8a5a', ice: '#9fe0f0',
    station: '#e6e6f0', purple: '#a98be8', tan: '#d8b67a', comet: '#cfefff',
  };

  // A deterministic ring of small, massless rocks on their own circular orbits.
  function belt(parent, n, rMin, rMax, seed, prefix) {
    let x = seed;
    const rnd = () => (x = (x * 16807) % 2147483647) / 2147483647;
    const rocks = [];
    for (let i = 0; i < n; i++) {
      rocks.push({
        id: (prefix || 'rock') + i, name: 'Asteroid', kind: 'rock', noRail: true, gm: 0,
        radius: 7 + rnd() * 9, color: '#8d8478',
        orbit: { parent, a: rMin + rnd() * (rMax - rMin), phase: rnd() * Math.PI * 2 },
      });
    }
    return rocks;
  }

  const LEVELS = [
    // ---- Training (world 0): one control at a time, each in a mission
    // simple enough to win with it.
    {
      id: 'liftoff',
      name: 'Liftoff',
      world: 0,
      intro: 'Your ship sits on the asteroid Pebble, pointing straight at Verdant. Press and hold SPACE to fire the main engine and fly there. That is all there is to it, for now.',
      objective: 'Crash-land on Verdant.',
      teaches: 'Main engine',
      bodies: [
        { id: 'pebble', name: 'Pebble', gm: 2000, radius: 30, color: C.rock },
        { id: 'verdant', name: 'Verdant', gm: 6000, radius: 50, color: C.green, x: 0, y: 340 },
      ],
      ship: ship({ start: { landed: { body: 'pebble', angle: Math.PI / 2 } }, dv: 30, accel: 4, rcs: false }),
      goals: [{ type: 'hit', body: 'verdant' }],
      par: 22, bounds: 2500, tMax: 300, predict: 150, view: { x: 0, y: 100, span: 700 }, startCam: 'overview',
    },
    {
      id: 'point',
      name: 'Point and Burn',
      world: 0,
      intro: 'Deep space: no gravity at all, so once you are moving you keep moving in a straight line. Side thrusters online: hold A or D to spin the ship. Nothing stops a spin for you, so tap the opposite key to stop turning. Point the nose at the beacon, then burn.',
      objective: 'Fly into the beacon.',
      teaches: 'Side thrusters · rotation',
      zeroG: true,
      bodies: [
        { id: 'beacon', name: 'Beacon', gm: 0.000001, radius: 4, color: C.station, kind: 'station', x: 320, y: 120 },
      ],
      ship: ship({ start: { free: { x: 0, y: 0 } }, heading: Math.PI, dv: 6, accel: 1 }),
      goals: [{ type: 'reach', body: 'beacon', r: 40, label: 'Beacon' }],
      par: 2, bounds: 2000, tMax: 400, predict: 120, view: { x: 120, y: -40, span: 760 }, startCam: 'overview',
    },
    {
      id: 'stop',
      name: 'Full Stop',
      world: 0,
      intro: 'Your engine only pushes forward, and out here nothing slows you down. To stop, turn round and burn the other way. Point at the buoy and give a short burn. Before you get there, turn to face the yellow marker (retrograde, straight back the way you are going) and burn until your speed is nearly zero.',
      objective: 'Park beside Buoy 7: within 60 k, relative speed under 1 k/s.',
      teaches: 'Flip and burn',
      zeroG: true,
      bodies: [
        { id: 'buoy', name: 'Buoy 7', gm: 0.000001, radius: 4, color: C.station, kind: 'station', x: 300, y: 0 },
      ],
      ship: ship({ start: { free: { x: 0, y: 0 } }, heading: Math.PI / 2, dv: 8, accel: 1 }),
      goals: [{ type: 'rendezvous', body: 'buoy', dist: 60, relVel: 1 }],
      par: 4, bounds: 2000, tMax: 600, predict: 120, view: { x: 150, y: 0, span: 700 }, startCam: 'overview',
    },
    {
      id: 'longcoast',
      name: 'Long Coast',
      world: 0,
      intro: 'The outpost is a long way off, and you are already pointing at it. Burn for a second or two, then press . (or tap ») to speed up time while you coast: up to 100×. Slow back down with , (or «) as you get close, flip to retrograde and burn to a stop.',
      objective: 'Park beside the outpost: within 60 k, relative speed under 1 k/s.',
      teaches: 'Time warp',
      introduces: ['warp'],
      zeroG: true,
      bodies: [
        { id: 'outpost', name: 'Outpost', gm: 0.000001, radius: 5, color: C.station, kind: 'station', x: 2400, y: 0 },
      ],
      ship: ship({ start: { free: { x: 0, y: 0 } }, heading: 0, dv: 5, accel: 1 }),
      goals: [{ type: 'rendezvous', body: 'outpost', dist: 60, relVel: 1 }],
      par: 3.5, bounds: 4000, tMax: 3000, predict: 2400, view: { x: 1200, y: 0, span: 2900 },
    },
    {
      id: 'bigpicture',
      name: 'The Big Picture',
      world: 0,
      intro: 'You are orbiting Terra. Burning prograde (the green marker, your direction of travel) makes your orbit swing out higher on the far side. The gate is out there, too far to see close up: press O (or tap ◎) for an overview. Burn prograde and watch the dashed path grow until it reaches the gate, then stop burning and coast there. F (or ◎ again) follows your ship.',
      objective: 'Fly through the gate on the far side of Terra.',
      teaches: 'Prograde burns · camera',
      introduces: ['camera'],
      bodies: [
        { id: 'terra', name: 'Terra', gm: 20000, radius: 50, color: C.blue },
      ],
      ship: ship({ start: { orbit: { body: 'terra', r: 100, angle: -0.5 } }, heading: 'prograde', dv: 6, accel: 1 }),
      goals: [{ type: 'reach', x: -400, y: 0, r: 70, label: 'Gate' }],
      par: 4.4, bounds: 2000, tMax: 600, predict: 120, view: { x: -150, y: 0, span: 1000 },
    },
    {
      id: 'movingframe',
      name: 'Moving Frame',
      world: 0,
      intro: 'Terra is racing round Sol, and your view starts fixed to the distant stars, so your path is a long smear. Press V (or tap V) to change the reference frame until it reads Terra: now the path shows your orbit round Terra, a stretched loop. Use time warp to coast to its highest point, then burn prograde until the loop is round.',
      objective: 'Get into an orbit round Terra that stays between 210 and 290 k up.',
      teaches: 'Reference frames',
      introduces: ['frame'],
      startFrame: 'inertial',
      bodies: [
        { id: 'sol', name: 'Sol', gm: 2000000, radius: 150, color: C.sun, kind: 'star' },
        { id: 'terra', name: 'Terra', gm: 20000, radius: 50, color: C.blue, orbit: { parent: 'sol', a: 8000, phase: 0 } },
      ],
      ship: ship({ start: { orbit: { body: 'terra', r: 100, angle: Math.PI / 2, speed: 1.2247 } }, heading: 'prograde', dv: 5, accel: 1 }),
      goals: [{ type: 'orbit', body: 'terra', rMin: 260, rMax: 340 }],
      par: 3, bounds: 20000, tMax: 900, predict: 200, view: { x: 8000, y: 0, span: 900 },
    },
    {
      id: 'leanburn',
      name: 'Lean Burn',
      world: 0,
      intro: 'Stars come from fuel: finish using no more than par for ★★★. You are already drifting toward the depot, but your dashed path passes it by. Stopping and starting again would throw away the speed you have. Instead, turn and give a short sideways nudge until the dashed path runs just beside the depot (straight into it would crash), coast with time warp, and brake gently at the end. The clock (top right) shows how long you have. Missed a star? Press R (or tap ↺) to try again.',
      objective: 'Park beside the depot: within 60 k, relative speed under 1 k/s, before the clock runs out.',
      teaches: 'Saving fuel · stars',
      zeroG: true,
      bodies: [
        { id: 'depot', name: 'Depot', gm: 0.000001, radius: 5, color: C.station, kind: 'station', x: 1500, y: 450 },
      ],
      ship: ship({ start: { free: { x: 0, y: 0, vx: 1.5, vy: 0 } }, heading: 0, dv: 8, accel: 1 }),
      goals: [{ type: 'rendezvous', body: 'depot', dist: 60, relVel: 1 }],
      par: 1.6, bounds: 3000, tMax: 1200, predict: 1600, view: { x: 750, y: 225, span: 1900 }, startCam: 'overview',
    },
    {
      id: 'circularize',
      name: 'Circularize',
      intro: 'You are coasting at the highest point of a stretched orbit. Turn to face prograde (the green marker, your direction of travel) and burn. Press O to zoom out to an overview and watch the dashed path swell into a circle, then F to follow your ship again.',
      objective: 'Get into an orbit that stays between 130 and 170 k above Terra.',
      teaches: 'Prograde burns · camera',
      introduces: ['camera'],
      bodies: [
        { id: 'terra', name: 'Terra', gm: 20000, radius: 50, color: C.blue },
      ],
      ship: ship({ start: { orbit: { body: 'terra', r: 200, angle: Math.PI / 2, speed: 0.75 } }, heading: 'up', dv: 6, accel: 1 }),
      goals: [{ type: 'orbit', body: 'terra', rMin: 180, rMax: 220 }],
      par: 3.2, bounds: 2000, tMax: 600, predict: 100, view: { x: 0, y: 0, span: 600 },
    },
    {
      id: 'reachorbit',
      name: 'Reach Orbit',
      intro: 'Going up is easy. Staying up means going sideways fast enough that you keep falling around the planet instead of into it. Launch straight up to clear the ground, then use A / D to tilt toward the horizon in the direction Gaia spins (its spin gives you free speed), and keep burning. Watch PE, your lowest point: once it is above the ground, you are in orbit.',
      objective: 'Reach an orbit that stays between 30 and 130 k above Gaia.',
      teaches: 'Launching into orbit · gravity turn',
      introduces: ['gravityturn'],
      bodies: [
        { id: 'gaia', name: 'Gaia', gm: 2000, radius: 40, color: C.blue, spin: 0.085 },
      ],
      ship: ship({ start: { landed: { body: 'gaia', angle: Math.PI / 2 } }, dv: 15, accel: 1.8, ve: 30 }),
      goals: [{ type: 'orbit', body: 'gaia', rMin: 70, rMax: 170 }],
      par: 8.5, bounds: 2000, tMax: 900, predict: 120, view: { x: 0, y: 0, span: 420 }, startCam: 'overview',
    },
    {
      id: 'deorbit',
      name: 'Deorbit',
      intro: 'To come down, slow down. Turn to retrograde (the yellow marker, opposite your motion) and burn until the dashed path dips into Terra.',
      objective: 'Impact Terra.',
      teaches: 'Retrograde burns',
      bodies: [
        { id: 'terra', name: 'Terra', gm: 20000, radius: 50, color: C.blue },
      ],
      ship: ship({ start: { orbit: { body: 'terra', r: 100, angle: 0 } }, heading: 'prograde', dv: 6.5, accel: 1 }),
      goals: [{ type: 'hit', body: 'terra' }],
      par: 3.5, bounds: 2000, tMax: 600, predict: 80, view: { x: 0, y: 0, span: 500 },
    },
    {
      id: 'landing',
      name: 'Landing Zone',
      intro: 'Terra turns beneath you, carrying the landing zone with it. Burn retrograde and watch the end of the dashed path: keep burning until its mark turns green and reads IMPACT, then stop. Too early or late and it reads OFF TARGET.',
      objective: 'Impact Terra inside the landing zone.',
      teaches: 'Timing a deorbit burn',
      bodies: [
        { id: 'terra', name: 'Terra', gm: 20000, radius: 50, color: C.blue, spin: 0.05 },
      ],
      ship: ship({ start: { orbit: { body: 'terra', r: 100, angle: 0 } }, heading: 'prograde', dv: 6.5, accel: 1 }),
      goals: [{ type: 'hit', body: 'terra', site: { angle: Math.PI, width: 0.9 }, label: 'Landing zone' }],
      par: 3.5, bounds: 2000, tMax: 600, predict: 80, view: { x: 0, y: 0, span: 500 },
    },
    {
      id: 'turn',
      name: 'Turn and Burn',
      intro: 'Burning prograde raises the far side of your orbit. Burn once to climb, coast to the top of the new orbit, then burn prograde again to round it out. This two-burn move is a Hohmann transfer.',
      objective: 'Get into an orbit that stays between 130 and 180 k above Terra.',
      teaches: 'Two-burn Hohmann transfer',
      bodies: [
        { id: 'terra', name: 'Terra', gm: 20000, radius: 50, color: C.blue },
      ],
      ship: ship({ start: { orbit: { body: 'terra', r: 90, angle: -Math.PI / 2 } }, heading: 'up', dv: 8.5, accel: 1 }),
      goals: [{ type: 'orbit', body: 'terra', rMin: 180, rMax: 230 }],
      par: 4.8, bounds: 2000, tMax: 900, predict: 120, view: { x: 0, y: 0, span: 600 },
    },
    {
      id: 'skimmer',
      name: 'Skimmer',
      intro: 'Pyre is heavy, and the survey needs a pass just above its surface. Going down costs fuel just like going up: burn retrograde to drop, then retrograde again at the bottom so you stop falling and skim around.',
      objective: 'Orbit Pyre, staying between 4 and 18 k above its surface.',
      teaches: 'Lowering an orbit',
      bodies: [
        { id: 'pyre', name: 'Pyre', gm: 30000, radius: 50, color: C.red },
      ],
      ship: ship({ start: { orbit: { body: 'pyre', r: 120, angle: 0 } }, heading: 'prograde', dv: 12.5, accel: 1.3 }),
      goals: [{ type: 'orbit', body: 'pyre', rMin: 54, rMax: 68 }],
      par: 7, bounds: 2000, tMax: 900, predict: 80, view: { x: 0, y: 0, span: 400 },
    },
    {
      id: 'wrongway',
      name: 'Wrong Way',
      intro: 'You are orbiting clockwise and need to go counter-clockwise. Flipping your velocity directly would take more fuel than you have. Instead, climb high: far out you move slowly, so turning around there is cheap. Then fall back and circularize.',
      objective: 'Orbit Terra counter-clockwise, staying between 50 and 110 k up.',
      teaches: 'Orbit direction · bi-elliptic transfer',
      bodies: [
        { id: 'terra', name: 'Terra', gm: 20000, radius: 50, color: C.blue },
      ],
      ship: ship({ start: { orbit: { body: 'terra', r: 120, angle: 0, dir: -1 } }, heading: 'prograde', dv: 20, accel: 2 }),
      goals: [{ type: 'orbit', body: 'terra', rMin: 100, rMax: 160, dir: 1 }],
      par: 13, bounds: 3000, tMax: 2400, predict: 400, view: { x: 0, y: 0, span: 1800 },
    },
    {
      id: 'inertia',
      name: 'Docking',
      intro: 'Station Kepler orbits below you, and lower orbits are faster. Burn retrograde to drop toward it, then match its speed when you meet. If the station is far ahead or behind, wait an orbit or two: the lower, faster orbit lets it catch up.',
      objective: 'Rendezvous with Station Kepler: within 35 k, relative speed under 1.5 k/s.',
      teaches: 'Phasing · rendezvous',
      bodies: [
        { id: 'terra', name: 'Terra', gm: 20000, radius: 50, color: C.blue },
        { id: 'station', name: 'Station Kepler', gm: 0, radius: 4, color: C.station, kind: 'station', orbit: { parent: 'terra', a: 160, phase: 1.2 } },
      ],
      ship: ship({ start: { orbit: { body: 'terra', r: 250, angle: 0 } }, heading: 'prograde', dv: 6, accel: 0.8 }),
      goals: [{ type: 'rendezvous', body: 'station', dist: 35, relVel: 1.5 }],
      par: 3, bounds: 2000, tMax: 1500, predict: 120, view: { x: 0, y: 0, span: 640 },
    },
    {
      id: 'constellation',
      name: 'Constellation',
      intro: 'Three satellites share your orbit, spaced evenly around it. To catch one ahead of you, drop slightly lower: a lower orbit is faster, so you gain on it. Visit all three in order.',
      objective: 'Fly past Sat A, then B, then C.',
      teaches: 'Phasing within an orbit',
      bodies: [
        { id: 'terra', name: 'Terra', gm: 20000, radius: 50, color: C.blue },
        { id: 'sata', name: 'Sat A', gm: 0, radius: 4, color: C.station, kind: 'station', orbit: { parent: 'terra', a: 250, phase: 1.05 } },
        { id: 'satb', name: 'Sat B', gm: 0, radius: 4, color: C.station, kind: 'station', orbit: { parent: 'terra', a: 250, phase: 3.14 } },
        { id: 'satc', name: 'Sat C', gm: 0, radius: 4, color: C.station, kind: 'station', orbit: { parent: 'terra', a: 250, phase: 5.24 } },
      ],
      ship: ship({ start: { orbit: { body: 'terra', r: 250, angle: 0 } }, heading: 'prograde', dv: 6, accel: 0.8 }),
      goals: [
        { type: 'reach', body: 'sata', r: 25, label: 'Sat A' },
        { type: 'reach', body: 'satb', r: 25, label: 'Sat B' },
        { type: 'reach', body: 'satc', r: 25, label: 'Sat C' },
      ],
      par: 2, bounds: 2000, tMax: 1200, predict: 200, view: { x: 0, y: 0, span: 640 },
    },
    {
      id: 'rescue',
      name: 'Rescue',
      intro: 'A crew capsule is drifting on a stretched orbit, fast when it swings low and slow at the top. Meet it and match its speed. The slow, high end of its orbit is the easiest place to catch it.',
      objective: 'Rendezvous with the capsule: within 20 k, relative speed under 1 k/s.',
      teaches: 'Rendezvous on an eccentric orbit',
      bodies: [
        { id: 'terra', name: 'Terra', gm: 20000, radius: 50, color: C.blue },
        { id: 'capsule', name: 'Capsule', gm: 0, radius: 4, color: C.station, kind: 'station', orbit: { parent: 'terra', a: 260, e: 0.4, phase: 2.0, argp: 1.0 } },
      ],
      ship: ship({ start: { orbit: { body: 'terra', r: 95, angle: 0 } }, heading: 'prograde', dv: 9, accel: 1 }),
      goals: [{ type: 'rendezvous', body: 'capsule', dist: 20, relVel: 1 }],
      par: 5, bounds: 2500, tMax: 2500, predict: 220, view: { x: 0, y: 0, span: 900 },
    },
    {
      id: 'moonshot',
      name: 'Moonshot',
      intro: 'Luna is moving. A transfer takes time, so burn when Luna is roughly 110° ahead of you. Watch the dashed ghost: it shows where Luna will be at your closest approach.',
      objective: 'Impact Luna.',
      teaches: 'Intercepting a moving target · phasing',
      bodies: [
        { id: 'terra', name: 'Terra', gm: 20000, radius: 50, color: C.blue },
        { id: 'luna', name: 'Luna', gm: 1500, radius: 18, color: C.grey, orbit: { parent: 'terra', a: 400, phase: 2.4 } },
      ],
      ship: ship({ start: { orbit: { body: 'terra', r: 90, angle: 0 } }, heading: 'prograde', dv: 7, accel: 1 }),
      goals: [{ type: 'hit', body: 'luna' }],
      par: 4, bounds: 2500, tMax: 1200, predict: 160, view: { x: 0, y: 0, span: 1000 },
    },
    {
      id: 'freereturn',
      name: 'Free Return',
      intro: 'Apollo-style: one burn sends you around the back of Luna, and its gravity swings you home without another burn. Aim to pass just behind Luna, then let the dashed path bring you back near Terra.',
      objective: 'Fly past Luna, then come back within 60 k of Terra.',
      teaches: 'Free-return trajectory',
      bodies: [
        { id: 'terra', name: 'Terra', gm: 20000, radius: 50, color: C.blue },
        { id: 'luna', name: 'Luna', gm: 1500, radius: 18, color: C.grey, orbit: { parent: 'terra', a: 400, phase: 2.4 } },
      ],
      ship: ship({ start: { orbit: { body: 'terra', r: 90, angle: 0 } }, heading: 'prograde', dv: 8.5, accel: 1 }),
      goals: [
        { type: 'reach', body: 'luna', r: 70, label: 'Luna flyby' },
        { type: 'reach', body: 'terra', r: 110, label: 'Home' },
      ],
      par: 4.6, bounds: 3000, tMax: 1500, predict: 260, view: { x: 0, y: 0, span: 1000 },
    },
    {
      id: 'cycler',
      name: 'Cycler',
      intro: 'A cycler loops between two worlds forever. Fly past Luna, swing back close to Terra, then out past Luna again. Small correction burns on the way back are fine.',
      objective: 'Luna flyby → Terra pass → Luna flyby.',
      teaches: 'Repeating trajectories',
      bodies: [
        { id: 'terra', name: 'Terra', gm: 20000, radius: 50, color: C.blue },
        { id: 'luna', name: 'Luna', gm: 1500, radius: 18, color: C.grey, orbit: { parent: 'terra', a: 400, phase: 2.4 } },
      ],
      ship: ship({ start: { orbit: { body: 'terra', r: 90, angle: 0 } }, heading: 'prograde', dv: 9, accel: 1 }),
      goals: [
        { type: 'reach', body: 'luna', r: 70, label: 'Luna flyby' },
        { type: 'reach', body: 'terra', r: 110, label: 'Terra pass' },
        { type: 'reach', body: 'luna', r: 70, label: 'Luna flyby' },
      ],
      par: 5, bounds: 3000, tMax: 2500, predict: 300, view: { x: 0, y: 0, span: 1000 },
    },
    {
      id: 'capture',
      name: 'Lunar Capture',
      intro: 'Get to Luna, then burn retrograde near closest approach so Luna\'s gravity captures you. Press V to view your path relative to Luna, which makes the capture orbit easy to see.',
      objective: 'Get captured into an orbit around Luna that stays between 12 and 102 k up.',
      teaches: 'Capture burns · reference frames',
      bodies: [
        { id: 'terra', name: 'Terra', gm: 20000, radius: 50, color: C.blue },
        { id: 'luna', name: 'Luna', gm: 1500, radius: 18, color: C.grey, orbit: { parent: 'terra', a: 400, phase: 2.6 } },
      ],
      ship: ship({ start: { orbit: { body: 'terra', r: 90, angle: 0 } }, heading: 'prograde', dv: 10, accel: 1 }),
      goals: [{ type: 'orbit', body: 'luna', rMin: 30, rMax: 120 }],
      par: 4.5, bounds: 2500, tMax: 1500, predict: 160, view: { x: 0, y: 0, span: 1000 },
    },
    {
      id: 'moonlanding',
      name: 'Moon Landing',
      intro: 'You are orbiting Luna, and the landing zone turns with it. Burn retrograde to come down, and watch the end of the dashed path: stop burning when it turns green and reads IMPACT.',
      objective: 'Land in the zone on Luna.',
      teaches: 'Landing on a moving, spinning moon',
      bodies: [
        { id: 'terra', name: 'Terra', gm: 20000, radius: 50, color: C.blue },
        { id: 'luna', name: 'Luna', gm: 3000, radius: 16, color: C.grey, spin: 0.08, orbit: { parent: 'terra', a: 400, phase: 0.5 } },
      ],
      ship: ship({ start: { orbit: { body: 'luna', r: 40, angle: 0 } }, heading: 'prograde', dv: 5, accel: 1 }),
      goals: [{ type: 'hit', body: 'luna', site: { angle: Math.PI / 2, width: 0.9 }, label: 'Landing zone' }],
      par: 2.6, bounds: 2500, tMax: 900, predict: 60, view: { x: 0, y: 0, span: 900 },
    },
    {
      id: 'moon2moon',
      name: 'Moon to Moon',
      intro: 'You are parked around Luna. Selene orbits Terra farther out. Leave Luna in the direction it is moving so its speed adds to yours, then coast out to Selene. V switches between Luna, Terra and Selene views.',
      objective: 'Impact Selene.',
      teaches: 'Leaving a moon · nested orbits',
      bodies: [
        { id: 'terra', name: 'Terra', gm: 20000, radius: 50, color: C.blue },
        { id: 'luna', name: 'Luna', gm: 3000, radius: 16, color: C.grey, orbit: { parent: 'terra', a: 300, phase: 0 } },
        { id: 'selene', name: 'Selene', gm: 1200, radius: 16, color: C.purple, orbit: { parent: 'terra', a: 620, phase: 1.6 } },
      ],
      ship: ship({ start: { orbit: { body: 'luna', r: 32, angle: 0 } }, heading: 'prograde', dv: 6.5, accel: 1 }),
      goals: [{ type: 'hit', body: 'selene' }],
      par: 3.5, bounds: 3000, tMax: 2000, predict: 260, view: { x: 0, y: 0, span: 1500 },
    },
    {
      id: 'lagrange',
      name: 'Lagrange Point',
      intro: 'Sixty degrees ahead of Vesta, along its orbit, Terra\'s and Vesta\'s gravity balance: the L4 point. Something parked there rides along forever. Get there and match its motion, the same as docking.',
      objective: 'Park at L4: stay within 40 k of it, moving with it, for 30 s.',
      teaches: 'Lagrange points · co-orbital rendezvous',
      bodies: [
        { id: 'terra', name: 'Terra', gm: 20000, radius: 50, color: C.blue },
        { id: 'vesta', name: 'Vesta', gm: 500, radius: 14, color: C.tan, orbit: { parent: 'terra', a: 400, phase: 1.2 } },
      ],
      ship: ship({ start: { orbit: { body: 'terra', r: 150, angle: 0 } }, heading: 'prograde', dv: 9, accel: 1 }),
      goals: [{ type: 'hold', lagrange: { body: 'vesta', lead: Math.PI / 3 }, r: 40, hold: 30, label: 'L4' }],
      par: 5, bounds: 2500, tMax: 2000, predict: 200, view: { x: 0, y: 0, span: 1000 },
    },
    {
      id: 'trojan',
      name: 'Trojan Swap',
      intro: 'You are parked at L4, 60° ahead of Vesta. The survey wants you at L5, 60° behind it. Climb a little higher so you orbit slower and drift backwards past Vesta, then drop back down to match.',
      objective: 'Park at L5: stay within 40 k of it, moving with it, for 30 s.',
      teaches: 'Drifting with orbital period',
      bodies: [
        { id: 'terra', name: 'Terra', gm: 20000, radius: 50, color: C.blue },
        { id: 'vesta', name: 'Vesta', gm: 500, radius: 14, color: C.tan, orbit: { parent: 'terra', a: 400, phase: 0 } },
      ],
      ship: ship({ start: { orbit: { body: 'terra', r: 400, angle: Math.PI / 3 } }, heading: 'prograde', dv: 4, accel: 0.8 }),
      goals: [{ type: 'hold', lagrange: { body: 'vesta', lead: -Math.PI / 3 }, r: 40, hold: 30, label: 'L5' }],
      par: 1.2, bounds: 2500, tMax: 1500, predict: 400, view: { x: 0, y: 0, span: 1000 },
    },
    {
      id: 'eventhorizon',
      name: 'Event Horizon',
      intro: 'A black hole. Your tank holds almost nothing, but at the bottom of your orbit you will be moving incredibly fast, and that is where a burn is worth the most. Coast down, burn prograde at the lowest point, and get out.',
      objective: 'Get more than 2985 k from the black hole.',
      teaches: 'Extreme Oberth effect',
      bodies: [
        { id: 'abyss', name: 'Abyss', gm: 300000, radius: 15, color: '#1a1020', kind: 'blackhole' },
      ],
      ship: ship({ start: { orbit: { body: 'abyss', r: 1200, angle: Math.PI / 2, speed: 0.354 } }, heading: 'prograde', dv: 3.5, accel: 2 }),
      goals: [{ type: 'escape', body: 'abyss', r: 3000, label: 'Escape' }],
      par: 1.9, bounds: 6000, tMax: 1200, predict: 200, view: { x: 0, y: 0, span: 2600 },
    },
    {
      id: 'slingshot',
      name: 'Slingshot',
      intro: 'Not enough fuel to reach the Jump Gate directly. Fly close behind Goliath as it orbits — it will fling you outward. Passing behind a moon steals some of its momentum.',
      objective: 'Fly through the Jump Gate.',
      teaches: 'Gravity assists',
      bodies: [
        { id: 'terra', name: 'Terra', gm: 20000, radius: 50, color: C.blue },
        { id: 'goliath', name: 'Goliath', gm: 5000, radius: 26, color: C.tan, orbit: { parent: 'terra', a: 350, phase: 5.5 } },
      ],
      ship: ship({ start: { orbit: { body: 'terra', r: 90, angle: 0 } }, heading: 'prograde', dv: 5.3, accel: 1 }),
      goals: [{ type: 'reach', x: -1500, y: 0, r: 120, label: 'Jump Gate' }],
      par: 3.6, bounds: 3500, tMax: 1500, predict: 300, view: { x: -500, y: 0, span: 2400 },
    },
    {
      id: 'twins',
      name: 'Twin Suns',
      intro: 'A binary star system. Gravity here never settles into a neat ellipse — the predicted path shifts as the suns circle each other. Escape Helios and reach Haven.',
      objective: 'Impact Haven.',
      teaches: 'Three-body chaos',
      bodies: [
        { id: 'helios', name: 'Helios', gm: 30000, radius: 40, color: C.sun },
        { id: 'ember', name: 'Ember', gm: 20000, radius: 32, color: C.sun2, orbit: { parent: 'helios', a: 300 } },
        { id: 'haven', name: 'Haven', gm: 2500, radius: 24, color: C.green, orbit: { parent: 'helios', a: 1000, mu: 52500, phase: 2.2, reflex: false } },
      ],
      ship: ship({ start: { orbit: { body: 'helios', r: 62, angle: 0 } }, heading: 'prograde', dv: 14, accel: 1.4 }),
      goals: [{ type: 'hit', body: 'haven' }],
      par: 8, bounds: 4000, tMax: 1800, predict: 250, view: { x: 0, y: 0, span: 2400 },
    },
    {
      id: 'interplanetary',
      name: 'Interplanetary',
      intro: 'You are orbiting Terra, which orbits the Sun. Escape Terra in the direction of its motion to raise your solar orbit out to Rust. Launch window: Rust should be about 55° ahead of Terra.',
      objective: 'Impact Rust.',
      teaches: 'Escape burns · transfer windows',
      bodies: [
        { id: 'sun', name: 'Sol', gm: 200000, radius: 70, color: C.sun },
        { id: 'terra', name: 'Terra', gm: 6000, radius: 24, color: C.blue, orbit: { parent: 'sun', a: 800, phase: 0 } },
        { id: 'rust', name: 'Rust', gm: 4000, radius: 22, color: C.red, orbit: { parent: 'sun', a: 1400, phase: 1.4 } },
      ],
      ship: ship({ start: { orbit: { body: 'terra', r: 45, angle: 0 } }, heading: 'prograde', dv: 10, accel: 1.2 }),
      goals: [{ type: 'hit', body: 'rust' }],
      par: 5.5, bounds: 5000, tMax: 3000, predict: 500, view: { x: 0, y: 0, span: 3200 },
    },
    {
      id: 'sundiver',
      name: 'Sundiver',
      intro: 'Falling into a star is surprisingly hard: you have to cancel almost all of your orbital speed. Burn retrograde until your lowest point dips near Sol, dive past it, and coast back out.',
      objective: 'Pass within 100 k of Sol, then climb back out past 790 k.',
      teaches: 'Why the Sun is hard to reach',
      bodies: [
        { id: 'sun', name: 'Sol', gm: 200000, radius: 60, color: C.sun },
      ],
      ship: ship({ start: { orbit: { body: 'sun', r: 900, angle: 0 } }, heading: 'prograde', dv: 13.5, accel: 1.5 }),
      goals: [
        { type: 'reach', body: 'sun', r: 160, label: 'Perihelion' },
        { type: 'escape', body: 'sun', r: 850, label: 'Back out' },
      ],
      par: 7.7, bounds: 4000, tMax: 2000, predict: 300, view: { x: 0, y: 0, span: 2000 },
    },
    {
      id: 'belt',
      name: 'Asteroid Belt',
      intro: 'Halcyon lies beyond a belt of tumbling rocks. Transfer out as usual, but watch the dashed path: a red CRASH mark means a rock will be in your way. Nudge your timing until the path threads through.',
      objective: 'Impact Halcyon without hitting an asteroid.',
      teaches: 'Threading moving obstacles',
      bodies: [
        { id: 'sun', name: 'Sol', gm: 200000, radius: 60, color: C.sun },
        { id: 'halcyon', name: 'Halcyon', gm: 3000, radius: 22, color: C.green, orbit: { parent: 'sun', a: 1100, phase: 1.3 } },
        ...belt('sun', 60, 650, 850, 4242),
      ],
      ship: ship({ start: { orbit: { body: 'sun', r: 450, angle: 0 } }, heading: 'prograde', dv: 10, accel: 1.2 }),
      goals: [{ type: 'hit', body: 'halcyon' }],
      par: 5.5, bounds: 4000, tMax: 2500, predict: 300, view: { x: 0, y: 0, span: 2500 },
    },
    {
      id: 'comet',
      name: 'Comet Chaser',
      intro: 'Comet Iris swings on a long, eccentric orbit — fast near the Sun, slow far out. Raise your orbit until it crosses the comet\'s path, then time it so you both arrive together.',
      objective: 'Impact Comet Iris.',
      teaches: 'Eccentric orbits · Kepler\'s 2nd law',
      bodies: [
        { id: 'sun', name: 'Sol', gm: 400000, radius: 70, color: C.sun },
        { id: 'iris', name: 'Comet Iris', gm: 40, radius: 14, color: C.comet, kind: 'comet', orbit: { parent: 'sun', a: 1000, e: 0.6, phase: 3.6, argp: 0.6 } },
      ],
      ship: ship({ start: { orbit: { body: 'sun', r: 300, angle: 0 } }, heading: 'prograde', dv: 6, accel: 1 }),
      goals: [{ type: 'hit', body: 'iris' }],
      par: 3.2, bounds: 5000, tMax: 3000, predict: 400, view: { x: -300, y: -300, span: 3400 },
    },
    {
      id: 'juggler',
      name: 'Moon Juggler',
      intro: 'Two moons, one tank. Break out of orbit around Luna, cross to Selene and get captured into orbit there, then do the whole thing in reverse and settle back around Luna. Leave each moon in the direction it is moving, and brake at closest approach to get captured.',
      objective: 'Orbit Selene, then return to orbit Luna.',
      teaches: 'Chained escapes and captures',
      bodies: [
        { id: 'terra', name: 'Terra', gm: 20000, radius: 50, color: C.blue },
        { id: 'luna', name: 'Luna', gm: 1500, radius: 14, color: C.grey, orbit: { parent: 'terra', a: 300, phase: 0 } },
        { id: 'selene', name: 'Selene', gm: 1500, radius: 14, color: C.purple, orbit: { parent: 'terra', a: 520, phase: 1.0 } },
      ],
      ship: ship({ start: { orbit: { body: 'luna', r: 28, angle: 0 } }, heading: 'prograde', dv: 15, accel: 1.2 }),
      goals: [
        { type: 'orbit', body: 'selene', rMin: 20, rMax: 120 },
        { type: 'orbit', body: 'luna', rMin: 18, rMax: 90 },
      ],
      par: 8.5, bounds: 3000, tMax: 4000, predict: 260, view: { x: 0, y: 0, span: 1300 },
    },
    {
      id: 'tour',
      name: 'Grand Tour',
      intro: 'Jove\'s moons line up once a generation. Fly past Io and Europa (within the dashed rings), then land on Ganymede. Every flyby bends your path — use them.',
      objective: 'Flyby Io → flyby Europa → impact Ganymede.',
      teaches: 'Multi-body trajectory planning',
      bodies: [
        { id: 'jove', name: 'Jove', gm: 60000, radius: 70, color: C.tan },
        { id: 'io', name: 'Io', gm: 700, radius: 14, color: '#e8d16a', orbit: { parent: 'jove', a: 280, phase: 0.9 } },
        { id: 'europa', name: 'Europa', gm: 1000, radius: 13, color: C.ice, orbit: { parent: 'jove', a: 420, phase: 2.6 } },
        { id: 'ganymede', name: 'Ganymede', gm: 2500, radius: 20, color: C.purple, orbit: { parent: 'jove', a: 650, phase: 4.2 } },
      ],
      ship: ship({ start: { orbit: { body: 'jove', r: 130, angle: 0 } }, heading: 'prograde', dv: 11.5, accel: 1.5 }),
      goals: [
        { type: 'reach', body: 'io', r: 60, label: 'Io flyby' },
        { type: 'reach', body: 'europa', r: 60, label: 'Europa flyby' },
        { type: 'hit', body: 'ganymede' },
      ],
      par: 6.5, bounds: 3000, tMax: 3000, predict: 200, view: { x: 0, y: 0, span: 1500 },
    },
  ];

  // ---------------------------------------------------------------- World 2
  // Payloads: rockets that come apart. Stages are dropped when they run dry,
  // payloads are handed off or released to coast on their own, and every
  // piece you drop keeps flying.
  const WORLD2 = [
    // Chapter 1 · Hand-off: drop the spent stage, fly the payload.
    {
      id: 'satellite',
      name: 'Launch a Satellite',
      intro: 'Your booster can lift the satellite high, but it does not have the fuel to reach orbit. Launch and tilt toward the horizon as you climb, just like in Reach Orbit. When the booster runs dry, press E to deploy the satellite. It is much lighter, so its small tank goes a long way: coast to the top of the arc and burn prograde until your lowest point clears the ground.',
      objective: 'Put the satellite in an orbit that stays between 20 and 160 k up.',
      teaches: 'Payload deploy',
      introduces: ['deploy'],
      bodies: [
        { id: 'gaia', name: 'Gaia', gm: 2000, radius: 40, color: C.blue, spin: 0.085 },
      ],
      ship: ship({ start: { landed: { body: 'gaia', angle: Math.PI / 2 } }, dv: 6.5, accel: 1.8, ve: 30, payload: { dv: 6, accel: 0.9 } }),
      goals: [{ type: 'orbit', body: 'gaia', rMin: 60, rMax: 200 }],
      par: 9, bounds: 2000, tMax: 900, predict: 120, view: { x: 0, y: 0, span: 420 }, startCam: 'overview',
    },
    {
      id: 'burndry',
      name: 'Burn It Dry',
      intro: 'Your low point is inside Terra: in under a minute you will fall back and hit the ground. The top of this ellipse is already in the band, so coast up to it and burn prograde right there to lift the low point, before the fall begins. Burn too early or too late and the far side of your orbit swings out of the band. A booster is heavy, and every drop of fuel in it is Δv you only get while it is attached: drop it only when it is empty. Neither stage can do the job alone.',
      objective: 'Put the satellite in an orbit between 150 and 210 k above Terra.',
      teaches: 'Use every stage fully',
      bodies: [
        { id: 'terra', name: 'Terra', gm: 20000, radius: 50, color: C.blue },
      ],
      ship: ship({ start: { conic: { body: 'terra', pe: 40, e: 0.714, nu: 2.6, angle: Math.PI } }, heading: 'prograde', stack: [
        { name: 'Booster', dv: 3.5, accel: 1.0 },
        { name: 'Satellite', dv: 3.5, accel: 0.5, dry: 0.3 },
      ] }),
      goals: [{ type: 'orbit', body: 'terra', rMin: 200, rMax: 260 }],
      par: 4.5, bounds: 2000, tMax: 900, predict: 160, view: { x: 0, y: 0, span: 640 },
    },
    {
      id: 'againstspin',
      name: 'Against the Spin',
      intro: 'This customer wants a clockwise orbit, against Kiri\'s spin. Launching that way you lose the free speed the spin gives you and must cancel it as well, so it takes a lot more Δv. Lift off, tilt toward the left (clockwise), drop the booster when it runs dry and let the satellite finish.',
      objective: 'Put the satellite in a clockwise orbit between 30 and 130 k above Kiri.',
      teaches: 'Launch direction · retrograde orbit',
      bodies: [
        { id: 'kiri', name: 'Kiri', gm: 2000, radius: 40, color: C.tan, spin: 0.06 },
      ],
      ship: ship({ start: { landed: { body: 'kiri', angle: Math.PI / 2 } }, ve: 30, stack: [
        { name: 'Booster', dv: 9, accel: 1.8 },
        { name: 'Satellite', dv: 5.5, accel: 0.9, dry: 0.25 },
      ] }),
      goals: [{ type: 'orbit', body: 'kiri', rMin: 70, rMax: 170, dir: -1 }],
      par: 14.3, bounds: 2000, tMax: 900, predict: 120, view: { x: 0, y: 0, span: 420 }, startCam: 'overview',
    },
    {
      id: 'stationary',
      name: 'Stationary',
      intro: 'At just the right height a satellite circles once for every turn of the planet, so from the ground it seems to hang still in the sky. For Mira that height is 100 k up. Launch, let the booster climb as far as it can, drop it, and use the satellite to raise and round off the orbit at 100 k.',
      objective: 'Put the satellite in an orbit between 90 and 110 k above Mira, turning the same way Mira spins.',
      teaches: 'Synchronous orbit',
      bodies: [
        { id: 'mira', name: 'Mira', gm: 2000, radius: 40, color: C.green, spin: 0.027 },
      ],
      ship: ship({ start: { landed: { body: 'mira', angle: Math.PI / 2 } }, ve: 30, stack: [
        { name: 'Booster', dv: 6.5, accel: 1.8 },
        { name: 'Satellite', dv: 6.5, accel: 0.8, dry: 0.25 },
      ] }),
      goals: [{ type: 'orbit', body: 'mira', rMin: 130, rMax: 150, dir: 1 }],
      par: 12, bounds: 2000, tMax: 1200, predict: 160, view: { x: 0, y: 0, span: 440 }, startCam: 'overview',
    },
    {
      id: 'moonprobe',
      name: 'Moon Probe',
      intro: 'The booster sends you to Luna; the probe has to stop there. Burn prograde so your path reaches Luna\'s orbit just as Luna arrives. Near Luna, burn retrograde to be captured: finish the transfer stage\'s fuel first, drop it, then let the probe finish the job.',
      objective: 'Put the probe in an orbit between 7 and 62 k above Luna.',
      teaches: 'Transfer stage + capture',
      bodies: [
        { id: 'terra', name: 'Terra', gm: 20000, radius: 50, color: C.blue },
        { id: 'luna', name: 'Luna', gm: 1500, radius: 18, color: C.grey, orbit: { parent: 'terra', a: 420, phase: 2.2 } },
      ],
      ship: ship({ start: { orbit: { body: 'terra', r: 90, angle: 0 } }, heading: 'prograde', stack: [
        { name: 'Transfer stage', dv: 4.5, accel: 1.0 },
        { name: 'Probe', dv: 2.8, accel: 0.5, dry: 0.3 },
      ] }),
      goals: [{ type: 'orbit', body: 'luna', rMin: 25, rMax: 80 }],
      par: 6.2, bounds: 2500, tMax: 1500, predict: 200, view: { x: 0, y: 0, span: 1000 },
    },
    {
      id: 'homecoming',
      name: 'Homecoming',
      intro: 'Time to bring the samples home. The return stage throws you out of Luna\'s orbit and back toward Terra; the capsule has only a sip of fuel for aiming. Drop the stage once your path falls to Terra, then nudge the capsule so it lands in the recovery zone. Terra turns while you fall, so the zone moves.',
      objective: 'Land the capsule in the recovery zone on Terra.',
      teaches: 'Return stage · targeted landing',
      bodies: [
        { id: 'terra', name: 'Terra', gm: 20000, radius: 50, color: C.blue, spin: 0.03 },
        { id: 'luna', name: 'Luna', gm: 1500, radius: 18, color: C.grey, orbit: { parent: 'terra', a: 420, phase: 0 } },
      ],
      ship: ship({ start: { orbit: { body: 'luna', r: 32, angle: Math.PI / 2 } }, heading: 'prograde', stack: [
        { name: 'Return stage', dv: 3.5, accel: 0.8 },
        { name: 'Capsule', dv: 1.2, accel: 0.4, dry: 0.3, sprite: 'satellite' },
      ] }),
      goals: [{ type: 'hit', body: 'terra', site: { angle: 0, width: 0.7 }, label: 'Recovery zone' }],
      par: 3.8, bounds: 2500, tMax: 1500, predict: 300, view: { x: 0, y: 0, span: 1000 },
    },

    // Chapter 2 · Passive drop: cargo has no engine and coasts where you leave it.
    {
      id: 'releasepoint',
      name: 'Release Point',
      intro: 'You carry a supply pod with no engine. Drop it and it simply coasts, so your dashed path is exactly where it will go. Burn retrograde until the path ends in the green drop zone (it reads DROP NOW → IMPACT), press E to release the pod, then burn prograde to save yourself before you hit the ground too.',
      objective: 'Land the pod in the drop zone, then get back into a safe orbit.',
      teaches: 'Passive drop · release timing',
      bodies: [
        { id: 'terra', name: 'Terra', gm: 20000, radius: 50, color: C.blue, spin: 0.03 },
      ],
      ship: ship({ start: { orbit: { body: 'terra', r: 150, angle: 0 } }, heading: 'prograde', dv: 6, accel: 1, cargo: [{ id: 'pod', name: 'Pod', mass: 0.3 }] }),
      goals: [
        { type: 'hit', body: 'terra', craft: 'pod', site: { angle: Math.PI, width: 0.8 }, label: 'Drop zone' },
        { type: 'orbit', body: 'terra', rMin: 65, rMax: 200 },
      ],
      par: 4.5, bounds: 2000, tMax: 900, predict: 90, view: { x: 0, y: 0, span: 440 },
    },
    {
      id: 'impactor',
      name: 'Impactor',
      intro: 'You are falling straight at Luna and will hit it in about 40 seconds. That is perfect for the impactor, not for you: science wants a crater, and a camera in orbit to watch it. Drop the impactor (E) now while your path still ends on Luna, then burn sideways to steer yourself off the collision course, and brake into orbit as you swing past.',
      objective: 'Crash the impactor into Luna, then orbit Luna between 12 and 82 k up.',
      teaches: 'Drop, then dodge',
      bodies: [
        { id: 'terra', name: 'Terra', gm: 20000, radius: 50, color: C.blue },
        { id: 'luna', name: 'Luna', gm: 1500, radius: 18, color: C.grey, orbit: { parent: 'terra', a: 420, phase: 2.2 } },
      ],
      ship: ship({ start: { conic: { body: 'luna', pe: 8, e: 1.01, nu: -2.75, angle: 1.8, dir: -1 } }, heading: 'prograde', dv: 3.8, accel: 1, cargo: [{ id: 'impactor', name: 'Impactor', mass: 0.4 }] }),
      goals: [
        { type: 'hit', body: 'luna', craft: 'impactor' },
        { type: 'orbit', body: 'luna', rMin: 30, rMax: 100 },
      ],
      par: 2.3, bounds: 2500, tMax: 1500, predict: 200, view: { x: 0, y: 0, span: 1000 },
    },
    {
      id: 'relaydrop',
      name: 'Relay Drop',
      intro: 'A relay has no engine, so it stays on whatever orbit you let it go on. Climb to the band, round off your orbit there, release the relay, then come back down to your own orbit.',
      objective: 'Leave the relay in an orbit between 230 and 290 k up, then return to an orbit between 70 and 130 k up.',
      teaches: 'Place cargo on an orbit',
      bodies: [
        { id: 'terra', name: 'Terra', gm: 20000, radius: 50, color: C.blue },
      ],
      ship: ship({ start: { orbit: { body: 'terra', r: 150, angle: 0 } }, heading: 'prograde', dv: 7, accel: 1, cargo: [{ id: 'relay', name: 'Relay', mass: 0.4 }] }),
      goals: [
        { type: 'orbit', body: 'terra', craft: 'relay', rMin: 280, rMax: 340 },
        { type: 'orbit', body: 'terra', rMin: 120, rMax: 180 },
      ],
      par: 6, bounds: 2000, tMax: 1200, predict: 200, view: { x: 0, y: 0, span: 760 },
    },
    {
      id: 'moonmail',
      name: 'Moon Mail',
      intro: 'Luna Base needs a supply pod, but your carrier only has fuel for one trip out and a nudge, not a landing. Burn so your path ends on Luna, drop the pod (E) while it still reads DROP NOW → IMPACT, then nudge yourself sideways so you swing around behind Luna instead. Luna\'s gravity throws you home on a free return.',
      objective: 'Land the pod on Luna, then come back within 60 k of Terra.',
      teaches: 'Drop on a flyby',
      bodies: [
        { id: 'terra', name: 'Terra', gm: 20000, radius: 50, color: C.blue },
        { id: 'luna', name: 'Luna', gm: 1500, radius: 18, color: C.grey, orbit: { parent: 'terra', a: 400, phase: 2.4 } },
      ],
      ship: ship({ start: { orbit: { body: 'terra', r: 90, angle: 0 } }, heading: 'prograde', dv: 5.5, accel: 1, cargo: [{ id: 'pod', name: 'Pod', mass: 0.3 }] }),
      goals: [
        { type: 'hit', body: 'luna', craft: 'pod' },
        { type: 'reach', body: 'terra', r: 110, label: 'Home' },
      ],
      par: 4.7, bounds: 3000, tMax: 1500, predict: 260, view: { x: 0, y: 0, span: 1000 },
    },
    {
      id: 'twinprobes',
      name: 'Twin Probes',
      intro: 'Two probes, two moons. Each probe only follows the path you are on when you drop it, so line up a path to one moon, drop a probe, then change course for the other and drop the second. They can land in either order. Don\'t follow them in: the carrier has to end up in a safe orbit of its own, and an orbit that crosses a moon\'s path will not stay safe. Inside Io\'s orbit is clear.',
      objective: 'Land probe A on Io and probe B on Rhea, then put the carrier in an orbit between 30 and 550 k up.',
      teaches: 'Two drops, two targets',
      bodies: [
        { id: 'terra', name: 'Terra', gm: 20000, radius: 50, color: C.blue },
        { id: 'io', name: 'Io', gm: 600, radius: 15, color: '#e8d16a', orbit: { parent: 'terra', a: 260, phase: 1.4 } },
        { id: 'rhea', name: 'Rhea', gm: 800, radius: 16, color: C.purple, orbit: { parent: 'terra', a: 460, phase: 2.6 } },
      ],
      ship: ship({ start: { orbit: { body: 'terra', r: 110, angle: 0 } }, heading: 'prograde', dv: 9.5, accel: 1, cargo: [{ id: 'a', name: 'Probe A', mass: 0.25 }, { id: 'b', name: 'Probe B', mass: 0.25 }] }),
      goals: [
        { type: 'hit', body: 'io', craft: 'a' },
        { type: 'hit', body: 'rhea', craft: 'b' },
        { type: 'orbit', body: 'terra', rMin: 80, rMax: 600 },
      ],
      par: 6.4, bounds: 2500, tMax: 1500, predict: 200, view: { x: 0, y: 0, span: 1100 },
    },
    {
      id: 'satnet',
      name: 'Constellation',
      intro: 'Three satellites cover a whole planet if they are spread evenly around it. But a dropped satellite rides right alongside you on the same orbit, so waiting does nothing. Change your lap time instead: after a drop, burn prograde so one lap takes about a third longer. When you come back around, the last satellite is a third of a lap ahead. Burn retrograde at the same spot to round off, and drop the next. Last, park the empty carrier in a graveyard orbit above the constellation, out of everyone\'s way.',
      objective: 'Spread three satellites at least 100° apart in orbits between 130 and 180 k above Terra, then park the carrier in an orbit between 230 and 350 k up.',
      teaches: 'Phasing orbits',
      bodies: [
        { id: 'terra', name: 'Terra', gm: 20000, radius: 50, color: C.blue },
      ],
      ship: ship({ start: { orbit: { body: 'terra', r: 120, angle: 0 } }, heading: 'prograde', dv: 10.0, accel: 1, cargo: [
        { id: 's1', name: 'Sat 1', mass: 0.2 }, { id: 's2', name: 'Sat 2', mass: 0.2 }, { id: 's3', name: 'Sat 3', mass: 0.2 },
      ] }),
      goals: [
        { type: 'spread', body: 'terra', crafts: ['s1', 's2', 's3'], rMin: 180, rMax: 230, minSep: 100 * Math.PI / 180 },
        { type: 'orbit', body: 'terra', rMin: 280, rMax: 400, label: 'Graveyard orbit' },
      ],
      par: 8, bounds: 2000, tMax: 1200, predict: 200, view: { x: 0, y: 0, span: 640 },
    },

    // Chapter 3 · Stacks: three or more stages, each lighter than the last.
    {
      id: 'threestages',
      name: 'Three Stages',
      intro: 'A taller rocket for a higher orbit: booster, upper stage, then the satellite. Climb and tilt over as in Reach Orbit. Each time a stage runs dry, press E to drop it and light the next one. Every stage you drop makes the rest of the rocket lighter.',
      objective: 'Put the satellite in an orbit that stays between 110 and 240 k above Atlas.',
      teaches: 'Multi-stage rockets',
      bodies: [
        { id: 'atlas', name: 'Atlas', gm: 2000, radius: 40, color: C.green, spin: 0.085 },
      ],
      ship: ship({ start: { landed: { body: 'atlas', angle: Math.PI / 2 } }, ve: 30, stack: [
        { name: 'Booster', dv: 4.5, accel: 1.8 },
        { name: 'Upper stage', dv: 4, accel: 1.0, dry: 0.5 },
        { name: 'Satellite', dv: 3, accel: 0.6, dry: 0.25 },
      ] }),
      goals: [{ type: 'orbit', body: 'atlas', rMin: 150, rMax: 280 }],
      par: 10, bounds: 2500, tMax: 1200, predict: 160, view: { x: 0, y: 0, span: 640 }, startCam: 'overview',
    },
    {
      id: 'kickstage',
      name: 'Kick Stage',
      intro: 'The upper stage throws the satellite toward a high orbit; a small kick motor rounds it off at the top. The kick motor is weak, so its burn is long: start it a little before you reach the high point so the burn is centred on it. The satellite\'s own thrusters are only for trimming.',
      objective: 'Put the satellite in an orbit between 280 and 330 k above Terra.',
      teaches: 'Apogee kick · long, weak burns',
      bodies: [
        { id: 'terra', name: 'Terra', gm: 20000, radius: 50, color: C.blue },
      ],
      ship: ship({ start: { orbit: { body: 'terra', r: 90, angle: 0 } }, heading: 'prograde', stack: [
        { name: 'Upper stage', dv: 4.0, accel: 0.8 },
        { name: 'Kick motor', dv: 2.4, accel: 0.25, dry: 0.5 },
        { name: 'Satellite', dv: 0.7, accel: 0.2, dry: 0.25 },
      ] }),
      goals: [{ type: 'orbit', body: 'terra', rMin: 330, rMax: 380 }],
      par: 6.9, bounds: 2500, tMax: 1200, predict: 220, view: { x: 0, y: 0, span: 900 },
    },
    {
      id: 'escapeprobe',
      name: 'Escape Velocity',
      intro: 'To leave a planet for good you need escape velocity: enough speed that gravity can slow you but never stop you. Three stages get you there. Launch with the spin, tilt over early and keep burning sideways: speed gained low down is worth the most.',
      objective: 'Fly the probe 860 k away from Gaia.',
      teaches: 'Escape velocity',
      bodies: [
        { id: 'gaia', name: 'Gaia', gm: 2000, radius: 40, color: C.blue, spin: 0.085 },
      ],
      ship: ship({ start: { landed: { body: 'gaia', angle: Math.PI / 2 } }, ve: 30, stack: [
        { name: 'Booster', dv: 5, accel: 2 },
        { name: 'Upper stage', dv: 4, accel: 1.2, dry: 0.5 },
        { name: 'Probe', dv: 3, accel: 0.6, dry: 0.25 },
      ] }),
      goals: [{ type: 'escape', body: 'gaia', r: 900, label: 'Escape' }],
      par: 8, bounds: 3000, tMax: 900, predict: 200, view: { x: 0, y: 0, span: 900 }, startCam: 'overview',
    },
    {
      id: 'sundiverprobe',
      name: 'Solar Probe',
      intro: 'A probe to touch the Sun\'s corona. Falling inward means cancelling almost all of your orbital speed, more than any one stage can do. Burn retrograde through all three stages, dropping each as it runs dry, until your lowest point is inside the corona ring.',
      objective: 'Fly the probe within 40 k of Sol.',
      teaches: 'Stacks for big Δv',
      bodies: [
        { id: 'sun', name: 'Sol', gm: 200000, radius: 60, color: C.sun },
      ],
      ship: ship({ start: { orbit: { body: 'sun', r: 900, angle: 0 } }, heading: 'retrograde', stack: [
        { name: 'Booster', dv: 4, accel: 1.2 },
        { name: 'Upper stage', dv: 3, accel: 0.8, dry: 0.5 },
        { name: 'Probe', dv: 2.5, accel: 0.5, dry: 0.25 },
      ] }),
      goals: [{ type: 'reach', body: 'sun', r: 100, label: 'Corona' }],
      par: 9.2, bounds: 4000, tMax: 1500, predict: 300, view: { x: 0, y: 0, span: 2000 },
    },
    {
      id: 'outerplanet',
      name: 'Outer Planet',
      intro: 'You are falling toward Rust faster than its escape speed, and in about 35 seconds you will whip past its low point and be flung back out into space. Brake there: burn retrograde as you swing through the low point, where each bit of Δv does the most. Finish the transfer stage\'s fuel first, drop it, then let the orbiter finish the capture. Neither has enough on its own, and once you are climbing away again it is too late.',
      objective: 'Put the orbiter in an orbit between 18 and 118 k above Rust.',
      teaches: 'Interplanetary orbiter',
      bodies: [
        { id: 'sun', name: 'Sol', gm: 200000, radius: 70, color: C.sun },
        { id: 'terra', name: 'Terra', gm: 6000, radius: 24, color: C.blue, orbit: { parent: 'sun', a: 800, phase: 0 } },
        { id: 'rust', name: 'Rust', gm: 4000, radius: 22, color: C.red, orbit: { parent: 'sun', a: 1400, phase: 1.4 } },
      ],
      ship: ship({ start: { conic: { body: 'rust', pe: 70, e: 1.1, nu: -1.9, angle: 0.21 } }, heading: 'retrograde', stack: [
        { name: 'Transfer stage', dv: 1.4, accel: 1.2 },
        { name: 'Orbiter', dv: 1.7, accel: 0.5, dry: 0.3 },
      ] }),
      goals: [{ type: 'orbit', body: 'rust', rMin: 40, rMax: 140 }],
      par: 2.2, bounds: 5000, tMax: 1500, predict: 300, view: { x: 0, y: 0, span: 3200 },
    },
    {
      id: 'splashdown',
      name: 'Splashdown',
      intro: 'Spent boosters fall back to the ground, so launch sites aim them at empty ocean. The splash zone here is close to the pad. Climb steeply, and drop the booster (E) when its dashed path ends in the zone: the readout says DEPLOY NOW → IMPACT. Any fuel left in it is wasted, so the satellite has to make up the difference.',
      objective: 'Drop the booster into the splash zone and put the satellite in an orbit between 20 and 160 k up.',
      teaches: 'Range safety',
      bodies: [
        { id: 'gaia', name: 'Gaia', gm: 2000, radius: 40, color: C.blue, spin: 0.085 },
      ],
      ship: ship({ start: { landed: { body: 'gaia', angle: Math.PI / 2 } }, ve: 30, stack: [
        { id: 'booster', name: 'Booster', dv: 6.5, accel: 1.8 },
        { name: 'Satellite', dv: 6.5, accel: 0.9, dry: 0.25 },
      ] }),
      goals: [
        { type: 'hit', body: 'gaia', craft: 'booster', site: { angle: 1.7, width: 0.35 }, label: 'Splash zone' },
        { type: 'orbit', body: 'gaia', rMin: 60, rMax: 200 },
      ],
      par: 8.5, bounds: 2000, tMax: 900, predict: 120, view: { x: 0, y: 0, span: 420 }, startCam: 'overview',
    },

    // Chapter 4 · Debris: everything you drop keeps flying.
    {
      id: 'clearstation',
      name: 'Clear the Station',
      intro: 'Kepler Station orbits just below you, and spent stages are dangerous: once dropped they drift forever. A booster dropped right here sinks into a lower orbit and drifts straight into the station. Even a near miss doesn\'t count: if the stage\'s orbit crosses the station\'s, they meet eventually. Burn the booster first so its leftover orbit stays clear of the station\'s, then deploy and raise the satellite. The red dashed line shows where a dropped stage will go.',
      objective: 'Put the satellite in an orbit between 210 and 290 k up without your spent booster hitting the station.',
      teaches: 'Debris hazards',
      bodies: [
        { id: 'terra', name: 'Terra', gm: 20000, radius: 50, color: C.blue },
        { id: 'kepler', name: 'Kepler Station', gm: 0, radius: 4, color: C.station, kind: 'station', protect: true, protectRadius: 15, orbit: { parent: 'terra', a: 171, phase: -0.397 } },
      ],
      ship: ship({ start: { orbit: { body: 'terra', r: 200, angle: 0 } }, heading: 'prograde', stack: [
        { name: 'Booster', dv: 0.9, accel: 0.8 },
        { name: 'Satellite', dv: 2.5, accel: 0.6, dry: 0.3 },
      ] }),
      goals: [{ type: 'orbit', body: 'terra', rMin: 260, rMax: 340 }],
      par: 2, bounds: 2000, tMax: 1200, predict: 160, view: { x: 0, y: 0, span: 760 },
    },
    {
      id: 'busyorbit',
      name: 'Busy Orbit',
      intro: 'Orbital Lab circles Gaia 70 k up, right where a normal launch leaves its booster. Your booster is strong enough to reach orbit on its own, and a booster left in an orbit that crosses the lab\'s will hit it sooner or later. Drop it while it will still fall back to Gaia, or carry it to an orbit that stays clear of the lab\'s, then raise the satellite.',
      objective: 'Put the satellite in an orbit between 120 and 190 k up without leaving the booster on a path that hits Orbital Lab.',
      teaches: 'Where your booster ends up',
      bodies: [
        { id: 'gaia', name: 'Gaia', gm: 2000, radius: 40, color: C.blue, spin: 0.085 },
        { id: 'lab', name: 'Orbital Lab', gm: 0, radius: 4, color: C.station, kind: 'station', protect: true, protectRadius: 12, orbit: { parent: 'gaia', a: 110, phase: 2.4 } },
      ],
      ship: ship({ start: { landed: { body: 'gaia', angle: Math.PI / 2 } }, ve: 30, stack: [
        { name: 'Booster', dv: 8, accel: 1.8 },
        { name: 'Satellite', dv: 4, accel: 0.8, dry: 0.25 },
      ] }),
      goals: [{ type: 'orbit', body: 'gaia', rMin: 160, rMax: 230 }],
      par: 8, bounds: 2000, tMax: 900, predict: 140, view: { x: 0, y: 0, span: 520 }, startCam: 'overview',
    },
    {
      id: 'leavenojunk',
      name: 'Leave No Junk',
      intro: 'You are diving past Terra faster than escape speed: in about 40 seconds you reach your low point, and after that you are gone for good. Brake there with the upper stage, retrograde, until your high point is down at the band. Then deal with the junk: space agencies now have to bring spent upper stages down. At the top, burn retrograde until your path dips into Terra, turn back to prograde and drop the stage. The separation spring pushes it down toward Terra, where it burns up, while the satellite rounds off the orbit on its own engine.',
      objective: 'Make the upper stage reenter Terra, and put the satellite in an orbit between 170 and 230 k up.',
      teaches: 'Deorbiting the upper stage',
      bodies: [
        { id: 'terra', name: 'Terra', gm: 20000, radius: 50, color: C.blue },
      ],
      ship: ship({ start: { conic: { body: 'terra', pe: 100, e: 1.02, nu: -2.14, angle: 0 } }, heading: 'retrograde', stack: [
        { id: 'upper', name: 'Upper stage', dv: 6.5, accel: 0.8 },
        { name: 'Satellite', dv: 6.0, accel: 0.9, dry: 0.3 },
      ] }),
      goals: [
        { type: 'hit', body: 'terra', craft: 'upper', deorbit: true },
        { type: 'orbit', body: 'terra', rMin: 220, rMax: 280 },
      ],
      par: 8.2, bounds: 2000, tMax: 1200, predict: 200, view: { x: 0, y: 0, span: 640 },
    },
    {
      id: 'fueldepot',
      name: 'Fuel Depot',
      intro: 'The customer wants a high orbit, higher than your tanks can reach. A fuel canister circles 200 k up: time your climb so your path passes through it (it glows green when it will), top up, and keep going.',
      objective: 'Put the satellite in an orbit between 370 and 430 k above Terra.',
      teaches: 'Pickups on the way up',
      bodies: [
        { id: 'terra', name: 'Terra', gm: 20000, radius: 50, color: C.blue },
        { id: 'canister', name: 'Fuel', gm: 0, radius: 7, color: '#ffb35a', kind: 'fuel', pickup: true, dv: 3, orbit: { parent: 'terra', a: 250, phase: 1.6 } },
      ],
      ship: ship({ start: { orbit: { body: 'terra', r: 100, angle: 0 } }, heading: 'prograde', stack: [
        { name: 'Transfer stage', dv: 3.5, accel: 1.0 },
        { name: 'Satellite', dv: 2, accel: 0.5, dry: 0.3 },
      ] }),
      goals: [{ type: 'orbit', body: 'terra', rMin: 420, rMax: 480 }],
      par: 7.2, bounds: 2500, tMax: 1500, predict: 260, view: { x: 0, y: 0, span: 1100 },
    },
    {
      id: 'trojanrelay',
      name: 'Relay Pair',
      intro: 'Two relays for Vesta\'s Lagrange points, where anything parked rides along with Vesta forever. You start at L4, 60° ahead of Vesta: drop the first relay right away. Vesta sits between the two points. Either climb well above its orbit (a nudge too small leaves you drifting into Vesta: watch the dashed path) to drift back to L5, or drop lower to race ahead the long way round. Match L5\'s motion and drop the second relay, then head down to a working orbit.',
      objective: 'Park one relay at L4 and one at L5, each staying within 40 k for 30 s, then return to an orbit between 100 and 250 k up.',
      teaches: 'Lagrange drops',
      bodies: [
        { id: 'terra', name: 'Terra', gm: 20000, radius: 50, color: C.blue },
        { id: 'vesta', name: 'Vesta', gm: 200, radius: 10, color: C.tan, orbit: { parent: 'terra', a: 400, phase: 0 } },
      ],
      ship: ship({ start: { orbit: { body: 'terra', r: 400, angle: Math.PI / 3 } }, heading: 'prograde', dv: 6, accel: 0.8, cargo: [
        { id: 'r4', name: 'Relay L4', mass: 0.2 }, { id: 'r5', name: 'Relay L5', mass: 0.2 },
      ] }),
      goals: [
        { type: 'hold', craft: 'r4', lagrange: { body: 'vesta', lead: Math.PI / 3 }, r: 40, hold: 30, label: 'L4' },
        { type: 'hold', craft: 'r5', lagrange: { body: 'vesta', lead: -Math.PI / 3 }, r: 40, hold: 30, label: 'L5' },
        { type: 'orbit', body: 'terra', rMin: 150, rMax: 300 },
      ],
      par: 4.5, bounds: 2500, tMax: 1500, predict: 400, view: { x: 0, y: 0, span: 1000 },
    },
    {
      id: 'junkyard',
      name: 'Junkyard',
      intro: 'Two weather satellites already circle Gaia, at 60 and 130 k up. Your three-stage rocket is going higher, and no spent stage may be left on an orbit that crosses theirs. The booster falls back by itself. The upper stage is the problem: drop it while its path still falls back to Gaia, or only once its whole orbit is above 140 k.',
      objective: 'Put the satellite in an orbit between 190 and 260 k up without endangering the weather satellites.',
      teaches: 'Planning every drop',
      bodies: [
        { id: 'gaia', name: 'Gaia', gm: 2000, radius: 40, color: C.blue, spin: 0.085 },
        { id: 'w1', name: 'Weather 1', gm: 0, radius: 4, color: C.station, kind: 'station', protect: true, protectRadius: 10, orbit: { parent: 'gaia', a: 100, phase: 0.6 } },
        { id: 'w2', name: 'Weather 2', gm: 0, radius: 4, color: C.station, kind: 'station', protect: true, protectRadius: 10, orbit: { parent: 'gaia', a: 170, phase: 3.5 } },
      ],
      ship: ship({ start: { landed: { body: 'gaia', angle: Math.PI / 2 } }, ve: 30, stack: [
        { name: 'Booster', dv: 5, accel: 1.8 },
        { name: 'Upper stage', dv: 4.5, accel: 1.0, dry: 0.5 },
        { name: 'Satellite', dv: 3, accel: 0.6, dry: 0.25 },
      ] }),
      goals: [{ type: 'orbit', body: 'gaia', rMin: 230, rMax: 300 }],
      par: 8.5, bounds: 2500, tMax: 1200, predict: 160, view: { x: 0, y: 0, span: 700 }, startCam: 'overview',
    },

    // Chapter 5 · Grand missions: everything together.
    {
      id: 'apollo',
      name: 'Lander and Orbiter',
      intro: 'One ship, two jobs. Fly to Luna with the lander aboard. On the way in, drop it on a path that ends in the landing zone (Luna turns, so the zone moves), then steer yourself off the collision course and brake into orbit to relay its signal home.',
      objective: 'Land the lander in the zone on Luna, then orbit Luna between 12 and 82 k up.',
      teaches: 'Targeted drop + capture',
      bodies: [
        { id: 'terra', name: 'Terra', gm: 20000, radius: 50, color: C.blue },
        { id: 'luna', name: 'Luna', gm: 1500, radius: 18, color: C.grey, spin: 0.02, orbit: { parent: 'terra', a: 420, phase: 2.2 } },
      ],
      ship: ship({ start: { orbit: { body: 'terra', r: 90, angle: 0 } }, heading: 'prograde', dv: 8.5, accel: 1, cargo: [{ id: 'lander', name: 'Lander', mass: 0.4 }] }),
      goals: [
        { type: 'hit', body: 'luna', craft: 'lander', site: { angle: 2.3, width: 1.0 }, label: 'Landing zone' },
        { type: 'orbit', body: 'luna', rMin: 30, rMax: 100 },
      ],
      par: 6.8, bounds: 2500, tMax: 1500, predict: 200, view: { x: 0, y: 0, span: 1000 },
    },
    {
      id: 'cometprobe',
      name: 'Deep Impact',
      intro: 'Comet Iris on its long, eccentric orbit. Get on a collision course, release the impactor, then nudge yourself aside so you sail past just behind it and photograph the crater. The flyby only counts after the impact.',
      objective: 'Crash the impactor into Iris, then fly within 106 k of the comet.',
      teaches: 'Impactor + flyby',
      bodies: [
        { id: 'sun', name: 'Sol', gm: 400000, radius: 70, color: C.sun },
        { id: 'iris', name: 'Comet Iris', gm: 40, radius: 14, color: C.comet, kind: 'comet', orbit: { parent: 'sun', a: 1000, e: 0.6, phase: 3.6, argp: 0.6 } },
      ],
      ship: ship({ start: { orbit: { body: 'sun', r: 300, angle: 0 } }, heading: 'prograde', dv: 6, accel: 1, cargo: [{ id: 'impactor', name: 'Impactor', mass: 0.3 }] }),
      goals: [
        { type: 'hit', body: 'iris', craft: 'impactor' },
        { type: 'reach', body: 'iris', r: 120, label: 'Flyby' },
      ],
      par: 3.2, bounds: 5000, tMax: 3000, predict: 400, view: { x: -300, y: -300, span: 3400 },
    },
    {
      id: 'voyager',
      name: 'Voyager',
      intro: 'The probe is bound for deep space, far beyond what your fuel can reach directly. Use the transfer stage to fly close behind Goliath and let it fling you outward, then drop the stage and spend the probe\'s fuel where it counts: low and fast.',
      objective: 'Send the probe 1550 k away from Terra.',
      teaches: 'Gravity assist with a stack',
      bodies: [
        { id: 'terra', name: 'Terra', gm: 20000, radius: 50, color: C.blue },
        { id: 'goliath', name: 'Goliath', gm: 5000, radius: 26, color: C.tan, orbit: { parent: 'terra', a: 350, phase: 2.0 } },
      ],
      ship: ship({ start: { orbit: { body: 'terra', r: 90, angle: 0 } }, heading: 'prograde', stack: [
        { name: 'Transfer stage', dv: 3, accel: 1 },
        { name: 'Probe', dv: 1.5, accel: 0.4, dry: 0.3 },
      ] }),
      goals: [{ type: 'escape', body: 'terra', r: 1600, label: 'Deep space' }],
      par: 3.6, bounds: 3500, tMax: 1500, predict: 300, view: { x: 0, y: 0, span: 2400 },
    },
    {
      id: 'moonnet',
      name: 'Moon Network',
      intro: 'A relay for each moon, so the far side of both can talk to Terra. Fly to Luna, brake into orbit and drop the first relay. Then break out of Luna\'s orbit in the direction Luna moves, cross to Selene, brake into orbit and drop the second. Finally, crash the empty carrier into Selene so it can\'t drift into your relays.',
      objective: 'Leave one relay orbiting Luna (9–54 k up) and one orbiting Selene (9–84 k up), then crash the carrier into Selene.',
      teaches: 'Multi-stop delivery',
      bodies: [
        { id: 'terra', name: 'Terra', gm: 20000, radius: 50, color: C.blue },
        { id: 'luna', name: 'Luna', gm: 1500, radius: 16, color: C.grey, orbit: { parent: 'terra', a: 300, phase: 2.0 } },
        { id: 'selene', name: 'Selene', gm: 1500, radius: 16, color: C.purple, orbit: { parent: 'terra', a: 520, phase: 4.0 } },
      ],
      ship: ship({ start: { orbit: { body: 'terra', r: 110, angle: 0 } }, heading: 'prograde', dv: 12.5, accel: 1, cargo: [
        { id: 'ra', name: 'Relay A', mass: 0.25 }, { id: 'rb', name: 'Relay B', mass: 0.25 },
      ] }),
      goals: [
        { type: 'orbit', body: 'luna', craft: 'ra', rMin: 25, rMax: 70 },
        { type: 'orbit', body: 'selene', craft: 'rb', rMin: 25, rMax: 100 },
        { type: 'hit', body: 'selene', deorbit: true },
      ],
      par: 8.9, bounds: 2500, tMax: 3000, predict: 260, view: { x: 0, y: 0, span: 1300 },
    },
    {
      id: 'beltsurvey',
      name: 'Belt Survey',
      intro: 'You are swinging past Sol fast enough to leave it for good, and your path crosses the belt only once: Ceres in about 30 seconds, Pallas some 15 seconds after. Two asteroids worth a closer look, and you get one pass at each. Probes have no engines and asteroids have almost no gravity, so each drop has to be dead on. Your path already runs close to both: nudge it sideways until it ends on Ceres, drop probe A, then nudge it onto Pallas and drop probe B. Nudge yourself clear each time, and the carrier sails on out of the system.',
      objective: 'Crash probe A into Ceres and probe B into Pallas, then fly the carrier out past 940 k from Sol.',
      teaches: 'Precision drops on small targets',
      bodies: [
        { id: 'sun', name: 'Sol', gm: 200000, radius: 60, color: C.sun },
        { id: 'ceres', name: 'Ceres', kind: 'rock', noRail: false, gm: 0, radius: 20, color: '#b9ad98', orbit: { parent: 'sun', a: 650, phase: 0.344 } },
        { id: 'pallas', name: 'Pallas', kind: 'rock', noRail: false, gm: 0, radius: 20, color: '#a7b4c4', orbit: { parent: 'sun', a: 860, phase: 0.653 } },
        ...belt('sun', 30, 690, 820, 977),
      ],
      ship: ship({ start: { conic: { body: 'sun', pe: 450, e: 1.0, nu: -0.6, angle: 0 } }, heading: 'prograde', dv: 1.5, accel: 1.2, cargo: [
        { id: 'pa', name: 'Probe A', mass: 0.2 }, { id: 'pb', name: 'Probe B', mass: 0.2 },
      ] }),
      goals: [
        { type: 'hit', body: 'ceres', craft: 'pa' },
        { type: 'hit', body: 'pallas', craft: 'pb' },
        { type: 'escape', body: 'sun', r: 1000, label: 'Beyond the belt' },
      ],
      par: 0.9, bounds: 4000, tMax: 900, predict: 400, view: { x: 0, y: 0, span: 2200 },
    },
    {
      id: 'granddeploy',
      name: 'Grand Deployment',
      intro: 'The big one: launch a carrier with three satellites past a busy orbit and spread them into a constellation. Mind Orbital Lab at 70 k up when you drop the booster (remember the separation spring pushes it the opposite way from your nose). Then circularise in the band, drop a satellite, and use phasing laps (a third longer each) to space out the other two. Then bring the empty carrier down into Gaia, without hitting the lab on the way.',
      objective: 'Spread three satellites at least 100° apart in orbits between 130 and 190 k above Gaia, then deorbit the carrier, without endangering Orbital Lab.',
      teaches: 'Everything at once',
      bodies: [
        { id: 'gaia', name: 'Gaia', gm: 2000, radius: 40, color: C.blue, spin: 0.085 },
        { id: 'lab', name: 'Orbital Lab', gm: 0, radius: 4, color: C.station, kind: 'station', protect: true, protectRadius: 12, orbit: { parent: 'gaia', a: 110, phase: 2.4 } },
      ],
      ship: ship({ start: { landed: { body: 'gaia', angle: Math.PI / 2 } }, ve: 30, stack: [
        { name: 'Booster', dv: 8, accel: 1.8 },
        { name: 'Carrier', dv: 5, accel: 0.8, dry: 0.4 },
      ], cargo: [
        { id: 'g1', name: 'Sat 1', mass: 0.15 }, { id: 'g2', name: 'Sat 2', mass: 0.15 }, { id: 'g3', name: 'Sat 3', mass: 0.15 },
      ] }),
      goals: [
        { type: 'spread', body: 'gaia', crafts: ['g1', 'g2', 'g3'], rMin: 170, rMax: 230, minSep: 100 * Math.PI / 180 },
        { type: 'hit', body: 'gaia', deorbit: true },
      ],
      par: 10.8, bounds: 2500, tMax: 2600, predict: 200, view: { x: 0, y: 0, span: 560 }, startCam: 'overview',
    },
  ];
  for (const L of WORLD2) L.world = 2;
  LEVELS.push(...WORLD2);

  // World 3: No-Fly Zones. Keep-out zones (ship only, or closed to
  // everything: zone 'all'), weaving through rocks and zone fields, and
  // side-thruster budgets that make every flip count.
  // ---- BEGIN WORLD 3 (generated by tools/w3/build.js from tools/w3/ch*.js; edit those) ----
  const WORLD3 = [
    // Chapter: Keep Out
    {
      "id": "nofly",
      "name": "No-Fly Zone",
      "intro": "A guard satellite circles between your low orbit and the high orbit you need, inside a red keep-out zone that moves with it. Your dashed path turns red where it would cross the zone. Wait until the guard has gone by, then burn prograde to climb and round off your orbit at the top.",
      "objective": "Orbit Terra between 230 and 310 k up without entering the guard's keep-out zone.",
      "teaches": "Keep-out zones",
      "bodies": [
        {
          "id": "terra",
          "name": "Terra",
          "gm": 20000,
          "radius": 50,
          "color": "#4f8fe0"
        },
        {
          "id": "guard",
          "name": "Guard",
          "gm": 0,
          "radius": 4,
          "color": "#e6e6f0",
          "kind": "station",
          "keepOut": 60,
          "orbit": {
            "parent": "terra",
            "a": 210,
            "phase": 1.2
          }
        }
      ],
      "ship": {
        "start": {
          "orbit": {
            "body": "terra",
            "r": 120,
            "angle": 0
          }
        },
        "heading": "prograde",
        "stages": [
          {
            "dryMass": 1,
            "fuel": 1.2255409284924679,
            "thrust": 2.225540928492468,
            "ve": 10
          }
        ],
        "cargo": [],
        "rcs": {
          "fuel": 60,
          "accel": 1.2,
          "maxRate": 1.6
        },
        "canRotate": true
      },
      "goals": [
        {
          "type": "orbit",
          "body": "terra",
          "rMin": 280,
          "rMax": 360
        }
      ],
      "par": 5,
      "bounds": 2000,
      "tMax": 1200,
      "predict": 200,
      "view": {
        "x": 0,
        "y": 0,
        "span": 800
      }
    },
    {
      "id": "patrol",
      "name": "Patrol",
      "intro": "Three guard satellites now patrol the orbit between you and the high orbit you need, each inside a red keep-out zone that moves with it. The gaps between them are narrower, and the climb has to fit through one all the way up. Watch where your dashed path turns red, wait for a gap, then climb through it and round off your orbit up top.",
      "objective": "Orbit Terra between 250 and 310 k up without entering any keep-out zone.",
      "teaches": "Moving keep-out zones",
      "bodies": [
        {
          "id": "terra",
          "name": "Terra",
          "gm": 20000,
          "radius": 50,
          "color": "#4f8fe0"
        },
        {
          "id": "guard1",
          "name": "Guard 1",
          "gm": 0,
          "radius": 4,
          "color": "#e6e6f0",
          "kind": "station",
          "keepOut": 55,
          "orbit": {
            "parent": "terra",
            "a": 220,
            "phase": 1.2
          }
        },
        {
          "id": "guard2",
          "name": "Guard 2",
          "gm": 0,
          "radius": 4,
          "color": "#e6e6f0",
          "kind": "station",
          "keepOut": 55,
          "orbit": {
            "parent": "terra",
            "a": 220,
            "phase": 3.294395102393195
          }
        },
        {
          "id": "guard3",
          "name": "Guard 3",
          "gm": 0,
          "radius": 4,
          "color": "#e6e6f0",
          "kind": "station",
          "keepOut": 55,
          "orbit": {
            "parent": "terra",
            "a": 220,
            "phase": 5.388790204786391
          }
        }
      ],
      "ship": {
        "start": {
          "orbit": {
            "body": "terra",
            "r": 120,
            "angle": 0
          }
        },
        "heading": "prograde",
        "stages": [
          {
            "dryMass": 1,
            "fuel": 1.1170000166126748,
            "thrust": 2.117000016612675,
            "ve": 10
          }
        ],
        "cargo": [],
        "rcs": {
          "fuel": 60,
          "accel": 1.2,
          "maxRate": 1.6
        },
        "canRotate": true
      },
      "goals": [
        {
          "type": "orbit",
          "body": "terra",
          "rMin": 300,
          "rMax": 360
        }
      ],
      "par": 5.3,
      "bounds": 2000,
      "tMax": 1500,
      "predict": 200,
      "view": {
        "x": 0,
        "y": 0,
        "span": 800
      }
    },
    {
      "id": "supplyrun",
      "name": "Supply Run",
      "intro": "You are already coasting up to Haven Station, on a path that carries you into its red keep-out zone in about half a minute. The pod is on the right path, you are not: drop it (E) soon so it drifts in on its own, then brake away before the zone and settle into a lower orbit. The later you drop, the harder you have to brake.",
      "objective": "Deliver the pod to Haven Station without entering the keep-out zone, then orbit Terra between 50 and 200 k up.",
      "teaches": "Dropping cargo into a keep-out zone",
      "bodies": [
        {
          "id": "terra",
          "name": "Terra",
          "gm": 20000,
          "radius": 50,
          "color": "#4f8fe0"
        },
        {
          "id": "haven",
          "name": "Haven Station",
          "gm": 0,
          "radius": 4,
          "color": "#e6e6f0",
          "kind": "station",
          "keepOut": 45,
          "orbit": {
            "parent": "terra",
            "a": 300,
            "phase": 1.47
          }
        }
      ],
      "ship": {
        "start": {
          "conic": {
            "body": "terra",
            "pe": 150,
            "e": 0.33,
            "nu": 1,
            "angle": 0
          }
        },
        "heading": "prograde",
        "stages": [
          {
            "dryMass": 1,
            "fuel": 0.13672219349834203,
            "thrust": 1.436722193498342,
            "ve": 10
          }
        ],
        "cargo": [
          {
            "id": "pod",
            "name": "Pod",
            "mass": 0.3
          }
        ],
        "rcs": {
          "fuel": 60,
          "accel": 1.2,
          "maxRate": 1.6
        },
        "canRotate": true
      },
      "goals": [
        {
          "type": "reach",
          "body": "haven",
          "craft": "pod",
          "r": 12,
          "label": "Docking arm"
        },
        {
          "type": "orbit",
          "body": "terra",
          "rMin": 100,
          "rMax": 250
        }
      ],
      "par": 0.6,
      "bounds": 2000,
      "tMax": 600,
      "predict": 200,
      "view": {
        "x": 0,
        "y": 0,
        "span": 760
      }
    },
    {
      "id": "wideberth",
      "name": "Wide Berth",
      "intro": "Slingshot again, but Goliath now has a radiation belt: no ship may come inside its red keep-out zone. A wider pass behind Goliath still bends your path, just less, so you need a little more speed going in.",
      "objective": "Fly through the Jump Gate without entering Goliath's keep-out zone.",
      "teaches": "Gravity assist around a keep-out zone",
      "bodies": [
        {
          "id": "terra",
          "name": "Terra",
          "gm": 20000,
          "radius": 50,
          "color": "#4f8fe0"
        },
        {
          "id": "goliath",
          "name": "Goliath",
          "gm": 5000,
          "radius": 26,
          "color": "#d8b67a",
          "keepOut": 110,
          "orbit": {
            "parent": "terra",
            "a": 350,
            "phase": 2
          }
        }
      ],
      "ship": {
        "start": {
          "orbit": {
            "body": "terra",
            "r": 90,
            "angle": 0
          }
        },
        "heading": "prograde",
        "stages": [
          {
            "dryMass": 1,
            "fuel": 0.7332530178673953,
            "thrust": 1.7332530178673953,
            "ve": 10
          }
        ],
        "cargo": [],
        "rcs": {
          "fuel": 60,
          "accel": 1.2,
          "maxRate": 1.6
        },
        "canRotate": true
      },
      "goals": [
        {
          "type": "reach",
          "x": -1500,
          "y": 0,
          "r": 120,
          "label": "Jump Gate"
        }
      ],
      "par": 3.7,
      "bounds": 3500,
      "tMax": 1800,
      "predict": 300,
      "view": {
        "x": -500,
        "y": 0,
        "span": 2400
      }
    },
    {
      "id": "hotmoon",
      "name": "Hot Moon",
      "intro": "You are falling toward Luna and will plunge into its radiation belt in under 20 seconds: no ship may come inside the red keep-out zone. Act now. Burn early to swing your closest pass out past the zone (braking and pushing sideways at once works well), then burn retrograde at closest approach to get captured. Press V to view your path relative to Luna.",
      "objective": "Get captured into an orbit around Luna that stays between 32 and 62 k up, without entering its keep-out zone.",
      "teaches": "Capture outside a keep-out zone",
      "bodies": [
        {
          "id": "terra",
          "name": "Terra",
          "gm": 20000,
          "radius": 50,
          "color": "#4f8fe0"
        },
        {
          "id": "luna",
          "name": "Luna",
          "gm": 1500,
          "radius": 18,
          "color": "#b8bcc6",
          "keepOut": 40,
          "orbit": {
            "parent": "terra",
            "a": 400,
            "phase": 0
          }
        }
      ],
      "ship": {
        "start": {
          "conic": {
            "body": "luna",
            "pe": 20,
            "e": 1.105,
            "nu": -2.28,
            "angle": 4
          }
        },
        "heading": "prograde",
        "stages": [
          {
            "dryMass": 1,
            "fuel": 0.750672500296101,
            "thrust": 1.750672500296101,
            "ve": 10
          }
        ],
        "cargo": [],
        "rcs": {
          "fuel": 60,
          "accel": 1.2,
          "maxRate": 1.6
        },
        "canRotate": true
      },
      "goals": [
        {
          "type": "orbit",
          "body": "luna",
          "rMin": 50,
          "rMax": 80
        }
      ],
      "par": 3.8,
      "bounds": 2500,
      "tMax": 400,
      "predict": 160,
      "view": {
        "x": 400,
        "y": 0,
        "span": 600
      }
    },
    {
      "id": "crowdedtrojans",
      "name": "Crowded Trojans",
      "intro": "You share Luna's orbit just ahead of its L4 point, slowly drifting back toward it, but L4 has filled with a debris cloud nobody may enter. Park at L5, 60° behind Luna, instead. A higher orbit drifts you backwards, a lower one forwards: pick the way round that keeps you out of the cloud.",
      "objective": "Park at L5: stay within 40 k of it, moving with it, for 30 s, without entering the debris cloud.",
      "teaches": "Choosing the direction of drift",
      "bodies": [
        {
          "id": "terra",
          "name": "Terra",
          "gm": 20000,
          "radius": 50,
          "color": "#4f8fe0"
        },
        {
          "id": "luna",
          "name": "Luna",
          "gm": 30,
          "radius": 14,
          "color": "#b8bcc6",
          "orbit": {
            "parent": "terra",
            "a": 400,
            "phase": 0
          }
        },
        {
          "id": "cloud",
          "name": "Debris Cloud",
          "gm": 0,
          "radius": 6,
          "color": "#a89f91",
          "kind": "station",
          "keepOut": 70,
          "orbit": {
            "parent": "terra",
            "a": 400,
            "phase": 1.0471975511965976,
            "mu": 20030
          }
        }
      ],
      "ship": {
        "start": {
          "orbit": {
            "body": "terra",
            "r": 400,
            "angle": 1.75
          }
        },
        "heading": "prograde",
        "stages": [
          {
            "dryMass": 1,
            "fuel": 0.16183424272828306,
            "thrust": 0.9294673941826265,
            "ve": 10
          }
        ],
        "cargo": [],
        "rcs": {
          "fuel": 60,
          "accel": 1.2,
          "maxRate": 1.6
        },
        "canRotate": true
      },
      "goals": [
        {
          "type": "hold",
          "lagrange": {
            "body": "luna",
            "lead": -1.0471975511965976
          },
          "r": 40,
          "relVel": 0.2,
          "hold": 30,
          "label": "L5"
        }
      ],
      "par": 0.9,
      "bounds": 2500,
      "tMax": 2400,
      "predict": 400,
      "view": {
        "x": 0,
        "y": 0,
        "span": 1000
      }
    },
    // Chapter: Weaving
    {
      "id": "asteroidrun",
      "name": "Asteroid Run",
      "intro": "A ring of tumbling rocks circles Terra between your low orbit and the one you need. Climb through Gate 1 and Gate 2 in order, then round off your orbit above the rocks. The gates line up with your climb once a lap, but the rocks drift at their own pace: if the dashed path shows a CRASH mark, wait a lap and look again.",
      "objective": "Fly through Gates 1 and 2, then orbit Terra between 230 and 270 k up.",
      "teaches": "Weaving through orbiting rocks",
      "bodies": [
        {
          "id": "terra",
          "name": "Terra",
          "gm": 20000,
          "radius": 50,
          "color": "#4f8fe0"
        },
        {
          "id": "rock0",
          "name": "Asteroid",
          "kind": "rock",
          "noRail": true,
          "gm": 0,
          "radius": 7.001620058436701,
          "color": "#8d8478",
          "orbit": {
            "parent": "terra",
            "a": 182.0295301834259,
            "phase": 2.3808397221252258
          }
        },
        {
          "id": "rock1",
          "name": "Asteroid",
          "kind": "rock",
          "noRail": true,
          "gm": 0,
          "radius": 11.940577308154003,
          "color": "#8d8478",
          "orbit": {
            "parent": "terra",
            "a": 200.29171683839138,
            "phase": 0.22657973950112498
          }
        },
        {
          "id": "rock2",
          "name": "Asteroid",
          "kind": "rock",
          "noRail": true,
          "gm": 0,
          "radius": 7.738235556398628,
          "color": "#8d8478",
          "orbit": {
            "parent": "terra",
            "a": 229.11107903770687,
            "phase": 3.9195599088737745
          }
        },
        {
          "id": "rock3",
          "name": "Asteroid",
          "kind": "rock",
          "noRail": true,
          "gm": 0,
          "radius": 11.481429459751318,
          "color": "#8d8478",
          "orbit": {
            "parent": "terra",
            "a": 245.6438225813414,
            "phase": 5.947515918600191
          }
        },
        {
          "id": "rock4",
          "name": "Asteroid",
          "kind": "rock",
          "noRail": true,
          "gm": 0,
          "radius": 8.009826645259665,
          "color": "#8d8478",
          "orbit": {
            "parent": "terra",
            "a": 243.61268337052906,
            "phase": 1.4427299684402488
          }
        },
        {
          "id": "rock5",
          "name": "Asteroid",
          "kind": "rock",
          "noRail": true,
          "gm": 0,
          "radius": 8.647940020378652,
          "color": "#8d8478",
          "orbit": {
            "parent": "terra",
            "a": 214.9148667021258,
            "phase": 1.1124900013577228
          }
        },
        {
          "id": "rock6",
          "name": "Asteroid",
          "kind": "rock",
          "noRail": true,
          "gm": 0,
          "radius": 14.367039706263244,
          "color": "#8d8478",
          "orbit": {
            "parent": "terra",
            "a": 222.9897170341526,
            "phase": 3.783592270721143
          }
        },
        {
          "id": "rock7",
          "name": "Asteroid",
          "kind": "rock",
          "noRail": true,
          "gm": 0,
          "radius": 14.161951458622678,
          "color": "#8d8478",
          "orbit": {
            "parent": "terra",
            "a": 223.71702285656568,
            "phase": 2.5135215467918637
          }
        },
        {
          "id": "rock8",
          "name": "Asteroid",
          "kind": "rock",
          "noRail": true,
          "gm": 0,
          "radius": 11.156546335274609,
          "color": "#8d8478",
          "orbit": {
            "parent": "terra",
            "a": 189.54895075855262,
            "phase": 0.7237757444790883
          }
        },
        {
          "id": "rock9",
          "name": "Asteroid",
          "kind": "rock",
          "noRail": true,
          "gm": 0,
          "radius": 7.361225195862923,
          "color": "#8d8478",
          "orbit": {
            "parent": "terra",
            "a": 225.4388166058058,
            "phase": 0.8003752177045648
          }
        },
        {
          "id": "rock10",
          "name": "Asteroid",
          "kind": "rock",
          "noRail": true,
          "gm": 0,
          "radius": 15.436411911359249,
          "color": "#8d8478",
          "orbit": {
            "parent": "terra",
            "a": 222.4443930212615,
            "phase": 0.22882641009073337
          }
        },
        {
          "id": "rock11",
          "name": "Asteroid",
          "kind": "rock",
          "noRail": true,
          "gm": 0,
          "radius": 7.825154337484927,
          "color": "#8d8478",
          "orbit": {
            "parent": "terra",
            "a": 254.3906676370607,
            "phase": 3.4519015892212916
          }
        },
        {
          "id": "rock12",
          "name": "Asteroid",
          "kind": "rock",
          "noRail": true,
          "gm": 0,
          "radius": 11.956183552721601,
          "color": "#8d8478",
          "orbit": {
            "parent": "terra",
            "a": 211.79529415061478,
            "phase": 4.987968654072572
          }
        },
        {
          "id": "rock13",
          "name": "Asteroid",
          "kind": "rock",
          "noRail": true,
          "gm": 0,
          "radius": 10.625104840204635,
          "color": "#8d8478",
          "orbit": {
            "parent": "terra",
            "a": 234.55154950476788,
            "phase": 3.761470245879712
          }
        },
        {
          "id": "rock14",
          "name": "Asteroid",
          "kind": "rock",
          "noRail": true,
          "gm": 0,
          "radius": 12.59070296054273,
          "color": "#8d8478",
          "orbit": {
            "parent": "terra",
            "a": 206.1747363704139,
            "phase": 6.1884802331461595
          }
        },
        {
          "id": "rock15",
          "name": "Asteroid",
          "kind": "rock",
          "noRail": true,
          "gm": 0,
          "radius": 13.045977770372284,
          "color": "#8d8478",
          "orbit": {
            "parent": "terra",
            "a": 222.20788130639488,
            "phase": 2.188206979114286
          }
        }
      ],
      "ship": {
        "start": {
          "orbit": {
            "body": "terra",
            "r": 110,
            "angle": 0
          }
        },
        "heading": "prograde",
        "stages": [
          {
            "dryMass": 1,
            "fuel": 1.2255409284924679,
            "thrust": 2.225540928492468,
            "ve": 10
          }
        ],
        "cargo": [],
        "rcs": {
          "fuel": 60,
          "accel": 1.2,
          "maxRate": 1.6
        },
        "canRotate": true
      },
      "goals": [
        {
          "type": "reach",
          "x": -35,
          "y": 162,
          "r": 25,
          "label": "Gate 1"
        },
        {
          "type": "reach",
          "x": -174,
          "y": 151,
          "r": 25,
          "label": "Gate 2"
        },
        {
          "type": "orbit",
          "body": "terra",
          "rMin": 280,
          "rMax": 320
        }
      ],
      "par": 5.5,
      "bounds": 2000,
      "tMax": 600,
      "predict": 200,
      "view": {
        "x": 0,
        "y": 0,
        "span": 760
      }
    },
    {
      "id": "debriscloud",
      "name": "Debris Cloud",
      "intro": "Your stretched orbit is about to carry you up into a ring of drifting debris clouds, and no ship may enter one: coast to your high point and you are in one. Use the low point coming up to go for Luna, and pick the moment and the push so your climb crosses the ring in a gap. Watch where the dashed path turns red: a full Moon Shot burn right away runs straight into a cloud.",
      "objective": "Impact Luna before your orbit carries you into a debris cloud.",
      "teaches": "Timing a transfer through a gap",
      "bodies": [
        {
          "id": "terra",
          "name": "Terra",
          "gm": 20000,
          "radius": 50,
          "color": "#4f8fe0"
        },
        {
          "id": "luna",
          "name": "Luna",
          "gm": 500,
          "radius": 18,
          "color": "#b8bcc6",
          "orbit": {
            "parent": "terra",
            "a": 400,
            "phase": 2
          }
        },
        {
          "id": "cloud0",
          "name": "Debris Cloud",
          "kind": "rock",
          "gm": 0,
          "radius": 5,
          "color": "#a89f91",
          "noRail": false,
          "keepOut": 52,
          "orbit": {
            "parent": "terra",
            "a": 250,
            "phase": 0.25
          }
        },
        {
          "id": "cloud1",
          "name": "Debris Cloud",
          "kind": "rock",
          "gm": 0,
          "radius": 5,
          "color": "#a89f91",
          "noRail": true,
          "keepOut": 52,
          "orbit": {
            "parent": "terra",
            "a": 250,
            "phase": 1.0353981633974483
          }
        },
        {
          "id": "cloud2",
          "name": "Debris Cloud",
          "kind": "rock",
          "gm": 0,
          "radius": 5,
          "color": "#a89f91",
          "noRail": true,
          "keepOut": 52,
          "orbit": {
            "parent": "terra",
            "a": 250,
            "phase": 1.8207963267948966
          }
        },
        {
          "id": "cloud3",
          "name": "Debris Cloud",
          "kind": "rock",
          "gm": 0,
          "radius": 5,
          "color": "#a89f91",
          "noRail": true,
          "keepOut": 52,
          "orbit": {
            "parent": "terra",
            "a": 250,
            "phase": 2.606194490192345
          }
        },
        {
          "id": "cloud4",
          "name": "Debris Cloud",
          "kind": "rock",
          "gm": 0,
          "radius": 5,
          "color": "#a89f91",
          "noRail": true,
          "keepOut": 52,
          "orbit": {
            "parent": "terra",
            "a": 250,
            "phase": 3.391592653589793
          }
        },
        {
          "id": "cloud5",
          "name": "Debris Cloud",
          "kind": "rock",
          "gm": 0,
          "radius": 5,
          "color": "#a89f91",
          "noRail": true,
          "keepOut": 52,
          "orbit": {
            "parent": "terra",
            "a": 250,
            "phase": 4.176990816987241
          }
        },
        {
          "id": "cloud6",
          "name": "Debris Cloud",
          "kind": "rock",
          "gm": 0,
          "radius": 5,
          "color": "#a89f91",
          "noRail": true,
          "keepOut": 52,
          "orbit": {
            "parent": "terra",
            "a": 250,
            "phase": 4.96238898038469
          }
        },
        {
          "id": "cloud7",
          "name": "Debris Cloud",
          "kind": "rock",
          "gm": 0,
          "radius": 5,
          "color": "#a89f91",
          "noRail": true,
          "keepOut": 52,
          "orbit": {
            "parent": "terra",
            "a": 250,
            "phase": 5.747787143782138
          }
        }
      ],
      "ship": {
        "start": {
          "conic": {
            "body": "terra",
            "pe": 120,
            "e": 0.31,
            "nu": -1,
            "angle": 0
          }
        },
        "heading": "prograde",
        "stages": [
          {
            "dryMass": 1,
            "fuel": 0.22140275816016985,
            "thrust": 1.2214027581601699,
            "ve": 10
          }
        ],
        "cargo": [],
        "rcs": {
          "fuel": 60,
          "accel": 1.2,
          "maxRate": 1.6
        },
        "canRotate": true
      },
      "goals": [
        {
          "type": "hit",
          "body": "luna"
        }
      ],
      "par": 1.6,
      "bounds": 2500,
      "tMax": 400,
      "predict": 220,
      "view": {
        "x": 0,
        "y": 0,
        "span": 1000
      }
    },
    {
      "id": "detour",
      "name": "Detour",
      "intro": "The relay you need to meet shares your orbit, a little way ahead, but a debris field sits on the orbit between you: a few big rocks and a cloud of smaller ones you can't see. The usual way to catch up, a lower and faster orbit, takes you up into the field as you come round. Go the long way instead: climb, and let the relay lap round to you from behind.",
      "objective": "Rendezvous with the relay (within 12 k, relative speed under 0.3 k/s) without entering the debris field.",
      "teaches": "The long way round",
      "bodies": [
        {
          "id": "terra",
          "name": "Terra",
          "gm": 20000,
          "radius": 50,
          "color": "#4f8fe0"
        },
        {
          "id": "relay",
          "name": "Relay",
          "gm": 0,
          "radius": 4,
          "color": "#e6e6f0",
          "kind": "station",
          "orbit": {
            "parent": "terra",
            "a": 260,
            "phase": 1.6
          }
        },
        {
          "id": "field",
          "name": "Debris Field",
          "kind": "rock",
          "gm": 0,
          "radius": 1,
          "color": "#a89f91",
          "keepOut": 55,
          "debris": {
            "stretch": 2.4,
            "density": 1
          },
          "orbit": {
            "parent": "terra",
            "a": 260,
            "phase": 0.8
          }
        },
        {
          "id": "fieldRock0",
          "name": "Boulder",
          "kind": "rock",
          "gm": 0,
          "radius": 6,
          "color": "#a89f91",
          "noRail": true,
          "orbit": {
            "parent": "field",
            "a": 20,
            "n": 0.04,
            "phase": 0.3116585441453655
          }
        },
        {
          "id": "fieldRock1",
          "name": "Boulder",
          "kind": "rock",
          "gm": 0,
          "radius": 6,
          "color": "#a89f91",
          "noRail": true,
          "orbit": {
            "parent": "field",
            "a": 31,
            "n": -0.04,
            "phase": 2.508551049608994
          }
        },
        {
          "id": "fieldRock2",
          "name": "Boulder",
          "kind": "rock",
          "gm": 0,
          "radius": 8,
          "color": "#a89f91",
          "noRail": true,
          "orbit": {
            "parent": "field",
            "a": 38,
            "n": 0.04,
            "phase": 4.6722604642027346
          }
        }
      ],
      "ship": {
        "start": {
          "orbit": {
            "body": "terra",
            "r": 260,
            "angle": 0
          }
        },
        "heading": "prograde",
        "stages": [
          {
            "dryMass": 1,
            "fuel": 0.49182469764127035,
            "thrust": 1.4918246976412703,
            "ve": 10
          }
        ],
        "cargo": [],
        "rcs": {
          "fuel": 60,
          "accel": 1.2,
          "maxRate": 1.6
        },
        "canRotate": true
      },
      "goals": [
        {
          "type": "rendezvous",
          "body": "relay",
          "dist": 12,
          "relVel": 0.3
        }
      ],
      "par": 2.6,
      "bounds": 2500,
      "tMax": 900,
      "predict": 260,
      "view": {
        "x": 0,
        "y": 0,
        "span": 900
      }
    },
    {
      "id": "rubble",
      "name": "Rubble Survey",
      "intro": "A survey beacon has to go to the heart of a debris field, where your ship can't follow: the zone marks a cloud of small debris, and the big rocks inside would smash the beacon too. Climb so your path runs into the middle between the rocks, drop the beacon (E), then burn again to pass above the field and meet the depot at the top of your climb. Your dashed path is exactly where the beacon will go.",
      "objective": "Drop the beacon into the middle of the debris field, then rendezvous with the depot (within 15 k, relative speed under 0.4 k/s) without entering the field yourself.",
      "teaches": "Send it where you can't go",
      "bodies": [
        {
          "id": "terra",
          "name": "Terra",
          "gm": 20000,
          "radius": 50,
          "color": "#4f8fe0"
        },
        {
          "id": "rubble",
          "name": "Debris Field",
          "kind": "rock",
          "gm": 0,
          "radius": 1,
          "color": "#a89f91",
          "keepOut": 46,
          "debris": {
            "stretch": 1.2,
            "density": 1.3
          },
          "orbit": {
            "parent": "terra",
            "a": 260,
            "phase": 1.96
          }
        },
        {
          "id": "rubbleRock0",
          "name": "Boulder",
          "kind": "rock",
          "gm": 0,
          "radius": 6,
          "color": "#a89f91",
          "noRail": true,
          "orbit": {
            "parent": "rubble",
            "a": 22,
            "n": 0.04,
            "phase": 0.9125543436559636
          }
        },
        {
          "id": "rubbleRock1",
          "name": "Boulder",
          "kind": "rock",
          "gm": 0,
          "radius": 7,
          "color": "#a89f91",
          "noRail": true,
          "orbit": {
            "parent": "rubble",
            "a": 29,
            "n": -0.04,
            "phase": 2.44981640351462
          }
        },
        {
          "id": "rubbleRock2",
          "name": "Boulder",
          "kind": "rock",
          "gm": 0,
          "radius": 7,
          "color": "#a89f91",
          "noRail": true,
          "orbit": {
            "parent": "rubble",
            "a": 39,
            "n": 0.04,
            "phase": 4.8995957692617536
          }
        },
        {
          "id": "depot",
          "name": "Depot",
          "gm": 0,
          "radius": 4,
          "color": "#e6e6f0",
          "kind": "station",
          "orbit": {
            "parent": "terra",
            "a": 340,
            "phase": 2.72
          }
        }
      ],
      "ship": {
        "start": {
          "orbit": {
            "body": "terra",
            "r": 140,
            "angle": 0
          }
        },
        "heading": "prograde",
        "stages": [
          {
            "dryMass": 1,
            "fuel": 1.1217508012824378,
            "thrust": 2.321750801282438,
            "ve": 10
          }
        ],
        "cargo": [
          {
            "id": "beacon",
            "name": "Beacon",
            "mass": 0.2
          }
        ],
        "rcs": {
          "fuel": 60,
          "accel": 1.2,
          "maxRate": 1.6
        },
        "canRotate": true
      },
      "goals": [
        {
          "type": "reach",
          "body": "rubble",
          "craft": "beacon",
          "r": 16,
          "label": "Survey mark"
        },
        {
          "type": "rendezvous",
          "body": "depot",
          "dist": 15,
          "relVel": 0.4
        }
      ],
      "par": 4.4,
      "bounds": 2500,
      "tMax": 300,
      "predict": 260,
      "view": {
        "x": 0,
        "y": 0,
        "span": 900
      }
    },
    {
      "id": "moonmaze",
      "name": "Moon Maze",
      "intro": "Your low, stretched orbit around Goliath swings up into the moons, and a keep-out zone will catch you within two laps. Three zoned moons share the inner ring and two more the next, all moving at different speeds, and Titan far out is open. Leave for Titan as you swing past this low point: watch the dashed path and time the burn so the climb threads both rings. Burn too early or too late and a moon is in the way.",
      "objective": "Get out through the moons and impact Titan without entering any keep-out zone.",
      "teaches": "Threading several moving zones",
      "bodies": [
        {
          "id": "goliath",
          "name": "Goliath",
          "gm": 30000,
          "radius": 40,
          "color": "#d8b67a"
        },
        {
          "id": "mimas",
          "name": "Mimas",
          "gm": 100,
          "radius": 9,
          "color": "#b8bcc6",
          "keepOut": 50,
          "orbit": {
            "parent": "goliath",
            "a": 160,
            "phase": 2.09
          }
        },
        {
          "id": "enceladus",
          "name": "Enceladus",
          "gm": 100,
          "radius": 9,
          "color": "#9fe0f0",
          "keepOut": 50,
          "orbit": {
            "parent": "goliath",
            "a": 160,
            "phase": 4.184395102393195
          }
        },
        {
          "id": "tethys",
          "name": "Tethys",
          "gm": 100,
          "radius": 9,
          "color": "#b8bcc6",
          "keepOut": 50,
          "orbit": {
            "parent": "goliath",
            "a": 160,
            "phase": 6.27879020478639
          }
        },
        {
          "id": "rhea",
          "name": "Rhea",
          "gm": 150,
          "radius": 11,
          "color": "#a98be8",
          "keepOut": 60,
          "orbit": {
            "parent": "goliath",
            "a": 330,
            "phase": 3.34
          }
        },
        {
          "id": "dione",
          "name": "Dione",
          "gm": 150,
          "radius": 11,
          "color": "#b8bcc6",
          "keepOut": 60,
          "orbit": {
            "parent": "goliath",
            "a": 330,
            "phase": 6.481592653589793
          }
        },
        {
          "id": "titan",
          "name": "Titan",
          "gm": 600,
          "radius": 18,
          "color": "#9fe0f0",
          "orbit": {
            "parent": "goliath",
            "a": 520,
            "phase": 3.86
          }
        }
      ],
      "ship": {
        "start": {
          "conic": {
            "body": "goliath",
            "pe": 90,
            "e": 0.32,
            "nu": -1,
            "angle": 0.6
          }
        },
        "heading": "prograde",
        "stages": [
          {
            "dryMass": 1,
            "fuel": 0.9155408290138962,
            "thrust": 1.9155408290138962,
            "ve": 10
          }
        ],
        "cargo": [],
        "rcs": {
          "fuel": 60,
          "accel": 1.2,
          "maxRate": 1.6
        },
        "canRotate": true
      },
      "goals": [
        {
          "type": "hit",
          "body": "titan"
        }
      ],
      "par": 4.2,
      "bounds": 3000,
      "tMax": 450,
      "predict": 250,
      "view": {
        "x": 0,
        "y": 0,
        "span": 1100
      }
    },
    {
      "id": "closequarters",
      "name": "Close Quarters",
      "intro": "Your orbit tops out in under a minute right behind the depot, inside the keep-out zone of the guard that trails it. A second guard flies just ahead, so the depot is boxed in along its orbit. Retime your orbit now, with a short burn at the low point, so a later high point comes up right under the depot, then burn to match its speed there.",
      "objective": "Get out of the trailing guard's way, then rendezvous with the depot (within 12 k, relative speed under 0.3 k/s) without entering either keep-out zone.",
      "teaches": "Retiming an orbit · rendezvous from below",
      "bodies": [
        {
          "id": "terra",
          "name": "Terra",
          "gm": 20000,
          "radius": 50,
          "color": "#4f8fe0"
        },
        {
          "id": "depot",
          "name": "Depot",
          "gm": 0,
          "radius": 4,
          "color": "#e6e6f0",
          "kind": "station",
          "orbit": {
            "parent": "terra",
            "a": 260,
            "phase": 1.6
          }
        },
        {
          "id": "guardA",
          "name": "Guard A",
          "gm": 0,
          "radius": 4,
          "color": "#e6e6f0",
          "kind": "station",
          "keepOut": 35,
          "orbit": {
            "parent": "terra",
            "a": 260,
            "phase": 1.79
          }
        },
        {
          "id": "guardB",
          "name": "Guard B",
          "gm": 0,
          "radius": 4,
          "color": "#e6e6f0",
          "kind": "station",
          "keepOut": 35,
          "orbit": {
            "parent": "terra",
            "a": 260,
            "phase": 1.4100000000000001
          }
        }
      ],
      "ship": {
        "start": {
          "conic": {
            "body": "terra",
            "pe": 150,
            "e": 0.24,
            "nu": -1.2,
            "angle": 0.85
          }
        },
        "heading": "prograde",
        "stages": [
          {
            "dryMass": 1,
            "fuel": 0.49182469764127035,
            "thrust": 1.4918246976412703,
            "ve": 10
          }
        ],
        "cargo": [],
        "rcs": {
          "fuel": 60,
          "accel": 1.2,
          "maxRate": 1.6
        },
        "canRotate": true
      },
      "goals": [
        {
          "type": "rendezvous",
          "body": "depot",
          "dist": 12,
          "relVel": 0.3
        }
      ],
      "par": 2.4,
      "bounds": 2000,
      "tMax": 600,
      "predict": 200,
      "view": {
        "x": 0,
        "y": 0,
        "span": 800
      }
    },
    // Chapter: Flip Burns
    {
      "id": "spinburn",
      "name": "Spin Burn",
      "intro": "The side thrusters have only a few taps of propellant left: enough to start a slow spin, not to aim every burn. Tap to set the ship turning, then fire short bursts each time the nose swings past prograde (the green marker). Raise the high point to the band, then do the same at the top of the orbit to lift the low point.",
      "objective": "Orbit Terra between 180 and 220 k up with 1 s of side-thruster propellant.",
      "teaches": "Spin-stabilised burns",
      "bodies": [
        {
          "id": "terra",
          "name": "Terra",
          "gm": 20000,
          "radius": 50,
          "color": "#4f8fe0"
        }
      ],
      "ship": {
        "start": {
          "orbit": {
            "body": "terra",
            "r": 120,
            "angle": 0
          }
        },
        "heading": "prograde",
        "stages": [
          {
            "dryMass": 1,
            "fuel": 0.8221188003905089,
            "thrust": 1.8221188003905089,
            "ve": 10
          }
        ],
        "cargo": [],
        "rcs": {
          "fuel": 1,
          "accel": 1.2,
          "maxRate": 1.6
        },
        "canRotate": true
      },
      "goals": [
        {
          "type": "orbit",
          "body": "terra",
          "rMin": 230,
          "rMax": 270
        }
      ],
      "par": 4.2,
      "bounds": 2000,
      "tMax": 1500,
      "predict": 200,
      "view": {
        "x": 0,
        "y": 0,
        "span": 640
      }
    },
    {
      "id": "oneflip",
      "name": "One Flip",
      "intro": "Your orbit dips into Terra and you crash in well under a minute, nose pointing the wrong way. Turn now, at a steady few taps, to point between prograde and straight up, and burn to lift your low point out of Terra. Then just hold still: at the bottom of the fall the retrograde marker swings round to your nose, ready for the burn that rounds off your orbit. Holding the turn keys empties the side thrusters; looking around first is too late.",
      "objective": "Orbit Terra between 100 and 150 k up with 1.25 s of side-thruster propellant.",
      "teaches": "Turn in time · the marker comes to you",
      "bodies": [
        {
          "id": "terra",
          "name": "Terra",
          "gm": 20000,
          "radius": 50,
          "color": "#4f8fe0"
        }
      ],
      "ship": {
        "start": {
          "conic": {
            "body": "terra",
            "pe": 30,
            "e": 0.818,
            "nu": -3.1,
            "angle": 3.141592653589793
          }
        },
        "heading": "retrograde",
        "stages": [
          {
            "dryMass": 1,
            "fuel": 1.044186682258557,
            "thrust": 2.044186682258557,
            "ve": 10
          }
        ],
        "cargo": [],
        "rcs": {
          "fuel": 1.25,
          "accel": 1.2,
          "maxRate": 1.6
        },
        "canRotate": true
      },
      "goals": [
        {
          "type": "orbit",
          "body": "terra",
          "rMin": 150,
          "rMax": 200
        }
      ],
      "par": 5.5,
      "bounds": 2000,
      "tMax": 400,
      "predict": 200,
      "view": {
        "x": 0,
        "y": 0,
        "span": 800
      }
    },
    {
      "id": "brake",
      "name": "Brake at Luna",
      "intro": "Luna Base needs a lander, and you are to stay on in orbit as its relay. Burn prograde so your path ends on Luna, and drop the lander (E) while it reads DROP NOW → IMPACT. Then nudge yourself onto a path that misses Luna, and burn retrograde as you pass it to be captured. That capture burn points backwards and the side thrusters can only afford slow turns: make each one during the long coast out, not in a rush at the last moment. Press V to see your path relative to Luna.",
      "objective": "Land the lander on Luna, then orbit Luna between 12 and 72 k up, with 2.5 s of side-thruster propellant.",
      "teaches": "Pre-pointing during a coast",
      "bodies": [
        {
          "id": "terra",
          "name": "Terra",
          "gm": 20000,
          "radius": 50,
          "color": "#4f8fe0"
        },
        {
          "id": "luna",
          "name": "Luna",
          "gm": 1500,
          "radius": 18,
          "color": "#b8bcc6",
          "orbit": {
            "parent": "terra",
            "a": 400,
            "phase": 1.75
          }
        }
      ],
      "ship": {
        "start": {
          "orbit": {
            "body": "terra",
            "r": 90,
            "angle": 0
          }
        },
        "heading": "prograde",
        "stages": [
          {
            "dryMass": 1,
            "fuel": 2.1612790016388947,
            "thrust": 3.361279001638895,
            "ve": 10
          }
        ],
        "cargo": [
          {
            "id": "lander",
            "name": "Lander",
            "mass": 0.2
          }
        ],
        "rcs": {
          "fuel": 2.5,
          "accel": 1.2,
          "maxRate": 1.6
        },
        "canRotate": true
      },
      "goals": [
        {
          "type": "hit",
          "body": "luna",
          "craft": "lander"
        },
        {
          "type": "orbit",
          "body": "luna",
          "rMin": 30,
          "rMax": 90
        }
      ],
      "par": 7.6,
      "bounds": 2500,
      "tMax": 1000,
      "predict": 200,
      "view": {
        "x": 0,
        "y": 0,
        "span": 1000
      }
    },
    {
      "id": "stationstop",
      "name": "Station Stop",
      "intro": "You are diving at Tycho Station nose first and will hit it in under half a minute. Turn round now and brake to match its speed as you close in. Then the run continues up to Kepler Depot: turn back to prograde while you wait for it to come round, burn to climb to its orbit, and turn again on the way up so you can brake alongside it. Hold the turn keys and the side thrusters run dry long before the second stop.",
      "objective": "Rendezvous with Tycho Station (within 25 k, relative speed under 0.5 k/s), then with Kepler Depot (within 40 k, under 0.6 k/s), with 2.1 s of side-thruster propellant.",
      "teaches": "Braking flip under time pressure · flip, climb, flip",
      "bodies": [
        {
          "id": "terra",
          "name": "Terra",
          "gm": 20000,
          "radius": 50,
          "color": "#4f8fe0"
        },
        {
          "id": "tycho",
          "name": "Tycho Station",
          "gm": 0,
          "radius": 4,
          "color": "#e6e6f0",
          "kind": "station",
          "orbit": {
            "parent": "terra",
            "a": 130,
            "phase": -3.4
          }
        },
        {
          "id": "kepler",
          "name": "Kepler Depot",
          "gm": 0,
          "radius": 4,
          "color": "#e6e6f0",
          "kind": "station",
          "orbit": {
            "parent": "terra",
            "a": 220,
            "phase": 2.73
          }
        }
      ],
      "ship": {
        "start": {
          "conic": {
            "body": "terra",
            "pe": 128,
            "e": 0.34,
            "nu": -2.4
          }
        },
        "heading": 1.8,
        "stages": [
          {
            "dryMass": 1,
            "fuel": 0.9347923344020315,
            "thrust": 1.5478338675216252,
            "ve": 10
          }
        ],
        "cargo": [],
        "rcs": {
          "fuel": 2.1,
          "accel": 1.2,
          "maxRate": 1.6
        },
        "canRotate": true
      },
      "goals": [
        {
          "type": "rendezvous",
          "body": "tycho",
          "dist": 25,
          "relVel": 0.5
        },
        {
          "type": "rendezvous",
          "body": "kepler",
          "dist": 40,
          "relVel": 0.6
        }
      ],
      "par": 4.6,
      "bounds": 2000,
      "tMax": 450,
      "predict": 160,
      "view": {
        "x": 0,
        "y": 0,
        "span": 640
      }
    },
    {
      "id": "downgap",
      "name": "Down Through the Gap",
      "intro": "Highport is ahead of you on your own orbit, and on the same orbit you will never catch it. Three guard satellites patrol below you, each inside a red keep-out zone. Turn round while you wait for a gap, drop through it to the low orbit (a lower orbit is faster, so you gain on Highport), and let the nose turn slowly on the way down so it points backwards at the bottom. Then turn back to prograde, wait until Highport is far enough ahead and the guards are clear, climb back up through a gap, and brake alongside it.",
      "objective": "Orbit Terra between 60 and 110 k up, then rendezvous with Highport (within 40 k, relative speed under 0.6 k/s), without entering any keep-out zone, with 2.1 s of side-thruster propellant.",
      "teaches": "Flip burns · moving keep-out zones · catch up from below",
      "bodies": [
        {
          "id": "terra",
          "name": "Terra",
          "gm": 20000,
          "radius": 50,
          "color": "#4f8fe0"
        },
        {
          "id": "guard1",
          "name": "Guard 1",
          "gm": 0,
          "radius": 4,
          "color": "#e6e6f0",
          "kind": "station",
          "keepOut": 50,
          "orbit": {
            "parent": "terra",
            "a": 230,
            "phase": 0
          }
        },
        {
          "id": "guard2",
          "name": "Guard 2",
          "gm": 0,
          "radius": 4,
          "color": "#e6e6f0",
          "kind": "station",
          "keepOut": 50,
          "orbit": {
            "parent": "terra",
            "a": 230,
            "phase": 2.0943951023931953
          }
        },
        {
          "id": "guard3",
          "name": "Guard 3",
          "gm": 0,
          "radius": 4,
          "color": "#e6e6f0",
          "kind": "station",
          "keepOut": 50,
          "orbit": {
            "parent": "terra",
            "a": 230,
            "phase": 4.1887902047863905
          }
        },
        {
          "id": "highport",
          "name": "Highport",
          "gm": 0,
          "radius": 4,
          "color": "#e6e6f0",
          "kind": "station",
          "orbit": {
            "parent": "terra",
            "a": 340,
            "phase": 2
          }
        }
      ],
      "ship": {
        "start": {
          "orbit": {
            "body": "terra",
            "r": 340,
            "angle": 0
          }
        },
        "heading": "prograde",
        "stages": [
          {
            "dryMass": 1,
            "fuel": 1.8292170143515598,
            "thrust": 2.82921701435156,
            "ve": 10
          }
        ],
        "cargo": [],
        "rcs": {
          "fuel": 2.1,
          "accel": 1.2,
          "maxRate": 1.6
        },
        "canRotate": true
      },
      "goals": [
        {
          "type": "orbit",
          "body": "terra",
          "rMin": 110,
          "rMax": 160
        },
        {
          "type": "rendezvous",
          "body": "highport",
          "dist": 40,
          "relVel": 0.6
        }
      ],
      "par": 7.2,
      "bounds": 2000,
      "tMax": 900,
      "predict": 200,
      "view": {
        "x": 0,
        "y": 0,
        "span": 800
      }
    },
    {
      "id": "roundtrip",
      "name": "Round Trip",
      "intro": "You are falling past Luna far too fast to stay, nose pointing at it: turn round at once and burn retrograde at closest approach to be captured. Then come home: leave Luna against its motion round Terra so you fall back, and round off your orbit at the bottom. Turn steadily but not hard, and plan each turn during the coast before it.",
      "objective": "Get captured into an orbit round Luna between 12 and 72 k up, then orbit Terra between 70 and 170 k up, with 2 s of side-thruster propellant.",
      "teaches": "Capture in time · planning every flip",
      "bodies": [
        {
          "id": "terra",
          "name": "Terra",
          "gm": 20000,
          "radius": 50,
          "color": "#4f8fe0"
        },
        {
          "id": "luna",
          "name": "Luna",
          "gm": 1500,
          "radius": 18,
          "color": "#b8bcc6",
          "orbit": {
            "parent": "terra",
            "a": 400,
            "phase": 1.75
          }
        }
      ],
      "ship": {
        "start": {
          "conic": {
            "body": "luna",
            "pe": 50,
            "e": 1.3,
            "nu": -1.4,
            "angle": 0
          }
        },
        "heading": 1.74,
        "stages": [
          {
            "dryMass": 1,
            "fuel": 0.49182469764127035,
            "thrust": 1.4918246976412703,
            "ve": 10
          }
        ],
        "cargo": [],
        "rcs": {
          "fuel": 2,
          "accel": 1.2,
          "maxRate": 1.6
        },
        "canRotate": true
      },
      "goals": [
        {
          "type": "orbit",
          "body": "luna",
          "rMin": 30,
          "rMax": 90
        },
        {
          "type": "orbit",
          "body": "terra",
          "rMin": 120,
          "rMax": 220
        }
      ],
      "par": 2.6,
      "bounds": 2500,
      "tMax": 1000,
      "predict": 200,
      "view": {
        "x": 0,
        "y": 0,
        "span": 1000
      }
    },
    // Chapter: Zone Drops
    {
      "id": "cleanzone",
      "name": "Clean Zone",
      "intro": "Haven Station's amber zone is closed to everything: your ship, dropped cargo and spent stages. A booster dropped on an orbit that crosses the zone's orbit drifts in sooner or later. Climb on the booster, and keep burning it at the top until its whole orbit is above the zone's band (watch PE) before you deploy the satellite to finish the job.",
      "objective": "Put the satellite in an orbit between 270 and 330 k up without your ship or your spent booster entering Haven's zone.",
      "teaches": "Zones closed to everything",
      "bodies": [
        {
          "id": "terra",
          "name": "Terra",
          "gm": 20000,
          "radius": 50,
          "color": "#4f8fe0"
        },
        {
          "id": "haven",
          "name": "Haven Station",
          "gm": 0,
          "radius": 4,
          "color": "#e6e6f0",
          "kind": "station",
          "keepOut": 30,
          "zone": "all",
          "orbit": {
            "parent": "terra",
            "a": 200,
            "phase": 2
          }
        }
      ],
      "ship": {
        "start": {
          "orbit": {
            "body": "terra",
            "r": 150,
            "angle": 0
          }
        },
        "heading": "prograde",
        "stages": [
          {
            "id": "booster",
            "name": "Booster",
            "sprite": "booster",
            "dryMass": 1,
            "fuel": 0.5722865563336594,
            "thrust": 1.569092465866713,
            "ve": 10
          },
          {
            "name": "Satellite",
            "sprite": "satellite",
            "dryMass": 0.3,
            "fuel": 0.08907902599973154,
            "thrust": 0.23344741559983892,
            "ve": 10
          }
        ],
        "cargo": [],
        "rcs": {
          "fuel": 60,
          "accel": 1.2,
          "maxRate": 1.6
        },
        "canRotate": true
      },
      "goals": [
        {
          "type": "orbit",
          "body": "terra",
          "rMin": 320,
          "rMax": 380
        }
      ],
      "par": 4.1,
      "bounds": 2000,
      "tMax": 1200,
      "predict": 200,
      "view": {
        "x": 0,
        "y": 0,
        "span": 840
      }
    },
    {
      "id": "shieldedmoon",
      "name": "Shielded Moon",
      "intro": "You are already on a collision course with Luna, and its red keep-out zone for ships is only minutes away. Probes may pass, so drop the probe (E) now, while your path still ends on Luna, then burn sideways until your own path clears the zone. The longer you wait, the bigger the dodge. Brake into an orbit outside the zone to watch the impact.",
      "objective": "Crash the probe into Luna, then orbit Luna between 37 and 92 k up without entering its keep-out zone.",
      "teaches": "Drop, then dodge a zone",
      "bodies": [
        {
          "id": "terra",
          "name": "Terra",
          "gm": 20000,
          "radius": 50,
          "color": "#4f8fe0"
        },
        {
          "id": "luna",
          "name": "Luna",
          "gm": 2500,
          "radius": 18,
          "color": "#b8bcc6",
          "keepOut": 45,
          "orbit": {
            "parent": "terra",
            "a": 420,
            "phase": 2.4963
          }
        }
      ],
      "ship": {
        "start": {
          "conic": {
            "body": "terra",
            "pe": 90.245,
            "e": 0.6844,
            "nu": 1.4634,
            "angle": 1.226
          }
        },
        "heading": "prograde",
        "stages": [
          {
            "dryMass": 1,
            "fuel": 0.6066611803844765,
            "thrust": 2.0066611803844765,
            "ve": 10
          }
        ],
        "cargo": [
          {
            "id": "probe",
            "name": "Probe",
            "mass": 0.4
          }
        ],
        "rcs": {
          "fuel": 60,
          "accel": 1.2,
          "maxRate": 1.6
        },
        "canRotate": true
      },
      "goals": [
        {
          "type": "hit",
          "body": "luna",
          "craft": "probe"
        },
        {
          "type": "orbit",
          "body": "luna",
          "rMin": 55,
          "rMax": 110
        }
      ],
      "par": 2.4,
      "bounds": 2500,
      "tMax": 600,
      "predict": 200,
      "view": {
        "x": 0,
        "y": 0,
        "span": 1000
      }
    },
    {
      "id": "rangesafety",
      "name": "Range Safety",
      "intro": "Your upper stage has to come down, not stay in orbit, but Port Kiri sits under the usual reentry path and its amber zone is closed to everything. Climb on the upper stage, burn it retrograde at the top until its path falls into Terra, then turn prograde and deploy the satellite. Before you deploy, check where the dashed path hits the ground: it must be open sea. When you start the climb decides where that is.",
      "objective": "Bring the upper stage down anywhere outside Port Kiri's zone, and put the satellite in an orbit between 170 and 230 k up.",
      "teaches": "Where the stage comes down",
      "bodies": [
        {
          "id": "terra",
          "name": "Terra",
          "gm": 20000,
          "radius": 50,
          "color": "#4f8fe0"
        },
        {
          "id": "port",
          "name": "Port Kiri",
          "gm": 0,
          "radius": 3,
          "color": "#ffb466",
          "kind": "station",
          "keepOut": 30,
          "zone": "all",
          "x": 49.003,
          "y": 9.933
        }
      ],
      "ship": {
        "start": {
          "orbit": {
            "body": "terra",
            "r": 100,
            "angle": 0
          }
        },
        "heading": "prograde",
        "stages": [
          {
            "id": "upper",
            "name": "Upper stage",
            "sprite": "booster",
            "dryMass": 1,
            "fuel": 0.9736672114281307,
            "thrust": 2.043283929398992,
            "ve": 10
          },
          {
            "name": "Satellite",
            "sprite": "satellite",
            "dryMass": 0.3,
            "fuel": 0.28043770032060944,
            "thrust": 0.5223939302885484,
            "ve": 10
          }
        ],
        "cargo": [],
        "rcs": {
          "fuel": 60,
          "accel": 1.2,
          "maxRate": 1.6
        },
        "canRotate": true
      },
      "goals": [
        {
          "type": "hit",
          "body": "terra",
          "craft": "upper",
          "deorbit": true,
          "label": "Open sea"
        },
        {
          "type": "orbit",
          "body": "terra",
          "rMin": 220,
          "rMax": 280
        }
      ],
      "par": 8.1,
      "bounds": 2000,
      "tMax": 900,
      "predict": 200,
      "view": {
        "x": 0,
        "y": 0,
        "span": 640
      }
    },
    {
      "id": "airdrop",
      "name": "Air Drop",
      "intro": "The survey beacon has to settle inside an amber drop zone that rides its own orbit, and you may not follow it in. Thrown in from a transfer orbit, it just sails through. Round off your orbit a little below the zone's, behind it, so you creep up on it slowly. Drop the beacon (E) and it drifts through the marker slowly enough to count. But you are on the same path: leave it at once, down to your working orbit.",
      "objective": "Get the beacon within 20 k of the marker, moving slower than 1.5 k/s relative to it, for 8 s; then orbit Terra between 100 and 200 k up without entering the zone.",
      "teaches": "Drop zones in space",
      "bodies": [
        {
          "id": "terra",
          "name": "Terra",
          "gm": 20000,
          "radius": 50,
          "color": "#4f8fe0"
        },
        {
          "id": "mark",
          "name": "Drop Zone",
          "gm": 0,
          "radius": 3,
          "color": "#ffb466",
          "kind": "station",
          "keepOut": 40,
          "zone": "all",
          "orbit": {
            "parent": "terra",
            "a": 300,
            "phase": 1.6
          }
        }
      ],
      "ship": {
        "start": {
          "orbit": {
            "body": "terra",
            "r": 150,
            "angle": 0
          }
        },
        "heading": "prograde",
        "stages": [
          {
            "dryMass": 1,
            "fuel": 1.0986489948166753,
            "thrust": 2.2986489948166753,
            "ve": 10
          }
        ],
        "cargo": [
          {
            "id": "beacon",
            "name": "Beacon",
            "mass": 0.2
          }
        ],
        "rcs": {
          "fuel": 60,
          "accel": 1.2,
          "maxRate": 1.6
        },
        "canRotate": true
      },
      "goals": [
        {
          "type": "hold",
          "body": "mark",
          "craft": "beacon",
          "r": 20,
          "hold": 8,
          "relVel": 1.5,
          "label": "Marker"
        },
        {
          "type": "orbit",
          "body": "terra",
          "rMin": 150,
          "rMax": 250
        }
      ],
      "par": 4.1,
      "bounds": 2000,
      "tMax": 900,
      "predict": 200,
      "view": {
        "x": 0,
        "y": 0,
        "span": 760
      }
    },
    {
      "id": "twinzones",
      "name": "Twin Zones",
      "intro": "You are already coasting up on a path that runs straight into Station Alpha's amber zone, so drop Probe A (E) soon, short of the zone, and burn on toward Beta at once: that burn is also your dodge. Both zones are closed to everything and each lets in only its own probe. Drop Probe B the same way and push a little higher so Beta passes beneath you, then turn round once and brake down to your working orbit. Side-thruster propellant is short: hold still between burns and turn slowly.",
      "objective": "Deliver Probe A to Alpha and Probe B to Beta (each within 12 k) without any craft entering the wrong zone, then orbit Terra between 50 and 130 k up.",
      "teaches": "Two drops, two closed zones",
      "bodies": [
        {
          "id": "terra",
          "name": "Terra",
          "gm": 20000,
          "radius": 50,
          "color": "#4f8fe0"
        },
        {
          "id": "alpha",
          "name": "Station Alpha",
          "gm": 0,
          "radius": 4,
          "color": "#e6e6f0",
          "kind": "station",
          "keepOut": 30,
          "zone": "all",
          "orbit": {
            "parent": "terra",
            "a": 210,
            "phase": 1.9106
          }
        },
        {
          "id": "beta",
          "name": "Station Beta",
          "gm": 0,
          "radius": 4,
          "color": "#e6e6f0",
          "kind": "station",
          "keepOut": 35,
          "zone": "all",
          "orbit": {
            "parent": "terra",
            "a": 330,
            "phase": 2.7803
          }
        }
      ],
      "ship": {
        "start": {
          "conic": {
            "body": "terra",
            "pe": 120.048,
            "e": 0.3161,
            "nu": 0.2256,
            "angle": 1.3084
          }
        },
        "heading": "prograde",
        "stages": [
          {
            "dryMass": 1,
            "fuel": 1.0740102932772877,
            "thrust": 2.5740102932772877,
            "ve": 10
          }
        ],
        "cargo": [
          {
            "id": "a",
            "name": "Probe A",
            "mass": 0.25
          },
          {
            "id": "b",
            "name": "Probe B",
            "mass": 0.25
          }
        ],
        "rcs": {
          "fuel": 5,
          "accel": 1.2,
          "maxRate": 1.6
        },
        "canRotate": true
      },
      "goals": [
        {
          "type": "reach",
          "body": "alpha",
          "craft": "a",
          "r": 12,
          "label": "Alpha dock"
        },
        {
          "type": "reach",
          "body": "beta",
          "craft": "b",
          "r": 12,
          "label": "Beta dock"
        },
        {
          "type": "orbit",
          "body": "terra",
          "rMin": 100,
          "rMax": 180
        }
      ],
      "par": 3.6,
      "bounds": 2500,
      "tMax": 600,
      "predict": 200,
      "view": {
        "x": 0,
        "y": 0,
        "span": 860
      }
    },
    {
      "id": "crossingtraffic",
      "name": "Crossing Traffic",
      "intro": "Your stack is coasting up on a low suborbital arc that falls back to Terra within a minute, so light the booster now. Burn it while you are still low and fast: that raises the top of the arc to the target height while its low point stays underground, so the empty booster falls back when you deploy it. Two guard satellites patrol a long, stretched lane from 35 to 355 k up and their amber zones are closed to everything: burn the booster later, higher up, and it is left in orbit across their lane. Then turn round once before the top and round off on the satellite. Side-thruster propellant is short.",
      "objective": "Put the satellite in an orbit between 250 and 310 k up, with the booster brought down and no craft entering a guard's zone.",
      "teaches": "Planned flips · let the booster fall",
      "bodies": [
        {
          "id": "terra",
          "name": "Terra",
          "gm": 20000,
          "radius": 50,
          "color": "#4f8fe0"
        },
        {
          "id": "guard1",
          "name": "Guard 1",
          "gm": 0,
          "radius": 4,
          "color": "#e6e6f0",
          "kind": "station",
          "keepOut": 25,
          "zone": "all",
          "orbit": {
            "parent": "terra",
            "a": 245,
            "e": 0.55,
            "phase": 1,
            "argp": 2
          }
        },
        {
          "id": "guard2",
          "name": "Guard 2",
          "gm": 0,
          "radius": 4,
          "color": "#e6e6f0",
          "kind": "station",
          "keepOut": 25,
          "zone": "all",
          "orbit": {
            "parent": "terra",
            "a": 245,
            "e": 0.55,
            "phase": 4.141592653589793,
            "argp": 2
          }
        }
      ],
      "ship": {
        "start": {
          "conic": {
            "body": "terra",
            "pe": 30,
            "e": 0.76,
            "nu": 2.034,
            "angle": -2.034
          }
        },
        "heading": "prograde",
        "stages": [
          {
            "id": "booster",
            "name": "Booster",
            "sprite": "booster",
            "dryMass": 1,
            "fuel": 0.27833326686240584,
            "thrust": 1.5059672632828391,
            "ve": 10
          },
          {
            "name": "Satellite",
            "sprite": "satellite",
            "dryMass": 0.3,
            "fuel": 0.304125812241143,
            "thrust": 0.3624754873446858,
            "ve": 10
          }
        ],
        "cargo": [],
        "rcs": {
          "fuel": 2.4,
          "accel": 1.2,
          "maxRate": 1.6
        },
        "canRotate": true
      },
      "goals": [
        {
          "type": "orbit",
          "body": "terra",
          "rMin": 300,
          "rMax": 360
        }
      ],
      "par": 6.5,
      "bounds": 2000,
      "tMax": 400,
      "predict": 200,
      "view": {
        "x": 0,
        "y": 0,
        "span": 900
      }
    },
    // Chapter: Grand Missions
    {
      "id": "resupplyrun",
      "name": "Resupply Run",
      "intro": "Haven Station's amber zone is closed to everything but its supply pod, and that includes your spent kick stage: a stage left in an orbit that reaches Haven's height drifts in sooner or later. So drop the kick stage (the stage button) while your high point is still well below the station. Then climb the rest with the carrier, release the pod (E) on a path that meets Haven, and turn round to brake back down.",
      "objective": "Deliver the pod to Haven Station, then orbit Terra between 50 and 170 k up, leaving nothing in Haven's way.",
      "teaches": "Stage before the zone · flip to come home",
      "bodies": [
        {
          "id": "terra",
          "name": "Terra",
          "gm": 20000,
          "radius": 50,
          "color": "#4f8fe0"
        },
        {
          "id": "haven",
          "name": "Haven Station",
          "gm": 0,
          "radius": 4,
          "color": "#e6e6f0",
          "kind": "station",
          "keepOut": 40,
          "zone": "all",
          "orbit": {
            "parent": "terra",
            "a": 300,
            "phase": 1.3
          }
        }
      ],
      "ship": {
        "start": {
          "orbit": {
            "body": "terra",
            "r": 140,
            "angle": 0
          }
        },
        "heading": "prograde",
        "stages": [
          {
            "name": "Kick stage",
            "sprite": "booster",
            "dryMass": 1,
            "fuel": 0.5275527885476036,
            "thrust": 2.472453953850806,
            "ve": 10
          },
          {
            "name": "Carrier",
            "sprite": "satellite",
            "dryMass": 0.4,
            "fuel": 0.24490116530320222,
            "thrust": 0.5669406991819214,
            "ve": 10
          }
        ],
        "cargo": [
          {
            "id": "pod",
            "name": "Supply pod",
            "mass": 0.3
          }
        ],
        "rcs": {
          "fuel": 2,
          "accel": 1.2,
          "maxRate": 1.6
        },
        "canRotate": true
      },
      "goals": [
        {
          "type": "reach",
          "body": "haven",
          "craft": "pod",
          "r": 12,
          "label": "Docking arm"
        },
        {
          "type": "orbit",
          "body": "terra",
          "rMin": 100,
          "rMax": 220
        }
      ],
      "par": 3.7,
      "bounds": 2000,
      "tMax": 1500,
      "predict": 200,
      "view": {
        "x": 0,
        "y": 0,
        "span": 800
      }
    },
    {
      "id": "blockade",
      "name": "Blockade Run",
      "intro": "Your orbit is sagging into the patrol band at 170 k up, and at its low point, a minute from now, Patrol 1 will be right there. Each patrol sits in an amber zone closed to everything, so get down through the band now, riding the big descent stage, to a low orbit beneath it. Don't drop the stage after the first burn: an empty stage whose orbit still reaches the band drifts into a zone sooner or later.",
      "objective": "Get below the patrols before you meet one: orbit Terra between 50 and 100 k up without your ship or its stage entering a patrol zone.",
      "teaches": "Carry the stage across the band",
      "bodies": [
        {
          "id": "terra",
          "name": "Terra",
          "gm": 20000,
          "radius": 50,
          "color": "#4f8fe0"
        },
        {
          "id": "pat1",
          "name": "Patrol 1",
          "gm": 0,
          "radius": 4,
          "color": "#e6e6f0",
          "kind": "station",
          "keepOut": 35,
          "zone": "all",
          "orbit": {
            "parent": "terra",
            "a": 220,
            "phase": 3.34
          }
        },
        {
          "id": "pat2",
          "name": "Patrol 2",
          "gm": 0,
          "radius": 4,
          "color": "#e6e6f0",
          "kind": "station",
          "keepOut": 35,
          "zone": "all",
          "orbit": {
            "parent": "terra",
            "a": 220,
            "phase": 5.433999999999999
          }
        },
        {
          "id": "pat3",
          "name": "Patrol 3",
          "gm": 0,
          "radius": 4,
          "color": "#e6e6f0",
          "kind": "station",
          "keepOut": 35,
          "zone": "all",
          "orbit": {
            "parent": "terra",
            "a": 220,
            "phase": 7.529
          }
        }
      ],
      "ship": {
        "start": {
          "conic": {
            "body": "terra",
            "pe": 205,
            "e": 0.299,
            "nu": -2.4,
            "angle": 0
          }
        },
        "heading": "prograde",
        "stages": [
          {
            "name": "Descent stage",
            "sprite": "booster",
            "dryMass": 1,
            "fuel": 0.5577293273672841,
            "thrust": 1.629293018092807,
            "ve": 10
          },
          {
            "name": "Shuttle",
            "sprite": "satellite",
            "dryMass": 0.4,
            "fuel": 0.07888694524872407,
            "thrust": 0.23944347262436205,
            "ve": 10
          }
        ],
        "cargo": [],
        "rcs": {
          "fuel": 4.8,
          "accel": 1.2,
          "maxRate": 1.6
        },
        "canRotate": true
      },
      "goals": [
        {
          "type": "orbit",
          "body": "terra",
          "rMin": 100,
          "rMax": 150
        }
      ],
      "par": 3.6,
      "bounds": 2000,
      "tMax": 800,
      "predict": 200,
      "view": {
        "x": 0,
        "y": 0,
        "span": 860
      }
    },
    {
      "id": "mooncourier",
      "name": "Moon Courier",
      "intro": "You are coasting to Luna on a collision course, about a minute and a half from impact. Use the last of the transfer stage to bend your path into a low pass under Luna, then drop the stage and release the pod (E): on that path it swings round Luna and climbs straight into Luna Gate, whose zone is closed to everything but the pod. Then flip late and brake at the low point, staying under the Gate.",
      "objective": "Avoid hitting Luna, deliver the pod to Luna Gate, then orbit Luna between 12 and 52 k up.",
      "teaches": "Correct, drop, capture",
      "bodies": [
        {
          "id": "terra",
          "name": "Terra",
          "gm": 20000,
          "radius": 50,
          "color": "#4f8fe0"
        },
        {
          "id": "luna",
          "name": "Luna",
          "gm": 1500,
          "radius": 18,
          "color": "#b8bcc6",
          "orbit": {
            "parent": "terra",
            "a": 420,
            "phase": 2.3404
          }
        },
        {
          "id": "gate",
          "name": "Luna Gate",
          "gm": 0,
          "radius": 4,
          "color": "#e6e6f0",
          "kind": "station",
          "keepOut": 25,
          "zone": "all",
          "orbit": {
            "parent": "luna",
            "a": 110,
            "phase": 3.5039
          }
        }
      ],
      "ship": {
        "start": {
          "conic": {
            "body": "terra",
            "pe": 90.601,
            "e": 0.65878,
            "nu": 0.34791,
            "angle": 1.0853
          }
        },
        "heading": "prograde",
        "stages": [
          {
            "name": "Transfer stage",
            "sprite": "booster",
            "dryMass": 1,
            "fuel": 0.11686330662357855,
            "thrust": 2.0067377118485616,
            "ve": 10
          },
          {
            "name": "Carrier",
            "sprite": "satellite",
            "dryMass": 0.4,
            "fuel": 0.1898744052249833,
            "thrust": 0.53392464313499,
            "ve": 10
          }
        ],
        "cargo": [
          {
            "id": "pod",
            "name": "Supply pod",
            "mass": 0.3
          }
        ],
        "rcs": {
          "fuel": 2.8,
          "accel": 1.2,
          "maxRate": 1.6
        },
        "canRotate": true
      },
      "goals": [
        {
          "type": "reach",
          "body": "gate",
          "craft": "pod",
          "r": 12,
          "label": "Docking arm"
        },
        {
          "type": "orbit",
          "body": "luna",
          "rMin": 30,
          "rMax": 70
        }
      ],
      "par": 2.1,
      "bounds": 2500,
      "tMax": 1400,
      "predict": 220,
      "view": {
        "x": 0,
        "y": 0,
        "span": 1000
      }
    },
    {
      "id": "relaysling",
      "name": "Slingshot Relay",
      "intro": "Your transfer burn cut out early, and this path will carry you into Goliath's radiation zone, which is closed to everything. Finish the job with the rest of the transfer stage: just enough to put the relay on a wide slingshot past Goliath that flings it out of Terra's reach. Then drop the stage, release the relay (E) and flip and brake at once, so you fall back into a low orbit while the relay flies on.",
      "objective": "Send the relay 1550 k away from Terra, but stay behind yourself: orbit Terra between 20 and 90 k up.",
      "teaches": "Send the cargo, stay home",
      "bodies": [
        {
          "id": "terra",
          "name": "Terra",
          "gm": 20000,
          "radius": 50,
          "color": "#4f8fe0"
        },
        {
          "id": "goliath",
          "name": "Goliath",
          "gm": 5000,
          "radius": 26,
          "color": "#d8b67a",
          "keepOut": 70,
          "zone": "all",
          "orbit": {
            "parent": "terra",
            "a": 350,
            "phase": 2.4375
          }
        }
      ],
      "ship": {
        "start": {
          "conic": {
            "body": "terra",
            "pe": 90.754,
            "e": 0.4395,
            "nu": 0.41127,
            "angle": 2.64882
          }
        },
        "heading": "prograde",
        "stages": [
          {
            "name": "Transfer stage",
            "sprite": "booster",
            "dryMass": 1,
            "fuel": 0.11944497785863491,
            "thrust": 2.0510693089654364,
            "ve": 10
          },
          {
            "name": "Carrier",
            "sprite": "satellite",
            "dryMass": 0.4,
            "fuel": 0.3316243311068016,
            "thrust": 0.558974598664081,
            "ve": 10
          }
        ],
        "cargo": [
          {
            "id": "relay",
            "name": "Relay",
            "mass": 0.2
          }
        ],
        "rcs": {
          "fuel": 7.5,
          "accel": 1.2,
          "maxRate": 1.6
        },
        "canRotate": true
      },
      "goals": [
        {
          "type": "escape",
          "body": "terra",
          "craft": "relay",
          "r": 1600,
          "label": "Deep space"
        },
        {
          "type": "orbit",
          "body": "terra",
          "rMin": 70,
          "rMax": 140
        }
      ],
      "par": 3.4,
      "bounds": 1700,
      "tMax": 1600,
      "predict": 300,
      "view": {
        "x": 0,
        "y": 0,
        "span": 2400
      }
    },
    {
      "id": "surveydrop",
      "name": "Survey Drop",
      "intro": "Two survey sites ride the asteroid belt, each in an amber zone closed to everything but its own probe. Drop the transfer stage while your high point is still below the belt, then release probe A (E) when your path meets Site A, climb a little more and release probe B for Site B. Then turn round before the zones and rocks and brake back down to your home orbit.",
      "objective": "Deliver probe A to Site A and probe B to Site B, then orbit Sol between 370 and 460 k up.",
      "teaches": "Two drops on one climb · flip home",
      "bodies": [
        {
          "id": "sun",
          "name": "Sol",
          "gm": 200000,
          "radius": 60,
          "color": "#ffcf5a"
        },
        {
          "id": "sitea",
          "name": "Site A",
          "gm": 0,
          "radius": 4,
          "color": "#e6e6f0",
          "kind": "station",
          "keepOut": 30,
          "zone": "all",
          "orbit": {
            "parent": "sun",
            "a": 720,
            "phase": 0.88
          }
        },
        {
          "id": "siteb",
          "name": "Site B",
          "gm": 0,
          "radius": 4,
          "color": "#e6e6f0",
          "kind": "station",
          "keepOut": 30,
          "zone": "all",
          "orbit": {
            "parent": "sun",
            "a": 840,
            "phase": 1.05
          }
        },
        {
          "id": "rock0",
          "name": "Asteroid",
          "kind": "rock",
          "noRail": true,
          "gm": 0,
          "radius": 7.068817264898129,
          "color": "#8d8478",
          "orbit": {
            "parent": "sun",
            "a": 782.2354228572153,
            "phase": 1.4225117998172432
          }
        },
        {
          "id": "rock1",
          "name": "Asteroid",
          "kind": "rock",
          "noRail": true,
          "gm": 0,
          "radius": 7.910610002889582,
          "color": "#8d8478",
          "orbit": {
            "parent": "sun",
            "a": 782.4463713040791,
            "phase": 5.800165704003691
          }
        },
        {
          "id": "rock2",
          "name": "Asteroid",
          "kind": "rock",
          "noRail": true,
          "gm": 0,
          "radius": 15.663310373976506,
          "color": "#8d8478",
          "orbit": {
            "parent": "sun",
            "a": 735.1491084625708,
            "phase": 4.225998195869704
          }
        },
        {
          "id": "rock3",
          "name": "Asteroid",
          "kind": "rock",
          "noRail": true,
          "gm": 0,
          "radius": 8.75463400769729,
          "color": "#8d8478",
          "orbit": {
            "parent": "sun",
            "a": 812.6753473666847,
            "phase": 2.9518122482714952
          }
        },
        {
          "id": "rock4",
          "name": "Asteroid",
          "kind": "rock",
          "noRail": true,
          "gm": 0,
          "radius": 14.678288366030106,
          "color": "#8d8478",
          "orbit": {
            "parent": "sun",
            "a": 829.8513573593699,
            "phase": 1.457808560599729
          }
        },
        {
          "id": "rock5",
          "name": "Asteroid",
          "kind": "rock",
          "noRail": true,
          "gm": 0,
          "radius": 11.653799996084441,
          "color": "#8d8478",
          "orbit": {
            "parent": "sun",
            "a": 818.3306838238288,
            "phase": 3.274343342199208
          }
        },
        {
          "id": "rock6",
          "name": "Asteroid",
          "kind": "rock",
          "noRail": true,
          "gm": 0,
          "radius": 12.373817087790844,
          "color": "#8d8478",
          "orbit": {
            "parent": "sun",
            "a": 744.8758900141697,
            "phase": 5.5530606094152954
          }
        },
        {
          "id": "rock7",
          "name": "Asteroid",
          "kind": "rock",
          "noRail": true,
          "gm": 0,
          "radius": 15.792459785841618,
          "color": "#8d8478",
          "orbit": {
            "parent": "sun",
            "a": 767.4324128019774,
            "phase": 0.2290557137222568
          }
        },
        {
          "id": "rock8",
          "name": "Asteroid",
          "kind": "rock",
          "noRail": true,
          "gm": 0,
          "radius": 13.345468241882262,
          "color": "#8d8478",
          "orbit": {
            "parent": "sun",
            "a": 835.6948263038391,
            "phase": 5.338811686450773
          }
        },
        {
          "id": "rock9",
          "name": "Asteroid",
          "kind": "rock",
          "noRail": true,
          "gm": 0,
          "radius": 14.909435493829397,
          "color": "#8d8478",
          "orbit": {
            "parent": "sun",
            "a": 767.6468958135913,
            "phase": 0.3971649962726429
          }
        },
        {
          "id": "rock10",
          "name": "Asteroid",
          "kind": "rock",
          "noRail": true,
          "gm": 0,
          "radius": 10.451062495564605,
          "color": "#8d8478",
          "orbit": {
            "parent": "sun",
            "a": 810.147259086439,
            "phase": 2.6174167248685767
          }
        },
        {
          "id": "rock11",
          "name": "Asteroid",
          "kind": "rock",
          "noRail": true,
          "gm": 0,
          "radius": 10.355469031424946,
          "color": "#8d8478",
          "orbit": {
            "parent": "sun",
            "a": 717.3602231812479,
            "phase": 4.302969896897279
          }
        },
        {
          "id": "rock12",
          "name": "Asteroid",
          "kind": "rock",
          "noRail": true,
          "gm": 0,
          "radius": 7.790927435174085,
          "color": "#8d8478",
          "orbit": {
            "parent": "sun",
            "a": 692.3480594169107,
            "phase": 1.530116891331327
          }
        },
        {
          "id": "rock13",
          "name": "Asteroid",
          "kind": "rock",
          "noRail": true,
          "gm": 0,
          "radius": 15.422931690431634,
          "color": "#8d8478",
          "orbit": {
            "parent": "sun",
            "a": 754.2584216893922,
            "phase": 5.979265316624841
          }
        },
        {
          "id": "rock14",
          "name": "Asteroid",
          "kind": "rock",
          "noRail": true,
          "gm": 0,
          "radius": 7.352904019575987,
          "color": "#8d8478",
          "orbit": {
            "parent": "sun",
            "a": 695.157140272277,
            "phase": 3.3530063462257007
          }
        },
        {
          "id": "rock15",
          "name": "Asteroid",
          "kind": "rock",
          "noRail": true,
          "gm": 0,
          "radius": 7.1269687675530875,
          "color": "#8d8478",
          "orbit": {
            "parent": "sun",
            "a": 709.2815252948932,
            "phase": 2.2548128961319516
          }
        },
        {
          "id": "rock16",
          "name": "Asteroid",
          "kind": "rock",
          "noRail": true,
          "gm": 0,
          "radius": 10.938737757475458,
          "color": "#8d8478",
          "orbit": {
            "parent": "sun",
            "a": 757.309797800756,
            "phase": 5.43745590440719
          }
        },
        {
          "id": "rock17",
          "name": "Asteroid",
          "kind": "rock",
          "noRail": true,
          "gm": 0,
          "radius": 13.695409686162794,
          "color": "#8d8478",
          "orbit": {
            "parent": "sun",
            "a": 745.011906761216,
            "phase": 3.6692732571192717
          }
        },
        {
          "id": "rock18",
          "name": "Asteroid",
          "kind": "rock",
          "noRail": true,
          "gm": 0,
          "radius": 7.016963039998414,
          "color": "#8d8478",
          "orbit": {
            "parent": "sun",
            "a": 811.95626506673,
            "phase": 2.0576376491168
          }
        },
        {
          "id": "rock19",
          "name": "Asteroid",
          "kind": "rock",
          "noRail": true,
          "gm": 0,
          "radius": 7.09172766333992,
          "color": "#8d8478",
          "orbit": {
            "parent": "sun",
            "a": 743.336755080771,
            "phase": 1.0766113239472312
          }
        },
        {
          "id": "rock20",
          "name": "Asteroid",
          "kind": "rock",
          "noRail": true,
          "gm": 0,
          "radius": 14.614640912327282,
          "color": "#8d8478",
          "orbit": {
            "parent": "sun",
            "a": 855.3962696927582,
            "phase": 2.6216495115602463
          }
        },
        {
          "id": "rock21",
          "name": "Asteroid",
          "kind": "rock",
          "noRail": true,
          "gm": 0,
          "radius": 13.256651638660884,
          "color": "#8d8478",
          "orbit": {
            "parent": "sun",
            "a": 860.8818194693335,
            "phase": 3.8655489821395883
          }
        },
        {
          "id": "rock22",
          "name": "Asteroid",
          "kind": "rock",
          "noRail": true,
          "gm": 0,
          "radius": 7.208652010750329,
          "color": "#8d8478",
          "orbit": {
            "parent": "sun",
            "a": 806.2868936156327,
            "phase": 6.067497446288282
          }
        },
        {
          "id": "rock23",
          "name": "Asteroid",
          "kind": "rock",
          "noRail": true,
          "gm": 0,
          "radius": 7.4756183426247995,
          "color": "#8d8478",
          "orbit": {
            "parent": "sun",
            "a": 724.3496899001066,
            "phase": 1.92817521852949
          }
        },
        {
          "id": "rock24",
          "name": "Asteroid",
          "kind": "rock",
          "noRail": true,
          "gm": 0,
          "radius": 13.380269933203362,
          "color": "#8d8478",
          "orbit": {
            "parent": "sun",
            "a": 833.9353469777551,
            "phase": 3.5387128333670566
          }
        },
        {
          "id": "rock25",
          "name": "Asteroid",
          "kind": "rock",
          "noRail": true,
          "gm": 0,
          "radius": 13.87213879538334,
          "color": "#8d8478",
          "orbit": {
            "parent": "sun",
            "a": 750.7346801556342,
            "phase": 5.856255981535009
          }
        }
      ],
      "ship": {
        "start": {
          "orbit": {
            "body": "sun",
            "r": 450,
            "angle": 0
          }
        },
        "heading": "prograde",
        "stages": [
          {
            "name": "Transfer stage",
            "sprite": "booster",
            "dryMass": 1,
            "fuel": 0.8363069314365414,
            "thrust": 3.664651411117738,
            "ve": 10
          },
          {
            "name": "Carrier",
            "sprite": "satellite",
            "dryMass": 0.4,
            "fuel": 0.4175692444949071,
            "thrust": 0.7305415466969443,
            "ve": 10
          }
        ],
        "cargo": [
          {
            "id": "pa",
            "name": "Probe A",
            "mass": 0.2
          },
          {
            "id": "pb",
            "name": "Probe B",
            "mass": 0.2
          }
        ],
        "rcs": {
          "fuel": 3.3,
          "accel": 1.2,
          "maxRate": 1.6
        },
        "canRotate": true
      },
      "goals": [
        {
          "type": "reach",
          "body": "sitea",
          "craft": "pa",
          "r": 12,
          "label": "Site A"
        },
        {
          "type": "reach",
          "body": "siteb",
          "craft": "pb",
          "r": 12,
          "label": "Site B"
        },
        {
          "type": "orbit",
          "body": "sun",
          "rMin": 430,
          "rMax": 520
        }
      ],
      "par": 5.9,
      "bounds": 4000,
      "tMax": 1200,
      "predict": 400,
      "view": {
        "x": 0,
        "y": 0,
        "span": 2200
      }
    },
    {
      "id": "longhaul",
      "name": "The Long Haul",
      "intro": "Your booster has you climbing straight into Patrol 1's zone, barely fifteen seconds out: change your climb now. Every zone here is closed to everything, so drop the booster in the gap between the patrol band and Haven Station, where its whole orbit touches neither. Then fly the carrier to Luna, brake into a low orbit beneath Luna Gate, and from your low point raise the high point to the Gate, release the pod (E) and flip at once to come back down before you reach its zone.",
      "objective": "Dodge the patrol, deliver the pod to Luna Gate, then orbit Luna between 9 and 39 k up, with no stage left where it can drift into a zone.",
      "teaches": "Everything at once",
      "bodies": [
        {
          "id": "terra",
          "name": "Terra",
          "gm": 20000,
          "radius": 50,
          "color": "#4f8fe0"
        },
        {
          "id": "pat1",
          "name": "Patrol 1",
          "gm": 0,
          "radius": 4,
          "color": "#e6e6f0",
          "kind": "station",
          "keepOut": 25,
          "zone": "all",
          "orbit": {
            "parent": "terra",
            "a": 200,
            "phase": 1.15
          }
        },
        {
          "id": "pat2",
          "name": "Patrol 2",
          "gm": 0,
          "radius": 4,
          "color": "#e6e6f0",
          "kind": "station",
          "keepOut": 25,
          "zone": "all",
          "orbit": {
            "parent": "terra",
            "a": 200,
            "phase": 3.2439999999999998
          }
        },
        {
          "id": "pat3",
          "name": "Patrol 3",
          "gm": 0,
          "radius": 4,
          "color": "#e6e6f0",
          "kind": "station",
          "keepOut": 25,
          "zone": "all",
          "orbit": {
            "parent": "terra",
            "a": 200,
            "phase": 5.339
          }
        },
        {
          "id": "haven",
          "name": "Haven Station",
          "gm": 0,
          "radius": 4,
          "color": "#e6e6f0",
          "kind": "station",
          "keepOut": 30,
          "zone": "all",
          "orbit": {
            "parent": "terra",
            "a": 360,
            "phase": 3.256
          }
        },
        {
          "id": "luna",
          "name": "Luna",
          "gm": 800,
          "radius": 16,
          "color": "#b8bcc6",
          "orbit": {
            "parent": "terra",
            "a": 480,
            "phase": 3.67
          }
        },
        {
          "id": "gate",
          "name": "Luna Gate",
          "gm": 0,
          "radius": 4,
          "color": "#e6e6f0",
          "kind": "station",
          "keepOut": 15,
          "zone": "all",
          "orbit": {
            "parent": "luna",
            "a": 80,
            "phase": 0.0982
          }
        }
      ],
      "ship": {
        "start": {
          "conic": {
            "body": "terra",
            "pe": 110.167,
            "e": 0.46667,
            "nu": 0.1806,
            "angle": 0.15336
          }
        },
        "heading": "prograde",
        "stages": [
          {
            "name": "Booster",
            "sprite": "booster",
            "dryMass": 1,
            "fuel": 0.8828103055741364,
            "thrust": 3.2236888858838637,
            "ve": 10
          },
          {
            "name": "Carrier",
            "sprite": "satellite",
            "dryMass": 0.4,
            "fuel": 0.6408785803097273,
            "thrust": 0.6704392901548637,
            "ve": 10
          }
        ],
        "cargo": [
          {
            "id": "pod",
            "name": "Supply pod",
            "mass": 0.3
          }
        ],
        "rcs": {
          "fuel": 15,
          "accel": 1.2,
          "maxRate": 1.6
        },
        "canRotate": true
      },
      "goals": [
        {
          "type": "reach",
          "body": "gate",
          "craft": "pod",
          "r": 10,
          "label": "Gate dock"
        },
        {
          "type": "orbit",
          "body": "luna",
          "rMin": 25,
          "rMax": 55
        }
      ],
      "par": 6.8,
      "bounds": 2500,
      "tMax": 1200,
      "predict": 260,
      "view": {
        "x": 0,
        "y": 0,
        "span": 1200
      }
    },
  ];
  for (const L of WORLD3) L.world = 3;
  LEVELS.push(...WORLD3);
  // ---- END WORLD 3 ----
  // ---- BEGIN WORLD 4 (generated by tools/w4/build.js from tools/w4/ch*.js; edit those) ----
  const WORLD4 = [
    // Chapter: Sunburn
    {
      "id": "sunburn",
      "name": "Sunburn",
      "intro": "Ardent is a hot star, and its radiation is strongest close in: four times as strong at half the distance. Your ship can take 160 Sv in all, and down here the dose meter already climbs by about 1 Sv a second. First dip into the corona for a sample, then climb straight out and park far away, where the glow on your dashed path fades. Do it in one pass: brake to drop your low point, burn prograde hard at the bottom, and round off at the top on the high and low point readouts.",
      "objective": "Dip below 100 k above Ardent, then orbit it between 700 and 760 k up, taking under 160 Sv of radiation.",
      "teaches": "Radiation falloff",
      "bodies": [
        {
          "id": "ardent",
          "name": "Ardent",
          "gm": 40000,
          "radius": 45,
          "color": "#ffcf5a",
          "kind": "star",
          "radiation": {
            "rate": 0.6,
            "at": 300,
            "dose": 160
          }
        }
      ],
      "ship": {
        "start": {
          "orbit": {
            "body": "ardent",
            "r": 240,
            "angle": 0
          }
        },
        "heading": "retrograde",
        "stages": [
          {
            "dryMass": 1,
            "fuel": 2.0041660239464334,
            "thrust": 3.0041660239464334,
            "ve": 10
          }
        ],
        "cargo": [],
        "rcs": {
          "fuel": 60,
          "accel": 1.2,
          "maxRate": 1.6
        },
        "canRotate": true
      },
      "goals": [
        {
          "type": "reach",
          "body": "ardent",
          "r": 145,
          "label": "Corona sample"
        },
        {
          "type": "orbit",
          "body": "ardent",
          "rMin": 745,
          "rMax": 805,
          "label": "Cool parking orbit"
        }
      ],
      "par": 9.2,
      "bounds": 4000,
      "tMax": 900,
      "predict": 400,
      "view": {
        "x": 0,
        "y": 0,
        "span": 2100
      }
    },
    {
      "id": "sendrelease",
      "name": "Send and Release",
      "intro": "You are falling toward Pyra on a long ellipse, and the Sundrop probe has to land on Cinder, the scorched planet racing round close to the star. Your path already ends on Cinder, but only after a pass round Pyra: far too hot for the probe, and for you. Out here a small burn moves your path a lot: nudge it until it hits little Cinder on the way in, before the probe's dose mark, and release the probe (E). Then turn most of the way from prograde to straight out and burn at once, watching the low and high point readouts: your ship can take only 16 Sv, so you must stay far out while the probe falls.",
      "objective": "Land the probe on Cinder before it takes 55 Sv, then orbit Pyra between 800 and 2000 k up, taking under 16 Sv yourself.",
      "teaches": "Cargo with its own dose limit",
      "bodies": [
        {
          "id": "pyra",
          "name": "Pyra",
          "gm": 40000,
          "radius": 40,
          "color": "#ff8a5a",
          "kind": "star",
          "radiation": {
            "rate": 1,
            "at": 300,
            "dose": 16
          }
        },
        {
          "id": "cinder",
          "name": "Cinder",
          "gm": 60,
          "radius": 9,
          "color": "#d9694a",
          "orbit": {
            "parent": "pyra",
            "a": 150,
            "phase": 3.45
          }
        }
      ],
      "ship": {
        "start": {
          "conic": {
            "body": "pyra",
            "pe": 110,
            "e": 0.85,
            "nu": -2.85,
            "angle": 0
          }
        },
        "heading": "prograde",
        "stages": [
          {
            "dryMass": 1,
            "fuel": 1.479759086645864,
            "thrust": 2.779759086645864,
            "ve": 10
          }
        ],
        "cargo": [
          {
            "id": "sundrop",
            "name": "Sundrop",
            "mass": 0.3,
            "dose": 55
          }
        ],
        "rcs": {
          "fuel": 60,
          "accel": 1.2,
          "maxRate": 1.6
        },
        "canRotate": true
      },
      "goals": [
        {
          "type": "hit",
          "body": "cinder",
          "craft": "sundrop"
        },
        {
          "type": "orbit",
          "body": "pyra",
          "rMin": 840,
          "rMax": 2040,
          "label": "Cool orbit"
        }
      ],
      "par": 6.1,
      "bounds": 4000,
      "tMax": 1000,
      "predict": 400,
      "view": {
        "x": 0,
        "y": 0,
        "span": 2000
      }
    },
    {
      "id": "hotbooster",
      "name": "Hot Booster",
      "intro": "Fly through the sample point in Kiln's corona, then park far out. Hearth is inhabited: a spent booster left on a path that crosses its orbit hits it sooner or later, and its red keep-out zone is closed to you. Kiln Watch, on your own orbit, is guarded the same way. Burn the slow, heavy booster retrograde until it is empty so its path falls into Kiln, and drop it (the stage button) at once. Then lift your low point onto the sample point with the light Sunskipper, burn prograde as you pass it, where a little fuel throws your high point a long way, and round off at the top on the high and low point readouts.",
      "objective": "Fly through the corona sample point, send the booster into Kiln, then orbit Kiln between 1145 and 1200 k up, taking under 118 Sv of radiation and staying out of Hearth's zone.",
      "teaches": "Stages for a fast dive",
      "bodies": [
        {
          "id": "kiln",
          "name": "Kiln",
          "gm": 40000,
          "radius": 45,
          "color": "#ffcf5a",
          "kind": "star",
          "radiation": {
            "rate": 0.5,
            "at": 300,
            "dose": 118
          }
        },
        {
          "id": "hearth",
          "name": "Hearth",
          "gm": 60,
          "radius": 16,
          "color": "#5fbf7f",
          "protect": true,
          "keepOut": 80,
          "orbit": {
            "parent": "kiln",
            "a": 260,
            "phase": 2.3
          }
        },
        {
          "id": "watch",
          "name": "Kiln Watch",
          "gm": 0,
          "radius": 4,
          "color": "#e6e6f0",
          "kind": "station",
          "protect": true,
          "orbit": {
            "parent": "kiln",
            "a": 600,
            "phase": 3.141592653589793
          }
        }
      ],
      "ship": {
        "start": {
          "orbit": {
            "body": "kiln",
            "r": 600,
            "angle": 0
          }
        },
        "heading": "retrograde",
        "stages": [
          {
            "id": "booster",
            "name": "Booster",
            "sprite": "booster",
            "dryMass": 1,
            "fuel": 1.7118909481026232,
            "thrust": 0.5834644152793249,
            "ve": 10
          },
          {
            "name": "Sunskipper",
            "sprite": "satellite",
            "dryMass": 0.4,
            "fuel": 0.7778718204262095,
            "thrust": 1.7668077306393144,
            "ve": 10
          }
        ],
        "cargo": [],
        "rcs": {
          "fuel": 60,
          "accel": 1.2,
          "maxRate": 1.6
        },
        "canRotate": true
      },
      "goals": [
        {
          "type": "reach",
          "x": -110,
          "y": 0,
          "r": 5,
          "label": "Corona sample"
        },
        {
          "type": "hit",
          "body": "kiln",
          "craft": "booster",
          "label": "Booster into Kiln"
        },
        {
          "type": "orbit",
          "body": "kiln",
          "rMin": 1190,
          "rMax": 1245,
          "label": "Far parking orbit"
        }
      ],
      "par": 13.8,
      "bounds": 4000,
      "tMax": 700,
      "predict": 400,
      "view": {
        "x": 0,
        "y": 0,
        "span": 1400
      }
    },
    {
      "id": "retrorelay",
      "name": "Retrograde Relay",
      "intro": "You are coming past Brand on a fast flyby, clockwise, the same way Relay Tern circles close in to the star. Down at the relay's height Brand burns at almost 2 Sv a second, and your ship can take 260 Sv in all, so don't chase it there. Brake at your low point into a long lap far out, where the light is weak, and wait until Relay Tern is about a third of a lap ahead of you. Then drop your low point to its height: the ghost on your path shows where it will be when you get there, so tap to bring the closest approach down and brake to match it. Once you have met it, climb straight to the cool orbit, burning prograde and a little away from the relay.",
      "objective": "Get captured by Brand (high point under 1055 k up), rendezvous with Relay Tern (within 12 k, relative speed under 0.5 k/s), then orbit Brand between 371 and 394 k up, taking under 260 Sv of radiation.",
      "teaches": "Phase far out, meet close in",
      "bodies": [
        {
          "id": "brand",
          "name": "Brand",
          "gm": 40000,
          "radius": 45,
          "color": "#ff8a5a",
          "kind": "star",
          "radiation": {
            "rate": 1,
            "at": 300,
            "dose": 260
          }
        },
        {
          "id": "tern",
          "name": "Relay Tern",
          "gm": 0,
          "radius": 4,
          "color": "#e6e6f0",
          "kind": "station",
          "orbit": {
            "parent": "brand",
            "a": 220,
            "dir": -1,
            "phase": 6.1248
          }
        }
      ],
      "ship": {
        "start": {
          "conic": {
            "body": "brand",
            "pe": 600,
            "e": 1.1,
            "nu": -1.2,
            "angle": 2.4,
            "dir": -1
          }
        },
        "heading": "retrograde",
        "stages": [
          {
            "dryMass": 1,
            "fuel": 4.365555971121975,
            "thrust": 8.048333956682963,
            "ve": 10
          }
        ],
        "cargo": [],
        "rcs": {
          "fuel": 60,
          "accel": 1.2,
          "maxRate": 1.6
        },
        "canRotate": true
      },
      "goals": [
        {
          "type": "orbit",
          "body": "brand",
          "rMin": 200,
          "rMax": 1100,
          "label": "Capture"
        },
        {
          "type": "rendezvous",
          "body": "tern",
          "dist": 12,
          "relVel": 0.5
        },
        {
          "type": "orbit",
          "body": "brand",
          "rMin": 416,
          "rMax": 439,
          "label": "Cool orbit"
        }
      ],
      "par": 14,
      "bounds": 4000,
      "tMax": 1100,
      "predict": 400,
      "view": {
        "x": 0,
        "y": 0,
        "span": 2400
      },
      "startCam": "overview"
    },
    {
      "id": "patrolshift",
      "name": "Patrol Shift",
      "intro": "Outpost Kestrel shares your orbit, well ahead of you, and you have to catch it and then move up to the cooler inner lane just below the patrols. A lower, faster lap would catch it, but that close in Forge would cook you. The cool lane outside is patrolled by three guards circling the other way, each in a red keep-out zone. Raise your high point to about 805 k up so one lap lasts long enough for Kestrel to come round to you, leaving when your dashed path slips between the patrols both ways; on the way back down, tap to bring the closest approach to Kestrel down and brake to match it. Then back off from the outpost and climb, cutting the engine on the high and low point readouts: the dose meter keeps running the whole time.",
      "objective": "Rendezvous with Outpost Kestrel (within 15 k, relative speed under 0.6 k/s), then orbit Forge between 559 and 587 k up, never entering a patrol zone and taking under 219 Sv of radiation.",
      "teaches": "Phasing in the cool lane",
      "bodies": [
        {
          "id": "forge",
          "name": "Forge",
          "gm": 40000,
          "radius": 45,
          "color": "#ffb27a",
          "kind": "star",
          "radiation": {
            "rate": 1,
            "at": 300,
            "dose": 219
          }
        },
        {
          "id": "outpost",
          "name": "Outpost Kestrel",
          "gm": 0,
          "radius": 4,
          "color": "#e6e6f0",
          "kind": "station",
          "orbit": {
            "parent": "forge",
            "a": 500,
            "phase": 2.583
          }
        },
        {
          "id": "pat1",
          "name": "Patrol 1",
          "gm": 0,
          "radius": 4,
          "color": "#e6e6f0",
          "kind": "station",
          "keepOut": 40,
          "orbit": {
            "parent": "forge",
            "a": 700,
            "dir": -1,
            "phase": 1.8
          }
        },
        {
          "id": "pat2",
          "name": "Patrol 2",
          "gm": 0,
          "radius": 4,
          "color": "#e6e6f0",
          "kind": "station",
          "keepOut": 40,
          "orbit": {
            "parent": "forge",
            "a": 700,
            "dir": -1,
            "phase": 3.8943951023931955
          }
        },
        {
          "id": "pat3",
          "name": "Patrol 3",
          "gm": 0,
          "radius": 4,
          "color": "#e6e6f0",
          "kind": "station",
          "keepOut": 40,
          "orbit": {
            "parent": "forge",
            "a": 700,
            "dir": -1,
            "phase": 5.98879020478639
          }
        }
      ],
      "ship": {
        "start": {
          "orbit": {
            "body": "forge",
            "r": 500,
            "angle": 0
          }
        },
        "heading": "prograde",
        "stages": [
          {
            "dryMass": 1,
            "fuel": 0.7860384307500734,
            "thrust": 1.7860384307500734,
            "ve": 10
          }
        ],
        "cargo": [],
        "rcs": {
          "fuel": 60,
          "accel": 1.2,
          "maxRate": 1.6
        },
        "canRotate": true
      },
      "goals": [
        {
          "type": "rendezvous",
          "body": "outpost",
          "dist": 15,
          "relVel": 0.6
        },
        {
          "type": "orbit",
          "body": "forge",
          "rMin": 604,
          "rMax": 632,
          "label": "Inner lane"
        }
      ],
      "par": 4.8,
      "bounds": 4000,
      "tMax": 1400,
      "predict": 400,
      "view": {
        "x": 0,
        "y": 0,
        "span": 2000
      }
    },
    {
      "id": "solarsurvey",
      "name": "Solar Survey",
      "intro": "You are on a lopsided orbit round Lumen, and its low point dips deep into the heat. Round off your orbit at the top first, then spread the three survey probes round the star: drop one (E), and fly a phasing lap before each of the next two. Once dropped, every probe soaks up radiation until the whole job is done, parking included, so the slow, cool phasing laps of Constellation take too long: dip your low point to about 160 k up for quicker laps instead, a little less deep on the second, and watch the probes' dose. Then climb straight out to your parking orbit and round it off on the readouts before those low laps add up.",
      "objective": "Orbit Lumen between 315 and 405 k up, spread the three probes at least 112° apart in orbits between 330 and 380 k up, then orbit Lumen between 766 and 810 k up, with no probe over 192 Sv and you under 242 Sv.",
      "teaches": "A constellation on dose budgets",
      "bodies": [
        {
          "id": "lumen",
          "name": "Lumen",
          "gm": 40000,
          "radius": 45,
          "color": "#fff1b0",
          "kind": "star",
          "radiation": {
            "rate": 0.5,
            "at": 300,
            "dose": 242
          }
        }
      ],
      "ship": {
        "start": {
          "conic": {
            "body": "lumen",
            "pe": 210,
            "e": 0.3115,
            "nu": 2.5,
            "angle": 0
          }
        },
        "heading": "prograde",
        "stages": [
          {
            "dryMass": 1,
            "fuel": 5.863344433581002,
            "thrust": 7.4633444335810015,
            "ve": 10
          }
        ],
        "cargo": [
          {
            "id": "sv1",
            "name": "Survey 1",
            "mass": 0.2,
            "dose": 192
          },
          {
            "id": "sv2",
            "name": "Survey 2",
            "mass": 0.2,
            "dose": 192
          },
          {
            "id": "sv3",
            "name": "Survey 3",
            "mass": 0.2,
            "dose": 192
          }
        ],
        "rcs": {
          "fuel": 60,
          "accel": 1.2,
          "maxRate": 1.6
        },
        "canRotate": true
      },
      "goals": [
        {
          "type": "orbit",
          "body": "lumen",
          "rMin": 360,
          "rMax": 450,
          "label": "Survey orbit"
        },
        {
          "type": "spread",
          "body": "lumen",
          "crafts": [
            "sv1",
            "sv2",
            "sv3"
          ],
          "rMin": 375,
          "rMax": 425,
          "minSep": 1.9547687622336491
        },
        {
          "type": "orbit",
          "body": "lumen",
          "rMin": 811,
          "rMax": 855,
          "label": "Parking orbit"
        }
      ],
      "par": 12.8,
      "bounds": 4000,
      "tMax": 1000,
      "predict": 400,
      "view": {
        "x": 0,
        "y": 0,
        "span": 2200
      }
    },
    // Chapter: Shadows and Beams
    {
      "id": "shadedrop",
      "name": "Shade Drop",
      "intro": "Brand is a hot star and a wide disc, so Veil's shadow has a dark core, the umbra, where none of Brand shows and you take no dose, inside a lighter penumbra where part of the disc peeks round. Lee Station rides in that umbra and needs the relay you carry, but once you drop it (E) the relay can take only 1 Sv. Burn prograde on the day side so your climb rises into the dark cone (the glow on your path goes out there) and park at L2, beyond the station. Then nudge toward the station until your path runs through it and drop the relay: it falls in down the shadow.",
      "objective": "Hold within 15 k of Veil's L2 for 8 s, then get the relay within 12 k of Lee Station, with the relay under 1 Sv and you under 11 Sv.",
      "teaches": "Umbra and penumbra · drop in the shade",
      "bodies": [
        {
          "id": "brand",
          "name": "Brand",
          "gm": 40000,
          "radius": 45,
          "color": "#ffcf5a",
          "kind": "star",
          "radiation": {
            "rate": 0.6,
            "at": 300,
            "dose": 11
          }
        },
        {
          "id": "veil",
          "name": "Veil",
          "gm": 6000,
          "radius": 34,
          "color": "#d8b67a",
          "orbit": {
            "parent": "brand",
            "a": 520,
            "phase": 0.9
          }
        },
        {
          "id": "lee",
          "name": "Lee Station",
          "gm": 0,
          "radius": 4,
          "color": "#e6e6f0",
          "kind": "station",
          "orbit": {
            "parent": "brand",
            "a": 592.1739130434783,
            "n": 0.01808730659857616,
            "phase": 0.9,
            "reflex": false
          }
        }
      ],
      "ship": {
        "start": {
          "orbit": {
            "body": "veil",
            "r": 60,
            "angle": 0
          }
        },
        "heading": "prograde",
        "stages": [
          {
            "dryMass": 1,
            "fuel": 0.6200750320474352,
            "thrust": 1.9200750320474353,
            "ve": 10
          }
        ],
        "cargo": [
          {
            "id": "relay",
            "name": "Relay",
            "mass": 0.3,
            "dose": 1
          }
        ],
        "rcs": {
          "fuel": 60,
          "accel": 1.2,
          "maxRate": 1.6
        },
        "canRotate": true
      },
      "goals": [
        {
          "type": "hold",
          "lagrange": {
            "body": "veil",
            "lead": 0,
            "scale": 1.3985
          },
          "r": 15,
          "hold": 8,
          "relVel": 1,
          "label": "L2"
        },
        {
          "type": "reach",
          "body": "lee",
          "craft": "relay",
          "r": 12,
          "label": "Lee Station"
        }
      ],
      "par": 3.5,
      "bounds": 4000,
      "tMax": 600,
      "predict": 300,
      "view": {
        "x": 300,
        "y": 300,
        "span": 1500
      },
      "startCam": "overview"
    },
    {
      "id": "backwardmoon",
      "name": "Backward Moon",
      "intro": "You are drifting out of Mire's shadow and sinking toward it, and out in Ardent's light your 2.45 Sv lasts only a few seconds. Kesh, Mire's backward moon, comes round the wrong way and passes right under you in about ten seconds. Its umbra is a short dark spike pointing away from Ardent, narrowing as it goes, so tuck in close behind Kesh as it passes and move with it. Then let yourself down onto its night side, gently: every second you take doing either is fuel and dose you need for the other.",
      "objective": "Stay within 24 k of Kesh, moving with it (under 0.39 k/s), for 3 s, then land on Kesh's night side slower than 0.85 k/s, taking under 2.45 Sv of radiation.",
      "teaches": "An eclipse that passes · hide close behind",
      "bodies": [
        {
          "id": "ardent",
          "name": "Ardent",
          "gm": 40000,
          "radius": 45,
          "color": "#ff8a5a",
          "kind": "star",
          "radiation": {
            "rate": 1.5,
            "at": 300,
            "dose": 2.45
          }
        },
        {
          "id": "mire",
          "name": "Mire",
          "gm": 6000,
          "radius": 30,
          "color": "#5fbf7f",
          "orbit": {
            "parent": "ardent",
            "a": 520,
            "phase": 0
          }
        },
        {
          "id": "kesh",
          "name": "Kesh",
          "gm": 30,
          "radius": 16,
          "color": "#b8bcc6",
          "spin": 0.01808730659857616,
          "orbit": {
            "parent": "mire",
            "a": 110,
            "phase": -0.5,
            "dir": -1
          }
        }
      ],
      "ship": {
        "start": {
          "orbit": {
            "body": "mire",
            "r": 135,
            "angle": 0,
            "dir": -1,
            "speed": 0.75
          }
        },
        "heading": "prograde",
        "stages": [
          {
            "dryMass": 1,
            "fuel": 1.8863709892679585,
            "thrust": 5.772741978535917,
            "ve": 10
          }
        ],
        "cargo": [],
        "rcs": {
          "fuel": 60,
          "accel": 1.2,
          "maxRate": 1.6
        },
        "canRotate": true
      },
      "goals": [
        {
          "type": "hold",
          "body": "kesh",
          "r": 24,
          "relVel": 0.39,
          "hold": 3,
          "label": "Behind Kesh"
        },
        {
          "type": "hit",
          "body": "kesh",
          "site": {
            "angle": 0,
            "width": 1.6
          },
          "maxSpeed": 0.85,
          "label": "Kesh's night side"
        }
      ],
      "par": 9.9,
      "bounds": 4000,
      "tMax": 300,
      "predict": 150,
      "view": {
        "x": 450,
        "y": 0,
        "span": 420
      }
    },
    {
      "id": "umbrellafield",
      "name": "Umbrella Field",
      "intro": "Corona's light is fierce all the way out, and the only shade is behind the big rocks circling it, the umbrellas: each casts a dark umbra close behind it, fading into a lighter penumbra. Touch one and your ship is lost, and a climb right now runs straight into them. Umbrella 1 circles just inside your orbit, faster than you, and its shadow is about to sweep over you: climb from under it and your path slips behind one umbrella after another. Round off in the band at the top, then catch Parasol Post, just behind you there: the dose keeps adding up while you close in.",
      "objective": "Orbit Corona between 770 and 840 k, then rendezvous with Parasol Post (within 15 k, relative speed under 0.5 k/s), taking under 4.8 Sv of radiation.",
      "teaches": "Rocks as shade",
      "bodies": [
        {
          "id": "corona",
          "name": "Corona",
          "gm": 40000,
          "radius": 45,
          "color": "#ffcf5a",
          "kind": "star",
          "radiation": {
            "rate": 0.1,
            "at": 300,
            "dose": 4.8
          }
        },
        {
          "id": "brolly0",
          "name": "Umbrella 1",
          "kind": "rock",
          "gm": 0,
          "radius": 24,
          "color": "#8d8478",
          "orbit": {
            "parent": "corona",
            "a": 262,
            "phase": -0.2
          }
        },
        {
          "id": "brolly1",
          "name": "Umbrella 2",
          "kind": "rock",
          "gm": 0,
          "radius": 24,
          "color": "#8d8478",
          "orbit": {
            "parent": "corona",
            "a": 340,
            "phase": 0.2194
          }
        },
        {
          "id": "brolly2",
          "name": "Umbrella 3",
          "kind": "rock",
          "gm": 0,
          "radius": 24,
          "color": "#8d8478",
          "orbit": {
            "parent": "corona",
            "a": 390,
            "phase": 0.5187
          }
        },
        {
          "id": "brolly3",
          "name": "Umbrella 4",
          "kind": "rock",
          "gm": 0,
          "radius": 24,
          "color": "#8d8478",
          "orbit": {
            "parent": "corona",
            "a": 450,
            "phase": 0.7979
          }
        },
        {
          "id": "brolly4",
          "name": "Umbrella 5",
          "kind": "rock",
          "gm": 0,
          "radius": 24,
          "color": "#8d8478",
          "orbit": {
            "parent": "corona",
            "a": 520,
            "phase": 1.0772
          }
        },
        {
          "id": "brolly5",
          "name": "Umbrella 6",
          "kind": "rock",
          "gm": 0,
          "radius": 24,
          "color": "#8d8478",
          "orbit": {
            "parent": "corona",
            "a": 600,
            "phase": 1.3265
          }
        },
        {
          "id": "post",
          "name": "Parasol Post",
          "gm": 0,
          "radius": 3,
          "color": "#e6e6f0",
          "kind": "station",
          "orbit": {
            "parent": "corona",
            "a": 800,
            "phase": 1.7072
          }
        }
      ],
      "ship": {
        "start": {
          "orbit": {
            "body": "corona",
            "r": 300,
            "angle": 0
          }
        },
        "heading": "prograde",
        "stages": [
          {
            "dryMass": 1,
            "fuel": 0.9347923344020315,
            "thrust": 1.9347923344020315,
            "ve": 10
          }
        ],
        "cargo": [],
        "rcs": {
          "fuel": 60,
          "accel": 1.2,
          "maxRate": 1.6
        },
        "canRotate": true
      },
      "goals": [
        {
          "type": "orbit",
          "body": "corona",
          "rMin": 770,
          "rMax": 840,
          "label": "Cool band"
        },
        {
          "type": "rendezvous",
          "body": "post",
          "dist": 15,
          "relVel": 0.5
        }
      ],
      "par": 5.5,
      "bounds": 4000,
      "tMax": 900,
      "predict": 300,
      "view": {
        "x": 0,
        "y": 0,
        "span": 1800
      },
      "startCam": "overview"
    },
    {
      "id": "beacon",
      "name": "Lighthouse",
      "intro": "Pharos is a pulsar: it sweeps two narrow beams of radiation round like a lighthouse, and outside them there is none at all. You are climbing away slowly on an orbit that falls back, and a beam is coming round behind you; you can take less than 2 Sv. A pulsar is a point, so Skerry's shadow is a sharp wedge that never ends, and the Lee Light buoy marks it. Burn hard now, a little outward of prograde, and trim your path through Lee Light: arrive as the beam does and the wedge hides you, burn too gently and the beam finds you before you get there.",
      "objective": "Fly within 20 k of Lee Light, then get 1800 k from Pharos, taking under 1.8 Sv of radiation.",
      "teaches": "Pulsars · hide in a sharp shadow",
      "bodies": [
        {
          "id": "pharos",
          "name": "Pharos",
          "gm": 30000,
          "radius": 10,
          "color": "#e4dcff",
          "kind": "pulsar",
          "radiation": {
            "rate": 6.5,
            "at": 300,
            "dose": 1.8,
            "beam": {
              "width": 0.3,
              "period": 150,
              "phase": 0
            }
          }
        },
        {
          "id": "skerry",
          "name": "Skerry",
          "gm": 100,
          "radius": 25,
          "color": "#b8bcc6",
          "orbit": {
            "parent": "pharos",
            "a": 700,
            "phase": 1.7
          }
        },
        {
          "id": "leelight",
          "name": "Lee Light",
          "gm": 0,
          "radius": 3,
          "color": "#e6e6f0",
          "kind": "station",
          "orbit": {
            "parent": "pharos",
            "a": 810,
            "n": 0.009352195295828244,
            "phase": 1.7,
            "reflex": false
          }
        }
      ],
      "ship": {
        "start": {
          "conic": {
            "body": "pharos",
            "pe": 150,
            "e": 0.5,
            "nu": 0.8,
            "angle": 0
          }
        },
        "heading": "prograde",
        "stages": [
          {
            "dryMass": 1,
            "fuel": 1.4351296512898744,
            "thrust": 2.4351296512898744,
            "ve": 10
          }
        ],
        "cargo": [],
        "rcs": {
          "fuel": 60,
          "accel": 1.2,
          "maxRate": 1.6
        },
        "canRotate": true
      },
      "goals": [
        {
          "type": "reach",
          "body": "leelight",
          "r": 20,
          "label": "Lee Light"
        },
        {
          "type": "escape",
          "body": "pharos",
          "r": 1800,
          "label": "Deep space"
        }
      ],
      "par": 7.4,
      "bounds": 4000,
      "tMax": 500,
      "predict": 300,
      "view": {
        "x": -300,
        "y": 400,
        "span": 2200
      },
      "startCam": "overview"
    },
    {
      "id": "widdershins",
      "name": "Wrong Way Round",
      "intro": "A beam from Vela is about to sweep over you, and it turns almost as fast as you go round: going with it, it would sit on you for most of a minute, but against its spin it is gone in seconds. Climbing first and turning round up high would be cheaper, and far too slow. Flip now and burn retrograde right through a stop until you are going round the other way, and keep burning until your path climbs to meet Widdershins Station, which orbits backwards. The path glows where a beam catches you: watch the glow shrink as you turn round. Hold the nose right on the retrograde marker: a few degrees off and you arrive late, under the next sweeps, or spend the little spare fuel chasing the station.",
      "objective": "Orbit Vela the wrong way round (clockwise) between 150 and 700 k, then rendezvous with Widdershins Station (within 10 k, relative speed under 0.3 k/s), taking under 5.4 Sv of radiation.",
      "teaches": "Cross the beam against its spin",
      "bodies": [
        {
          "id": "vela",
          "name": "Vela",
          "gm": 3000,
          "radius": 8,
          "color": "#e4dcff",
          "kind": "pulsar",
          "radiation": {
            "rate": 0.15,
            "at": 250,
            "dose": 5.4,
            "beam": {
              "width": 0.3,
              "period": 317,
              "phase": -0.2
            }
          }
        },
        {
          "id": "widd",
          "name": "Widdershins Station",
          "gm": 0,
          "radius": 3,
          "color": "#e6e6f0",
          "kind": "station",
          "orbit": {
            "parent": "vela",
            "a": 500,
            "phase": 1.86,
            "dir": -1
          }
        }
      ],
      "ship": {
        "start": {
          "orbit": {
            "body": "vela",
            "r": 250,
            "angle": 0
          }
        },
        "heading": "prograde",
        "stages": [
          {
            "dryMass": 1,
            "fuel": 1.7182818284590455,
            "thrust": 2.7182818284590455,
            "ve": 10
          }
        ],
        "cargo": [],
        "rcs": {
          "fuel": 60,
          "accel": 1.2,
          "maxRate": 1.6
        },
        "canRotate": true
      },
      "goals": [
        {
          "type": "orbit",
          "body": "vela",
          "rMin": 150,
          "rMax": 700,
          "dir": -1,
          "label": "Wrong way round"
        },
        {
          "type": "rendezvous",
          "body": "widd",
          "dist": 10,
          "relVel": 0.3
        }
      ],
      "par": 9.1,
      "bounds": 3000,
      "tMax": 500,
      "predict": 300,
      "view": {
        "x": 0,
        "y": 0,
        "span": 1300
      },
      "startCam": "overview"
    },
    {
      "id": "keeper",
      "name": "Keeper's Station",
      "intro": "Keeper's Station rides the 500 k orbit, which turns exactly with Corvus's beams, so it sits between them forever, and so do you, on the far side. To catch up you must cross a beam: near the 500 k orbit it turns almost with you and lingers, but deep down you cross it fast (the path glows where it will catch you). Dive into the deep lane on the booster, round off down there and drop it (the stage button) where its orbit stays well clear of the station's: the readout says STAGE NOW → SAFE ORBIT when it is. Then climb on the upper stage when Keeper is about 50° ahead of you, and match its speed with what little fuel is left.",
      "objective": "Orbit Corvus between 280 and 340 k, then rendezvous with Keeper's Station (within 12 k, relative speed under 0.4 k/s), taking under 11 Sv of radiation, with no spent stage on an orbit that crosses the station's.",
      "teaches": "Phase through a beam · stage where it is safe",
      "bodies": [
        {
          "id": "corvus",
          "name": "Corvus",
          "gm": 10000,
          "radius": 10,
          "color": "#e4dcff",
          "kind": "pulsar",
          "radiation": {
            "rate": 0.11,
            "at": 500,
            "dose": 11,
            "beam": {
              "width": 0.3,
              "period": 702.4814731040725,
              "phase": 1.5707963267948966
            }
          }
        },
        {
          "id": "keeper",
          "name": "Keeper's Station",
          "gm": 0,
          "radius": 4,
          "color": "#e6e6f0",
          "kind": "station",
          "protect": true,
          "protectRadius": 30,
          "orbit": {
            "parent": "corvus",
            "a": 500,
            "phase": 3.141592653589793
          }
        }
      ],
      "ship": {
        "start": {
          "orbit": {
            "body": "corvus",
            "r": 500,
            "angle": 0
          }
        },
        "heading": "prograde",
        "stages": [
          {
            "name": "Booster",
            "sprite": "booster",
            "dryMass": 1,
            "fuel": 0.25059901716087574,
            "thrust": 1.6948832613031577,
            "ve": 10
          },
          {
            "name": "Upper stage",
            "sprite": "satellite",
            "dryMass": 0.4,
            "fuel": 0.044284244142282075,
            "thrust": 0.2665705464853692,
            "ve": 10
          }
        ],
        "cargo": [],
        "rcs": {
          "fuel": 60,
          "accel": 1.2,
          "maxRate": 1.6
        },
        "canRotate": true
      },
      "goals": [
        {
          "type": "orbit",
          "body": "corvus",
          "rMin": 280,
          "rMax": 340,
          "label": "Deep lane"
        },
        {
          "type": "rendezvous",
          "body": "keeper",
          "dist": 12,
          "relVel": 0.4
        }
      ],
      "par": 2.4,
      "bounds": 3000,
      "tMax": 950,
      "predict": 300,
      "view": {
        "x": 0,
        "y": 0,
        "span": 1300
      },
      "startCam": "overview"
    },
    // Chapter: Magnetic Shelter
    {
      "id": "stormwarn",
      "name": "Storm Warning",
      "intro": "Corona's wind is charged particles, and Halde's magnetic field turns them away: inside its magnetosphere, the blue bubble, you take none. A storm hits at T+1:15 and squashes the bubble's nose in past your orbit; the red dotted line shows where to. Get down under the radiation belt before it hits, crossing the belt quickly, and wait there until the storm has passed. Then climb back up through the belt to your work orbit. Both crossings come out of the same dose budget.",
      "objective": "Orbit Halde between 13 and 29 k up when the storm ends (T+2:45), then between 102 and 114 k up, taking under 20 Sv.",
      "teaches": "Magnetospheres · a scheduled storm",
      "bodies": [
        {
          "id": "corona",
          "name": "Corona",
          "gm": 0,
          "radius": 60,
          "color": "#ffcf5a",
          "kind": "star",
          "x": -1500,
          "y": 0,
          "radiation": {
            "rate": 0.3,
            "at": 1500,
            "dose": 20,
            "particles": 1,
            "storm": {
              "start": 75,
              "end": 165,
              "rate": 1.5,
              "squeeze": 0.5
            }
          }
        },
        {
          "id": "halde",
          "name": "Halde",
          "gm": 8000,
          "radius": 35,
          "color": "#4f8fe0",
          "magnetosphere": {
            "nose": 170,
            "width": 230,
            "tail": 1200
          },
          "belt": {
            "rMin": 75,
            "rMax": 110
          }
        }
      ],
      "ship": {
        "start": {
          "orbit": {
            "body": "halde",
            "r": 150,
            "angle": -0.51
          }
        },
        "heading": "prograde",
        "stages": [
          {
            "dryMass": 1,
            "fuel": 2.126768365186156,
            "thrust": 3.126768365186156,
            "ve": 10
          }
        ],
        "cargo": [],
        "rcs": {
          "fuel": 60,
          "accel": 1.2,
          "maxRate": 1.6
        },
        "canRotate": true
      },
      "goals": [
        {
          "type": "orbit",
          "body": "halde",
          "rMin": 48,
          "rMax": 64,
          "after": 165,
          "label": "Under the belt"
        },
        {
          "type": "orbit",
          "body": "halde",
          "rMin": 137,
          "rMax": 149,
          "label": "Work orbit"
        }
      ],
      "par": 9.5,
      "bounds": 2500,
      "tMax": 500,
      "predict": 200,
      "view": {
        "x": -150,
        "y": 0,
        "span": 700
      }
    },
    {
      "id": "slot",
      "name": "The Slot",
      "intro": "Gauss has two radiation belts with a narrow slot of clean space between them, and Slot Station rides in it. Above the outer belt you are safe inside Gauss's magnetosphere, but only up to its edge on the sunward side, where Ferro's wind gets in. Every second in a belt costs 1 Sv. Phase up here until the station is in the right place, drop through the outer belt once without dipping into the inner one, and dock. Then climb back out through the outer belt to your parking orbit.",
      "objective": "Rendezvous with Slot Station (within 10 k, relative speed under 0.3 k/s), then orbit Gauss between 155 and 180 k up, taking under 25 Sv.",
      "teaches": "Belts and magnetospheres · a narrow slot",
      "bodies": [
        {
          "id": "ferro",
          "name": "Ferro",
          "gm": 0,
          "radius": 60,
          "color": "#ff8a5a",
          "kind": "star",
          "x": -1800,
          "y": 0,
          "radiation": {
            "rate": 1.5,
            "at": 1800,
            "dose": 25,
            "particles": 1
          }
        },
        {
          "id": "gauss",
          "name": "Gauss",
          "gm": 20000,
          "radius": 35,
          "color": "#a98be8",
          "magnetosphere": {
            "nose": 230,
            "width": 300,
            "tail": 1500
          },
          "belt": [
            {
              "rMin": 55,
              "rMax": 85
            },
            {
              "rMin": 130,
              "rMax": 170
            }
          ]
        },
        {
          "id": "slotst",
          "name": "Slot Station",
          "gm": 0,
          "radius": 4,
          "color": "#e6e6f0",
          "kind": "station",
          "orbit": {
            "parent": "gauss",
            "a": 105,
            "phase": 2
          }
        }
      ],
      "ship": {
        "start": {
          "orbit": {
            "body": "gauss",
            "r": 200,
            "angle": 0
          }
        },
        "heading": "prograde",
        "stages": [
          {
            "dryMass": 1,
            "fuel": 2.0041660239464334,
            "thrust": 3.0041660239464334,
            "ve": 10
          }
        ],
        "cargo": [],
        "rcs": {
          "fuel": 60,
          "accel": 1.2,
          "maxRate": 1.6
        },
        "canRotate": true
      },
      "goals": [
        {
          "type": "rendezvous",
          "body": "slotst",
          "dist": 10,
          "relVel": 0.3
        },
        {
          "type": "orbit",
          "body": "gauss",
          "rMin": 190,
          "rMax": 215,
          "label": "Parking orbit"
        }
      ],
      "par": 9,
      "bounds": 2500,
      "tMax": 600,
      "predict": 200,
      "view": {
        "x": -150,
        "y": 0,
        "span": 800
      }
    },
    {
      "id": "stormfront",
      "name": "Storm Front",
      "intro": "Pyre has just thrown out a storm, and its front is racing outward: the red ring. It reaches Cinder Outpost, a bare rock with no magnetic field, at T+1:47, and Vale further out a minute later. Vale's magnetosphere is the only shelter. Head for Vale now, fast enough to beat the front there (aim a little to one side of it), and brake into a low orbit inside Vale's bubble. Caught in the open, the front takes ages to pass you. Once it has passed, head back to the outpost: whatever fuel you spent racing the front isn't there for the trip home.",
      "objective": "Orbit Vale between 19 and 55 k up once the storm has passed it (T+4:31), then fly back to within 40 k of Cinder Outpost, taking under 15 Sv.",
      "teaches": "A storm front moving out · outrun it",
      "bodies": [
        {
          "id": "pyre",
          "name": "Pyre",
          "gm": 0,
          "radius": 60,
          "color": "#ffcf5a",
          "kind": "star",
          "x": -1500,
          "y": 0,
          "radiation": {
            "rate": 0.05,
            "at": 1500,
            "dose": 15,
            "particles": 1,
            "storm": {
              "start": 0,
              "end": 100,
              "rate": 3,
              "squeeze": 0.7,
              "speed": 14
            }
          }
        },
        {
          "id": "cinder",
          "name": "Cinder Outpost",
          "gm": 0,
          "radius": 14,
          "color": "#d9694a",
          "kind": "rock",
          "x": 0,
          "y": 0
        },
        {
          "id": "vale",
          "name": "Vale",
          "gm": 3000,
          "radius": 25,
          "color": "#5fbf7f",
          "x": 900,
          "y": 0,
          "magnetosphere": {
            "nose": 130,
            "width": 170,
            "tail": 900
          }
        }
      ],
      "ship": {
        "start": {
          "free": {
            "x": 0,
            "y": -30
          }
        },
        "heading": 0,
        "stages": [
          {
            "dryMass": 1,
            "fuel": 3.5722251951421597,
            "thrust": 4.57222519514216,
            "ve": 10
          }
        ],
        "cargo": [],
        "rcs": {
          "fuel": 60,
          "accel": 1.2,
          "maxRate": 1.6
        },
        "canRotate": true
      },
      "goals": [
        {
          "type": "orbit",
          "body": "vale",
          "rMin": 44,
          "rMax": 80,
          "after": 271,
          "label": "In Vale's bubble"
        },
        {
          "type": "reach",
          "body": "cinder",
          "r": 40,
          "label": "Back at the outpost"
        }
      ],
      "par": 14,
      "bounds": 3000,
      "tMax": 800,
      "predict": 260,
      "view": {
        "x": 200,
        "y": 0,
        "span": 1700
      },
      "startCam": "overview"
    },
    {
      "id": "moontail",
      "name": "Moon in the Tail",
      "intro": "A storm is blowing, and only Tor's magnetosphere keeps it off you; its tail stretches far behind Tor, away from Brand. Wick Base needs a supply pod, but Wick has no field of its own, and the pod can take only 3 Sv once you let it go. Watch Wick swing round into Tor's tail, and time your climb so the pod drops onto it while it's in there. Drop the pod right after your burn so it coasts up on its own, then steer yourself off the collision course and back down into a low orbit, inside the bubble.",
      "objective": "Land the pod on Wick (it may take under 3 Sv), then orbit Tor between 41 and 57 k up, taking under 12 Sv yourself.",
      "teaches": "Magnetotails · a moon passing through",
      "bodies": [
        {
          "id": "brand",
          "name": "Brand",
          "gm": 0,
          "radius": 60,
          "color": "#ffcf5a",
          "kind": "star",
          "x": -1600,
          "y": 0,
          "radiation": {
            "rate": 0.2,
            "at": 1600,
            "dose": 12,
            "particles": 1,
            "storm": {
              "start": 0,
              "end": 400,
              "rate": 2,
              "squeeze": 0.6,
              "ramp": 0
            }
          }
        },
        {
          "id": "tor",
          "name": "Tor",
          "gm": 6000,
          "radius": 30,
          "color": "#4f8fe0",
          "magnetosphere": {
            "nose": 160,
            "width": 200,
            "tail": 1400
          }
        },
        {
          "id": "wick",
          "name": "Wick",
          "gm": 250,
          "radius": 13,
          "color": "#b8bcc6",
          "orbit": {
            "parent": "tor",
            "a": 260,
            "phase": -2
          }
        }
      ],
      "ship": {
        "start": {
          "orbit": {
            "body": "tor",
            "r": 75,
            "angle": 0
          }
        },
        "heading": "prograde",
        "stages": [
          {
            "dryMass": 1,
            "fuel": 1.0687544405076617,
            "thrust": 2.3687544405076615,
            "ve": 10
          }
        ],
        "cargo": [
          {
            "id": "pod",
            "name": "Supply pod",
            "mass": 0.3,
            "dose": 3
          }
        ],
        "rcs": {
          "fuel": 60,
          "accel": 1.2,
          "maxRate": 1.6
        },
        "canRotate": true
      },
      "goals": [
        {
          "type": "hit",
          "body": "wick",
          "craft": "pod",
          "label": "Pod to Wick Base"
        },
        {
          "type": "orbit",
          "body": "tor",
          "rMin": 71,
          "rMax": 87,
          "label": "Back in the bubble"
        }
      ],
      "par": 5,
      "bounds": 2500,
      "tMax": 500,
      "predict": 220,
      "view": {
        "x": 150,
        "y": 0,
        "span": 800
      }
    },
    {
      "id": "lightwind",
      "name": "Light and Wind",
      "intro": "Wisp is a pulsar: its wind is particles, which Gale's magnetosphere keeps off you, but its two sweeping beams are light, and the bubble does nothing about those. Only Gale itself blocks the beams, in the narrow shadow on its far side. A beam crosses Gale's line every 40 s, and so does your orbit if you set it right: an orbit 40 s round, timed so each sweep finds you behind Gale. Lower your orbit to the band at the right moment, stay in it while the beams go by, then climb back to the high orbit.",
      "objective": "Orbit Gale between 25 and 33 k up (about 40 s round) and still be there at T+6:00, then orbit between 52 and 64 k up, taking under 13 Sv.",
      "teaches": "Light and wind · an orbit timed to the beam",
      "bodies": [
        {
          "id": "wisp",
          "name": "Wisp",
          "gm": 0,
          "radius": 8,
          "color": "#e4dcff",
          "kind": "pulsar",
          "x": -1500,
          "y": 0,
          "radiation": {
            "rate": 1.2,
            "at": 1500,
            "dose": 13,
            "beam": {
              "width": 0.35,
              "period": 80,
              "phase": 0.3
            }
          }
        },
        {
          "id": "wispwind",
          "name": "Wisp's wind",
          "gm": 0,
          "radius": 2,
          "color": "#e4dcff",
          "hidden": true,
          "x": -1500,
          "y": 0,
          "radiation": {
            "rate": 0.4,
            "at": 1500,
            "dose": 13,
            "particles": 1
          }
        },
        {
          "id": "gale",
          "name": "Gale",
          "gm": 8000,
          "radius": 40,
          "color": "#a98be8",
          "magnetosphere": {
            "nose": 115,
            "width": 150,
            "tail": 900
          }
        }
      ],
      "ship": {
        "start": {
          "orbit": {
            "body": "gale",
            "r": 95,
            "angle": 2
          }
        },
        "heading": "prograde",
        "stages": [
          {
            "dryMass": 1,
            "fuel": 0.49182469764127035,
            "thrust": 1.4918246976412703,
            "ve": 10
          }
        ],
        "cargo": [],
        "rcs": {
          "fuel": 60,
          "accel": 1.2,
          "maxRate": 1.6
        },
        "canRotate": true
      },
      "goals": [
        {
          "type": "orbit",
          "body": "gale",
          "rMin": 65,
          "rMax": 73,
          "after": 360,
          "label": "Timed to the beam"
        },
        {
          "type": "orbit",
          "body": "gale",
          "rMin": 92,
          "rMax": 104,
          "label": "Back to the high orbit"
        }
      ],
      "par": 3.8,
      "bounds": 2500,
      "tMax": 600,
      "predict": 200,
      "view": {
        "x": -100,
        "y": 0,
        "span": 700
      }
    },
    {
      "id": "pocket",
      "name": "Pocket",
      "intro": "Jovan's radiation belt is thick, but its moon Gan has a magnetic field of its own, and inside Gan's little magnetosphere the belt can't reach you: a clean pocket in the middle of it. You need to call at Gan and wait there until T+5:20. Drop from your high orbit down to Gan, letting it catch you up, and settle into a tight orbit inside the pocket. Don't wait about: Gan passes close under your orbit at about T+1:15 and its pull will throw you off it. Then leave it, cross the rest of the belt and park in the clear space beneath it. Leave Gan at the right point of your loop: too early and Gan flings you into Jovan, too late and you fall back into the belt. Both crossings come out of the same dose budget, and an orbit round Gan that strays out of the pocket takes the belt's full dose.",
      "objective": "Orbit Gan between 14 and 21 k up and still be there at T+5:20, then get down under the belt and park in an orbit round Jovan whose high point is under 114 k up, taking under 23.5 Sv.",
      "teaches": "A moon's own magnetosphere · a pocket in the belt",
      "bodies": [
        {
          "id": "helion",
          "name": "Helion",
          "gm": 0,
          "radius": 60,
          "color": "#ffcf5a",
          "kind": "star",
          "x": -3000,
          "y": 0,
          "radiation": {
            "rate": 0.05,
            "at": 3000,
            "dose": 23.5,
            "particles": 1
          }
        },
        {
          "id": "jovan",
          "name": "Jovan",
          "gm": 30000,
          "radius": 66,
          "color": "#d8b67a",
          "magnetosphere": {
            "nose": 1200,
            "width": 1400,
            "tail": 4000
          },
          "belt": {
            "rMin": 200,
            "rMax": 380,
            "rate": 0.6
          }
        },
        {
          "id": "gan",
          "name": "Gan",
          "gm": 2000,
          "radius": 14,
          "color": "#b8bcc6",
          "magnetosphere": {
            "nose": 55,
            "width": 65,
            "tail": 160
          },
          "orbit": {
            "parent": "jovan",
            "a": 330,
            "phase": -0.92
          }
        }
      ],
      "ship": {
        "start": {
          "orbit": {
            "body": "jovan",
            "r": 445,
            "angle": 0
          }
        },
        "heading": "prograde",
        "stages": [
          {
            "dryMass": 1,
            "fuel": 3.6645902709881257,
            "thrust": 4.664590270988126,
            "ve": 10
          }
        ],
        "cargo": [],
        "rcs": {
          "fuel": 60,
          "accel": 1.2,
          "maxRate": 1.6
        },
        "canRotate": true
      },
      "goals": [
        {
          "type": "orbit",
          "body": "gan",
          "rMin": 28,
          "rMax": 35,
          "after": 320,
          "label": "In Gan's pocket"
        },
        {
          "type": "reach",
          "body": "jovan",
          "r": 190,
          "label": "Under the belt"
        },
        {
          "type": "orbit",
          "body": "jovan",
          "rMin": 66,
          "rMax": 180,
          "label": "Parked under the belt"
        }
      ],
      "unstableStart": "Gan passes close at T+1:15",
      "par": 13.5,
      "bounds": 3000,
      "tMax": 800,
      "predict": 250,
      "view": {
        "x": 0,
        "y": 0,
        "span": 1100
      }
    },
    // Chapter: Deep Gravity
    {
      "id": "heavystar",
      "name": "Heavy Star",
      "intro": "Kern is a neutron star: no bigger than a moon, but so dense that close in it pulls far harder than any planet. Inside the dashed ring (about 90 k) no orbit is stable, and a pass that dips in there whips you round much further than half a turn. Brake a little at the top of your orbit and watch the dashed path swing round toward the gate as your low point drops; Ash crosses your orbit soon, so don't wait around. Kern Watch comes up behind you at the gate, much faster than you: burn toward its marker as it closes and match its speed.",
      "objective": "Whirl round Kern through the gate, then rendezvous with Kern Watch (within 12 k, relative speed under 0.5 k/s).",
      "teaches": "Neutron stars · whirling round",
      "bodies": [
        {
          "id": "kern",
          "name": "Kern",
          "gm": 40000,
          "radius": 12,
          "pw": 30,
          "color": "#e4dcff",
          "kind": "pulsar"
        },
        {
          "id": "ash",
          "name": "Ash",
          "gm": 60,
          "radius": 18,
          "color": "#a89f91",
          "orbit": {
            "parent": "kern",
            "a": 480,
            "phase": -2.35
          }
        },
        {
          "id": "watch",
          "name": "Kern Watch",
          "gm": 0,
          "radius": 3,
          "color": "#e6e6f0",
          "kind": "station",
          "orbit": {
            "parent": "kern",
            "a": 900,
            "n": 0.007662835249042145,
            "phase": -3.933504144651005
          }
        }
      ],
      "ship": {
        "start": {
          "orbit": {
            "body": "kern",
            "r": 900,
            "angle": 3.141592653589793,
            "speed": 0.69
          }
        },
        "heading": "retrograde",
        "stages": [
          {
            "dryMass": 1,
            "fuel": 0.6820276496988864,
            "thrust": 1.6820276496988864,
            "ve": 10
          }
        ],
        "cargo": [],
        "rcs": {
          "fuel": 60,
          "accel": 1.2,
          "maxRate": 1.6
        },
        "canRotate": true
      },
      "goals": [
        {
          "type": "reach",
          "x": 366,
          "y": -822,
          "r": 45,
          "label": "the gate"
        },
        {
          "type": "rendezvous",
          "body": "watch",
          "dist": 12,
          "relVel": 0.5
        }
      ],
      "par": 4.4,
      "bounds": 4000,
      "tMax": 900,
      "predict": 400,
      "view": {
        "x": 0,
        "y": -100,
        "span": 2200
      }
    },
    {
      "id": "needledive",
      "name": "Needle Dive",
      "intro": "You are parked in a geostationary orbit over Tor's far side, and the pulsar Spindle turns once in Tor's day, so its beams and its moon Wisp are in the same place on every lap: any lap will do. Leave a little before Tor's inner side, burning forward until the dashed path dives at Spindle. On the way down, brake until the plunge probe's release preview spirals into Spindle, and keep braking until that preview no longer glows: a slow plunge meets a beam at the bottom, a fast one beats it. Drop it (E), then burn prograde to lift your own low point back up, into the narrow band where your path neither glows with the deep beam nor marks Wisp's red zone, and burn prograde at the very bottom to get away.",
      "objective": "Pass within 64.8 k of Spindle and drop the probe into it (the probe may take 1 Sv), then get 1800 k away, taking under 5 Sv yourself.",
      "teaches": "Drop in, pull out · dive between sweeps",
      "bodies": [
        {
          "id": "spindle",
          "name": "Spindle",
          "gm": 40000,
          "radius": 26,
          "pw": 25,
          "color": "#e4dcff",
          "kind": "pulsar",
          "radiation": {
            "rate": 0.3,
            "at": 300,
            "dose": 5,
            "beam": {
              "width": 0.3,
              "period": 82.28334350977298,
              "phase": 3
            }
          }
        },
        {
          "id": "wisp",
          "name": "Wisp",
          "gm": 20,
          "radius": 8,
          "color": "#9fe0f0",
          "keepOut": 44,
          "orbit": {
            "parent": "spindle",
            "a": 213.4,
            "phase": 2.4,
            "dir": -1
          }
        },
        {
          "id": "tor",
          "name": "Tor",
          "gm": 2000,
          "radius": 28,
          "spin": 0.07636035483212125,
          "color": "#d8b67a",
          "orbit": {
            "parent": "spindle",
            "a": 1000,
            "phase": 0
          }
        }
      ],
      "ship": {
        "start": {
          "orbit": {
            "body": "tor",
            "r": 70,
            "angle": 0
          }
        },
        "heading": "prograde",
        "stages": [
          {
            "dryMass": 1,
            "fuel": 1.0757770551659418,
            "thrust": 4.5515541103318835,
            "ve": 10
          }
        ],
        "cargo": [
          {
            "id": "probe",
            "name": "Plunge probe",
            "mass": 0.2,
            "dose": 1
          }
        ],
        "rcs": {
          "fuel": 60,
          "accel": 1.2,
          "maxRate": 1.6
        },
        "canRotate": true
      },
      "goals": [
        {
          "type": "reach",
          "body": "spindle",
          "r": 64.8,
          "label": "Needle's eye"
        },
        {
          "type": "hit",
          "body": "spindle",
          "craft": "probe",
          "label": "Probe into Spindle"
        },
        {
          "type": "escape",
          "body": "spindle",
          "r": 1800
        }
      ],
      "par": 6.1,
      "bounds": 6000,
      "tMax": 1100,
      "predict": 300,
      "view": {
        "x": 400,
        "y": 0,
        "span": 2600
      },
      "startCam": "overview"
    },
    {
      "id": "slingdrop",
      "name": "Slingshot Drop",
      "intro": "You are diving past the pulsar Vigil far too fast to stay, carrying a relay probe for deep space. The probe is shielded while it is aboard but takes only 1 Sv once you let it go, and at the bottom of the pass a beam crossing is far more than that: ride through the beam with the probe aboard and release it (E) just after. Then brake at once, deep down where it is cheap, until your dashed path tops out on Vigil Station's ring. The station comes up behind you at the top: match its speed and close in before the next sweeps add up, and watch your fuel.",
      "objective": "Send the probe 1100 k from Vigil, then rendezvous with Vigil Station (within 10 k, relative speed under 0.3 k/s), taking under 5.63 Sv yourself.",
      "teaches": "Release at the bottom, out of the beam",
      "bodies": [
        {
          "id": "vigil",
          "name": "Vigil",
          "gm": 40000,
          "radius": 10,
          "pw": 25,
          "color": "#e4dcff",
          "kind": "pulsar",
          "radiation": {
            "rate": 0.3,
            "at": 300,
            "dose": 5.63,
            "beam": {
              "width": 0.3,
              "period": 80,
              "phase": 5.502
            }
          }
        },
        {
          "id": "watch2",
          "name": "Vigil Station",
          "gm": 0,
          "radius": 3,
          "color": "#e6e6f0",
          "kind": "station",
          "orbit": {
            "parent": "vigil",
            "a": 460,
            "n": 0.02143689214345549,
            "phase": -4.703980439366491
          }
        }
      ],
      "ship": {
        "start": {
          "free": {
            "x": -487.4,
            "y": -461.6,
            "vx": 9.076,
            "vy": 2.194
          }
        },
        "heading": 3.141592653589793,
        "stages": [
          {
            "dryMass": 1,
            "fuel": 0.9953062463974313,
            "thrust": 6.585918739192294,
            "ve": 10
          }
        ],
        "cargo": [
          {
            "id": "relay",
            "name": "Relay probe",
            "mass": 0.2,
            "dose": 1
          }
        ],
        "rcs": {
          "fuel": 60,
          "accel": 1.2,
          "maxRate": 1.6
        },
        "canRotate": true
      },
      "goals": [
        {
          "type": "escape",
          "body": "vigil",
          "craft": "relay",
          "r": 1100,
          "label": "Deep space"
        },
        {
          "type": "rendezvous",
          "body": "watch2",
          "dist": 10,
          "relVel": 0.3
        }
      ],
      "par": 5.8,
      "bounds": 5000,
      "tMax": 600,
      "predict": 300,
      "view": {
        "x": -200,
        "y": -200,
        "span": 2000
      },
      "startCam": "overview"
    },
    {
      "id": "retrowhirl",
      "name": "Retro Whirl",
      "intro": "Vesper Station circles Halo clockwise, the other way round from you, and flipping your orbit round on the spot would take far more than your tank. The pulsar Lumen spins once for each lap you make round Halo, so its beams point the same way on every lap. Leave a little before Halo's inner side, burning forward until the dashed path dives at Lumen, and trim its low point to about 70 k, just inside the dashed unstable ring: the whirl throws you back out toward Halo. On the climb, steer until the path swings round Halo's far side about 100 k up, brake there into Vesper's direction, and meet Vesper as it comes up behind you. A sloppy whirl leaves Vesper far off, and chasing it round Halo is expensive.",
      "objective": "Orbit Halo clockwise, the way Vesper goes, between 28 and 158 k up, then rendezvous with Vesper (within 12 k, relative speed under 0.5 k/s), taking under 6.9 Sv of radiation.",
      "teaches": "Whirl round to turn round",
      "bodies": [
        {
          "id": "lumen",
          "name": "Lumen",
          "gm": 40000,
          "radius": 10,
          "pw": 25,
          "color": "#e4dcff",
          "kind": "pulsar",
          "radiation": {
            "rate": 0.3,
            "at": 300,
            "dose": 6.9,
            "beam": {
              "width": 0.3,
              "period": 65.8,
              "phase": 2.5
            }
          }
        },
        {
          "id": "halo",
          "name": "Halo",
          "gm": 1000,
          "radius": 22,
          "color": "#a98be8",
          "orbit": {
            "parent": "lumen",
            "a": 1000,
            "phase": 0
          }
        },
        {
          "id": "vesper",
          "name": "Vesper Station",
          "gm": 0,
          "radius": 3,
          "color": "#e6e6f0",
          "kind": "station",
          "orbit": {
            "parent": "halo",
            "a": 92,
            "phase": -24.14317822301708,
            "dir": -1
          }
        }
      ],
      "ship": {
        "start": {
          "orbit": {
            "body": "halo",
            "r": 48,
            "angle": 0
          }
        },
        "heading": "prograde",
        "stages": [
          {
            "dryMass": 1,
            "fuel": 1.9446795510655237,
            "thrust": 2.9446795510655237,
            "ve": 10
          }
        ],
        "cargo": [],
        "rcs": {
          "fuel": 60,
          "accel": 1.2,
          "maxRate": 1.6
        },
        "canRotate": true
      },
      "goals": [
        {
          "type": "orbit",
          "body": "halo",
          "rMin": 50,
          "rMax": 180,
          "dir": -1
        },
        {
          "type": "rendezvous",
          "body": "vesper",
          "dist": 12,
          "relVel": 0.5
        }
      ],
      "par": 9.8,
      "bounds": 6000,
      "tMax": 1200,
      "predict": 400,
      "view": {
        "x": 300,
        "y": 0,
        "span": 2600
      },
      "startCam": "overview"
    },
    {
      "id": "horizonfence",
      "name": "Horizon Fence",
      "intro": "You are falling past the black hole Gorge on a line its fence posts were put there to stop: hold course and you fly into a red zone. Your horizon sonde has to fall in, and you have to whirl round inside the fence and out through the gate. Turn your nose toward Gorge (straight up the screen) with the side thrusters and burn until the sonde's release preview falls through the horizon, drop it (E), then turn back the other way and burn until your dashed path swings out through the gate. Every turn costs side-thruster propellant, and the hot disc round the hole doses you the deeper your line.",
      "objective": "Drop the sonde through Gorge's horizon, then whirl round and fly through the gate (30 k), on 3.6 s of side thrusters, taking under 2.42 Sv of radiation.",
      "teaches": "Drop in, thread inside the fence",
      "bodies": [
        {
          "id": "gorge",
          "name": "Gorge",
          "gm": 100000,
          "radius": 10,
          "horizon": 40,
          "pw": 40,
          "color": "#1a1020",
          "kind": "blackhole",
          "radiation": {
            "rate": 0.03,
            "at": 300,
            "dose": 2.42
          }
        },
        {
          "id": "posta",
          "name": "Fence Post A",
          "gm": 0,
          "radius": 3,
          "color": "#e6e6f0",
          "kind": "station",
          "keepOut": 35,
          "x": -216.50711619311562,
          "y": 124.99867454393558
        },
        {
          "id": "postb",
          "name": "Fence Post B",
          "gm": 0,
          "radius": 3,
          "color": "#e6e6f0",
          "kind": "station",
          "keepOut": 35,
          "x": -250,
          "y": 0
        },
        {
          "id": "postc",
          "name": "Fence Post C",
          "gm": 0,
          "radius": 3,
          "color": "#e6e6f0",
          "kind": "station",
          "keepOut": 35,
          "x": -216.50711619311562,
          "y": -124.99867454393558
        }
      ],
      "ship": {
        "start": {
          "free": {
            "x": 1017.4,
            "y": -587.5,
            "vx": -14.75,
            "vy": 0.85
          }
        },
        "heading": 3.141592653589793,
        "stages": [
          {
            "dryMass": 1,
            "fuel": 0.5560699406465477,
            "thrust": 1.6060699406465477,
            "ve": 10
          }
        ],
        "cargo": [
          {
            "id": "sonde",
            "name": "Horizon sonde",
            "mass": 0.05
          }
        ],
        "rcs": {
          "fuel": 3.6,
          "accel": 1.2,
          "maxRate": 1.6
        },
        "canRotate": true
      },
      "goals": [
        {
          "type": "hit",
          "body": "gorge",
          "craft": "sonde",
          "label": "Sonde into Gorge"
        },
        {
          "type": "reach",
          "x": 1126,
          "y": 419,
          "r": 30,
          "label": "the gate"
        }
      ],
      "par": 4.1,
      "bounds": 5000,
      "tMax": 250,
      "predict": 250,
      "view": {
        "x": 400,
        "y": 0,
        "span": 2200
      },
      "startCam": "overview"
    },
    {
      "id": "pulsarbinary",
      "name": "Binary",
      "intro": "The black hole Abyss and the pulsar Tock circle each other, and you are caught between them: Tock's pull is already twisting your orbit round Abyss, and every lap here adds to your dose as its beams sweep past. Your tank cannot climb out of this well alone. Burn prograde at your low point to throw your high point out to Tock's orbit just ahead of Tock: it drags you along, 120° ahead of it, where you hang almost still beside the marker before it flings you out. As you burn, watch the dashed path: stop when it slows to a near halt at the marker. Burn too little or too much and you sweep past it.",
      "objective": "Hang in Tock's wake (within 60 k of the marker, moving with it to within 0.8 k/s) for 10 s, then get 1500 k from Abyss, taking under 6 Sv of radiation.",
      "teaches": "Ride a moving pulsar, then slingshot",
      "bodies": [
        {
          "id": "abyss",
          "name": "Abyss",
          "gm": 40000,
          "radius": 8,
          "horizon": 25,
          "pw": 25,
          "color": "#1a1020",
          "kind": "blackhole"
        },
        {
          "id": "tock",
          "name": "Tock",
          "gm": 10000,
          "radius": 8,
          "pw": 8,
          "color": "#e4dcff",
          "kind": "pulsar",
          "radiation": {
            "rate": 0.5,
            "at": 300,
            "dose": 6,
            "beam": {
              "width": 0.3,
              "period": 60,
              "phase": 0
            }
          },
          "orbit": {
            "parent": "abyss",
            "a": 500,
            "phase": 0
          }
        }
      ],
      "ship": {
        "start": {
          "conic": {
            "body": "abyss",
            "pe": 190,
            "e": 0.3,
            "nu": 3.141592653589793,
            "angle": 0
          }
        },
        "heading": "prograde",
        "stages": [
          {
            "dryMass": 1,
            "fuel": 0.11627807045887129,
            "thrust": 1.1162780704588713,
            "ve": 10
          }
        ],
        "cargo": [],
        "rcs": {
          "fuel": 60,
          "accel": 1.2,
          "maxRate": 1.6
        },
        "canRotate": true
      },
      "goals": [
        {
          "type": "hold",
          "lagrange": {
            "body": "tock",
            "lead": 2.12,
            "scale": 0.975
          },
          "r": 60,
          "relVel": 0.8,
          "hold": 10,
          "label": "Tock's wake"
        },
        {
          "type": "escape",
          "body": "abyss",
          "r": 1500
        }
      ],
      "par": 0.7,
      "bounds": 6000,
      "tMax": 800,
      "predict": 300,
      "view": {
        "x": 0,
        "y": 0,
        "span": 1800
      },
      "startCam": "overview"
    },
    // Chapter: Grand Missions
    {
      "id": "darkconst",
      "name": "Dark Constellation",
      "intro": "Four parts, one tank. First the Shade relay: it must sit at Nyx's L2, the point behind Nyx where its shadow always falls. Leave your parking orbit when the L2 marker is about a third of a turn behind you, burn until the closest approach marker touches it, stop there and drop the relay (E) with the engine off. Then a small brake drops you back towards Nyx. Each satellite soaks up Calor's heat from the moment it leaves your hold, so phase on quick laps: round off about 75 k up, drop Sat 1, brake until your low point is about 20 k up (a lap a third shorter), and round off at the high point to drop the next. Watch the spacing readout.",
      "objective": "Hold the Shade relay within 10 k of Nyx's L2 (relative speed under 0.28 k/s) for 10 s, then spread three satellites at least 113° apart in orbits 60 to 92 k above Nyx, each taking under 10.5 Sv, and you under 30.6 Sv.",
      "teaches": "L2 drop · quick phasing laps · cargo dose",
      "bodies": [
        {
          "id": "calor",
          "name": "Calor",
          "gm": 100000,
          "radius": 60,
          "color": "#ff8a5a",
          "kind": "star",
          "radiation": {
            "rate": 0.12,
            "at": 1200,
            "dose": 30.6
          }
        },
        {
          "id": "nyx",
          "name": "Nyx",
          "gm": 20000,
          "radius": 40,
          "color": "#5a6b8c",
          "orbit": {
            "parent": "calor",
            "a": 1200,
            "phase": 0
          }
        }
      ],
      "ship": {
        "start": {
          "orbit": {
            "body": "nyx",
            "r": 110,
            "angle": 0
          }
        },
        "heading": "prograde",
        "stages": [
          {
            "dryMass": 1,
            "fuel": 19.26866077196554,
            "thrust": 21.06866077196554,
            "ve": 10
          }
        ],
        "cargo": [
          {
            "id": "relay",
            "name": "Shade relay",
            "mass": 0.2
          },
          {
            "id": "d1",
            "name": "Sat 1",
            "mass": 0.2,
            "dose": 10.5
          },
          {
            "id": "d2",
            "name": "Sat 2",
            "mass": 0.2,
            "dose": 10.5
          },
          {
            "id": "d3",
            "name": "Sat 3",
            "mass": 0.2,
            "dose": 10.5
          }
        ],
        "rcs": {
          "fuel": 60,
          "accel": 1.2,
          "maxRate": 1.6
        },
        "canRotate": true
      },
      "goals": [
        {
          "type": "hold",
          "craft": "relay",
          "lagrange": {
            "body": "nyx",
            "lead": 0,
            "scale": 1.43808
          },
          "r": 10,
          "relVel": 0.28,
          "hold": 10,
          "label": "Nyx L2"
        },
        {
          "type": "orbit",
          "craft": "d1",
          "body": "nyx",
          "rMin": 100,
          "rMax": 132
        },
        {
          "type": "orbit",
          "craft": "d2",
          "body": "nyx",
          "rMin": 100,
          "rMax": 132
        },
        {
          "type": "spread",
          "body": "nyx",
          "crafts": [
            "d1",
            "d2",
            "d3"
          ],
          "rMin": 100,
          "rMax": 132,
          "minSep": 1.9722220547535922
        }
      ],
      "par": 20.5,
      "bounds": 4000,
      "tMax": 810,
      "predict": 400,
      "view": {
        "x": 1300,
        "y": 0,
        "span": 1000
      }
    },
    {
      "id": "stageddive",
      "name": "Staged Dive",
      "intro": "Your orbit has sagged deep into Cinder's heat, and every lap crosses Watch Station's ring: a spent stage left on any orbit that reaches the ring hits the station sooner or later. So each stage has to go where it can't come back. Burn the dive stage retrograde until it runs dry: your path now ends inside Cinder, so drop it there. Then burn prograde until your low point just clears the surface, 1 to 3 k up: that skims the corona, and the kick stage has barely enough to escape, and only from that deep. As you reach the low point burn it dry and drop it: you are escaping, so it flies away for good. The capsule finishes the climb.",
      "objective": "Deorbit the dive stage into Cinder, skim within 3 k of its surface, send the kick stage 550 k out and get the capsule 2350 k from Cinder, taking under 9.4 Sv, with no spent stage on an orbit that crosses Watch Station's.",
      "teaches": "Disposal dives · staging at the bottom",
      "bodies": [
        {
          "id": "cinder",
          "name": "Cinder",
          "gm": 40000,
          "radius": 50,
          "color": "#ffe2b8",
          "kind": "star",
          "radiation": {
            "rate": 0.3,
            "at": 100,
            "dose": 9.4
          }
        },
        {
          "id": "watch",
          "name": "Watch Station",
          "gm": 0,
          "radius": 4,
          "color": "#e6e6f0",
          "kind": "station",
          "protect": true,
          "protectRadius": 15,
          "orbit": {
            "parent": "cinder",
            "a": 250,
            "phase": 1
          }
        }
      ],
      "ship": {
        "start": {
          "conic": {
            "body": "cinder",
            "pe": 80,
            "e": 0.698,
            "nu": -2.6,
            "angle": 0
          }
        },
        "heading": "retrograde",
        "stages": [
          {
            "id": "dive",
            "name": "Dive stage",
            "sprite": "booster",
            "dryMass": 1,
            "fuel": 0.826661728461879,
            "thrust": 4.649126540666445,
            "ve": 10
          },
          {
            "id": "kick",
            "name": "Kick stage",
            "sprite": "booster",
            "dryMass": 1,
            "fuel": 0.5828766916688455,
            "thrust": 3.0714155831402383,
            "ve": 10
          },
          {
            "name": "Capsule",
            "sprite": "satellite",
            "dryMass": 0.4,
            "fuel": 0.06473369709131323,
            "thrust": 0.46473369709131324,
            "ve": 10
          }
        ],
        "cargo": [],
        "rcs": {
          "fuel": 60,
          "accel": 1.2,
          "maxRate": 1.6
        },
        "canRotate": true
      },
      "goals": [
        {
          "type": "hit",
          "body": "cinder",
          "craft": "dive",
          "deorbit": true
        },
        {
          "type": "reach",
          "body": "cinder",
          "r": 53,
          "label": "the corona (3 k up)"
        },
        {
          "type": "escape",
          "body": "cinder",
          "craft": "kick",
          "r": 550
        },
        {
          "type": "escape",
          "body": "cinder",
          "r": 2400
        }
      ],
      "par": 6.6,
      "bounds": 5000,
      "tMax": 600,
      "predict": 300,
      "view": {
        "x": 0,
        "y": 0,
        "span": 900
      }
    },
    {
      "id": "sentrypulsar",
      "name": "Sentry Pulsar",
      "intro": "Out and back through Argus's patrols. You start in the dark lane, where you go round as fast as the beams sweep, so they never touch you. Wait there until Tyche is a little less than a quarter turn ahead and Kore and the Sentries are clear of your half lap, burn until the closest approach marker touches Tyche and brake into orbit. Tyche keeps one face to Argus: drop the lander on the night side zone (brake until your path ends in it, then lift your low point again). Out here every sweep costs you, so go home soon after: leave as you swing backwards round Tyche, trim your low point onto the lane on the way down and round off between the beams.",
      "objective": "Orbit Tyche 16 to 73 k up, land the lander in Tyche's night side zone, then orbit Argus 228 to 244 k up for 10 s, taking under 19 Sv, without entering a Sentry's or Kore's keep-out zone.",
      "teaches": "Out and back · the dark lane twice",
      "bodies": [
        {
          "id": "argus",
          "name": "Argus",
          "gm": 40000,
          "radius": 8,
          "color": "#e4dcff",
          "kind": "pulsar",
          "radiation": {
            "rate": 1,
            "at": 250,
            "dose": 19,
            "beam": {
              "width": 0.9,
              "period": 120,
              "phase": 3.979
            }
          }
        },
        {
          "id": "sen1",
          "name": "Sentry 1",
          "gm": 0,
          "radius": 4,
          "color": "#e6e6f0",
          "kind": "station",
          "keepOut": 35,
          "orbit": {
            "parent": "argus",
            "a": 430,
            "phase": 4.379
          }
        },
        {
          "id": "sen2",
          "name": "Sentry 2",
          "gm": 0,
          "radius": 4,
          "color": "#e6e6f0",
          "kind": "station",
          "keepOut": 35,
          "orbit": {
            "parent": "argus",
            "a": 430,
            "phase": 6.472999999999999
          }
        },
        {
          "id": "sen3",
          "name": "Sentry 3",
          "gm": 0,
          "radius": 4,
          "color": "#e6e6f0",
          "kind": "station",
          "keepOut": 35,
          "orbit": {
            "parent": "argus",
            "a": 430,
            "phase": 8.568
          }
        },
        {
          "id": "kore",
          "name": "Kore",
          "gm": 300,
          "radius": 12,
          "color": "#d9694a",
          "keepOut": 55,
          "orbit": {
            "parent": "argus",
            "a": 570,
            "phase": 3.147
          }
        },
        {
          "id": "tyche",
          "name": "Tyche",
          "gm": 800,
          "radius": 14,
          "color": "#9fe0f0",
          "spin": 0.01045517573207057,
          "orbit": {
            "parent": "argus",
            "a": 720,
            "phase": 3.795
          }
        }
      ],
      "ship": {
        "start": {
          "orbit": {
            "body": "argus",
            "r": 244.4,
            "angle": 5.55
          }
        },
        "heading": "prograde",
        "stages": [
          {
            "dryMass": 1,
            "fuel": 5.167077764939189,
            "thrust": 6.267077764939189,
            "ve": 10
          }
        ],
        "cargo": [
          {
            "id": "probe",
            "name": "Lander",
            "mass": 0.1,
            "dose": 1
          }
        ],
        "rcs": {
          "fuel": 60,
          "accel": 1.2,
          "maxRate": 1.6
        },
        "canRotate": true
      },
      "goals": [
        {
          "type": "orbit",
          "body": "tyche",
          "rMin": 30,
          "rMax": 87
        },
        {
          "type": "hit",
          "body": "tyche",
          "craft": "probe",
          "site": {
            "angle": 3.795,
            "width": 0.45
          },
          "label": "Night side"
        },
        {
          "type": "orbit",
          "body": "argus",
          "rMin": 236,
          "rMax": 252,
          "confirm": 10
        }
      ],
      "par": 14.5,
      "bounds": 3000,
      "tMax": 880,
      "predict": 300,
      "view": {
        "x": 0,
        "y": 0,
        "span": 1700
      }
    },
    {
      "id": "pulsarsupply",
      "name": "Pulsar Supply Run",
      "intro": "Supply Run, around a pulsar. Orrin goes round backwards, so it comes at you head-on and its keep-out zone closes fast. Climb until your path meets Orrin, turn round on the way up (side thruster fuel is short), drop the pod (E) just after a sweep passes, and brake at once to bring your high point under the zone. At the high point match Hollow Dock's orbit and close in gently. Then drop to Talon's dark lane, where the beams keep pace with you: leave the dock just after a sweep so you arrive between the beams, and round off at the low point.",
      "objective": "Land the supply pod on Orrin, rendezvous with Hollow Dock (within 12 k, relative speed under 0.5 k/s), then orbit Talon 166 to 196 k up for 15 s, without entering Orrin's keep-out zone.",
      "teaches": "Drop between sweeps · dock · the dark lane",
      "bodies": [
        {
          "id": "talon",
          "name": "Talon",
          "gm": 40000,
          "radius": 8,
          "color": "#e4dcff",
          "kind": "pulsar",
          "radiation": {
            "rate": 0.2,
            "at": 300,
            "dose": 20,
            "beam": {
              "width": 0.3,
              "period": 80,
              "phase": 0
            }
          }
        },
        {
          "id": "orrin",
          "name": "Orrin",
          "gm": 600,
          "radius": 14,
          "color": "#d8b67a",
          "keepOut": 60,
          "orbit": {
            "parent": "talon",
            "a": 560,
            "phase": 2.5,
            "dir": -1,
            "reflex": false
          }
        },
        {
          "id": "dock",
          "name": "Hollow Dock",
          "gm": 0,
          "radius": 4,
          "color": "#e6e6f0",
          "kind": "station",
          "orbit": {
            "parent": "talon",
            "a": 470,
            "phase": 2.84
          }
        }
      ],
      "ship": {
        "start": {
          "orbit": {
            "body": "talon",
            "r": 300,
            "angle": 0
          }
        },
        "heading": "prograde",
        "stages": [
          {
            "dryMass": 1,
            "fuel": 4.526195791439484,
            "thrust": 5.826195791439484,
            "ve": 10
          }
        ],
        "cargo": [
          {
            "id": "pod",
            "name": "Supply pod",
            "mass": 0.3,
            "dose": 0.25
          }
        ],
        "rcs": {
          "fuel": 12,
          "accel": 1.2,
          "maxRate": 1.6
        },
        "canRotate": true
      },
      "goals": [
        {
          "type": "hit",
          "body": "orrin",
          "craft": "pod"
        },
        {
          "type": "rendezvous",
          "body": "dock",
          "dist": 12,
          "relVel": 0.5
        },
        {
          "type": "orbit",
          "body": "talon",
          "rMin": 174,
          "rMax": 204,
          "confirm": 15
        }
      ],
      "par": 13.5,
      "bounds": 3000,
      "tMax": 620,
      "predict": 300,
      "view": {
        "x": 0,
        "y": 0,
        "span": 1500
      }
    },
    {
      "id": "beamrescue",
      "name": "Rescue in the Beam",
      "intro": "Wren is drifting dead just ahead of you, and Vesper's beams sweep this orbit every 50 s: each sweep near Wren is costly. Close in gently, match Wren's speed and don't stay. Nudge your path onto the L2 marker beyond Umbriel (watch the closest approach marker), brake onto it and stop dead: L2 is in Umbriel's shadow, but it doesn't hold you, so a sloppy stop drifts you out into the beams. When the hold is done, wait for a sweep to pass, then burn prograde and climb out of the system.",
      "objective": "Rendezvous with Wren (within 15 k, relative speed under 0.6 k/s), hold within 10 k of Umbriel's L2 (relative speed under 0.21 k/s) for 20 s, then get 1600 k from Vesper, taking under 10.8 Sv.",
      "teaches": "Rendezvous between sweeps · hold at L2 · out",
      "bodies": [
        {
          "id": "vesper",
          "name": "Vesper",
          "gm": 40000,
          "radius": 8,
          "color": "#e4dcff",
          "kind": "pulsar",
          "radiation": {
            "rate": 0.8,
            "at": 400,
            "dose": 10.8,
            "beam": {
              "width": 0.35,
              "period": 100,
              "phase": 1
            }
          }
        },
        {
          "id": "umbriel",
          "name": "Umbriel",
          "gm": 1500,
          "radius": 30,
          "color": "#7d8fa8",
          "orbit": {
            "parent": "vesper",
            "a": 650,
            "phase": 2.2
          }
        },
        {
          "id": "wren",
          "name": "Wren",
          "gm": 0,
          "radius": 3,
          "color": "#e6e6f0",
          "kind": "station",
          "orbit": {
            "parent": "vesper",
            "a": 420,
            "e": 0.2,
            "phase": 0.6,
            "argp": 0
          }
        }
      ],
      "ship": {
        "start": {
          "conic": {
            "body": "vesper",
            "pe": 330,
            "e": 0.21,
            "nu": 0.8,
            "angle": 0
          }
        },
        "heading": "prograde",
        "stages": [
          {
            "dryMass": 1,
            "fuel": 1.6644562419294173,
            "thrust": 2.6644562419294173,
            "ve": 10
          }
        ],
        "cargo": [],
        "rcs": {
          "fuel": 60,
          "accel": 1.2,
          "maxRate": 1.6
        },
        "canRotate": true
      },
      "goals": [
        {
          "type": "rendezvous",
          "body": "wren",
          "dist": 15,
          "relVel": 0.6
        },
        {
          "type": "hold",
          "lagrange": {
            "body": "umbriel",
            "lead": 0,
            "scale": 1.24721
          },
          "r": 10,
          "relVel": 0.21,
          "hold": 20,
          "label": "Umbriel L2"
        },
        {
          "type": "escape",
          "body": "vesper",
          "r": 1608
        }
      ],
      "par": 9.4,
      "bounds": 3000,
      "tMax": 780,
      "predict": 300,
      "view": {
        "x": 0,
        "y": 0,
        "span": 1800
      }
    },
    {
      "id": "pulsartour",
      "name": "Pulsar Tour",
      "intro": "The grand tour of Lumen. You are falling in far too deep, and a spent booster left on any orbit that reaches Beacon's ring hits it sooner or later. So use the booster now, while you are still on an escape path: push out and a little forward, halfway between prograde and straight out, until it runs dry. Your low point rises to the dark lane, about 238 k up, where you go round as fast as the beams sweep; drop the booster (the stage button) and it flies away for good. Just before the low point brake with the capsule until your path meets Ossa head-on (watch the closest approach marker), release Lark (E), and keep braking until your orbit is round inside the narrow band, with no glow on your path.",
      "objective": "Send the spent booster 900 k from Lumen, land the Lark probe on Ossa, then orbit Lumen 232 to 244 k up for 15 s, taking under 8 Sv, with no spent stage on an orbit that crosses Beacon's.",
      "teaches": "Everything at once",
      "bodies": [
        {
          "id": "lumen",
          "name": "Lumen",
          "gm": 40000,
          "radius": 7.5,
          "color": "#e4dcff",
          "kind": "pulsar",
          "radiation": {
            "rate": 1,
            "at": 244,
            "dose": 8,
            "beam": {
              "width": 0.3,
              "period": 120,
              "phase": 0
            }
          }
        },
        {
          "id": "beacon",
          "name": "Beacon",
          "gm": 0,
          "radius": 4,
          "color": "#e6e6f0",
          "kind": "station",
          "protect": true,
          "protectRadius": 15,
          "orbit": {
            "parent": "lumen",
            "a": 380,
            "phase": 1
          }
        },
        {
          "id": "ossa",
          "name": "Ossa",
          "gm": 400,
          "radius": 14,
          "color": "#5fbf7f",
          "keepOut": 50,
          "orbit": {
            "parent": "lumen",
            "a": 520,
            "phase": 2.55,
            "dir": -1
          }
        }
      ],
      "ship": {
        "start": {
          "conic": {
            "body": "lumen",
            "pe": 150,
            "e": 1.15,
            "nu": -1.9,
            "angle": 0
          }
        },
        "heading": "prograde",
        "stages": [
          {
            "id": "booster",
            "name": "Booster",
            "sprite": "booster",
            "dryMass": 1,
            "fuel": 0.9618415248720892,
            "thrust": 4.453283069829944,
            "ve": 10
          },
          {
            "name": "Capsule",
            "sprite": "satellite",
            "dryMass": 0.4,
            "fuel": 1.1492276999861981,
            "thrust": 1.749227699986198,
            "ve": 10
          }
        ],
        "cargo": [
          {
            "id": "lark",
            "name": "Lark probe",
            "mass": 0.2,
            "dose": 2.3
          }
        ],
        "rcs": {
          "fuel": 5.6,
          "accel": 1.2,
          "maxRate": 1.6
        },
        "canRotate": true
      },
      "goals": [
        {
          "type": "escape",
          "body": "lumen",
          "craft": "booster",
          "r": 907.5
        },
        {
          "type": "hit",
          "body": "ossa",
          "craft": "lark"
        },
        {
          "type": "orbit",
          "body": "lumen",
          "rMin": 239.5,
          "rMax": 251.5,
          "confirm": 15
        }
      ],
      "par": 11.4,
      "bounds": 4000,
      "tMax": 300,
      "predict": 300,
      "view": {
        "x": 0,
        "y": 0,
        "span": 1600
      },
      "startCam": "overview"
    },
  ];
  for (const L of WORLD4) L.world = 4;
  LEVELS.push(...WORLD4);
  // ---- END WORLD 4 ----

  // ---- BEGIN WORLD 5 (generated by tools/w5/build.js from tools/w5/ch*.js; edit those) ----
  const WORLD5 = [
    // Chapter: Depots
    {
      "id": "firststop",
      "name": "First Stop",
      "intro": "The orbit you need is out of reach of a full tank. Depot Halley is on the way: wait until it is a little over a quarter turn ahead, burn prograde until the closest approach marker touches it, and match its speed when you arrive. It fills your tank to the brim, and a full tank from up here is enough.",
      "objective": "Rendezvous with Depot Halley (within 8 k, under 0.6 k/s) to refuel, then orbit Terra between 550 and 650 k up.",
      "teaches": "Refuelling depots",
      "bodies": [
        {
          "id": "terra",
          "name": "Terra",
          "gm": 20000,
          "radius": 50,
          "color": "#4f8fe0"
        },
        {
          "id": "halley",
          "name": "Depot Halley",
          "gm": 0,
          "radius": 2,
          "color": "#e6e6f0",
          "kind": "station",
          "orbit": {
            "parent": "terra",
            "a": 200,
            "phase": 0.2936519396567605
          },
          "depot": {
            "dist": 8,
            "relVel": 0.6
          }
        }
      ],
      "ship": {
        "start": {
          "orbit": {
            "body": "terra",
            "r": 120,
            "angle": 0
          }
        },
        "heading": "prograde",
        "stages": [
          {
            "dryMass": 1,
            "fuel": 0.7160068621848585,
            "thrust": 1.7160068621848585,
            "ve": 10
          }
        ],
        "cargo": [],
        "rcs": {
          "fuel": 60,
          "accel": 1.2,
          "maxRate": 1.6
        },
        "canRotate": true
      },
      "goals": [
        {
          "type": "rendezvous",
          "body": "halley",
          "dist": 8,
          "relVel": 0.6
        },
        {
          "type": "orbit",
          "body": "terra",
          "rMin": 600,
          "rMax": 700
        }
      ],
      "par": 7.8,
      "bounds": 3000,
      "tMax": 1500,
      "predict": 200,
      "view": {
        "x": 0,
        "y": 0,
        "span": 1500
      },
      "startCam": "overview"
    },
    {
      "id": "farside",
      "name": "Far Side",
      "intro": "The depot is on your own orbit, but on the far side of Terra, and your tank is a third full. Chasing it gets you nowhere: speed up and you climb, and a higher lap takes longer. Use that. Burn prograde a little so your lap takes a quarter longer than the depot's; after two laps it has come round to you. Then match its speed.",
      "objective": "Rendezvous with Depot Halley (within 8 k, under 0.6 k/s), then orbit Terra between 430 and 530 k up.",
      "teaches": "Phasing to a depot",
      "bodies": [
        {
          "id": "terra",
          "name": "Terra",
          "gm": 20000,
          "radius": 50,
          "color": "#4f8fe0"
        },
        {
          "id": "halley",
          "name": "Depot Halley",
          "gm": 0,
          "radius": 2,
          "color": "#e6e6f0",
          "kind": "station",
          "orbit": {
            "parent": "terra",
            "a": 120,
            "phase": 3.141592653589793
          },
          "depot": {
            "dist": 8,
            "relVel": 0.6
          }
        }
      ],
      "ship": {
        "start": {
          "orbit": {
            "body": "terra",
            "r": 120,
            "angle": 0
          }
        },
        "heading": "prograde",
        "stages": [
          {
            "dryMass": 1,
            "fuel": 0.3345383934652573,
            "thrust": 2.0137527074704766,
            "ve": 10,
            "tank": 1.0137527074704766
          }
        ],
        "cargo": [],
        "rcs": {
          "fuel": 60,
          "accel": 1.2,
          "maxRate": 1.6
        },
        "canRotate": true
      },
      "goals": [
        {
          "type": "rendezvous",
          "body": "halley",
          "dist": 8,
          "relVel": 0.6
        },
        {
          "type": "orbit",
          "body": "terra",
          "rMin": 480,
          "rMax": 580
        }
      ],
      "par": 8.4,
      "bounds": 3000,
      "tMax": 1500,
      "predict": 260,
      "view": {
        "x": 0,
        "y": 0,
        "span": 1100
      }
    },
    {
      "id": "runningdry",
      "name": "Running Dry",
      "intro": "Your path ends in the ground, and the tank is low. Saving yourself costs nearly all you have. But Depot Halley is coming up behind you and passes just as you reach the top of your climb. Be ready: as it draws level, burn prograde to match its speed. That one burn catches the depot, fills the tank and stops you falling.",
      "objective": "Rendezvous with Depot Halley (within 8 k, under 0.6 k/s), then orbit Terra between 600 and 700 k up.",
      "teaches": "Catch it now",
      "bodies": [
        {
          "id": "terra",
          "name": "Terra",
          "gm": 20000,
          "radius": 50,
          "color": "#4f8fe0"
        },
        {
          "id": "halley",
          "name": "Depot Halley",
          "gm": 0,
          "radius": 2,
          "color": "#e6e6f0",
          "kind": "station",
          "orbit": {
            "parent": "terra",
            "a": 200,
            "phase": -0.64
          },
          "depot": {
            "dist": 8,
            "relVel": 0.6
          }
        }
      ],
      "ship": {
        "start": {
          "conic": {
            "body": "terra",
            "pe": 45,
            "e": 0.6326530612244898,
            "nu": 2.771592653589793,
            "angle": 3.141592653589793
          }
        },
        "heading": "prograde",
        "stages": [
          {
            "dryMass": 1,
            "fuel": 0.6165891002928816,
            "thrust": 2.550966320546712,
            "ve": 10,
            "tank": 0.8221188003905089
          }
        ],
        "cargo": [],
        "rcs": {
          "fuel": 60,
          "accel": 1.2,
          "maxRate": 1.6
        },
        "canRotate": true
      },
      "goals": [
        {
          "type": "rendezvous",
          "body": "halley",
          "dist": 8,
          "relVel": 0.6
        },
        {
          "type": "orbit",
          "body": "terra",
          "rMin": 650,
          "rMax": 750
        }
      ],
      "par": 9.2,
      "bounds": 3000,
      "tMax": 1500,
      "predict": 200,
      "view": {
        "x": 0,
        "y": 0,
        "span": 1500
      }
    },
    {
      "id": "twopumps",
      "name": "Two Pumps",
      "intro": "Two depots. The low one, Sip, is close but nearly empty. The high one, Gulp, has all you need, and you can't reach it on what you have. So the small drink buys the big one: stop at Sip, go on to Gulp, then climb to the far orbit.",
      "objective": "Orbit Terra between 850 and 1000 k up.",
      "teaches": "Two depots · which first",
      "bodies": [
        {
          "id": "terra",
          "name": "Terra",
          "gm": 20000,
          "radius": 50,
          "color": "#4f8fe0"
        },
        {
          "id": "sip",
          "name": "Sip",
          "gm": 0,
          "radius": 2,
          "color": "#e6e6f0",
          "kind": "station",
          "orbit": {
            "parent": "terra",
            "a": 170,
            "phase": -0.2901873066731038
          },
          "depot": {
            "dist": 8,
            "relVel": 0.6,
            "fuel": 0.2
          }
        },
        {
          "id": "gulp",
          "name": "Gulp",
          "gm": 0,
          "radius": 2,
          "color": "#e6e6f0",
          "kind": "station",
          "orbit": {
            "parent": "terra",
            "a": 330,
            "phase": 3.5
          },
          "depot": {
            "dist": 8,
            "relVel": 0.6
          }
        }
      ],
      "ship": {
        "start": {
          "orbit": {
            "body": "terra",
            "r": 120,
            "angle": 0
          }
        },
        "heading": "prograde",
        "stages": [
          {
            "dryMass": 1,
            "fuel": 0.414530413883502,
            "thrust": 1.552707218511336,
            "ve": 10,
            "tank": 0.552707218511336
          }
        ],
        "cargo": [],
        "rcs": {
          "fuel": 60,
          "accel": 1.2,
          "maxRate": 1.6
        },
        "canRotate": true
      },
      "goals": [
        {
          "type": "orbit",
          "body": "terra",
          "rMin": 900,
          "rMax": 1050
        }
      ],
      "par": 9.3,
      "bounds": 4000,
      "tMax": 2400,
      "predict": 260,
      "view": {
        "x": 0,
        "y": 0,
        "span": 2200
      },
      "startCam": "overview"
    },
    {
      "id": "guardedpump",
      "name": "Guarded Pump",
      "intro": "Your orbit dips into the ground, and the only fuel is behind a ring of three sentries. Lift your low point first. Then watch the sentries: they lap faster than the depot, so a gap sweeps past it. Leave so that your path crosses their ring in the gap, and refuel before the next one comes by.",
      "objective": "Rendezvous with Depot Halley (within 8 k, under 0.6 k/s), then orbit Terra between 450 and 550 k up, without entering a sentry's zone.",
      "teaches": "Depots behind patrols",
      "bodies": [
        {
          "id": "terra",
          "name": "Terra",
          "gm": 20000,
          "radius": 50,
          "color": "#4f8fe0"
        },
        {
          "id": "halley",
          "name": "Depot Halley",
          "gm": 0,
          "radius": 2,
          "color": "#e6e6f0",
          "kind": "station",
          "orbit": {
            "parent": "terra",
            "a": 230,
            "phase": 3.35
          },
          "depot": {
            "dist": 8,
            "relVel": 0.6
          }
        },
        {
          "id": "g1",
          "name": "Sentry 1",
          "gm": 0,
          "radius": 3,
          "color": "#d9694a",
          "kind": "station",
          "keepOut": 26,
          "orbit": {
            "parent": "terra",
            "a": 165,
            "phase": 0.4,
            "dir": 1
          }
        },
        {
          "id": "g2",
          "name": "Sentry 2",
          "gm": 0,
          "radius": 3,
          "color": "#d9694a",
          "kind": "station",
          "keepOut": 26,
          "orbit": {
            "parent": "terra",
            "a": 165,
            "phase": 2.494395102393195,
            "dir": 1
          }
        },
        {
          "id": "g3",
          "name": "Sentry 3",
          "gm": 0,
          "radius": 3,
          "color": "#d9694a",
          "kind": "station",
          "keepOut": 26,
          "orbit": {
            "parent": "terra",
            "a": 165,
            "phase": 4.588790204786391,
            "dir": 1
          }
        }
      ],
      "ship": {
        "start": {
          "conic": {
            "body": "terra",
            "pe": 45,
            "e": 0.41935483870967744,
            "nu": 2.441592653589793,
            "angle": 0
          }
        },
        "heading": "prograde",
        "stages": [
          {
            "dryMass": 1,
            "fuel": 1.063325038948381,
            "thrust": 2.181472265498201,
            "ve": 10,
            "tank": 1.181472265498201
          }
        ],
        "cargo": [],
        "rcs": {
          "fuel": 60,
          "accel": 1.2,
          "maxRate": 1.6
        },
        "canRotate": true
      },
      "goals": [
        {
          "type": "rendezvous",
          "body": "halley",
          "dist": 8,
          "relVel": 0.6
        },
        {
          "type": "orbit",
          "body": "terra",
          "rMin": 500,
          "rMax": 600
        }
      ],
      "par": 11.2,
      "bounds": 3000,
      "tMax": 2000,
      "predict": 200,
      "view": {
        "x": 0,
        "y": 0,
        "span": 1300
      }
    },
    {
      "id": "againsttraffic",
      "name": "Against Traffic",
      "intro": "You are on your way out of the system, and the only depot goes round the other way. Meeting it head on would take ten k/s. But far out you are slow, and turning round there costs next to nothing. Brake a little so you stay, climb to the top, reverse, and come back down going the depot's way.",
      "objective": "Rendezvous with Depot Halley, which orbits clockwise (within 8 k, under 0.6 k/s), then orbit Terra clockwise between 150 and 250 k up.",
      "teaches": "Turn round where it's cheap",
      "bodies": [
        {
          "id": "terra",
          "name": "Terra",
          "gm": 20000,
          "radius": 50,
          "color": "#4f8fe0"
        },
        {
          "id": "halley",
          "name": "Depot Halley",
          "gm": 0,
          "radius": 2,
          "color": "#e6e6f0",
          "kind": "station",
          "orbit": {
            "parent": "terra",
            "a": 500,
            "phase": 0.17,
            "dir": -1
          },
          "depot": {
            "dist": 8,
            "relVel": 0.6
          }
        }
      ],
      "ship": {
        "start": {
          "conic": {
            "body": "terra",
            "pe": 120,
            "e": 1.03,
            "nu": 1.6,
            "angle": 0
          }
        },
        "heading": "retrograde",
        "stages": [
          {
            "dryMass": 1,
            "fuel": 0.8697637875632014,
            "thrust": 1.9155408290138962,
            "ve": 10,
            "tank": 0.9155408290138962
          }
        ],
        "cargo": [],
        "rcs": {
          "fuel": 60,
          "accel": 1.2,
          "maxRate": 1.6
        },
        "canRotate": true
      },
      "goals": [
        {
          "type": "rendezvous",
          "body": "halley",
          "dist": 8,
          "relVel": 0.6
        },
        {
          "type": "orbit",
          "body": "terra",
          "rMin": 200,
          "rMax": 300,
          "dir": -1
        }
      ],
      "par": 10,
      "bounds": 5000,
      "tMax": 3500,
      "predict": 1400,
      "view": {
        "x": 0,
        "y": 0,
        "span": 4000
      },
      "startCam": "overview"
    },
    // Chapter: Down and Back
    {
      "id": "touchandgo",
      "name": "Touch and Go",
      "intro": "Pebble has fuel on the ground and no air, so the engine does all the braking. Burn retrograde until your path touches the surface, then point against your fall and tap BURN to keep the speed down: under 1.5 k/s at the ground and you stand on it with a full tank. Watch the LANDING line for when to brake. Then let go, hold BURN to lift off, and tilt over into orbit.",
      "objective": "Land on Pebble slower than 1.5 k/s to refuel, then orbit it between 40 and 80 k up.",
      "teaches": "Landing for fuel",
      "bodies": [
        {
          "id": "pebble",
          "name": "Pebble",
          "gm": 600,
          "radius": 30,
          "color": "#b8bcc6",
          "base": {
            "maxSpeed": 1.5
          }
        }
      ],
      "ship": {
        "start": {
          "orbit": {
            "body": "pebble",
            "r": 55,
            "angle": 0
          }
        },
        "heading": "retrograde",
        "stages": [
          {
            "dryMass": 1,
            "fuel": 1.4596031111569499,
            "thrust": 4.42728560008251,
            "ve": 10
          }
        ],
        "cargo": [],
        "rcs": {
          "fuel": 60,
          "accel": 1.2,
          "maxRate": 1.6
        },
        "canRotate": true
      },
      "goals": [
        {
          "type": "hit",
          "body": "pebble",
          "maxSpeed": 1.5
        },
        {
          "type": "orbit",
          "body": "pebble",
          "rMin": 70,
          "rMax": 110
        }
      ],
      "par": 14.4,
      "bounds": 2000,
      "tMax": 900,
      "predict": 120,
      "view": {
        "x": 0,
        "y": 0,
        "span": 260
      }
    },
    {
      "id": "deepwell",
      "name": "Deep Well",
      "intro": "Ward has two moons with fuel. Boulder is the near one, but it pulls hard: landing there takes nearly all you have, and so does climbing back out. Pebble is further away and barely holds you. Both fill the tank, so what counts is how much is left once you are off the ground again, and you need enough to go out and come all the way back.",
      "objective": "Orbit Ward between 1040 and 1240 k up, then come back down to an orbit between 80 and 160 k up. One tank won't do both.",
      "teaches": "Fuel minus the climb out",
      "bodies": [
        {
          "id": "ward",
          "name": "Ward",
          "gm": 12000,
          "radius": 60,
          "color": "#4f8fe0"
        },
        {
          "id": "boulder",
          "name": "Boulder",
          "gm": 450,
          "radius": 24,
          "color": "#a89f91",
          "base": {
            "maxSpeed": 1.5
          },
          "orbit": {
            "parent": "ward",
            "a": 300,
            "phase": 2.09,
            "reflex": false
          }
        },
        {
          "id": "pebble",
          "name": "Pebble",
          "gm": 60,
          "radius": 12,
          "color": "#b8bcc6",
          "base": {
            "maxSpeed": 1.5
          },
          "orbit": {
            "parent": "ward",
            "a": 480,
            "phase": 4.19,
            "reflex": false
          }
        }
      ],
      "ship": {
        "start": {
          "orbit": {
            "body": "ward",
            "r": 100,
            "angle": 0
          }
        },
        "heading": "prograde",
        "stages": [
          {
            "dryMass": 1,
            "fuel": 1.3631606937057947,
            "thrust": 4.2536892486704305,
            "ve": 10
          }
        ],
        "cargo": [],
        "rcs": {
          "fuel": 60,
          "accel": 1.2,
          "maxRate": 1.6
        },
        "canRotate": true
      },
      "goals": [
        {
          "type": "orbit",
          "body": "ward",
          "rMin": 1100,
          "rMax": 1300
        },
        {
          "type": "orbit",
          "body": "ward",
          "rMin": 140,
          "rMax": 220
        }
      ],
      "par": 15.6,
      "bounds": 4000,
      "tMax": 3000,
      "predict": 400,
      "view": {
        "x": 0,
        "y": 0,
        "span": 2200
      },
      "startCam": "overview"
    },
    {
      "id": "turningfield",
      "name": "Turning Field",
      "intro": "The only fuel on Turnstile is at one field, and the moon is spinning: the field comes round every 75 seconds. A guard circles above it too. Work out how long your descent takes, and start down when the field will be under you as you arrive. You also have to match the ground as it moves, so come in the way it turns.",
      "objective": "Land on the marked field on Turnstile slower than 1.5 k/s, then orbit it between 110 and 150 k up, without entering the guard's zone.",
      "teaches": "Landing on a turning moon",
      "bodies": [
        {
          "id": "turn",
          "name": "Turnstile",
          "gm": 600,
          "radius": 30,
          "color": "#d8b67a",
          "spin": 0.08377580409572781,
          "base": {
            "maxSpeed": 1.5
          }
        },
        {
          "id": "guard",
          "name": "Guard",
          "gm": 0,
          "radius": 2,
          "color": "#d9694a",
          "kind": "station",
          "keepOut": 16,
          "orbit": {
            "parent": "turn",
            "a": 92,
            "phase": 2
          }
        }
      ],
      "ship": {
        "start": {
          "orbit": {
            "body": "turn",
            "r": 60,
            "angle": 0
          }
        },
        "heading": "retrograde",
        "stages": [
          {
            "dryMass": 1,
            "fuel": 0.9347923344020315,
            "thrust": 3.4826262019236567,
            "ve": 10
          }
        ],
        "cargo": [],
        "rcs": {
          "fuel": 60,
          "accel": 1.2,
          "maxRate": 1.6
        },
        "canRotate": true
      },
      "goals": [
        {
          "type": "hit",
          "body": "turn",
          "maxSpeed": 1.5,
          "site": {
            "angle": 1.2,
            "width": 0.5
          },
          "label": "Field"
        },
        {
          "type": "orbit",
          "body": "turn",
          "rMin": 140,
          "rMax": 180
        }
      ],
      "par": 9.6,
      "bounds": 2000,
      "tMax": 1500,
      "predict": 160,
      "view": {
        "x": 0,
        "y": 0,
        "span": 400
      }
    },
    {
      "id": "lastdrops",
      "name": "Last Drops",
      "intro": "You are falling past Pebble with one good braking burn in the tank and only a few seconds of side thrusters. There is no fuel to get into orbit first and land later: every burn high up is fuel you need at the bottom. Bend your path into the ground with a nudge, turn once to face your fall, and save everything for a single late burn.",
      "objective": "Land on Pebble slower than 1.5 k/s, then orbit it between 40 and 120 k up.",
      "teaches": "One burn, as late as you dare",
      "bodies": [
        {
          "id": "pebble",
          "name": "Pebble",
          "gm": 600,
          "radius": 30,
          "color": "#b8bcc6",
          "base": {
            "maxSpeed": 1.5
          }
        }
      ],
      "ship": {
        "start": {
          "conic": {
            "body": "pebble",
            "pe": 32,
            "e": 1.35,
            "nu": -2.05,
            "angle": 0
          }
        },
        "heading": "retrograde",
        "stages": [
          {
            "dryMass": 1,
            "fuel": 1.5632494986782182,
            "thrust": 6.008332047892867,
            "ve": 10,
            "tank": 2.0041660239464334
          }
        ],
        "cargo": [],
        "rcs": {
          "fuel": 10,
          "accel": 1.2,
          "maxRate": 1.6
        },
        "canRotate": true
      },
      "goals": [
        {
          "type": "hit",
          "body": "pebble",
          "maxSpeed": 1.5
        },
        {
          "type": "orbit",
          "body": "pebble",
          "rMin": 70,
          "rMax": 150
        }
      ],
      "par": 15.4,
      "bounds": 2000,
      "tMax": 900,
      "predict": 160,
      "view": {
        "x": 0,
        "y": 0,
        "span": 500
      }
    },
    {
      "id": "landlight",
      "name": "Land Light",
      "intro": "You carry a heavy relay that belongs in a high orbit round Pebble, and the fuel is on the ground. Everything you take down has to be braked, and lifted again. So deliver first: climb, round off, drop the relay (E), and only then go down for fuel, empty and light.",
      "objective": "Put the relay in orbit 60 to 110 k above Pebble, land slower than 1.5 k/s, then orbit Pebble between 150 and 200 k up.",
      "teaches": "Drop it before you go down",
      "bodies": [
        {
          "id": "pebble",
          "name": "Pebble",
          "gm": 600,
          "radius": 30,
          "color": "#b8bcc6",
          "base": {
            "maxSpeed": 1.5
          }
        }
      ],
      "ship": {
        "start": {
          "orbit": {
            "body": "pebble",
            "r": 50,
            "angle": 0
          }
        },
        "heading": "prograde",
        "stages": [
          {
            "dryMass": 1,
            "fuel": 1.8979797791589978,
            "thrust": 8.135555514149797,
            "ve": 10
          }
        ],
        "cargo": [
          {
            "id": "relay",
            "name": "Relay",
            "mass": 0.8
          }
        ],
        "rcs": {
          "fuel": 60,
          "accel": 1.2,
          "maxRate": 1.6
        },
        "canRotate": true
      },
      "goals": [
        {
          "type": "orbit",
          "craft": "relay",
          "body": "pebble",
          "rMin": 90,
          "rMax": 140
        },
        {
          "type": "hit",
          "body": "pebble",
          "maxSpeed": 1.5
        },
        {
          "type": "orbit",
          "body": "pebble",
          "rMin": 180,
          "rMax": 230
        }
      ],
      "par": 16,
      "bounds": 2000,
      "tMax": 1800,
      "predict": 220,
      "view": {
        "x": 0,
        "y": 0,
        "span": 560
      }
    },
    {
      "id": "hopscotch",
      "name": "Hopscotch",
      "intro": "Your path ends in Ward's surface and Outpost is three moons out. Each tankful buys one hop. Lift your low point first. Then choose: Anvil is next door, but its pull eats a tank. Skip it and go from Feather to Outpost, and use each full tank to the end.",
      "objective": "Land on Outpost slower than 1.5 k/s.",
      "teaches": "One tank, one hop",
      "bodies": [
        {
          "id": "ward",
          "name": "Ward",
          "gm": 12000,
          "radius": 60,
          "color": "#4f8fe0"
        },
        {
          "id": "anvil",
          "name": "Anvil",
          "gm": 500,
          "radius": 24,
          "color": "#d9694a",
          "base": {
            "maxSpeed": 1.5
          },
          "orbit": {
            "parent": "ward",
            "a": 260,
            "phase": 3.14,
            "reflex": false
          }
        },
        {
          "id": "feather",
          "name": "Feather",
          "gm": 60,
          "radius": 12,
          "color": "#b8bcc6",
          "base": {
            "maxSpeed": 1.5
          },
          "orbit": {
            "parent": "ward",
            "a": 440,
            "phase": 3.14,
            "reflex": false
          }
        },
        {
          "id": "outpost",
          "name": "Outpost",
          "gm": 130,
          "radius": 14,
          "color": "#5fbf7f",
          "base": {
            "maxSpeed": 1.5
          },
          "orbit": {
            "parent": "ward",
            "a": 1000,
            "phase": 0,
            "reflex": false
          }
        }
      ],
      "ship": {
        "start": {
          "conic": {
            "body": "ward",
            "pe": 55,
            "e": 0.37142857142857144,
            "nu": 2.3,
            "angle": 0
          }
        },
        "heading": "prograde",
        "stages": [
          {
            "dryMass": 1,
            "fuel": 1.4596031111569499,
            "thrust": 4.42728560008251,
            "ve": 10
          }
        ],
        "cargo": [],
        "rcs": {
          "fuel": 60,
          "accel": 1.2,
          "maxRate": 1.6
        },
        "canRotate": true
      },
      "goals": [
        {
          "type": "hit",
          "body": "outpost",
          "maxSpeed": 1.5
        }
      ],
      "par": 16.2,
      "bounds": 4000,
      "tMax": 3600,
      "predict": 400,
      "view": {
        "x": 0,
        "y": 0,
        "span": 2300
      },
      "startCam": "overview"
    },
    // Chapter: Air
    {
      "id": "freebrakes",
      "name": "Free Brakes",
      "intro": "You are arriving at Thule far too fast, and you need your fuel to leave again. So don't spend it on stopping. Thule has air: bend your path down until the low point is about 20 k up, cut the engine, and let drag do the braking. Too deep and you burn up, too shallow and you sail past. Lift your low point out of the air at the top, then leave from the bottom, where a burn is worth most.",
      "objective": "Orbit Thule between 50 and 550 k up, then get 1450 k away from it.",
      "teaches": "Braking with air",
      "bodies": [
        {
          "id": "thule",
          "name": "Thule",
          "gm": 20000,
          "radius": 50,
          "color": "#6fa8c8",
          "atmosphere": {
            "height": 30,
            "density": 0.02,
            "scale": 10,
            "heatLimit": 35,
            "color": "#8fd0ff"
          }
        }
      ],
      "ship": {
        "start": {
          "conic": {
            "body": "thule",
            "pe": 95,
            "e": 1.076,
            "nu": -2.4,
            "angle": -0.6
          }
        },
        "heading": "retrograde",
        "stages": [
          {
            "dryMass": 1,
            "fuel": 0.3634251141321778,
            "thrust": 1.3634251141321778,
            "ve": 10
          }
        ],
        "cargo": [],
        "rcs": {
          "fuel": 60,
          "accel": 1.2,
          "maxRate": 1.6
        },
        "canRotate": true
      },
      "goals": [
        {
          "type": "orbit",
          "body": "thule",
          "rMin": 100,
          "rMax": 600
        },
        {
          "type": "escape",
          "body": "thule",
          "r": 1500
        }
      ],
      "par": 2.8,
      "bounds": 4000,
      "tMax": 2400,
      "predict": 260,
      "view": {
        "x": 0,
        "y": 0,
        "span": 900
      }
    },
    {
      "id": "skimpump",
      "name": "Skim to the Pump",
      "intro": "The tank is nearly dry, and the only depot orbits 250 k up. One dip through the air can do two jobs: slow you down, and leave the top of your path right on the depot's orbit. Deeper comes out lower. The depot has to be there when you are, so watch the closest approach marker as you set your depth.",
      "objective": "Rendezvous with Depot Halley (within 8 k, under 0.6 k/s), then orbit Thule between 550 and 650 k up.",
      "teaches": "One dip, two jobs",
      "bodies": [
        {
          "id": "thule",
          "name": "Thule",
          "gm": 20000,
          "radius": 50,
          "color": "#6fa8c8",
          "atmosphere": {
            "height": 30,
            "density": 0.02,
            "scale": 10,
            "heatLimit": 35,
            "color": "#8fd0ff"
          }
        },
        {
          "id": "halley",
          "name": "Depot Halley",
          "gm": 0,
          "radius": 2,
          "color": "#e6e6f0",
          "kind": "station",
          "orbit": {
            "parent": "thule",
            "a": 300,
            "phase": 4.6
          },
          "depot": {
            "dist": 8,
            "relVel": 0.6
          }
        }
      ],
      "ship": {
        "start": {
          "conic": {
            "body": "thule",
            "pe": 95,
            "e": 1.076,
            "nu": -2.4,
            "angle": -0.6
          }
        },
        "heading": "retrograde",
        "stages": [
          {
            "dryMass": 1,
            "fuel": 0.531951441974105,
            "thrust": 1.6487212707001282,
            "ve": 10,
            "tank": 0.6487212707001282
          }
        ],
        "cargo": [],
        "rcs": {
          "fuel": 60,
          "accel": 1.2,
          "maxRate": 1.6
        },
        "canRotate": true
      },
      "goals": [
        {
          "type": "rendezvous",
          "body": "halley",
          "dist": 8,
          "relVel": 0.6
        },
        {
          "type": "orbit",
          "body": "thule",
          "rMin": 600,
          "rMax": 700
        }
      ],
      "par": 7.6,
      "bounds": 4000,
      "tMax": 2400,
      "predict": 300,
      "view": {
        "x": 0,
        "y": 0,
        "span": 1000
      }
    },
    {
      "id": "thickair",
      "name": "Thick Air",
      "intro": "Haven has thick air and fuel on the ground. Dip in and let it take almost all your speed: come in shallow, because a steep dive burns you up. Near the ground you fall slowly, so one short burn against your fall is enough. Then the bill: a full tank is heavy, and you have to climb back out through that same air. Lift off, tilt over early, and ease off if the Heat bar fills.",
      "objective": "Land on Haven slower than 1.5 k/s to refuel, then orbit it between 28 and 80 k up.",
      "teaches": "Landing through air · climbing back out",
      "bodies": [
        {
          "id": "haven",
          "name": "Haven",
          "gm": 3000,
          "radius": 50,
          "color": "#d9a066",
          "atmosphere": {
            "height": 25,
            "density": 0.15,
            "scale": 4,
            "heatLimit": 8,
            "color": "#ffd9a0"
          },
          "base": {
            "maxSpeed": 1.5
          }
        }
      ],
      "ship": {
        "start": {
          "orbit": {
            "body": "haven",
            "r": 95,
            "angle": 0
          }
        },
        "heading": "retrograde",
        "stages": [
          {
            "dryMass": 1,
            "fuel": 0.8527419309528894,
            "thrust": 6.669870951430402,
            "ve": 30
          }
        ],
        "cargo": [],
        "rcs": {
          "fuel": 60,
          "accel": 1.2,
          "maxRate": 1.6
        },
        "canRotate": true
      },
      "goals": [
        {
          "type": "hit",
          "body": "haven",
          "maxSpeed": 1.5
        },
        {
          "type": "orbit",
          "body": "haven",
          "rMin": 78,
          "rMax": 130
        }
      ],
      "par": 21,
      "bounds": 2000,
      "tMax": 900,
      "predict": 90,
      "view": {
        "x": 0,
        "y": 0,
        "span": 320
      }
    },
    {
      "id": "twodoors",
      "name": "Two Doors",
      "intro": "The fuel is on Nub, Thule's little moon, and you are coming in fast. Going straight to Nub means stopping with the engine, and the tank can't. The longer way is cheaper: dip into Thule's air first, come out on a path that only just reaches Nub's orbit, and land from there. Then go home to a low orbit.",
      "objective": "Land on Nub slower than 1.5 k/s, then orbit Thule between 50 and 130 k up.",
      "teaches": "The long way is cheaper",
      "bodies": [
        {
          "id": "thule",
          "name": "Thule",
          "gm": 20000,
          "radius": 50,
          "color": "#6fa8c8",
          "atmosphere": {
            "height": 30,
            "density": 0.02,
            "scale": 10,
            "heatLimit": 35,
            "color": "#8fd0ff"
          }
        },
        {
          "id": "nub",
          "name": "Nub",
          "gm": 60,
          "radius": 12,
          "color": "#b8bcc6",
          "base": {
            "maxSpeed": 1.5
          },
          "orbit": {
            "parent": "thule",
            "a": 420,
            "phase": 5.9,
            "reflex": false
          }
        }
      ],
      "ship": {
        "start": {
          "conic": {
            "body": "thule",
            "pe": 95,
            "e": 1.076,
            "nu": -2.4,
            "angle": -0.6
          }
        },
        "heading": "retrograde",
        "stages": [
          {
            "dryMass": 1,
            "fuel": 1.1382762204968184,
            "thrust": 3.2074143307452276,
            "ve": 10
          }
        ],
        "cargo": [],
        "rcs": {
          "fuel": 60,
          "accel": 1.2,
          "maxRate": 1.6
        },
        "canRotate": true
      },
      "goals": [
        {
          "type": "hit",
          "body": "nub",
          "maxSpeed": 1.5
        },
        {
          "type": "orbit",
          "body": "thule",
          "rMin": 100,
          "rMax": 180
        }
      ],
      "par": 12,
      "bounds": 4000,
      "tMax": 3000,
      "predict": 300,
      "view": {
        "x": 0,
        "y": 0,
        "span": 1200
      }
    },
    {
      "id": "airpatrol",
      "name": "Air Patrol",
      "intro": "Every lap dips into Thule's air and comes out a little lower, which is just what you want: you have no fuel to come down any other way. But three patrols circle just above the air, and you cross their ring twice a lap. A light push at the top changes when you arrive. Get your top under 170 k, then lift your low point clear of the patrols.",
      "objective": "Orbit Thule between 66 and 170 k up, without entering a patrol's zone.",
      "teaches": "Several dips · timing the gap",
      "bodies": [
        {
          "id": "thule",
          "name": "Thule",
          "gm": 20000,
          "radius": 50,
          "color": "#6fa8c8",
          "atmosphere": {
            "height": 30,
            "density": 0.02,
            "scale": 10,
            "heatLimit": 35,
            "color": "#8fd0ff"
          }
        },
        {
          "id": "p1",
          "name": "Patrol 1",
          "gm": 0,
          "radius": 3,
          "color": "#d9694a",
          "kind": "station",
          "keepOut": 13,
          "orbit": {
            "parent": "thule",
            "a": 100,
            "phase": 1.57
          }
        },
        {
          "id": "p2",
          "name": "Patrol 2",
          "gm": 0,
          "radius": 3,
          "color": "#d9694a",
          "kind": "station",
          "keepOut": 13,
          "orbit": {
            "parent": "thule",
            "a": 100,
            "phase": 3.664395102393195
          }
        },
        {
          "id": "p3",
          "name": "Patrol 3",
          "gm": 0,
          "radius": 3,
          "color": "#d9694a",
          "kind": "station",
          "keepOut": 13,
          "orbit": {
            "parent": "thule",
            "a": 100,
            "phase": 5.758790204786391
          }
        }
      ],
      "ship": {
        "start": {
          "conic": {
            "body": "thule",
            "pe": 69.5,
            "e": 0.8,
            "nu": 2.5,
            "angle": 0
          }
        },
        "heading": "prograde",
        "stages": [
          {
            "dryMass": 1,
            "fuel": 0.3099644507332475,
            "thrust": 1.3099644507332475,
            "ve": 10
          }
        ],
        "cargo": [],
        "rcs": {
          "fuel": 60,
          "accel": 1.2,
          "maxRate": 1.6
        },
        "canRotate": true
      },
      "goals": [
        {
          "type": "orbit",
          "body": "thule",
          "rMin": 116,
          "rMax": 220
        }
      ],
      "par": 2.5,
      "bounds": 3000,
      "tMax": 2400,
      "predict": 300,
      "view": {
        "x": 0,
        "y": 0,
        "span": 1100
      }
    },
    {
      "id": "thinorthick",
      "name": "Thin or Thick",
      "intro": "Two moons with fuel. Fleece is wrapped in thick air that will land you almost for free. Husk has hardly any air, so landing there costs fuel. It looks like an easy choice, until you think about leaving: Fleece's air and pull are waiting on the way up too. You need enough left to go far out and come all the way back.",
      "objective": "Orbit Brume between 1040 and 1240 k up, then come back down to an orbit between 80 and 160 k up. One tank won't do both.",
      "teaches": "The easy landing is the hard way out",
      "bodies": [
        {
          "id": "brume",
          "name": "Brume",
          "gm": 12000,
          "radius": 60,
          "color": "#a98be8"
        },
        {
          "id": "fleece",
          "name": "Fleece",
          "gm": 500,
          "radius": 26,
          "color": "#e8d8c0",
          "atmosphere": {
            "height": 12,
            "density": 0.3,
            "scale": 2,
            "heatLimit": 60,
            "color": "#fff0d8"
          },
          "base": {
            "maxSpeed": 1.5
          },
          "orbit": {
            "parent": "brume",
            "a": 300,
            "phase": 4,
            "reflex": false
          }
        },
        {
          "id": "husk",
          "name": "Husk",
          "gm": 60,
          "radius": 12,
          "color": "#d8b67a",
          "atmosphere": {
            "height": 5,
            "density": 0.01,
            "scale": 2,
            "heatLimit": 30,
            "color": "#d8b67a"
          },
          "base": {
            "maxSpeed": 1.5
          },
          "orbit": {
            "parent": "brume",
            "a": 480,
            "phase": 0.03,
            "reflex": false
          }
        }
      ],
      "ship": {
        "start": {
          "orbit": {
            "body": "brume",
            "r": 96,
            "angle": 0
          }
        },
        "heading": "prograde",
        "stages": [
          {
            "dryMass": 1,
            "fuel": 1.3631606937057947,
            "thrust": 4.2536892486704305,
            "ve": 10
          }
        ],
        "cargo": [],
        "rcs": {
          "fuel": 60,
          "accel": 1.2,
          "maxRate": 1.6
        },
        "canRotate": true
      },
      "goals": [
        {
          "type": "orbit",
          "body": "brume",
          "rMin": 1100,
          "rMax": 1300
        },
        {
          "type": "orbit",
          "body": "brume",
          "rMin": 140,
          "rMax": 220
        }
      ],
      "par": 15.6,
      "bounds": 4000,
      "tMax": 3000,
      "predict": 400,
      "view": {
        "x": 0,
        "y": 0,
        "span": 2700
      },
      "startCam": "overview"
    },
    // Chapter: Stages and Packing
    {
      "id": "emptytank",
      "name": "Empty Tank",
      "intro": "Your big transfer stage has just enough fuel to reach Depot Halley. Once it is nearly empty it is dead weight, and the habit is to drop it (E). But a depot can only fill the tanks you still have, and your lander has a small one. The orbit you need is far out: decide what to bring to the pump.",
      "objective": "Rendezvous with Depot Halley (within 8 k, under 0.6 k/s), then orbit Terra between 800 and 950 k up.",
      "teaches": "Keep the empty stage",
      "bodies": [
        {
          "id": "terra",
          "name": "Terra",
          "gm": 20000,
          "radius": 50,
          "color": "#4f8fe0"
        },
        {
          "id": "halley",
          "name": "Depot Halley",
          "gm": 0,
          "radius": 2,
          "color": "#e6e6f0",
          "kind": "station",
          "orbit": {
            "parent": "terra",
            "a": 200,
            "phase": 1.26
          },
          "depot": {
            "dist": 8,
            "relVel": 0.6
          }
        }
      ],
      "ship": {
        "start": {
          "orbit": {
            "body": "terra",
            "r": 120,
            "angle": 0
          }
        },
        "heading": "prograde",
        "stages": [
          {
            "name": "Transfer stage",
            "sprite": "booster",
            "dryMass": 0.8,
            "fuel": 0.5054444542890517,
            "thrust": 1.6718652817371027,
            "ve": 10
          },
          {
            "name": "Lander",
            "sprite": "satellite",
            "dryMass": 0.3,
            "fuel": 0.06642082744805096,
            "thrust": 0.36642082744805093,
            "ve": 10
          }
        ],
        "cargo": [],
        "rcs": {
          "fuel": 60,
          "accel": 1.2,
          "maxRate": 1.6
        },
        "canRotate": true
      },
      "goals": [
        {
          "type": "rendezvous",
          "body": "halley",
          "dist": 8,
          "relVel": 0.6
        },
        {
          "type": "orbit",
          "body": "terra",
          "rMin": 850,
          "rMax": 1000
        }
      ],
      "par": 8,
      "bounds": 3500,
      "tMax": 2000,
      "predict": 260,
      "view": {
        "x": 0,
        "y": 0,
        "span": 2200
      },
      "startCam": "overview"
    },
    {
      "id": "deadweight",
      "name": "Dead Weight",
      "intro": "It looks like the last mission, but this depot has only a small drop left. In the big transfer stage it would hardly be felt. In the lander, which left with its tank nearly empty, the same drop goes a long way. The pump fills whatever stage you are flying, so let go of the big one before you arrive.",
      "objective": "Rendezvous with Depot Halley (within 8 k, under 0.6 k/s), then orbit Terra between 800 and 950 k up.",
      "teaches": "Drop it before the pump",
      "bodies": [
        {
          "id": "terra",
          "name": "Terra",
          "gm": 20000,
          "radius": 50,
          "color": "#4f8fe0"
        },
        {
          "id": "halley",
          "name": "Depot Halley",
          "gm": 0,
          "radius": 2,
          "color": "#e6e6f0",
          "kind": "station",
          "orbit": {
            "parent": "terra",
            "a": 200,
            "phase": 1.26
          },
          "depot": {
            "dist": 8,
            "relVel": 0.6,
            "fuel": 0.18
          }
        }
      ],
      "ship": {
        "start": {
          "orbit": {
            "body": "terra",
            "r": 120,
            "angle": 0
          }
        },
        "heading": "prograde",
        "stages": [
          {
            "name": "Transfer stage",
            "sprite": "booster",
            "dryMass": 1.2,
            "fuel": 0.5876162409003761,
            "thrust": 2.3342518810175283,
            "ve": 10
          },
          {
            "name": "Lander",
            "sprite": "satellite",
            "dryMass": 0.3,
            "fuel": 0.0739906920351458,
            "thrust": 0.6559627681405831,
            "ve": 10,
            "tank": 0.24663564011715267
          }
        ],
        "cargo": [],
        "rcs": {
          "fuel": 60,
          "accel": 1.2,
          "maxRate": 1.6
        },
        "canRotate": true
      },
      "goals": [
        {
          "type": "rendezvous",
          "body": "halley",
          "dist": 8,
          "relVel": 0.6
        },
        {
          "type": "orbit",
          "body": "terra",
          "rMin": 850,
          "rMax": 1000
        }
      ],
      "par": 8.4,
      "bounds": 3500,
      "tMax": 2000,
      "predict": 260,
      "view": {
        "x": 0,
        "y": 0,
        "span": 2200
      },
      "startCam": "overview"
    },
    {
      "id": "cleanpump",
      "name": "Clean Pump",
      "intro": "You are on your way up, on a path that falls back into Terra, and the crew on Depot Halley want no junk near them. A stage dropped up there stays on an orbit that crosses theirs. Dropped now, while the path still ends in the ground, it takes itself away. So burn the booster dry on the way up, let it go at once, and do the rest on the upper stage.",
      "objective": "Rendezvous with Depot Halley (within 8 k, under 0.6 k/s), then orbit Terra between 550 and 650 k up, leaving no spent stage on an orbit that reaches the depot.",
      "teaches": "Drop it while it still falls",
      "bodies": [
        {
          "id": "terra",
          "name": "Terra",
          "gm": 20000,
          "radius": 50,
          "color": "#4f8fe0"
        },
        {
          "id": "halley",
          "name": "Depot Halley",
          "gm": 0,
          "radius": 2,
          "color": "#e6e6f0",
          "kind": "station",
          "orbit": {
            "parent": "terra",
            "a": 230,
            "phase": 2.24
          },
          "depot": {
            "dist": 8,
            "relVel": 0.6
          },
          "protect": true,
          "protectRadius": 10
        }
      ],
      "ship": {
        "start": {
          "conic": {
            "body": "terra",
            "pe": 42,
            "e": 0.48148148148148145,
            "nu": 1.5,
            "angle": 0
          }
        },
        "heading": "prograde",
        "stages": [
          {
            "name": "Booster",
            "sprite": "booster",
            "dryMass": 0.8,
            "fuel": 0.3505799493609204,
            "thrust": 2.591188529271105,
            "ve": 10
          },
          {
            "name": "Upper stage",
            "sprite": "satellite",
            "dryMass": 0.4,
            "fuel": 0.30026900011844043,
            "thrust": 0.9803766001658165,
            "ve": 10
          }
        ],
        "cargo": [],
        "rcs": {
          "fuel": 60,
          "accel": 1.2,
          "maxRate": 1.6
        },
        "canRotate": true
      },
      "goals": [
        {
          "type": "rendezvous",
          "body": "halley",
          "dist": 8,
          "relVel": 0.6
        },
        {
          "type": "orbit",
          "body": "terra",
          "rMin": 600,
          "rMax": 700
        }
      ],
      "par": 11,
      "bounds": 3000,
      "tMax": 2000,
      "predict": 240,
      "view": {
        "x": 0,
        "y": 0,
        "span": 1500
      }
    },
    {
      "id": "packlight",
      "name": "Pack Light",
      "intro": "First time you choose what to fly. The rack carries 1.2, and the three items weigh more than that together. The long tank is the most fuel you can take, but it stays with you to the end, empty. The kick stage holds less, and you can drop it. Look at the Δv as you tick the boxes, not at the fuel.",
      "objective": "Orbit Terra between 850 and 1000 k up.",
      "teaches": "Packing · fuel is not Δv",
      "bodies": [
        {
          "id": "terra",
          "name": "Terra",
          "gm": 20000,
          "radius": 50,
          "color": "#4f8fe0"
        }
      ],
      "ship": {
        "start": {
          "orbit": {
            "body": "terra",
            "r": 120,
            "angle": 0
          }
        },
        "heading": "prograde",
        "cargo": [],
        "canRotate": true,
        "rcs": {
          "fuel": 60,
          "accel": 1.2,
          "maxRate": 1.6
        },
        "stages": [
          {
            "name": "Lander",
            "sprite": "satellite",
            "dryMass": 0.3,
            "fuel": 0.03,
            "thrust": 0.9,
            "ve": 10
          }
        ],
        "pack": {
          "limit": 1.2,
          "items": [
            {
              "id": "long",
              "name": "Long tank",
              "note": "The most fuel. The empty tank stays on.",
              "mass": 1.1,
              "fuel": 0.62
            },
            {
              "id": "kick",
              "name": "Kick stage",
              "note": "Its own engine. Drop it when it is dry.",
              "mass": 0.8,
              "stage": {
                "name": "Kick stage",
                "sprite": "booster",
                "dryMass": 0.35,
                "fuel": 0.45,
                "thrust": 1.5,
                "ve": 10
              }
            },
            {
              "id": "small",
              "name": "Small tank",
              "note": "A little more for the last stage.",
              "mass": 0.35,
              "fuel": 0.2
            }
          ]
        }
      },
      "goals": [
        {
          "type": "orbit",
          "body": "terra",
          "rMin": 900,
          "rMax": 1050
        }
      ],
      "par": 7.6,
      "bounds": 3500,
      "tMax": 2000,
      "predict": 260,
      "view": {
        "x": 0,
        "y": 0,
        "span": 2200
      },
      "startCam": "overview"
    },
    {
      "id": "launchempty",
      "name": "Launch Empty",
      "intro": "You start on the ground of Slate, and the engine only lifts so much. Depot Halley is in low orbit above you with all the fuel you want. A full big tank never leaves the ground. The small one lifts off easily and runs dry before it gets there. There is a third way to pack.",
      "objective": "Rendezvous with Depot Halley (within 8 k, under 0.6 k/s), then orbit Slate between 560 and 760 k up.",
      "teaches": "Take the tank, leave the fuel",
      "bodies": [
        {
          "id": "terra",
          "name": "Slate",
          "gm": 1600,
          "radius": 40,
          "color": "#b8bcc6"
        },
        {
          "id": "halley",
          "name": "Depot Halley",
          "gm": 0,
          "radius": 2,
          "color": "#e6e6f0",
          "kind": "station",
          "orbit": {
            "parent": "terra",
            "a": 70,
            "phase": 3.923
          },
          "depot": {
            "dist": 8,
            "relVel": 0.6
          }
        }
      ],
      "ship": {
        "start": {
          "landed": {
            "body": "terra",
            "angle": 0
          }
        },
        "heading": "up",
        "cargo": [],
        "canRotate": true,
        "rcs": {
          "fuel": 60,
          "accel": 1.2,
          "maxRate": 1.6
        },
        "stages": [
          {
            "name": "Lander",
            "sprite": "satellite",
            "dryMass": 0.4,
            "fuel": 0.1,
            "thrust": 1.95,
            "ve": 20
          }
        ],
        "pack": {
          "limit": 1.55,
          "items": [
            {
              "id": "full",
              "name": "Big tank, full",
              "note": "Holds 1.1.",
              "mass": 1.5,
              "fuel": 1.1
            },
            {
              "id": "part",
              "name": "Big tank, part full",
              "note": "Holds 1.1, leaves with 0.5.",
              "mass": 0.9,
              "fuel": 0.5,
              "tank": 1.1
            },
            {
              "id": "small",
              "name": "Small tank, full",
              "note": "Holds 0.12.",
              "mass": 0.18,
              "fuel": 0.12
            }
          ]
        }
      },
      "goals": [
        {
          "type": "rendezvous",
          "body": "halley",
          "dist": 8,
          "relVel": 0.6
        },
        {
          "type": "orbit",
          "body": "terra",
          "rMin": 600,
          "rMax": 800
        }
      ],
      "par": 14.2,
      "bounds": 3000,
      "tMax": 2400,
      "predict": 260,
      "view": {
        "x": 0,
        "y": 0,
        "span": 500
      }
    },
    {
      "id": "shieldorfuel",
      "name": "Shield or Fuel",
      "intro": "You are coming in at Thule faster than ever. At this speed the air burns a bare ship before it has slowed it. Extra fuel would let you brake with the engine instead. A heat shield weighs just as much, and lets you go deep enough for the air to do it. There is room for one of them.",
      "objective": "Orbit Thule between 50 and 450 k up.",
      "teaches": "Packing a heat shield",
      "bodies": [
        {
          "id": "thule",
          "name": "Thule",
          "gm": 20000,
          "radius": 50,
          "color": "#6fa8c8",
          "atmosphere": {
            "height": 30,
            "density": 0.02,
            "scale": 10,
            "heatLimit": 35,
            "color": "#8fd0ff"
          }
        }
      ],
      "ship": {
        "start": {
          "conic": {
            "body": "thule",
            "pe": 80,
            "e": 1.6800000000000002,
            "nu": -2.05,
            "angle": -0.6
          }
        },
        "heading": "retrograde",
        "cargo": [],
        "canRotate": true,
        "rcs": {
          "fuel": 60,
          "accel": 1.2,
          "maxRate": 1.6
        },
        "stages": [
          {
            "name": "Ship",
            "sprite": "satellite",
            "dryMass": 0.8,
            "fuel": 0.2,
            "thrust": 1.5,
            "ve": 10
          }
        ],
        "pack": {
          "limit": 0.5,
          "items": [
            {
              "id": "shield",
              "name": "Heat shield",
              "note": "Takes three times the heat.",
              "mass": 0.4,
              "cargo": {
                "id": "shield",
                "name": "Heat shield",
                "heat": 3
              }
            },
            {
              "id": "fuel",
              "name": "Extra fuel",
              "note": "A bigger tank, full.",
              "mass": 0.4,
              "fuel": 0.13
            }
          ]
        }
      },
      "goals": [
        {
          "type": "orbit",
          "body": "thule",
          "rMin": 100,
          "rMax": 500
        }
      ],
      "par": 1.6,
      "bounds": 4000,
      "tMax": 1500,
      "predict": 260,
      "view": {
        "x": 0,
        "y": 0,
        "span": 900
      }
    },
    // Chapter: Grand Missions
    {
      "id": "depotchain",
      "name": "Chain of Depots",
      "intro": "Three satellites for three orbits, each further out, and a depot on the way to each. Fly light and stop at both pumps, or strap on the long tank and sail past them. Stopping takes careful flying; the tank makes you so heavy that every burn is long.",
      "objective": "Drop Sat 1 in orbit 125 to 175 k above Terra, Sat 2 at 325 to 400 k and Sat 3 at 650 to 800 k.",
      "teaches": "Two stops, or one big tank",
      "bodies": [
        {
          "id": "terra",
          "name": "Terra",
          "gm": 20000,
          "radius": 50,
          "color": "#4f8fe0"
        },
        {
          "id": "sip",
          "name": "Sip",
          "gm": 0,
          "radius": 2,
          "color": "#e6e6f0",
          "kind": "station",
          "orbit": {
            "parent": "terra",
            "a": 200,
            "phase": 1.26
          },
          "depot": {
            "dist": 8,
            "relVel": 0.6,
            "fuel": 0.6
          }
        },
        {
          "id": "gulp",
          "name": "Gulp",
          "gm": 0,
          "radius": 2,
          "color": "#e6e6f0",
          "kind": "station",
          "orbit": {
            "parent": "terra",
            "a": 400,
            "phase": 0.534
          },
          "depot": {
            "dist": 8,
            "relVel": 0.6
          }
        }
      ],
      "ship": {
        "start": {
          "orbit": {
            "body": "terra",
            "r": 120,
            "angle": 0
          }
        },
        "heading": "prograde",
        "stages": [
          {
            "dryMass": 1,
            "fuel": 0.6785500223042241,
            "thrust": 2.5721150289954915,
            "ve": 10
          }
        ],
        "cargo": [
          {
            "id": "s1",
            "name": "Sat 1",
            "mass": 0.1
          },
          {
            "id": "s2",
            "name": "Sat 2",
            "mass": 0.1
          },
          {
            "id": "s3",
            "name": "Sat 3",
            "mass": 0.1
          }
        ],
        "rcs": {
          "fuel": 60,
          "accel": 1.2,
          "maxRate": 1.6
        },
        "canRotate": true,
        "pack": {
          "limit": 2.6,
          "items": [
            {
              "id": "long",
              "name": "Long tank",
              "note": "Enough to skip the pumps, and slow to get moving.",
              "mass": 2.6,
              "fuel": 2.3
            }
          ]
        }
      },
      "goals": [
        {
          "type": "orbit",
          "craft": "s1",
          "body": "terra",
          "rMin": 175,
          "rMax": 225
        },
        {
          "type": "orbit",
          "craft": "s2",
          "body": "terra",
          "rMin": 375,
          "rMax": 450
        },
        {
          "type": "orbit",
          "craft": "s3",
          "body": "terra",
          "rMin": 700,
          "rMax": 850
        }
      ],
      "par": 8.6,
      "bounds": 3500,
      "tMax": 3000,
      "predict": 260,
      "view": {
        "x": 0,
        "y": 0,
        "span": 1900
      },
      "startCam": "overview"
    },
    {
      "id": "pulsarstop",
      "name": "Pulsar Stop",
      "intro": "The only depot sits close in to Talon, and its beams sweep across it every minute or two. Your orbit dips far too close, so lift it at the top. Carry a water tank and you can sit out a sweep, heavy and slow. Or go light, arrive between two sweeps, and be gone before the next one. Drop the water (E) when you no longer need it.",
      "objective": "Rendezvous with Hollow Dock (within 8 k, under 0.6 k/s), then orbit Talon between 560 and 760 k up, taking under 5.5 Sv.",
      "teaches": "Shielded and slow, or light and quick",
      "bodies": [
        {
          "id": "talon",
          "name": "Talon",
          "gm": 30000,
          "radius": 8,
          "color": "#e4dcff",
          "kind": "pulsar",
          "radiation": {
            "rate": 0.4,
            "at": 250,
            "dose": 5.5,
            "beam": {
              "width": 0.25,
              "period": 160,
              "phase": 1.69
            }
          }
        },
        {
          "id": "hollow",
          "name": "Hollow Dock",
          "gm": 0,
          "radius": 2,
          "color": "#e6e6f0",
          "kind": "station",
          "orbit": {
            "parent": "talon",
            "a": 250,
            "phase": 0.279
          },
          "depot": {
            "dist": 8,
            "relVel": 0.6
          }
        }
      ],
      "ship": {
        "start": {
          "conic": {
            "body": "talon",
            "pe": 60,
            "e": 0.7857142857142857,
            "nu": 2.9,
            "angle": 0
          }
        },
        "heading": "retrograde",
        "stages": [
          {
            "dryMass": 1,
            "fuel": 0.9347923344020315,
            "thrust": 2.3217508012824375,
            "ve": 10
          }
        ],
        "cargo": [],
        "rcs": {
          "fuel": 60,
          "accel": 1.2,
          "maxRate": 1.6
        },
        "canRotate": true,
        "pack": {
          "limit": 0.5,
          "items": [
            {
              "id": "water",
              "name": "Water tank",
              "note": "Stops three quarters of the radiation.",
              "mass": 0.4,
              "cargo": {
                "id": "water",
                "name": "Water tank",
                "shield": 0.75
              }
            },
            {
              "id": "fuel",
              "name": "Extra fuel",
              "note": "Leave sooner, climb faster.",
              "mass": 0.4,
              "fuel": 0.33
            }
          ]
        }
      },
      "goals": [
        {
          "type": "rendezvous",
          "body": "hollow",
          "dist": 8,
          "relVel": 0.6
        },
        {
          "type": "orbit",
          "body": "talon",
          "rMin": 568,
          "rMax": 768
        }
      ],
      "par": 9,
      "bounds": 4000,
      "tMax": 2600,
      "predict": 260,
      "view": {
        "x": 0,
        "y": 0,
        "span": 1700
      }
    },
    {
      "id": "blockadestop",
      "name": "Blockade Stop",
      "intro": "Your path runs into the ground, so climb first. Then choose a pump. Near Dock sits just outside a ring of four patrols: you can reach it light, but you have to stop right above them. Far Dock is well clear of them, and only with the extra tank will you have enough left to stop there. Either way you cross the ring, so leave when the gap will be there.",
      "objective": "Orbit Terra between 850 and 1000 k up, then come down to an orbit between 450 and 550 k up, without entering a patrol's zone. You will need a depot on the way.",
      "teaches": "The near pump or the far one",
      "bodies": [
        {
          "id": "terra",
          "name": "Terra",
          "gm": 20000,
          "radius": 50,
          "color": "#4f8fe0"
        },
        {
          "id": "near",
          "name": "Near Dock",
          "gm": 0,
          "radius": 2,
          "color": "#e6e6f0",
          "kind": "station",
          "orbit": {
            "parent": "terra",
            "a": 240,
            "phase": 5.665
          },
          "depot": {
            "dist": 8,
            "relVel": 0.6
          }
        },
        {
          "id": "far",
          "name": "Far Dock",
          "gm": 0,
          "radius": 2,
          "color": "#e6e6f0",
          "kind": "station",
          "orbit": {
            "parent": "terra",
            "a": 560,
            "phase": 0.429
          },
          "depot": {
            "dist": 8,
            "relVel": 0.6
          }
        },
        {
          "id": "g1",
          "name": "Patrol 1",
          "gm": 0,
          "radius": 3,
          "color": "#d9694a",
          "kind": "station",
          "keepOut": 22,
          "orbit": {
            "parent": "terra",
            "a": 180,
            "phase": 0.3
          }
        },
        {
          "id": "g2",
          "name": "Patrol 2",
          "gm": 0,
          "radius": 3,
          "color": "#d9694a",
          "kind": "station",
          "keepOut": 22,
          "orbit": {
            "parent": "terra",
            "a": 180,
            "phase": 1.8707963267948966
          }
        },
        {
          "id": "g3",
          "name": "Patrol 3",
          "gm": 0,
          "radius": 3,
          "color": "#d9694a",
          "kind": "station",
          "keepOut": 22,
          "orbit": {
            "parent": "terra",
            "a": 180,
            "phase": 3.441592653589793
          }
        },
        {
          "id": "g4",
          "name": "Patrol 4",
          "gm": 0,
          "radius": 3,
          "color": "#d9694a",
          "kind": "station",
          "keepOut": 22,
          "orbit": {
            "parent": "terra",
            "a": 180,
            "phase": 5.0123889803846895
          }
        }
      ],
      "ship": {
        "start": {
          "conic": {
            "body": "terra",
            "pe": 45,
            "e": 0.41935483870967744,
            "nu": 2.441592653589793,
            "angle": 0
          }
        },
        "heading": "prograde",
        "stages": [
          {
            "dryMass": 1,
            "fuel": 1.203396426255937,
            "thrust": 2.864415354132718,
            "ve": 10
          }
        ],
        "cargo": [],
        "rcs": {
          "fuel": 60,
          "accel": 1.2,
          "maxRate": 1.6
        },
        "canRotate": true,
        "pack": {
          "limit": 0.9,
          "items": [
            {
              "id": "tank",
              "name": "Extra tank",
              "note": "The long way to Far Dock.",
              "mass": 0.9,
              "fuel": 0.82
            }
          ]
        }
      },
      "goals": [
        {
          "type": "orbit",
          "body": "terra",
          "rMin": 900,
          "rMax": 1050
        },
        {
          "type": "orbit",
          "body": "terra",
          "rMin": 500,
          "rMax": 600
        }
      ],
      "par": 14,
      "bounds": 4000,
      "tMax": 2600,
      "predict": 260,
      "view": {
        "x": 0,
        "y": 0,
        "span": 2200
      }
    },
    {
      "id": "moonbase",
      "name": "Moon Base",
      "intro": "The base on Brink needs its hab module today, and Brink has no fuel. Its sister Tarn has plenty. Land at Tarn first and fill up, or bolt on a descent stage and go to Brink directly. Either way you have to come home with what is left.",
      "objective": "Land on Brink slower than 1.5 k/s, then orbit Ward between 100 and 240 k up.",
      "teaches": "Stop for fuel, or bring a stage",
      "bodies": [
        {
          "id": "ward",
          "name": "Ward",
          "gm": 12000,
          "radius": 60,
          "color": "#4f8fe0"
        },
        {
          "id": "tarn",
          "name": "Tarn",
          "gm": 14,
          "radius": 8,
          "color": "#5fbf7f",
          "base": {
            "maxSpeed": 1.5
          },
          "orbit": {
            "parent": "ward",
            "a": 400,
            "phase": 1,
            "reflex": false
          }
        },
        {
          "id": "brink",
          "name": "Brink",
          "gm": 160,
          "radius": 14,
          "color": "#b8bcc6",
          "base": {
            "maxSpeed": 1.5,
            "fuel": 0
          },
          "orbit": {
            "parent": "ward",
            "a": 720,
            "phase": 3.693,
            "reflex": false
          }
        }
      ],
      "ship": {
        "start": {
          "orbit": {
            "body": "ward",
            "r": 90,
            "angle": 0
          }
        },
        "heading": "prograde",
        "stages": [
          {
            "dryMass": 1,
            "fuel": 3.137120440251392,
            "thrust": 7.446816792452506,
            "ve": 10
          }
        ],
        "cargo": [],
        "rcs": {
          "fuel": 60,
          "accel": 1.2,
          "maxRate": 1.6
        },
        "canRotate": true,
        "pack": {
          "limit": 1.6,
          "items": [
            {
              "id": "descent",
              "name": "Descent stage",
              "note": "Brakes you all the way down to Brink.",
              "mass": 1.6,
              "stage": {
                "name": "Descent stage",
                "sprite": "booster",
                "dryMass": 0.3,
                "fuel": 1.3,
                "thrust": 8,
                "ve": 10
              }
            }
          ]
        }
      },
      "goals": [
        {
          "type": "hit",
          "body": "brink",
          "maxSpeed": 1.5
        },
        {
          "type": "orbit",
          "body": "ward",
          "rMin": 160,
          "rMax": 300
        }
      ],
      "par": 20,
      "bounds": 4000,
      "tMax": 4000,
      "predict": 400,
      "view": {
        "x": 0,
        "y": 0,
        "span": 1700
      },
      "startCam": "overview"
    },
    {
      "id": "towhome",
      "name": "Tow Home",
      "intro": "Courier 7 is stuck on a wide orbit round Thule, going the other way from you, and its crew want to go home to a low one. Your own path ends in the air, so climb. Then turn round where you are slow and meet the Courier on its way. Coming home is the choice: pack a tank and brake with the engine, or go light and let the air bring you down, a little every lap.",
      "objective": "Rendezvous with Courier 7, which orbits clockwise (within 8 k, under 0.6 k/s), then orbit Thule clockwise between 50 and 100 k up.",
      "teaches": "Home on fuel, or home through the air",
      "bodies": [
        {
          "id": "thule",
          "name": "Thule",
          "gm": 20000,
          "radius": 50,
          "color": "#6fa8c8",
          "atmosphere": {
            "height": 30,
            "density": 0.02,
            "scale": 10,
            "heatLimit": 35,
            "color": "#8fd0ff"
          }
        },
        {
          "id": "courier",
          "name": "Courier 7",
          "gm": 0,
          "radius": 2,
          "color": "#e6e6f0",
          "kind": "station",
          "orbit": {
            "parent": "thule",
            "a": 500,
            "phase": 3.33,
            "dir": -1
          }
        }
      ],
      "ship": {
        "start": {
          "conic": {
            "body": "thule",
            "pe": 75,
            "e": 0.6842105263157895,
            "nu": 1.4,
            "angle": 0
          }
        },
        "heading": "prograde",
        "stages": [
          {
            "dryMass": 1,
            "fuel": 2.1899332761161845,
            "thrust": 3.508926603727803,
            "ve": 10
          }
        ],
        "cargo": [],
        "rcs": {
          "fuel": 60,
          "accel": 1.2,
          "maxRate": 1.6
        },
        "canRotate": true,
        "pack": {
          "limit": 0.9,
          "items": [
            {
              "id": "fuel",
              "name": "Extra tank",
              "note": "Enough to brake with the engine.",
              "mass": 0.9,
              "fuel": 0.85
            }
          ]
        }
      },
      "goals": [
        {
          "type": "rendezvous",
          "body": "courier",
          "dist": 8,
          "relVel": 0.6
        },
        {
          "type": "orbit",
          "body": "thule",
          "rMin": 100,
          "rMax": 150,
          "dir": -1
        }
      ],
      "par": 12,
      "bounds": 5000,
      "tMax": 5000,
      "predict": 1400,
      "view": {
        "x": 0,
        "y": 0,
        "span": 3600
      }
    },
    {
      "id": "farthestshore",
      "name": "Farthest Shore",
      "intro": "The last one. Shore is the outermost moon of Brume. Its air will land you almost for free, but there is no fuel down there, so whatever gets you off again you have to bring. Nothing you can pack does that in one go. Two roads: Depot Lantern, high and hard to catch, or the little moon Husk, with fuel on the ground and a tank to spend on landing there. Your path ends in Brume, so start by climbing.",
      "objective": "Land on Shore slower than 1.5 k/s, then orbit Brume between 840 and 1240 k up.",
      "teaches": "Everything",
      "bodies": [
        {
          "id": "brume",
          "name": "Brume",
          "gm": 12000,
          "radius": 60,
          "color": "#a98be8"
        },
        {
          "id": "husk",
          "name": "Husk",
          "gm": 14,
          "radius": 8,
          "color": "#d8b67a",
          "base": {
            "maxSpeed": 1.5
          },
          "orbit": {
            "parent": "brume",
            "a": 330,
            "phase": 1,
            "reflex": false
          }
        },
        {
          "id": "lantern",
          "name": "Depot Lantern",
          "gm": 0,
          "radius": 2,
          "color": "#e6e6f0",
          "kind": "station",
          "orbit": {
            "parent": "brume",
            "a": 480,
            "phase": 1.215
          },
          "depot": {
            "dist": 8,
            "relVel": 0.6
          }
        },
        {
          "id": "shore",
          "name": "Shore",
          "gm": 160,
          "radius": 22,
          "color": "#5fbf9f",
          "atmosphere": {
            "height": 12,
            "density": 0.12,
            "scale": 2.5,
            "heatLimit": 14,
            "color": "#c8ffe8"
          },
          "base": {
            "maxSpeed": 1.5,
            "fuel": 0
          },
          "orbit": {
            "parent": "brume",
            "a": 1000,
            "phase": 5.24,
            "reflex": false
          }
        }
      ],
      "ship": {
        "start": {
          "conic": {
            "body": "brume",
            "pe": 55,
            "e": 0.37142857142857144,
            "nu": 2.3,
            "angle": 0
          }
        },
        "heading": "prograde",
        "stages": [
          {
            "dryMass": 1,
            "fuel": 1.6116964734231178,
            "thrust": 4.701053652161613,
            "ve": 10
          }
        ],
        "cargo": [],
        "rcs": {
          "fuel": 60,
          "accel": 1.2,
          "maxRate": 1.6
        },
        "canRotate": true,
        "pack": {
          "limit": 0.7,
          "items": [
            {
              "id": "tank",
              "name": "Extra tank",
              "note": "Holds 0.5 more, at every stop.",
              "mass": 0.6,
              "fuel": 0.5
            },
            {
              "id": "shield",
              "name": "Heat shield",
              "note": "Takes twice the heat at Shore.",
              "mass": 0.3,
              "cargo": {
                "id": "shield",
                "name": "Heat shield",
                "heat": 2
              }
            }
          ]
        }
      },
      "goals": [
        {
          "type": "hit",
          "body": "shore",
          "maxSpeed": 1.5
        },
        {
          "type": "orbit",
          "body": "brume",
          "rMin": 900,
          "rMax": 1300
        }
      ],
      "par": 19,
      "bounds": 4000,
      "tMax": 5000,
      "predict": 400,
      "view": {
        "x": 0,
        "y": 0,
        "span": 2300
      },
      "startCam": "overview"
    },
  ];
  for (const L of WORLD5) L.world = 5;
  LEVELS.push(...WORLD5);
  // ---- END WORLD 5 ----

  // ---------------------------------------------------------- test levels
  // Prototypes for upcoming mechanics. Shown in their own menu section.
  LEVELS.push(
    {
      id: 'test-fuel',
      test: true,
      name: 'Fuel Run',
      intro: 'Your tank can only get you halfway to Luna. A fuel canister orbits higher up: fly through it to top up, then push on to Luna. Watch the canister glow green when your predicted path will collect it.',
      objective: 'Collect fuel, then impact Luna.',
      teaches: 'Fuel pickups',
      bodies: [
        { id: 'terra', name: 'Terra', gm: 20000, radius: 50, color: C.blue },
        { id: 'luna', name: 'Luna', gm: 1500, radius: 18, color: C.grey, orbit: { parent: 'terra', a: 420, phase: 2.6 } },
        { id: 'canister', name: 'Fuel', gm: 0, radius: 7, color: '#ffb35a', kind: 'fuel', pickup: true, dv: 4, orbit: { parent: 'terra', a: 200, phase: 2.2 } },
      ],
      ship: ship({ start: { orbit: { body: 'terra', r: 90, angle: 0 } }, heading: 'prograde', dv: 3.2, accel: 1 }),
      goals: [{ type: 'hit', body: 'luna' }],
      par: 5, bounds: 2500, tMax: 1500, predict: 200, view: { x: 0, y: 0, span: 1000 },
    },
    {
      id: 'test-aero',
      test: true,
      name: 'Aerobrake',
      intro: 'You are arriving at Thule far too fast to stop with your tank, but Thule has air. Dip into it and let drag do the braking: the dashed path bends where the air slows you. Too deep and you burn up, too shallow and you sail straight past. Once captured, burn prograde at the high point to lift your low point out of the air.',
      objective: 'Orbit Thule between 50 and 550 k up (low point above the air) on 1.4 k/s of Δv.',
      teaches: 'Atmospheres · aerobraking',
      bodies: [
        { id: 'thule', name: 'Thule', gm: 20000, radius: 50, color: '#6fa8c8', atmosphere: { height: 30, density: 0.02, scale: 10, heatLimit: 35, color: '#8fd0ff' } },
      ],
      ship: ship({ start: { conic: { body: 'thule', pe: 95, e: 1 + 95 * 16 / 20000, nu: -2.4, angle: -0.6 } }, heading: 'retrograde', dv: 1.4, accel: 1 }),
      goals: [{ type: 'orbit', body: 'thule', rMin: 100, rMax: 600 }],
      par: 0.9, bounds: 4000, tMax: 1500, predict: 260, view: { x: 0, y: 0, span: 900 },
    },
    {
      id: 'test-wormhole',
      test: true,
      name: 'Shortcut',
      intro: 'Elysium is far beyond your tank, but Mouth A just above Terra is a wormhole. Fly into it and you come out of Mouth B, near Elysium, at the same speed and heading the same way. So the angle you dive in at is the angle you come out at. The dashed path continues out of Mouth B: tune your transfer until it points at Elysium.',
      objective: 'Impact Elysium on 3 k/s of Δv.',
      teaches: 'Wormholes',
      bodies: [
        { id: 'terra', name: 'Terra', gm: 20000, radius: 50, color: C.blue },
        { id: 'mouthA', name: 'Mouth A', kind: 'wormhole', link: 'mouthB', gm: 0, radius: 14, color: '#c08bff', x: 0, y: 260 },
        { id: 'mouthB', name: 'Mouth B', kind: 'wormhole', link: 'mouthA', gm: 0, radius: 14, color: '#c08bff', x: 2400, y: 1600 },
        { id: 'elysium', name: 'Elysium', gm: 3000, radius: 26, color: C.green, x: 1967, y: 1850 },
      ],
      ship: ship({ start: { orbit: { body: 'terra', r: 120, angle: 0 } }, heading: 'prograde', dv: 3, accel: 1 }),
      goals: [{ type: 'hit', body: 'elysium' }],
      par: 2.6, bounds: 6000, tMax: 900, predict: 220, view: { x: 1200, y: 900, span: 3400 }, startCam: 'overview',
    },
    {
      id: 'test-tether',
      test: true,
      name: 'Swing',
      intro: 'No gravity here, and the gate is behind you: turning round with the engine would take far more fuel than you have. Fly past the post and press E (LATCH) inside its dashed circle, and its tether swings you round. Press E again (RELEASE) when your dashed path points at the gate. The rope jerks when it goes taut, which costs speed, so pass near the edge of its reach.',
      objective: 'Swing round the post and fly through the gate on 1 k/s of Δv.',
      teaches: 'Tethers · swing and release',
      zeroG: true,
      bodies: [
        { id: 'post', name: 'Post', kind: 'anchor', gm: 1e-6, radius: 4, color: '#e6e6f0', x: 0, y: 0, tether: { length: 70 } },
      ],
      ship: ship({ start: { free: { x: -520, y: -66, vx: 4, vy: 0 } }, heading: 0, dv: 1, accel: 0.6 }),
      goals: [{ type: 'reach', x: -420, y: 330, r: 30, label: 'the gate' }],
      par: 0.3, bounds: 3000, tMax: 600, predict: 160, view: { x: -150, y: 120, span: 900 }, startCam: 'overview',
    },
    {
      id: 'test-sail',
      test: true,
      name: 'Sunward Sail',
      intro: 'This ship has no real engine, just a sail: sunlight pushes it along your nose, hardest when the nose points straight away from Sol and not at all when it is edge-on. Pointing straight out only makes your orbit lopsided, so tilt the nose about halfway between straight out and prograde. Then tap the side thrusters until you spin as fast as you orbit, so the sail holds that angle all the way round. You go round slower as you climb, so trim the spin now and then.',
      objective: 'Spiral out to an orbit of Sol between 390 and 460 k up using the sail.',
      teaches: 'Solar sails',
      bodies: [
        { id: 'sol', name: 'Sol', gm: 200000, radius: 60, color: C.sun },
      ],
      ship: Object.assign(ship({ start: { orbit: { body: 'sol', r: 300, angle: 0 } }, heading: 'prograde', dv: 0.3, accel: 0.3 }), { sail: { accel: 0.06, at: 300, sun: 'sol' } }),
      goals: [{ type: 'orbit', body: 'sol', rMin: 450, rMax: 520 }],
      par: 0.1, bounds: 4000, tMax: 1500, predict: 300, view: { x: 0, y: 0, span: 1300 },
    },
    {
      id: 'test-horizon',
      test: true,
      name: 'Whirl',
      intro: 'Maw is a black hole, and close in it pulls far harder than any planet. The dark disc is its event horizon, much bigger than the hole itself: cross it and you are gone for good. Inside the dashed ring no orbit is stable, so a pass that dips inside it whips you round the hole much further than half a turn. Nudge your closest pass lower bit by bit and watch the dashed path swing round toward the gate.',
      objective: 'Whip round Maw and fly through the gate on 1.5 k/s of Δv.',
      teaches: 'Event horizons · strong gravity',
      bodies: [
        { id: 'maw', name: 'Maw', gm: 100000, radius: 10, horizon: 40, pw: 40, color: '#1a1020', kind: 'blackhole' },
      ],
      ship: ship({ start: { free: { x: 1500, y: -560, vx: -13, vy: 0 } }, heading: Math.PI, dv: 1.5, accel: 1 }),
      goals: [{ type: 'reach', x: 400, y: -860, r: 150, label: 'the gate' }],
      par: 1.2, bounds: 5000, tMax: 900, predict: 300, view: { x: 300, y: -500, span: 3200 }, startCam: 'overview',
    },
    {
      id: 'test-belt',
      test: true,
      name: 'Radiation Belt',
      intro: 'Terra is wrapped in a radiation belt, the shaded ring. Your ship can take only 17 Sv of radiation in all, and every second inside the belt adds 1 Sv to the dose meter. A gentle transfer drifts through the belt slowly near its high point and runs out of time. Burn harder so you race through the belt, then brake into your new orbit above it.',
      objective: 'Orbit Terra between 290 and 320 k up, taking under 17 Sv of radiation.',
      teaches: 'Radiation belts · fast transfers',
      bodies: [
        { id: 'terra', name: 'Terra', gm: 20000, radius: 50, color: C.blue, belt: { rMin: 230, rMax: 320, dose: 17 } },
      ],
      ship: ship({ start: { orbit: { body: 'terra', r: 80, angle: 0 } }, heading: 'prograde', dv: 10, accel: 1 }),
      goals: [{ type: 'orbit', body: 'terra', rMin: 340, rMax: 370 }],
      par: 9.2, bounds: 3000, tMax: 900, predict: 200, view: { x: 0, y: 0, span: 900 },
    },
    {
      id: 'test-shadow',
      test: true,
      name: 'Sunshade',
      intro: 'Helios is a hot star. Its radiation is strongest close in and fades fast with distance: a quarter as strong at twice the distance. Umbra casts a shadow, the dark cone behind it, where you take none at all. You can take only 20 Sv in all, and every sunlit stretch this close adds up quickly, so don\'t linger. Leave from Umbra\'s night side, inside its shadow, and burn hard so you are far out before the sunlight catches up with you.',
      objective: 'Get 1100 k from Helios, taking under 20 Sv of radiation.',
      teaches: 'Radiation falloff · shadows',
      bodies: [
        { id: 'helios', name: 'Helios', gm: 40000, radius: 45, color: C.sun, kind: 'star', radiation: { rate: 1, at: 300, dose: 20 } },
        { id: 'umbra', name: 'Umbra', gm: 6000, radius: 35, color: C.grey, orbit: { parent: 'helios', a: 500, phase: 0 } },
      ],
      ship: ship({ start: { orbit: { body: 'umbra', r: 58, angle: 0 } }, heading: 'prograde', dv: 7, accel: 1 }),
      goals: [{ type: 'escape', body: 'helios', r: 1145 }],
      par: 5, bounds: 4000, tMax: 600, predict: 300, view: { x: 250, y: 0, span: 1600 }, startCam: 'overview',
    },
    {
      id: 'test-pulsar',
      test: true,
      name: 'Beat the Beam',
      intro: 'Vela is a pulsar: a spinning neutron star that sweeps two narrow beams of radiation round like a lighthouse. Outside the beams there is no radiation at all, and Haven\'s shadow blocks them too. Close in, one sweep is more than your ship can take; far out a beam is weak. Watch the beam coming round: leave Haven on your next pass and race outward before it reaches you.',
      objective: 'Get 1100 k from Vela, taking under 10 Sv of radiation.',
      teaches: 'Pulsars · sweeping beams',
      bodies: [
        { id: 'vela', name: 'Vela', gm: 40000, radius: 10, color: '#e4dcff', kind: 'pulsar', radiation: { rate: 4, at: 300, dose: 10, beam: { width: 0.3, period: 140, phase: 1.2 } } },
        { id: 'haven', name: 'Haven', gm: 6000, radius: 35, color: C.blue, orbit: { parent: 'vela', a: 500, phase: 0 } },
      ],
      ship: ship({ start: { orbit: { body: 'haven', r: 58, angle: 0 } }, heading: 'prograde', dv: 7, accel: 1 }),
      goals: [{ type: 'escape', body: 'vela', r: 1110 }],
      par: 5, bounds: 4000, tMax: 600, predict: 300, view: { x: 250, y: 0, span: 1600 }, startCam: 'overview',
    },
    {
      id: 'test-depot',
      test: true,
      name: 'Top Up',
      intro: 'The high orbit you need is far beyond your tank. Depot Halley orbits on the way up: rendezvous with it, close by and moving with it, and it fills your tank to the brim, but no further. Arrive at the top of a transfer just as the depot gets there, then match its speed.',
      objective: 'Rendezvous with the depot (within 6 k, relative speed under 0.5 k/s) to refuel, then orbit Terra between 550 and 650 k up.',
      teaches: 'Refuelling depots',
      bodies: [
        { id: 'terra', name: 'Terra', gm: 20000, radius: 50, color: C.blue },
        { id: 'halley', name: 'Depot Halley', gm: 0, radius: 2, color: C.station, kind: 'station', orbit: { parent: 'terra', a: 200, phase: 1.22 }, depot: { dist: 6, relVel: 0.5 } },
      ],
      ship: ship({ start: { orbit: { body: 'terra', r: 120, angle: 0 } }, heading: 'prograde', dv: 4.8, accel: 1 }),
      goals: [{ type: 'rendezvous', body: 'halley', dist: 6, relVel: 0.5 }, { type: 'orbit', body: 'terra', rMin: 600, rMax: 700 }],
      par: 7.2, bounds: 3000, tMax: 1200, predict: 200, view: { x: 0, y: 0, span: 1500 }, startCam: 'overview',
    },
    {
      id: 'test-ground',
      test: true,
      name: 'Touch and Go',
      intro: 'There is fuel on the ground at Pebble, and you can land, fill up and leave again. Burn retrograde to fall out of orbit. Pebble has no air, so all the braking is yours: point against your fall and tap the engine on the way down. The LANDING line tells you when to start braking. Touch down slower than 1.5 k/s, let go of the engine, then hold it again to lift off.',
      objective: 'Land on Pebble slower than 1.5 k/s to refuel, then orbit it between 40 and 80 k up.',
      teaches: 'Ground fuel · land, refuel, lift off',
      bodies: [
        { id: 'pebble', name: 'Pebble', gm: 600, radius: 30, color: C.grey, spin: 0.01, base: { maxSpeed: 1.5 } },
      ],
      ship: ship({ start: { orbit: { body: 'pebble', r: 55, angle: 0 } }, heading: 'retrograde', dv: 9, accel: 1.8 }),
      goals: [{ type: 'hit', body: 'pebble', maxSpeed: 1.5 }, { type: 'orbit', body: 'pebble', rMin: 70, rMax: 110 }],
      par: 14.4, bounds: 1500, tMax: 900, predict: 90, view: { x: 0, y: 0, span: 260 },
    },
    {
      id: 'test-air',
      test: true,
      name: 'Thick Air',
      intro: 'Haven has thick air and fuel on the ground. Dip into the air and let it take almost all your speed: come in shallow, because a steep dive burns you up. Near the ground you fall slowly, so one short burn against your fall is enough. Then the bill: a full tank is heavy, and you have to climb back out through that same air. Lift off, start tilting over early, and ease off if the Heat bar fills.',
      objective: 'Land on Haven slower than 1.5 k/s to refuel, then orbit it between 28 and 80 k up.',
      teaches: 'Landing through air · climbing back out',
      bodies: [
        { id: 'haven', name: 'Haven', gm: 3000, radius: 50, color: '#d9a066', atmosphere: { height: 25, density: 0.15, scale: 4, heatLimit: 8, color: '#ffd9a0' }, base: { maxSpeed: 1.5 } },
      ],
      ship: ship({ start: { orbit: { body: 'haven', r: 95, angle: 0 } }, heading: 'retrograde', dv: 18.5, accel: 3.6, ve: 30 }),
      goals: [{ type: 'hit', body: 'haven', maxSpeed: 1.5 }, { type: 'orbit', body: 'haven', rMin: 78, rMax: 130 }],
      par: 21, bounds: 2000, tMax: 900, predict: 90, view: { x: 0, y: 0, span: 320 },
    },
    {
      id: 'test-keep',
      test: true,
      name: 'Empty Tank',
      intro: 'Your big transfer stage has just enough fuel to reach Depot Halley. Once it is nearly empty it is dead weight, and the habit is to drop it (E). But a depot can only fill the tanks you still have, and your lander stage has a small one. The orbit you need is far out: decide what to bring to the pump.',
      objective: 'Rendezvous with the depot (within 6 k, under 0.5 k/s), then orbit Terra between 800 and 950 k up.',
      teaches: 'Stages and depots · keep or drop',
      bodies: [
        { id: 'terra', name: 'Terra', gm: 20000, radius: 50, color: C.blue },
        { id: 'halley', name: 'Depot Halley', gm: 0, radius: 2, color: C.station, kind: 'station', orbit: { parent: 'terra', a: 200, phase: 1.22 }, depot: { dist: 6, relVel: 0.5 } },
      ],
      ship: ship({ start: { orbit: { body: 'terra', r: 120, angle: 0 } }, heading: 'prograde', stack: [
        { name: 'Transfer stage', dry: 0.8, dv: 3.6, accel: 1 },
        { name: 'Lander', dry: 0.3, dv: 2, accel: 1 },
      ] }),
      goals: [{ type: 'rendezvous', body: 'halley', dist: 6, relVel: 0.5 }, { type: 'orbit', body: 'terra', rMin: 850, rMax: 1000 }],
      par: 8, bounds: 3500, tMax: 1500, predict: 260, view: { x: 0, y: 0, span: 2200 }, startCam: 'overview',
    },
    {
      id: 'test-softland',
      test: true,
      name: 'Touchdown',
      intro: 'Dust has no air to slow you, so all the braking is yours, and this time the landing has to be gentle. The impact label on your path shows how fast you would hit. Brake out of orbit, fall, and fire against your fall on the way down, easing off with S and W as you get close. Touch down slower than 1.5 k/s.',
      objective: 'Land on Dust slower than 1.5 k/s.',
      teaches: 'Soft landings · throttle',
      bodies: [
        { id: 'dust', name: 'Dust', gm: 1500, radius: 30, color: C.grey, spin: 0.02 },
      ],
      ship: ship({ start: { orbit: { body: 'dust', r: 40, angle: 0 } }, heading: 'retrograde', dv: 10, accel: 3 }),
      goals: [{ type: 'hit', body: 'dust', maxSpeed: 1.5 }],
      par: 8, bounds: 1000, tMax: 450, predict: 60, view: { x: 0, y: 0, span: 160 },
    },
    {
      id: 'test-ion',
      test: true,
      name: 'Long Burn',
      intro: 'An ion engine: the push is feather light, but it sips propellant, so one burn lasts many orbits. Point prograde and hold the burn, and keep turning to follow prograde as you go round: a fixed nose pushes you forward on one side of Terra and backward on the other. Time warp works while it fires, up to 10×.',
      objective: 'Spiral out to an orbit of Terra between 75 and 95 k up.',
      teaches: 'Ion engines · spiral transfers',
      bodies: [
        { id: 'terra', name: 'Terra', gm: 20000, radius: 40, color: C.blue },
      ],
      ship: Object.assign(ship({ start: { orbit: { body: 'terra', r: 60, angle: 0 } }, heading: 'prograde', dv: 7, accel: 0.012, ve: 60 }), { ion: true }),
      goals: [{ type: 'orbit', body: 'terra', rMin: 115, rMax: 135 }],
      par: 5.6, bounds: 2000, tMax: 900, predict: 120, view: { x: 0, y: 0, span: 360 },
    },
    {
      id: 'test-storm',
      test: true,
      name: 'Storm Warning',
      intro: 'Corona\'s wind is charged particles, and Halde\'s magnetic field turns them away: inside its magnetosphere, the blue bubble, you take none. A storm hits at T+1:15. While it blows, the bubble\'s nose is squashed in past your orbit, and the sunward half of every lap would be out in the storm. Get down under the radiation belt before it hits, crossing the belt quickly, and still be there when the storm ends.',
      objective: 'Orbit Halde between 7 and 33 k up when the storm ends at T+2:45, taking under 15 Sv of radiation.',
      teaches: 'Magnetospheres · a scheduled storm',
      bodies: [
        { id: 'corona', name: 'Corona', gm: 0, radius: 60, color: C.sun, kind: 'star', x: -1500, y: 0, radiation: { rate: 0.3, at: 1500, dose: 15, particles: 1, storm: { start: 75, end: 165, rate: 1.5, squeeze: 0.5 } } },
        { id: 'halde', name: 'Halde', gm: 8000, radius: 35, color: C.blue, magnetosphere: { nose: 170, width: 230, tail: 1200 }, belt: { rMin: 75, rMax: 110 } },
      ],
      ship: ship({ start: { orbit: { body: 'halde', r: 150, angle: -0.51 } }, heading: 'prograde', dv: 7, accel: 1 }),
      goals: [{ type: 'orbit', body: 'halde', rMin: 42, rMax: 68, after: 165 }],
      par: 4.4, bounds: 2500, tMax: 400, predict: 200, view: { x: -150, y: 0, span: 700 },
    },
    {
      id: 'test-slot',
      test: true,
      name: 'The Slot',
      intro: 'Gauss has two radiation belts with a narrow slot of clean space between them, and Slot Station rides in it. Above the outer belt you are still safe inside Gauss\'s magnetosphere, but only up to its edge on the sunward side, where Ferro\'s wind gets in. Every second in a belt costs 1 Sv. Phase up here until the station is in the right place, then drop through the outer belt once, without dipping into the inner one, and match the station\'s speed.',
      objective: 'Rendezvous with Slot Station (within 8 k, relative speed under 0.35 k/s), taking under 20 Sv of radiation.',
      teaches: 'Belts and magnetospheres · a narrow slot',
      bodies: [
        { id: 'ferro', name: 'Ferro', gm: 0, radius: 60, color: C.sun2, kind: 'star', x: -1800, y: 0, radiation: { rate: 1.5, at: 1800, dose: 20, particles: 1 } },
        { id: 'gauss', name: 'Gauss', gm: 20000, radius: 35, color: C.purple, magnetosphere: { nose: 230, width: 300, tail: 1500 }, belt: [{ rMin: 55, rMax: 85 }, { rMin: 125, rMax: 175 }] },
        { id: 'slot', name: 'Slot Station', gm: 0, radius: 4, color: C.station, kind: 'station', orbit: { parent: 'gauss', a: 105, phase: 2.0 } },
      ],
      ship: ship({ start: { orbit: { body: 'gauss', r: 200, angle: 0 } }, heading: 'prograde', dv: 6, accel: 1 }),
      goals: [{ type: 'rendezvous', body: 'slot', dist: 8, relVel: 0.35 }],
      par: 4.4, bounds: 2500, tMax: 900, predict: 200, view: { x: -150, y: 0, span: 800 },
    },
    {
      id: 'test-front',
      test: true,
      name: 'Storm Front',
      intro: 'Pyre has just thrown out a storm, and its front is racing outward: the red ring. It reaches Cinder Outpost, a bare rock with no magnetic field, at T+1:47, and Vale further out a minute later. Vale\'s magnetosphere is the only shelter. Head for Vale now, fast enough to beat the front there (aim a little to one side of it), and brake into an orbit inside Vale\'s bubble. Caught in the open, the front takes ages to pass you.',
      objective: 'Orbit Vale between 15 and 60 k up once the storm has passed it (T+4:31), taking under 15 Sv.',
      teaches: 'A storm front moving out · outrun it',
      bodies: [
        { id: 'pyre', name: 'Pyre', gm: 0, radius: 60, color: C.sun, kind: 'star', x: -1500, y: 0, radiation: { rate: 0.05, at: 1500, dose: 15, particles: 1, storm: { start: 0, end: 100, rate: 3, squeeze: 0.7, speed: 14 } } },
        { id: 'cinder', name: 'Cinder Outpost', gm: 0, radius: 14, color: C.red, kind: 'rock', x: 0, y: 0 },
        { id: 'vale', name: 'Vale', gm: 3000, radius: 25, color: C.green, x: 900, y: 0, magnetosphere: { nose: 130, width: 170, tail: 900 } },
      ],
      ship: ship({ start: { free: { x: 0, y: -30 } }, heading: 0, dv: 14, accel: 1 }),
      goals: [{ type: 'orbit', body: 'vale', rMin: 40, rMax: 85, after: 271 }],
      par: 10, bounds: 3000, tMax: 700, predict: 260, view: { x: 200, y: 0, span: 1700 }, startCam: 'overview',
    },
    {
      id: 'test-shield',
      test: true,
      name: 'Heavy Water',
      intro: 'You start close to Kiln, a hot star, and need the cool orbit far out. You carry a water shield: the blue tank round your hull stops three quarters of the radiation, but it\'s heavy, and your tank can\'t lift it all the way. Keep it on through the hot climb, then drop it (E) before your last burn so the fuel you have left goes much further.',
      objective: 'Orbit Kiln between 600 and 720 k from its centre, taking under 10 Sv.',
      teaches: 'A droppable shield · when to let it go',
      bodies: [
        { id: 'kiln', name: 'Kiln', gm: 40000, radius: 45, color: C.sun, kind: 'star', radiation: { rate: 0.2, at: 300, dose: 10 } },
      ],
      ship: ship({ start: { orbit: { body: 'kiln', r: 220, angle: 0 } }, heading: 'prograde', dv: 4.6, accel: 1, cargo: [{ id: 'shield', name: 'Water shield', mass: 1, shield: 0.75, sprite: 'shield' }] }),
      goals: [{ type: 'orbit', body: 'kiln', rMin: 600, rMax: 720 }],
      par: 6, bounds: 3000, tMax: 700, predict: 300, view: { x: 0, y: 0, span: 1700 }, startCam: 'overview',
    },
  );

  // Worlds in menu order. theme picks the in-flight backdrop; unlock is how
  // many stars the previous world must have earned to open this one.
  const WORLDS = [
    { n: 0, name: 'Training', theme: 'deep' },
    { n: 1, name: 'Flight School', theme: 'deep' },
    { n: 2, name: 'Payloads', theme: 'nebula', unlock: 50 },
    { n: 3, name: 'No-Fly Zones', theme: 'ember', unlock: 50 },
    { n: 4, name: 'Pulsar', theme: 'pulsar', unlock: 50 },
    { n: 5, name: 'Waystations', theme: 'waystation', unlock: 50 },
  ];

  const Levels = { LEVELS, WORLDS, ship, VE, C, belt };
  if (typeof module !== 'undefined' && module.exports) module.exports = Levels;
  else root.Levels = Levels;
})(typeof window !== 'undefined' ? window : globalThis);
