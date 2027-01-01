// Mission simulation: the ship, its engines, and the level objectives.
// Pure logic (no rendering) so it can run headless in Node for testing.
(function (root) {
  'use strict';
  const Phys = root.Phys || (typeof require !== 'undefined' ? require('./physics.js') : null);
  const DM = root.DMath || (typeof require !== 'undefined' ? require('./dmath.js') : null);

  // How close debris may come to a guarded body: a protected object's own
  // radius (or protectRadius), or a zone's edge when the zone is closed to
  // everything (keepOut with zone: 'all'; plain keep-out zones bar only the ship).
  const guardRadius = (b) => (b.protect ? b.protectRadius || b.radius : b.keepOut);

  const BUMP = 3;                // how close a spent stage may come to your ship or cargo
  const FIXED_DT = 1 / 120;      // step size while engines fire
  const MAX_COAST_DT = 0.25;     // largest coast step
  const TETHER_DT = 1 / 60;      // largest step while on a tether

  // Ship spec (level.ship):
  //   start: { landed: { body, angle } }
  //        | { orbit: { body, r, angle, dir?, speed? } }   speed = fraction of circular
  //        | { free: { x, y, vx?, vy? } }
  //        | { conic: { body, pe, e, nu, angle?, dir? } }   any orbit, caught partway:
  //            periapsis distance pe, eccentricity e (≥ 1: escaping / arriving
  //            on a hyperbola), true anomaly nu (negative: before periapsis,
  //            still falling in), periapsis pointing at `angle`, dir 1 = counter-clockwise
  //   heading: initial heading in radians, or 'prograde' / 'retrograde' / 'up'
  //   stages: [{ dryMass, fuel, thrust, ve }]   (stage 0 fires first)
  //   rcs: { fuel, accel, maxRate }             (side thrusters)
  //   Gyro assist (Mission.gyro) damps spin automatically when there's no
  //   rotation input. It starts off; switching it on marks the run as
  //   assisted, which caps the rating at two stars.
  //   canRotate: false → side thrusters unavailable
  //   sail: { accel, at, sun }   solar sail (experimental): sunlight pushes along
  //       the heading, accel at distance `at` from body `sun`, × cos² of the angle
  //       between heading and the sun-to-ship line (only when facing away), × (at/r)²
  //   ion: true                  engine thrust is tiny: time warp allowed while it fires
  // Experimental body options (see physics.js for atmosphere, wormholes, pw):
  //   tether: { length }         an anchor: latch within `length` (E), the rope
  //                              keeps you within it, release (E) to fly off
  //   belt: { rMin, rMax, dose, rate? } radiation belt: `rate` Sv/s inside (default 1),
  //       at most `dose` Sv in total. A list of belts gives a planet several.
  //   magnetosphere: { nose, width, tail } a magnetic field that turns away
  //       particle radiation (see `particles` below; light still gets
  //       through), and keeps out other bodies' belts (a moon's field makes
  //       a pocket in its planet's belt). Its shape points away from each source: a blunt nose
  //       `nose` out on the sunward side, `width` across at the planet, and a
  //       tail of the same width stretching `tail` behind it.
  //   radiation: { rate, at, dose, beam? } a radiation source (hot star, pulsar):
  //       `rate` Sv/s at distance `at`, falling off with the square of the
  //       distance; any planet, moon or rock between it and you casts a shadow.
  //       A star is a disc (radius `size`, default its own radius), so a
  //       shadow has a full umbra (no dose) that narrows and ends behind a
  //       body smaller than the star, inside a penumbra where part of the
  //       disc shows and the dose is that fraction. A pulsar is a point
  //       (size 0): sharp shadows that widen. At most `dose` Sv in total. beam: { width,
  //       period, phase } makes it a pulsar: radiation only in two opposite
  //       beams `width` radians wide, sweeping round once every `period` s.
  //       particles: 0..1 is the share of `rate` that is particles (a star's
  //       wind), stopped inside a magnetosphere; the rest is light, stopped
  //       only by a solid body's shadow. storm: { start, end, rate, squeeze }
  //       is a scheduled particle storm: `rate` more (at distance `at`)
  //       between `start` and `end` s, and every magnetosphere's nose pushed
  //       in to `squeeze` × its size (its width by half as much). With
  //       `speed` the storm is a shell moving out from the star: it reaches
  //       each place (and each planet's magnetosphere) distance / speed
  //       later, and lasts end − start there. It builds up and dies away
  //       over `ramp` s at each end (default 6), squeeze and strength alike.
  // Cargo option: shield: 0..1 (e.g. a water tank): while it's aboard, that
  //       share of all radiation (sources and belts) is stopped. It's mass
  //       like any cargo, so dropping it (E) leaves more Δv in the tank.
  //   depot: { dist, relVel, fuel? } fills the current stage's tank once you
  //       rendezvous: never past the tank's size, and never more than the depot
  //       holds (`fuel`, a mass; left out, it never runs out). It hands out
  //       fuel by mass, so a heavy ship gets less Δv from the same fill. Go
  //       away and come back to fill up again.
  //   base: { maxSpeed, fuel? } ground you can land on: touch down slower than
  //       maxSpeed (relative to the surface) and you stand on it, upright,
  //       with the tank filled like at a depot (fuel: how much it holds; 0
  //       for none). Burn again to lift off. Faster than that is a crash.
  // Stage option: tank (a fuel mass): how much the tank holds, if the stage
  //       starts less than full. Default: the fuel it starts with.
  //   horizon: r                 black hole event horizon (crossing it is final)
  // Goal option for 'hit': maxSpeed (touch down slower than this, relative to the surface).
  // Goal option for 'orbit': after (s): it only counts once the clock passes this
  // (e.g. still in the band when a storm ends).
  // Seen from a point, the share of a source disc (radius Rs, at distance r in
  // direction (sx, sy)) left showing past a body of radius Rc at offset
  // (cx, cy). Angular radii and separation, then the overlap of two circles.
  function discVisible(r, Rs, cx, cy, sx, sy, Rc) {
    const dc2 = cx * cx + cy * cy;
    if (dc2 <= Rc * Rc) return 0;
    const dc = Math.sqrt(dc2);
    const a1 = DM.atan2(Math.min(Rs, r * 0.999), Math.sqrt(Math.max(1e-12, r * r - Rs * Rs)));
    const a2 = DM.atan2(Rc, Math.sqrt(dc2 - Rc * Rc));
    const d = DM.atan2(Math.abs(sx * cy - sy * cx), sx * cx + sy * cy);
    if (d >= a1 + a2) return 1;
    if (d <= a2 - a1) return 0;
    if (d <= a1 - a2) return 1 - (a2 * a2) / (a1 * a1);
    const acos = (v) => DM.atan2(Math.sqrt(Math.max(0, 1 - v * v)), v);
    const c1 = Math.max(-1, Math.min(1, (d * d + a1 * a1 - a2 * a2) / (2 * d * a1)));
    const c2 = Math.max(-1, Math.min(1, (d * d + a2 * a2 - a1 * a1) / (2 * d * a2)));
    const k = Math.max(0, (-d + a1 + a2) * (d + a1 - a2) * (d - a1 + a2) * (d + a1 + a2));
    const area = a1 * a1 * acos(c1) + a2 * a2 * acos(c2) - 0.5 * Math.sqrt(k);
    return Math.max(0, Math.min(1, 1 - area / (Math.PI * a1 * a1)));
  }

  // Packing (level.ship.pack): what the player may take along, chosen before
  // launch. { limit, items: [{ id, name, note?, mass, fuel?, stage?, cargo? }] }
  //   limit: how much the chosen items may weigh together
  //   fuel:  a bigger tank and the fuel in it, for the last stage (tank: how
  //          much the tank holds, if it's packed part empty)
  //   stage: an extra stage { dryMass, fuel, thrust, ve, tank? } under the ship
  //   cargo: a cargo item (a shield, a satellite)
  // A pick is a list of item ids. It's part of the replay log, so the server
  // flies the same ship.
  function packOk(ship, pick) {
    if (!Array.isArray(pick)) return false;
    if (!ship.pack) return pick.length === 0;
    if (new Set(pick).size !== pick.length) return false;
    let mass = 0;
    for (const id of pick) {
      const it = ship.pack.items.find(x => x.id === id);
      if (!it) return false;
      mass += it.mass;
    }
    return mass <= ship.pack.limit + 1e-9;
  }
  function packShip(ship, pick) {
    if (!ship.pack || !pick || !pick.length) return ship;
    if (!packOk(ship, pick)) throw new Error('Not a valid pack');
    const stages = ship.stages.map(s => Object.assign({}, s)), cargo = (ship.cargo || []).slice(), under = [];
    for (const it of ship.pack.items) {
      if (!pick.includes(it.id)) continue;
      if (it.fuel) { const top = stages[stages.length - 1]; top.tank = (top.tank || top.fuel) + (it.tank || it.fuel); top.fuel += it.fuel; top.dryMass += it.mass - it.fuel; }
      if (it.stage) under.push(it.stage);
      if (it.cargo) cargo.push(Object.assign({ mass: it.mass }, it.cargo));
    }
    return Object.assign({}, ship, { stages: under.concat(stages), cargo });
  }

  class Mission {
    constructor(level, pick) {
      this.level = level;
      this.sys = new Phys.System(level.bodies);
      this.pick = (pick || []).slice();
      const spec = this.spec = packShip(level.ship, this.pick);
      this.stages = spec.stages.map(s => Object.assign({}, s, { fuel0: s.fuel, tank: Math.max(s.tank || 0, s.fuel) }));
      this.stage = 0;
      this.rcsFuel = spec.rcs ? spec.rcs.fuel : 0;
      this.rcsFuel0 = this.rcsFuel;
      this.t = spec.start.t || 0; // a mission may begin mid-flight (used by tools)
      this.status = 'flying';   // flying | won | crashed | lost | timeout
      this.message = '';
      this.goalIndex = 0;
      this.holdTime = 0;
      this.events = [];
      this.thrusting = false;
      this.rotInput = 0;
      this.rotHeld = 0;    // seconds the current rotation input has been held
      this.rotLatch = 0;   // input that just stopped a spin; ignored until released
      this.gyro = false;
      this.assisted = false;
      this.debris = [];          // spent stages left behind after deploying
      this.cargo = (spec.cargo || []).map(c => Object.assign({}, c)); // aboard, not yet dropped
      this.crafts = [];          // dropped cargo, coasting on its own
      this.collected = new Set(); // fuel pickups already taken
      this.done = new Set();      // later goals a craft completed early (e.g. the second probe landed first)
      this.dvGained = 0;          // Δv added by pickups
      this.dvSpent = 0;           // Δv actually burned (thrust / mass, integrated)
      this.ship = { x: 0, y: 0, vx: 0, vy: 0, angle: 0, omega: 0 };
      this.landed = null;
      // Experimental mechanics.
      this.tether = null;          // { body, L, taut } while latched to an anchor
      this.heat = 0;               // current heating (ρ·v³) in an atmosphere
      this.dose = 0;               // radiation taken (Sv): belts and sources
      this.inBelt = -1;
      this.radRate = 0;            // current dose rate from radiation sources (Sv/s)
      this.radShade = -1;          // body shading you from a source, if any
      this.radField = -1;          // magnetosphere turning a source's particles away from you, if any
      this.refuelled = new Set();  // depots used and not yet left behind
      this.landHold = false;       // just landed with the engine on: it stays off until you let go
      this.depotGiven = new Map(); // fuel each depot has handed out
      this.jumps = 0;              // wormhole trips
      // One entry per belt (a planet can have several): { index, name, belt }.
      this.belts = [];
      for (const b of this.sys.bodies) if (b.belt) for (const bt of [].concat(b.belt)) this.belts.push({ index: b.index, name: b.name, belt: bt });
      this.fields = this.sys.bodies.filter(b => b.magnetosphere);
      this.depots = this.sys.bodies.filter(b => b.depot);
      // Radiation sources, and the bodies that can shade you from them.
      this.sources = this.sys.bodies.filter(b => b.radiation);
      this.shields = this.sources.length ? this.sys.bodies.filter(b => !b.radiation && b.radius > 0 && !['station', 'fuel', 'wormhole', 'anchor'].includes(b.kind)) : [];
      this.doseLimit = Math.min(Infinity, ...this.belts.map(b => b.belt.dose != null ? b.belt.dose : Infinity), ...this.sources.map(b => b.radiation.dose));
      // A beam must never sweep past between two steps: at least four steps
      // while one crosses you.
      this.radMaxDt = Math.min(Infinity, ...this.sources.filter(b => b.radiation.beam).map(b => b.radiation.beam.period * b.radiation.beam.width / (2 * Math.PI) / 4));
      // sin(half the beam width) per source, kept here so the level data is never written to.
      this._beamSin = new Map(this.sources.filter(b => b.radiation.beam).map(b => [b.index, DM.sin(b.radiation.beam.width / 2)]));
      // Each source's disc radius for shadows (0: a point).
      this._srcSize = new Map(this.sources.map(b => [b.index, b.radiation.size != null ? b.radiation.size : b.kind === 'pulsar' ? 0 : b.radius]));
      const sail = spec.sail;
      // Extra force on the ship (drag, sail); null keeps the plain integrator.
      this._shipFx = sail || this.sys.drag ? (x, y, vx, vy, t, out) => this.shipExtra(x, y, vx, vy, t, out, this.ship.angle) : null;
      this._initShip(spec);
      this.dv0 = this.dvRemaining();
      // What the fuel gauges call full: every tank filled to its size.
      const fuel = this.stages.map(s => s.fuel);
      for (const s of this.stages) s.fuel = s.tank;
      this.dvFull = this.dvRemaining();
      this.stageDv0 = this.stages.map((_, k) => this.stageDv(k));
      this.stages.forEach((s, k) => { s.fuel = fuel[k]; });
    }

    _initShip(spec) {
      const sys = this.sys, s = this.ship;
      sys.update(this.t);
      if (spec.start.landed) {
        const b = sys.byId[spec.start.landed.body];
        this.landed = { body: b.index, theta0: spec.start.landed.angle };
        this._syncLanded();
        return;
      }
      if (spec.start.free) {
        const f = spec.start.free;
        s.x = f.x; s.y = f.y; s.vx = f.vx || 0; s.vy = f.vy || 0;
        s.angle = typeof spec.heading === 'number' ? spec.heading : 0;
        return;
      }
      if (spec.start.conic) {
        const c = spec.start.conic, b = sys.byId[c.body], i = b.index;
        const dir = c.dir || 1, p = c.pe * (1 + c.e), k = Math.sqrt(b.gm / p);
        const r = p / (1 + c.e * DM.cos(c.nu)), th = (c.angle || 0) + dir * c.nu;
        const ux = DM.cos(th), uy = DM.sin(th);
        const vr = k * c.e * DM.sin(c.nu), vt = k * (1 + c.e * DM.cos(c.nu));
        s.x = sys.px[i] + r * ux; s.y = sys.py[i] + r * uy;
        s.vx = sys.vx[i] + vr * ux - dir * vt * uy;
        s.vy = sys.vy[i] + vr * uy + dir * vt * ux;
        const pro = DM.atan2(s.vy - sys.vy[i], s.vx - sys.vx[i]), h = spec.heading;
        s.angle = h === 'retrograde' ? pro + Math.PI : typeof h === 'number' ? h : pro;
        return;
      }
      const o = spec.start.orbit;
      const b = sys.byId[o.body], i = b.index;
      const dir = o.dir || 1, v = (o.speed || 1) * Math.sqrt(b.gm / o.r);
      s.x = sys.px[i] + o.r * DM.cos(o.angle);
      s.y = sys.py[i] + o.r * DM.sin(o.angle);
      s.vx = sys.vx[i] - dir * v * DM.sin(o.angle);
      s.vy = sys.vy[i] + dir * v * DM.cos(o.angle);
      const h = spec.heading;
      const pro = DM.atan2(s.vy - sys.vy[i], s.vx - sys.vx[i]);
      if (h === 'prograde' || h == null) s.angle = pro;
      else if (h === 'retrograde') s.angle = pro + Math.PI;
      else if (h === 'up') s.angle = o.angle;
      else s.angle = h;
    }

    // Keep a landed ship glued to its (possibly spinning, moving) body.
    _syncLanded() {
      const sys = this.sys, s = this.ship, L = this.landed;
      const b = sys.bodies[L.body];
      sys.update(this.t);
      const th = L.theta0 + b.spin * this.t;
      const R = b.radius * 1.0005;
      s.x = sys.px[L.body] + R * DM.cos(th);
      s.y = sys.py[L.body] + R * DM.sin(th);
      s.vx = sys.vx[L.body] - b.spin * R * DM.sin(th);
      s.vy = sys.vy[L.body] + b.spin * R * DM.cos(th);
      s.angle = th;
      s.omega = b.spin;
    }

    get stageSpec() { return this.stages[this.stage]; }

    cargoMass() { return this.cargo.reduce((a, c) => a + c.mass, 0); }

    mass() {
      let m = this.cargoMass();
      for (let i = this.stage; i < this.stages.length; i++) m += this.stages[i].dryMass + this.stages[i].fuel;
      return m;
    }

    // Tsiolkovsky Δv left across all remaining stages.
    dvRemaining() {
      let dv = 0;
      for (let k = this.stage; k < this.stages.length; k++) {
        let m = this.cargoMass();
        for (let i = k; i < this.stages.length; i++) m += this.stages[i].dryMass + this.stages[i].fuel;
        const st = this.stages[k];
        dv += st.ve * DM.log(m / (m - st.fuel));
      }
      return dv;
    }

    // Δv left in stage k alone, with every later stage still attached.
    stageDv(k) {
      if (k < this.stage) return 0;
      let m = this.cargoMass();
      for (let i = k; i < this.stages.length; i++) m += this.stages[i].dryMass + this.stages[i].fuel;
      const st = this.stages[k];
      return st.ve * DM.log(m / (m - st.fuel));
    }

    // Δv actually burned. Dropping cargo or a stage makes the rest of the
    // ship lighter (more Δv left in the tank), but that isn't Δv you spent.
    dvUsed() { return this.dvSpent; }

    // Can the current stage be dropped to fly the next one (e.g. a payload)?
    canDeploy() { return this.stage < this.stages.length - 1 && !this.landed && this.status === 'flying'; }

    // Cargo rides on the top stage, so it can only go once every stage below
    // it has been dropped: a rocket comes apart from the bottom up.
    canDrop() { return this.cargo.length > 0 && this.stage === this.stages.length - 1 && !this.landed && this.status === 'flying'; }

    // Drop the next piece of cargo. It has no engine: it keeps the ship's exact
    // position and velocity and coasts on its own, so the ship's predicted
    // path at the moment of release is exactly where the cargo will go.
    release() {
      if (!this.canDrop()) return null;
      const c = this.cargo.shift(), s = this.ship;
      const craft = { id: c.id, name: c.name, sprite: c.sprite || 'pod', x: s.x, y: s.y, vx: s.vx, vy: s.vy, angle: s.angle, alive: true };
      // Cargo with its own radiation limit (shielded while aboard).
      if (c.dose != null) { craft.doseLimit = c.dose; craft.dose = 0; }
      this.crafts.push(craft);
      this.events.push({ t: this.t, type: 'release', craft: c.id });
      return craft;
    }

    // A dropped craft, or a spent stage (goals can ask where a booster lands).
    craftById(id) { return this.crafts.find(c => c.id === id) || this.debris.find(d => d.id === id) || null; }

    // A dropped craft touched a body: that either completes its landing goal
    // or fails the mission if it still had work to do.
    _craftHit(c, idx) {
      const sys = this.sys, b = sys.bodies[idx], goals = this.level.goals;
      // Its impact goal, even if an earlier goal is still open (probes can
      // land in either order).
      for (let j = this.goalIndex; j < goals.length; j++) {
        const g = goals[j];
        if (g.craft !== c.id || g.type !== 'hit' || sys.byId[g.body].index !== idx || this.done.has(j)) continue;
        if (!this.siteOk(g, c.x, c.y, this.t)) {
          this.status = 'crashed'; this.message = c.name + ' missed the landing zone on ' + b.name + '.';
          return;
        }
        if (j === this.goalIndex) this._completeGoal(); else this.done.add(j);
        return;
      }
      if (this.level.goals.slice(this.goalIndex).some(q => q.craft === c.id)) {
        this.status = 'crashed'; this.message = c.name + ' crashed into ' + b.name + '.';
      }
    }

    // Separate: the spent stage drifts away as debris, control passes to the
    // next stage. A small spring push nudges the old stage backwards.
    deploy() {
      if (!this.canDeploy()) return false;
      const s = this.ship, push = 0.4, st = this.stageSpec;
      this.debris.push({
        id: st.id || 'stage' + (this.stage + 1), name: st.name || 'Booster',
        x: s.x, y: s.y, vx: s.vx - push * DM.cos(s.angle), vy: s.vy - push * DM.sin(s.angle),
        angle: s.angle, omega: s.omega + 0.6, alive: true, sprite: this.stageSpec.sprite || 'booster',
      });
      this.stage++;
      this.events.push({ t: this.t, type: 'deploy', stage: this.stage });
      const d = this.debris[this.debris.length - 1];
      d.fate = this.debrisFate(d);
      if (d.fate.kind === 'cross') {
        // It would miss this time around but its orbit crosses the protected
        // object's, so the two meet sooner or later. Fail now and say why.
        this.status = 'crashed';
        this.message = d.fate.zone
          ? 'Your spent stage is stuck in an orbit that crosses ' + d.fate.name + '\'s keep-out zone. Sooner or later it drifts in.'
          : 'Your spent stage is stuck in an orbit that crosses ' + d.fate.name + '\'s. Sooner or later they collide.';
      }
      return true;
    }

    // Where will a spent stage end up? It has no engine, so this is known the
    // moment it's dropped. Fly a copy forward until it hits the ground (fine:
    // let it burn up), comes near a protected object ('hit'), or has gone round
    // once. A stage still in a bound orbit that crosses a protected object's
    // orbit will meet it eventually ('cross'). Returns the sampled path too.
    debrisFate(d0) {
      const sys = this.sys, prot = sys.bodies.filter(b => b.protect || b.zone === 'all');
      const s = { x: d0.x, y: d0.y, vx: d0.vx, vy: d0.vy };
      sys.update(this.t);
      const H = sys.dominant(s.x, s.y, this.t), hb = sys.bodies[H];
      const orb = this.orbitAbout({ x: sys.px[H], y: sys.py[H], vx: sys.vx[H], vy: sys.vy[H] }, hb.id, s);
      const period = orb.bound ? 2 * Math.PI * Math.sqrt(DM.pow((orb.pe + orb.ap) / 2, 3) / hb.gm) : 0;
      // Strong gravity (pw) holds on tighter than the Newtonian orbit says: a
      // stage that looks unbound may still be bound, so fly it out for long
      // enough to see it come back (the crossing test below is Newtonian, so
      // it's left to the flight itself).
      let deep = false;
      if (hb.pw) {
        const rx = s.x - sys.px[H], ry = s.y - sys.py[H], r = DM.hypot(rx, ry);
        const v2 = (s.vx - sys.vx[H]) ** 2 + (s.vy - sys.vy[H]) ** 2;
        deep = r > hb.pw && v2 / 2 - hb.gm / (r - hb.pw) < 0;
      }
      const horizon = deep ? 3000 : orb.bound ? Math.min(1.05 * period, 3000) : 600;
      const ts = [this.t], xs = [s.x], ys = [s.y];
      let t = this.t;
      const fate = (kind, extra) => Object.assign({ kind, t, ts, xs, ys, orbit: orb, host: H }, extra);
      for (let step = 0; step < 20000 && t < this.t + horizon; step++) {
        const dt = Phys.coastDt(sys, s, t, 0.002, 2);
        Phys.rk4(sys, s, t, dt, 0, 0, sys.drag);
        t += dt;
        if (sys.worm.length) Phys.wormhole(sys, s, t);
        ts.push(t); xs.push(s.x); ys.push(s.y);
        if (Phys.collision(sys, s.x, s.y, t) >= 0) return fate('ground');
        for (const b of prot) {
          const r = guardRadius(b);
          if ((s.x - sys.px[b.index]) ** 2 + (s.y - sys.py[b.index]) ** 2 < r * r) return fate('hit', { body: b.index, name: b.name, zone: !b.protect });
        }
        if (s.x * s.x + s.y * s.y > this.level.bounds * this.level.bounds) return fate('gone');
      }
      if (orb.bound && !hb.pw) {
        for (const b of prot) {
          if (!b.orbit || b.parent !== H) continue;
          const r = guardRadius(b), o = b.orbit;
          if (orb.pe <= o.a * (1 + o.e) + r && orb.ap >= o.a * (1 - o.e) - r) {
            return fate('cross', { body: b.index, name: b.name, zone: !b.protect, band: [o.a * (1 - o.e) - r, o.a * (1 + o.e) + r] });
          }
        }
      }
      return fate('safe');
    }

    // The protected body or closed zone an object is inside at time t, if
    // any. zonesOnly: just zones closed to everything (for cargo).
    _guardHit(o, t, zonesOnly) {
      const sys = this.sys;
      sys.update(t);
      for (const b of sys.bodies) {
        if (zonesOnly ? b.zone !== 'all' : !(b.protect || b.zone === 'all')) continue;
        const r = zonesOnly ? b.keepOut : guardRadius(b);
        if ((o.x - sys.px[b.index]) ** 2 + (o.y - sys.py[b.index]) ** 2 < r * r) return b;
      }
      return null;
    }

    thrustAccel() { const st = this.stageSpec; return st ? st.thrust / this.mass() : 0; }

    // Drag plus sunlight on the sail at heading `angle`.
    shipExtra(x, y, vx, vy, t, out, angle) {
      if (this.sys.drag) this.sys.drag(x, y, vx, vy, t, out); else { out[0] = 0; out[1] = 0; }
      const sp = this.level.ship.sail;
      if (!sp) return;
      const sys = this.sys, i = sys.byId[sp.sun].index;
      sys.update(t);
      const dx = x - sys.px[i], dy = y - sys.py[i], r2 = dx * dx + dy * dy, r = Math.sqrt(r2);
      const cx = DM.cos(angle), cy = DM.sin(angle), c = (cx * dx + cy * dy) / r;
      if (c <= 0) return; // sail edge-on or facing the sun: no push
      const a = sp.accel * sp.at * sp.at / r2 * c * c;
      out[0] += a * cx; out[1] += a * cy;
    }

    // Sail push right now (for the HUD), as a fraction of its best at this distance.
    sailPush() {
      const sp = this.level.ship.sail, s = this.ship;
      if (!sp) return 0;
      const sys = this.sys, i = sys.byId[sp.sun].index;
      sys.update(this.t);
      const dx = s.x - sys.px[i], dy = s.y - sys.py[i], r = Math.sqrt(dx * dx + dy * dy);
      const c = (DM.cos(s.angle) * dx + DM.sin(s.angle) * dy) / r;
      return c > 0 ? c * c : 0;
    }

    // The coast force for path prediction, with the heading turning at the
    // current spin rate (a sail held at a steady spin keeps its angle to the sun).
    coastFx() {
      if (!this.level.ship.sail) return this.sys.drag;
      const a0 = this.ship.angle, w = this.ship.omega, t0 = this.t;
      return (x, y, vx, vy, t, out) => this.shipExtra(x, y, vx, vy, t, out, a0 + w * (t - t0));
    }

    // ------------------------------------------------------------ tether
    // Anchor within reach (and not latched yet), or -1.
    tetherInRange() {
      if (this.tether || this.landed || this.status !== 'flying') return -1;
      const sys = this.sys, s = this.ship;
      sys.update(this.t);
      for (const b of sys.bodies) {
        if (!b.tether) continue;
        if ((s.x - sys.px[b.index]) ** 2 + (s.y - sys.py[b.index]) ** 2 < b.tether.length * b.tether.length) return b.index;
      }
      return -1;
    }

    canTether() { return !!this.tether || this.tetherInRange() >= 0; }

    // Latch onto the anchor in reach, or let go.
    toggleTether() {
      if (this.status !== 'flying') return false;
      if (this.tether) {
        this.events.push({ t: this.t, type: 'unlatch', body: this.tether.body });
        this.tether = null;
        return true;
      }
      const i = this.tetherInRange();
      if (i < 0) return false;
      this.tether = { body: i, L: this.sys.bodies[i].tether.length, taut: false };
      this.events.push({ t: this.t, type: 'latch', body: i });
      return true;
    }

    // The rope only pulls: past its length, the ship is put back on the
    // circle. The moment it snaps taut the outward speed is lost (inelastic);
    // while it stays taut it swings, keeping its speed (a rope does no work).
    _tetherStep(t) {
      const T = this.tether, sys = this.sys, s = this.ship;
      sys.update(t);
      const ax = sys.px[T.body], ay = sys.py[T.body], avx = sys.vx[T.body], avy = sys.vy[T.body];
      const dx = s.x - ax, dy = s.y - ay, d = Math.sqrt(dx * dx + dy * dy);
      if (d <= T.L) { T.taut = false; return; }
      const nx = dx / d, ny = dy / d;
      s.x = ax + nx * T.L; s.y = ay + ny * T.L;
      let ux = s.vx - avx, uy = s.vy - avy;
      const vr = ux * nx + uy * ny;
      if (vr > 0) {
        const u = Math.sqrt(ux * ux + uy * uy), tx = ux - vr * nx, ty = uy - vr * ny, tl = Math.sqrt(tx * tx + ty * ty);
        if (T.taut && tl > 1e-9) { ux = tx / tl * u; uy = ty / tl * u; } else { ux = tx; uy = ty; }
        s.vx = avx + ux; s.vy = avy + uy;
      }
      T.taut = true;
    }

    // Speed of an object relative to the (spinning) surface of body i.
    surfaceSpeed(i, o, t) {
      const sys = this.sys, b = sys.bodies[i];
      sys.update(t);
      const dx = o.x - sys.px[i], dy = o.y - sys.py[i];
      return DM.hypot(o.vx - sys.vx[i] + b.spin * dy, o.vy - sys.vy[i] - b.spin * dx);
    }

    // Advance the mission by `dt` seconds of game time.
    // controls: { thrust: bool, throttle: 0..1, rotate: -1|0|1 }
    advance(dt, controls) {
      if (this.status !== 'flying') return;
      const spec = this.level.ship;
      if (this.gyro && !this.landed) this.assisted = true;
      let remaining = dt;
      while (remaining > 1e-9 && this.status === 'flying') {
        const st = this.stageSpec;
        if (!controls.thrust) this.landHold = false;
        const firing = controls.thrust && !this.landHold && st && st.fuel > 0 && controls.throttle > 0;
        const canRot = spec.canRotate !== false && spec.rcs && this.rcsFuel > 0 && !this.landed;
        // Counter-firing stops the spin dead at zero; keep holding and nothing
        // more happens until the key is released and pressed again.
        if (controls.rotate !== this.rotLatch) this.rotLatch = 0;
        const rotIn = this.rotLatch ? 0 : controls.rotate;
        if (rotIn === 0) this.rotHeld = 0;
        const rotating = canRot && rotIn !== 0;
        const gyroWork = canRot && this.gyro && !rotating && Math.abs(this.ship.omega) > 1e-4;
        let h;
        if (firing || rotating || gyroWork || this.landed) h = Math.min(remaining, FIXED_DT);
        else h = Math.min(remaining, Phys.coastDt(this.sys, this.ship, this.t, 0.002, this.tether ? TETHER_DT : MAX_COAST_DT), this.radMaxDt);
        this.thrusting = firing;
        this.rotInput = rotating ? rotIn : 0;
        this._step(h, firing ? controls.throttle : 0, rotating ? rotIn : 0, gyroWork);
        remaining -= h;
        if (!this._finite()) return;
      }
    }

    // Guard against a numerical blow-up (e.g. a step taken right at a body's
    // centre): end the mission cleanly instead of carrying NaN around.
    _finite() {
      const s = this.ship;
      for (const o of this.crafts.concat(this.debris)) {
        if (o.alive && !(isFinite(o.x) && isFinite(o.y) && isFinite(o.vx) && isFinite(o.vy))) o.alive = false;
      }
      if (isFinite(s.x) && isFinite(s.y) && isFinite(s.vx) && isFinite(s.vy) && isFinite(s.angle) && isFinite(s.omega)) return true;
      this.status = 'lost';
      this.message = 'The simulation lost track of your ship. Please retry.';
      return false;
    }

    _step(h, throttle, rot, gyroWork) {
      const s = this.ship, sys = this.sys, spec = this.level.ship;

      // Side thrusters: torque → angular velocity → heading.
      if (spec.rcs && !this.landed) {
        const r = spec.rcs;
        if (rot !== 0) {
          // Thrusters ramp up while held: taps give fine nudges, holds turn fast.
          this.rotHeld += h;
          const a = r.accel * Math.min(1, 0.3 + this.rotHeld / 0.8);
          const w = s.omega + rot * a * h;
          if (s.omega !== 0 && Math.sign(w) !== Math.sign(s.omega)) {
            s.omega = 0;
            this.rotLatch = rot;
          } else s.omega = w;
          this.rcsFuel = Math.max(0, this.rcsFuel - h);
        } else if (gyroWork) {
          const dw = Math.min(Math.abs(s.omega), r.accel * 1.5 * h);
          s.omega -= Math.sign(s.omega) * dw;
          this.rcsFuel = Math.max(0, this.rcsFuel - 0.25 * h);
        }
        if (this.gyro && r.maxRate) s.omega = Math.max(-r.maxRate, Math.min(r.maxRate, s.omega));
        // Rounding can leave a spin of ~1e-17 after stopping; a tap the other
        // way would then count as "stopping" it and latch, doing nothing.
        if (Math.abs(s.omega) < 1e-9) s.omega = 0;
        s.angle += s.omega * h;
      }

      // Main engine.
      let tax = 0, tay = 0;
      if (throttle > 0) {
        const st = this.stageSpec;
        const a = st.thrust * throttle / this.mass();
        tax = a * DM.cos(s.angle); tay = a * DM.sin(s.angle);
        this.dvSpent += a * h;
        st.fuel = Math.max(0, st.fuel - st.thrust * throttle / st.ve * h);
      }

      if (this.landed) {
        // Lift off once thrust beats local gravity.
        const b = sys.bodies[this.landed.body];
        const g = b.gm / (b.radius * b.radius);
        if (throttle > 0 && DM.hypot(tax, tay) > g) {
          this._syncLanded();
          this.landed = null;
          this.ignoreBody = b.index;
          this.launchBody = b.index;
          this.liftoffT = this.t;
          this.events.push({ t: this.t, type: 'liftoff' });
        } else {
          this.t += h;
          this._syncLanded();
          if (this.t > this.level.tMax) { this.status = 'timeout'; this.message = 'Mission clock ran out.'; }
          return;
        }
      }

      Phys.rk4(sys, s, this.t, h, tax, tay, this._shipFx);
      if (this.tether) this._tetherStep(this.t + h);
      if (sys.worm.length && Phys.wormhole(sys, s, this.t + h) >= 0) {
        this.jumps++;
        this.events.push({ t: this.t + h, type: 'jump' });
        if (this.tether) { this.tether = null; this.events.push({ t: this.t + h, type: 'unlatch' }); }
      }
      for (const d of this.debris) {
        if (!d.alive) continue;
        Phys.rk4(sys, d, this.t, h, 0, 0, sys.drag);
        if (sys.worm.length) Phys.wormhole(sys, d, this.t + h);
        d.angle += d.omega * h;
        const hit = Phys.collision(sys, d.x, d.y, this.t + h);
        if (hit >= 0) { d.alive = false; d.crashT = this.t + h; this.t += h; this._craftHit(d, hit); this.t -= h; }
        // Protected objects (e.g. a crewed station) must never be hit by
        // debris, and zones closed to everything must never be entered.
        if (!d.alive) continue;
        // Nor may a spent stage run into your own ship or the cargo you
        // dropped. Each pair is armed once the two have first drawn apart, so
        // the moment of separation doesn't count.
        for (const o of [s].concat(this.crafts)) {
          if (o !== s && !o.alive) continue;
          const key = o === s ? '@ship' : o.id, dd = (d.x - o.x) ** 2 + (d.y - o.y) ** 2;
          d.armed = d.armed || {};
          if (!d.armed[key]) { if (dd > (2 * BUMP) ** 2) d.armed[key] = true; continue; }
          if (dd < BUMP * BUMP) {
            d.alive = false; d.crashT = this.t + h;
            this.status = 'crashed';
            this.message = 'Your spent stage ran into ' + (o === s ? 'your ship' : o.name) + '.';
            break;
          }
        }
        if (!d.alive) continue;
        const b = this._guardHit(d, this.t + h);
        if (b) {
          d.alive = false; d.crashT = this.t + h;
          this.status = 'crashed';
          this.message = b.protect ? 'Your spent stage hit ' + b.name + '.' : 'Your spent stage drifted into ' + b.name + '\'s keep-out zone.';
        }
      }
      for (const c of this.crafts) {
        if (!c.alive) continue;
        Phys.rk4(sys, c, this.t, h, 0, 0, sys.drag);
        if (sys.worm.length) Phys.wormhole(sys, c, this.t + h);
        const hit = Phys.collision(sys, c.x, c.y, this.t + h);
        if (hit >= 0) { c.alive = false; c.hitT = this.t + h; c.hit = hit; this.t += h; this._craftHit(c, hit); this.t -= h; }
        // Cargo may not enter a zone closed to everything, unless that zone
        // is where it's being delivered (before or after it arrives).
        const z = c.alive && this._guardHit(c, this.t + h, true);
        if (z && !this.level.goals.some(g => g.craft === c.id && g.body === z.id)) {
          c.alive = false;
          this.status = 'crashed'; this.message = c.name + ' drifted into ' + z.name + '\'s keep-out zone.';
        }
      }
      this.t += h;
      this._checks(h);
    }

    _checks(h) {
      if (this.status !== 'flying') return;
      const sys = this.sys, s = this.ship, L = this.level;
      sys.update(this.t);
      // Fuel pickups: fly through to top up the current stage by a fixed Δv.
      for (const b of sys.bodies) {
        if (!b.pickup || this.collected.has(b.index)) continue;
        const r = b.radius + 6;
        if ((s.x - sys.px[b.index]) ** 2 + (s.y - sys.py[b.index]) ** 2 < r * r) {
          this.collected.add(b.index);
          const st = this.stageSpec;
          if (st) {
            st.fuel += this.mass() * (DM.exp(b.dv / st.ve) - 1);
            this.dvGained += b.dv;
          }
          this.events.push({ t: this.t, type: 'pickup', dv: b.dv, body: b.index });
        }
      }
      if (this._experimental(h)) return;
      // Keep-out zones (e.g. around a crewed station): the ship may not enter.
      for (const b of sys.bodies) {
        if (!b.keepOut) continue;
        if ((s.x - sys.px[b.index]) ** 2 + (s.y - sys.py[b.index]) ** 2 < b.keepOut * b.keepOut) {
          this.status = 'crashed'; this.message = 'You flew into ' + b.name + '\'s keep-out zone.';
          return;
        }
      }
      const hit = Phys.collision(sys, s.x, s.y, this.t);
      if (hit >= 0) {
        const pad = hit === this.ignoreBody ? sys.bodies[hit] : null;
        // (Falling back onto a base is a landing, or a crash, like any other.)
        if (pad && DM.hypot(s.x - sys.px[hit], s.y - sys.py[hit]) > pad.radius * 0.99 && !(pad.base && this._sinking(pad))) {
          // Still clearing the launch pad.
        } else {
          const g = this.currentGoal(), hb = sys.bodies[hit];
          this.impactSpeed = this.surfaceSpeed(hit, s, this.t);
          if (hb.horizon) {
            this.status = 'crashed';
            this.message = 'You crossed ' + hb.name + '\'s event horizon. Nothing comes back out.';
            return;
          }
          if (g && g.type === 'hit' && !g.craft && sys.byId[g.body].index === hit) {
            if (!this.siteOk(g, s.x, s.y, this.t)) {
              this.status = 'crashed';
              this.message = 'Missed the landing zone on ' + hb.name + '.';
              return;
            }
            if (g.maxSpeed && this.impactSpeed > g.maxSpeed) {
              this.status = 'crashed';
              this.message = 'You hit too hard: ' + this.impactSpeed.toFixed(1) + ' (gentle is under ' + g.maxSpeed + ').';
              return;
            }
            if (!hb.base) { this._completeGoal(); return; }
          }
          if (hb.base) {
            if (this.impactSpeed <= hb.base.maxSpeed) { this._land(hb); return; }
            this.status = 'crashed';
            this.message = 'You hit too hard: ' + this.impactSpeed.toFixed(1) + ' (gentle is under ' + hb.base.maxSpeed + ').';
            return;
          }
          this.status = 'crashed';
          this.message = 'Crashed into ' + hb.name + '.';
          return;
        }
      } else if (this.ignoreBody != null) {
        const b = sys.bodies[this.ignoreBody];
        const d = DM.hypot(s.x - sys.px[b.index], s.y - sys.py[b.index]);
        if (d > b.radius * 1.05) this.ignoreBody = null;
      }

      const g = this.currentGoal();
      // A goal may belong to a dropped craft instead of the ship ("the pod must…").
      const o = g && g.craft ? this.craftById(g.craft) : s;
      if (g && g.type === 'spread') this._spread(g, h);
      else if (g && o && o.alive !== false) {
        const ref = this.goalPoint(g);
        const dx = o.x - ref.x, dy = o.y - ref.y;
        const d = Math.sqrt(dx * dx + dy * dy);
        if (g.type === 'reach' && d < g.r) this._completeGoal();
        else if (g.type === 'escape' && d > g.r) this._completeGoal();
        else if (g.type === 'hold') {
          // Park at a point (e.g. a Lagrange point): inside the zone AND
          // moving with it, so drifting through slowly doesn't count.
          const rv = DM.hypot(o.vx - ref.vx, o.vy - ref.vy);
          this.goalErr = Math.max(0, d - g.r) + 20 * Math.max(0, rv - (g.relVel || 1));
          if (d < g.r && rv < (g.relVel || 1)) {
            this.holdTime += h;
            if (this.holdTime >= g.hold) this._completeGoal();
          } else this.holdTime = 0;
        } else if (g.type === 'orbit') {
          // The whole orbit must fit in the band, not just where you are now:
          // its lowest and highest points (two-body orbit about the target)
          // must both lie inside it, in the required direction, confirmed for
          // a few seconds with the engine off.
          const orb = this.orbitAbout(ref, g.body, o);
          this.orbitNow = orb;
          const dirOk = !g.dir || g.dir === orb.dir;
          this.goalErr = orb.bound ? Math.max(0, g.rMin - orb.pe) + Math.max(0, orb.ap - g.rMax) + (dirOk ? 0 : 200) : 300;
          if (orb.bound && orb.pe >= g.rMin && orb.ap <= g.rMax && dirOk && (o !== s || !this.thrusting)) {
            this.holdTime += h;
            if (this.holdTime >= (g.confirm || 3) && !(g.after > this.t)) {
              // Low and high point fit, but would it really go round? Moons,
              // rocks and zones can still end the orbit: fly it once ahead.
              const why = this.orbitBreaks(g, o);
              if (!why) this._completeGoal();
              else { this.holdTime = 0; this.orbitWarn = why; this.orbitWarnT = this.t; this.goalErr = Math.max(this.goalErr, 25); }
            }
          } else this.holdTime = 0;
        } else if (g.type === 'rendezvous') {
          const dv = DM.hypot(o.vx - ref.vx, o.vy - ref.vy);
          if (d < g.dist && dv < g.relVel) this._completeGoal();
        }
      }

      if (this.status !== 'flying') return;
      if (DM.hypot(s.x, s.y) > L.bounds) { this.status = 'lost'; this.message = 'Lost in deep space.'; }
      else if (this.t > L.tMax) { this.status = 'timeout'; this.message = 'Mission clock ran out.'; }
    }

    // Dose rate (Sv/s) at (x, y) at time t from the radiation sources. pos(i)
    // gives body i's position at that time, so the prediction can ask about
    // the future. Returns { rate, src: strongest source or -1, shade: the
    // body shading you, or -1 }.
    radiationAt(x, y, t, pos) {
      let rate = 0, src = -1, best = 0, shade = -1, field = -1;
      for (const b of this.sources) {
        const R = b.radiation, sp = pos(b.index);
        const dx = x - sp[0], dy = y - sp[1], r2 = dx * dx + dy * dy, r = Math.sqrt(r2);
        if (R.beam) {
          // Two opposite beams: inside one when the line to you is within
          // half the beam's width of the beam's line.
          const a = R.beam.phase + 2 * Math.PI * t / R.beam.period;
          if (Math.abs(dx * DM.sin(a) - dy * DM.cos(a)) > r * this._beamSin.get(b.index)) continue;
        }
        const Rs = this._srcSize.get(b.index);
        let lit = 1;
        for (const c of this.shields) {
          const cp = pos(c.index), ex = cp[0] - sp[0], ey = cp[1] - sp[1];
          const k = (ex * dx + ey * dy) / r2;
          if (k <= 0 || k >= 1) continue;
          if (Rs <= 0) {
            const qx = ex - k * dx, qy = ey - k * dy;
            if (qx * qx + qy * qy < c.radius * c.radius) { lit = 0; shade = c.index; break; }
            continue;
          }
          // Disc source: the share of the star's disc the body hides, seen from you.
          const f = discVisible(r, Rs, cp[0] - x, cp[1] - y, -dx, -dy, c.radius);
          if (f < lit) { lit = f; shade = c.index; if (f <= 0) break; }
        }
        if (lit <= 0) continue;
        // Particles (the steady wind's share, and all of a storm) are turned
        // away inside a magnetosphere; light isn't.
        let strength = R.rate;
        const storm = this.stormLevel(b, t, r), pf = R.particles || 0;
        if (pf > 0 || storm > 0) {
          const fi = this.insideField(x, y, sp, pos, b, t);
          if (fi >= 0) { strength = R.rate * (1 - pf); field = fi; }
          else if (storm > 0) strength += R.storm.rate * storm;
        }
        const rr = Math.max(r, b.radius), add = lit * strength * R.at * R.at / (rr * rr);
        rate += add;
        if (add > best) { best = add; src = b.index; }
      }
      return { rate, src, shade, field };
    }

    // Is source b's particle storm raging at time t, at distance d from it?
    // A storm with a speed is a shell moving outward: it reaches distance d
    // d / speed after it starts at the star, and has passed d / speed after it ends.
    stormOn(b, t, d) { return this.stormLevel(b, t, d) > 0; }
    // How hard it's blowing there, 0..1: it builds over `ramp` s (default
    // 6) once the storm arrives and dies away over the last `ramp` s, so a
    // magnetosphere squeezes in and springs back rather than snapping.
    stormLevel(b, t, d) {
      const S = b.radiation.storm;
      if (!S) return 0;
      const lag = S.speed ? (d || 0) / S.speed : 0, t0 = S.start + lag, t1 = S.end + lag;
      if (t < t0 || t >= t1) return 0;
      const ramp = S.ramp != null ? S.ramp : 6;
      return ramp > 0 ? Math.min(1, (t - t0) / ramp, (t1 - t) / ramp) : 1;
    }
    // When source b's storm reaches, and leaves, distance d: [arrive, leave].
    stormWindow(b, d) {
      const S = b.radiation.storm, lag = S.speed ? d / S.speed : 0;
      return [S.start + lag, S.end + lag];
    }

    // The first magnetosphere (body index) that (x, y) is inside, seen from a
    // source at sp, or -1. The shape points away from the source: a half
    // ellipse in front (nose out, width across), then a band of the same
    // width trailing `tail` behind. Squeezed while source b's storm is at
    // that planet (at time t).
    insideField(x, y, sp, pos, b, t) {
      for (const c of this.fields) {
        const M = c.magnetosphere, cp = pos(c.index);
        let ux = cp[0] - sp[0], uy = cp[1] - sp[1];
        const d = Math.sqrt(ux * ux + uy * uy);
        if (d <= 0) continue;
        const lv = this.stormLevel(b, t, d), squeeze = lv > 0 ? 1 - (1 - b.radiation.storm.squeeze) * lv : 1;
        ux /= d; uy /= d;
        const qx = x - cp[0], qy = y - cp[1];
        const along = qx * ux + qy * uy, perp = Math.abs(qx * uy - qy * ux);
        const nose = M.nose * squeeze, width = M.width * (1 + squeeze) / 2;
        if (along < 0 ? (along * along) / (nose * nose) + (perp * perp) / (width * width) < 1 : perp < width && along < M.tail) return c.index;
      }
      return -1;
    }

    // How much heat you can take in body i's air: more with a heat shield
    // aboard (cargo with `heat`, a multiple of the plain ship's limit).
    heatFactor() { let f = 1; for (const c of this.cargo) if (c.heat) f *= c.heat; return f; }
    heatLimit(i) { return this.sys.bodies[i].atmosphere.heatLimit * this.heatFactor(); }

    // Share of radiation that gets through the shielding you carry (cargo
    // with `shield`, e.g. a water tank): 1 with none, 0.25 behind a 0.75 shield.
    shieldFactor() { let f = 1; for (const c of this.cargo) if (c.shield) f *= 1 - c.shield; return f; }

    // Is (x, y) inside the magnetosphere of a body other than `owner` (time
    // t, positions from pos)? A moon with a field of its own makes a pocket
    // in its planet's belt. Shaped by the first source with particles (or
    // any source); with none, a circle of the nose's size.
    pocketed(x, y, t, pos, owner) {
      if (!this.fields.length) return false;
      const src = this.sources.find(b => b.radiation.particles) || this.sources[0];
      for (const c of this.fields) {
        if (c.index === owner) continue;
        const cp = pos(c.index), M = c.magnetosphere;
        if (!src) { if ((x - cp[0]) ** 2 + (y - cp[1]) ** 2 < M.nose * M.nose) return true; continue; }
        const sp = pos(src.index);
        let ux = cp[0] - sp[0], uy = cp[1] - sp[1];
        const d = Math.sqrt(ux * ux + uy * uy);
        if (d <= 0) continue;
        ux /= d; uy /= d;
        // A storm squeezes a pocket just as it does a planet's magnetosphere.
        const lv = src.radiation.storm ? this.stormLevel(src, t, d) : 0, sq = lv > 0 ? 1 - (1 - src.radiation.storm.squeeze) * lv : 1;
        const nose = M.nose * sq, width = M.width * (1 + sq) / 2;
        const qx = x - cp[0], qy = y - cp[1], along = qx * ux + qy * uy, perp = Math.abs(qx * uy - qy * ux);
        if (along < 0 ? (along * along) / (nose * nose) + (perp * perp) / (width * width) < 1 : perp < width && along < M.tail) return true;
      }
      return false;
    }

    // Total dose rate (Sv/s) at (x, y) now: 1 Sv/s inside any belt, plus the
    // radiation sources. Uses the bodies' current positions.
    doseRateAt(x, y, t) {
      const sys = this.sys;
      let rate = 0;
      const now = (i) => [sys.px[i], sys.py[i]];
      for (const b of this.belts) {
        const r = DM.hypot(x - sys.px[b.index], y - sys.py[b.index]);
        if (r >= b.belt.rMin && r <= b.belt.rMax && !this.pocketed(x, y, t, now, b.index)) rate += b.belt.rate != null ? b.belt.rate : 1;
      }
      if (this.sources.length) rate += this.radiationAt(x, y, t, (i) => [sys.px[i], sys.py[i]]).rate;
      return rate;
    }

    // What a depot would give you right now: { fuel (mass), dv (what that adds
    // at your current weight), full (whether it fills the tank) }.
    depotOffer(b) {
      const st = this.stageSpec;
      if (!st) return { fuel: 0, dv: 0, full: false };
      const room = Math.max(0, st.tank - st.fuel);
      const has = (b.depot || b.base).fuel;
      const left = has != null ? Math.max(0, has - (this.depotGiven.get(b.index) || 0)) : Infinity;
      const fuel = Math.min(room, left), m = this.mass(), dry = m - st.fuel;
      return { fuel, dv: st.ve * (DM.log((m + fuel) / dry) - DM.log(m / dry)), full: left >= room };
    }

    // Take what the depot or base offers. Returns false if there was nothing.
    _refuel(b) {
      const o = this.depotOffer(b);
      if (o.fuel <= 0) return false;
      this.depotGiven.set(b.index, (this.depotGiven.get(b.index) || 0) + o.fuel);
      this.stageSpec.fuel += o.fuel; this.dvGained += o.dv;
      this.events.push({ t: this.t, type: 'refuel', dv: o.dv, fuel: o.fuel, full: o.full, body: b.index });
      return true;
    }

    // Touch down gently on a base: stand on it, fill up, and finish the goal
    // if this is where it wanted you.
    _land(b) {
      const sys = this.sys, s = this.ship, g = this.currentGoal();
      sys.update(this.t);
      this.landed = { body: b.index, theta0: DM.atan2(s.y - sys.py[b.index], s.x - sys.px[b.index]) - b.spin * this.t };
      this.ignoreBody = null;
      this.landHold = true;
      this._syncLanded();
      this.events.push({ t: this.t, type: 'land', body: b.index, speed: this.impactSpeed });
      this._refuel(b);
      if (g && g.type === 'hit' && !g.craft && g.body === b.id) this._completeGoal();
    }

    // Is it moving toward body b's centre?
    _sinking(b) {
      const sys = this.sys, s = this.ship, i = b.index;
      return (s.x - sys.px[i]) * (s.vx - sys.vx[i]) + (s.y - sys.py[i]) * (s.vy - sys.vy[i]) < 0;
    }

    // Heating, radiation dose and depots. Returns true if the mission ended.
    _experimental(h) {
      const sys = this.sys, s = this.ship;
      if (sys.atmo.length) {
        const q = sys.heat(s.x, s.y, s.vx, s.vy, this.t);
        this.heat = q.q; this.heatBody = q.body;
        if (q.body >= 0 && q.q > this.heatLimit(q.body)) {
          this.status = 'crashed';
          this.message = 'You burned up in ' + sys.bodies[q.body].name + '\'s atmosphere. Skim higher, or slower.';
          return true;
        }
      }
      this.inBelt = -1;
      for (const b of this.belts) {
        const r = DM.hypot(s.x - sys.px[b.index], s.y - sys.py[b.index]);
        if (r < b.belt.rMin || r > b.belt.rMax) continue;
        if (this.pocketed(s.x, s.y, this.t, (i) => [sys.px[i], sys.py[i]], b.index)) continue;
        this.inBelt = b.index;
        this.dose += h * (b.belt.rate != null ? b.belt.rate : 1) * this.shieldFactor();
        if (this.dose > this.doseLimit) {
          this.status = 'crashed';
          this.message = 'Radiation dose too high: over ' + this.doseLimit + ' Sv in ' + b.name + '\'s belt.';
          return true;
        }
      }
      // Released cargo with a dose limit: the same radiation at its own position.
      for (const c of this.crafts) {
        if (!c.alive || c.doseLimit == null) continue;
        c.dose += this.doseRateAt(c.x, c.y, this.t) * h;
        if (c.dose > c.doseLimit) {
          c.alive = false;
          this.status = 'crashed';
          this.message = c.name + ' took too much radiation: over ' + c.doseLimit + ' Sv.';
          return true;
        }
      }
      if (this.sources.length) {
        const sys = this.sys, q = this.radiationAt(s.x, s.y, this.t, (i) => [sys.px[i], sys.py[i]]);
        this.radRate = q.rate * this.shieldFactor(); this.radShade = q.shade; this.radField = q.field;
        this.dose += this.radRate * h;
        if (this.dose > this.doseLimit) {
          this.status = 'crashed';
          this.message = 'Radiation dose too high: over ' + this.doseLimit + ' Sv' + (q.src >= 0 ? ' from ' + sys.bodies[q.src].name : '') + '.';
          return true;
        }
      }
      for (const b of this.depots) {
        const d = DM.hypot(s.x - sys.px[b.index], s.y - sys.py[b.index]), rv = DM.hypot(s.vx - sys.vx[b.index], s.vy - sys.vy[b.index]);
        // One fill per visit: it's ready again once you have moved well away.
        if (this.refuelled.has(b.index)) { if (d > 2 * b.depot.dist) this.refuelled.delete(b.index); continue; }
        if (d >= b.depot.dist || rv >= b.depot.relVel) continue;
        if (this._refuel(b)) this.refuelled.add(b.index);
      }
      return false;
    }

    // Fly an orbit-goal candidate ahead for one lap (engine off). Returns why
    // it fails (hits something, enters a keep-out zone, or other bodies pull
    // it right away) or null if it holds. Small wobbles from a moon's or
    // planet's pull are fine; only real failures count.
    orbitBreaks(g, o) {
      const sys = this.sys, ref = this.goalPoint(g), gm = sys.byId[g.body].gm;
      const ship = o === this.ship, bi = sys.byId[g.body].index;
      const orb = this.orbitAbout(ref, g.body, o);
      const a = (orb.pe + orb.ap) / 2, period = 2 * Math.PI * Math.sqrt(a * a * a / gm);
      const c = { x: o.x, y: o.y, vx: o.vx, vy: o.vy };
      const hi = g.rMax * 2, tEnd = this.t + Math.min(period, 4000);
      let t = this.t, why = null;
      for (let step = 0; step < 20000 && t < tEnd && !why; step++) {
        const dt = Math.min(Phys.coastDt(sys, c, t, 0.002, 2), tEnd - t);
        Phys.rk4(sys, c, t, dt, 0, 0, sys.drag);
        t += dt;
        if (sys.worm.length) Phys.wormhole(sys, c, t);
        const hit = Phys.collision(sys, c.x, c.y, t);
        if (hit >= 0) { why = 'it would hit ' + sys.bodies[hit].name; break; }
        for (const b of sys.bodies) {
          if (!b.keepOut || (!ship && b.zone !== 'all') || (!ship && g.craft && this.level.goals.some(q => q.craft === o.id && q.body === b.id))) continue;
          if ((c.x - sys.px[b.index]) ** 2 + (c.y - sys.py[b.index]) ** 2 < b.keepOut * b.keepOut) { why = 'it would enter ' + b.name + '\'s keep-out zone'; break; }
        }
        const r = DM.hypot(c.x - sys.px[bi], c.y - sys.py[bi]);
        if (!why && r > hi) why = 'other bodies would pull it away';
      }
      sys.update(this.t);
      return why;
    }

    // Constellation: every listed craft in an orbit inside the band, spaced
    // at least minSep radians apart around the body.
    spreadState(g) {
      const ref = this.goalPoint(g), list = g.crafts.map(id => this.craftById(id));
      let inBand = 0, err = 0;
      const angs = [];
      for (const c of list) {
        if (!c || !c.alive) { err += 300; continue; }
        const orb = this.orbitAbout(ref, g.body, c);
        const e = orb.bound ? Math.max(0, g.rMin - orb.pe) + Math.max(0, orb.ap - g.rMax) : 300;
        if (e === 0) inBand++;
        err += e;
        angs.push(DM.atan2(c.y - ref.y, c.x - ref.x));
      }
      let sep = Infinity;
      for (let i = 0; i < angs.length; i++) for (let j = i + 1; j < angs.length; j++) {
        let d = Math.abs(angs[i] - angs[j]) % (2 * Math.PI);
        sep = Math.min(sep, Math.min(d, 2 * Math.PI - d));
      }
      if (angs.length < 2) sep = 0;
      err += 100 * Math.max(0, g.minSep - sep);
      return { inBand, total: list.length, sep, err, ok: inBand === list.length && sep >= g.minSep };
    }

    _spread(g, h) {
      const st = this.spreadState(g);
      this.goalErr = st.err;
      if (st.ok) {
        this.holdTime += h;
        if (this.holdTime >= (g.confirm || 3)) this._completeGoal();
      } else this.holdTime = 0;
    }

    // Osculating two-body orbit of the ship about a body: distances of its
    // lowest (pe) and highest (ap) points from the body's centre.
    orbitAbout(ref, bodyId, obj) {
      const s = obj || this.ship, gm = this.sys.byId[bodyId].gm;
      const rx = s.x - ref.x, ry = s.y - ref.y, vx = s.vx - ref.vx, vy = s.vy - ref.vy;
      const r = DM.hypot(rx, ry), v2 = vx * vx + vy * vy;
      const eps = v2 / 2 - gm / r, h = rx * vy - ry * vx;
      const e = Math.sqrt(Math.max(0, 1 + 2 * eps * h * h / (gm * gm)));
      if (eps >= 0) return { bound: false, pe: h * h / (gm * (1 + e)), ap: Infinity, dir: h > 0 ? 1 : -1 };
      const a = -gm / (2 * eps);
      return { bound: true, pe: a * (1 - e), ap: a * (1 + e), dir: h > 0 ? 1 : -1 };
    }

    currentGoal() { return this.level.goals[this.goalIndex] || null; }

    // Position/velocity a goal is measured against at the current time.
    goalPoint(g, t) {
      const sys = this.sys;
      sys.update(t == null ? this.t : t);
      if (g.lagrange) {
        // Point moving with the body round its parent, `lead` radians ahead of
        // it (L4 = +60°) and `scale` times as far out (L2 behind a moon: lead
        // 0, scale a little over 1; L1: a little under 1).
        const b = sys.byId[g.lagrange.body], i = b.index, p = b.parent, k = g.lagrange.scale || 1;
        const c = DM.cos(g.lagrange.lead) * k, sn = DM.sin(g.lagrange.lead) * k;
        const rx = sys.px[i] - sys.px[p], ry = sys.py[i] - sys.py[p];
        const ux = sys.vx[i] - sys.vx[p], uy = sys.vy[i] - sys.vy[p];
        return {
          x: sys.px[p] + rx * c - ry * sn, y: sys.py[p] + rx * sn + ry * c,
          vx: sys.vx[p] + ux * c - uy * sn, vy: sys.vy[p] + ux * sn + uy * c, body: -1,
        };
      }
      if (g.body) {
        const i = sys.byId[g.body].index;
        return { x: sys.px[i], y: sys.py[i], vx: sys.vx[i], vy: sys.vy[i], body: i };
      }
      return { x: g.x, y: g.y, vx: 0, vy: 0, body: -1 };
    }

    // For a 'hit' goal with a landing site, is (x, y) at time t inside it?
    // site: { angle, width } in the body's own rotating frame.
    siteOk(g, x, y, t) {
      if (!g.site) return true;
      const sys = this.sys, b = sys.byId[g.body];
      sys.update(t);
      const a = DM.atan2(y - sys.py[b.index], x - sys.px[b.index]) - b.spin * t;
      let d = (a - g.site.angle) % (2 * Math.PI);
      if (d > Math.PI) d -= 2 * Math.PI;
      if (d < -Math.PI) d += 2 * Math.PI;
      return Math.abs(d) <= g.site.width / 2;
    }

    _completeGoal() {
      this.events.push({ t: this.t, type: 'goal', index: this.goalIndex });
      this.goalIndex++;
      while (this.done.has(this.goalIndex)) {
        this.events.push({ t: this.t, type: 'goal', index: this.goalIndex });
        this.goalIndex++;
      }
      this.holdTime = 0;
      if (this.goalIndex >= this.level.goals.length) {
        // A spent stage still on its way into a protected object spoils the win.
        const doomed = this.debris.find(d => d.alive && d.fate && d.fate.kind === 'hit');
        if (doomed) {
          this.status = 'crashed';
          this.message = doomed.fate.zone ? 'Your spent stage is about to drift into ' + doomed.fate.name + '\'s keep-out zone.' : 'Your spent stage is about to hit ' + doomed.fate.name + '.';
          return;
        }
        this.status = 'won';
        this.message = 'Mission complete!';
      }
    }

    // Score rewards finishing, fuel efficiency against par, speed and flying
    // without gyro assist. Max 6500.
    score() {
      if (this.status !== 'won') return 0;
      const L = this.level, used = Math.max(this.dvUsed(), 0.01);
      const fuel = 4000 * Math.min(1.25, L.par / used) / 1.25;
      const time = 1000 * Math.max(0, 1 - this.t / L.tMax);
      const unassisted = this.assisted ? 0 : 500;
      return Math.round((1000 + fuel + time + unassisted) / 10) * 10;
    }

    stars() {
      if (this.status !== 'won') return 0;
      const used = this.dvUsed(), par = this.level.par;
      if (used <= par && !this.assisted) return 3;
      if (used <= par * 1.4) return 2;
      return 1;
    }
  }

  const Flight = { Mission, FIXED_DT, packOk, packShip };
  if (typeof module !== 'undefined' && module.exports) module.exports = Flight;
  else root.Flight = Flight;
})(typeof window !== 'undefined' ? window : globalThis);
