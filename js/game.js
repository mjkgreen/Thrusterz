// Thrusterz game client: rendering, input, HUD and menus.
(function () {
  'use strict';
  const { LEVELS, WORLDS } = Levels;
  const { Mission } = Flight;

  const WARPS = Replay.WARPS;
  const SIM_BUDGET_MS = 8;      // physics time allowed per frame
  const PRED_MS_BURNING = 70;   // how often the predicted path refreshes during a burn
  const ION_WARP = WARPS.indexOf(10); // highest warp while an ion engine fires
  const TAU = Math.PI * 2;
  const $ = (id) => document.getElementById(id);

  const canvas = $('view');
  const ctx = canvas.getContext('2d');
  let W = 0, H = 0, DPR = 1;

  // ---------------------------------------------------------------- state
  const state = {
    screen: 'menu',
    levelIndex: 0,
    mission: null,
    paused: false,
    warp: 0,
    throttle: 1,
    coach: { done: new Set(), key: null, idle: 0, spinIdle: 0 },
    frameMode: 'auto',     // 'auto' | 'inertial' | body index
    predictScale: 1,
    cam: { x: 0, y: 0, zoom: 1, follow: true, tx: 0, ty: 0, tzoom: 1 },
    pred: null, predT: -1, predDirty: true,
    trail: [],
    particles: [],
    rails: [],
    stars: [],
    errorFrames: 0,     // consecutive frames that threw
    resultShown: false, endTime: 0,
    toastTimer: 0,
  };

  const keys = new Set();
  const touch = { rotL: false, rotR: false, burn: false };

  // ------------------------------------------------------------- progress
  const STORE = 'thrusterz.progress.v1';
  // Saved progress is checked field by field, so a corrupted or old save can
  // never break the menu: anything unrecognised is dropped.
  const RENAMED = {
    'test-satellite': 'satellite', 'test-drop': 'releasepoint', 'test-stack': 'threestages', 'test-debris': 'clearstation',
    // Prototypes that became World 3 missions.
    'test-keepout': 'supplyrun', 'test-patrol': 'patrol', 'test-berth': 'wideberth', 'test-spin': 'spinburn',
    'test-drift': 'asteroidrun',
  };
  function loadProgress() {
    let raw = null;
    try { raw = JSON.parse(localStorage.getItem(STORE)); } catch (e) { raw = null; }
    return cleanProgress(raw);
  }
  function cleanProgress(raw) {
    const p = { unlocked: 0, stars: {}, best: {}, score: {}, learned: {}, tab: null };
    if (!raw || typeof raw !== 'object') return p;
    const ids = new Set(LEVELS.map(l => l.id));
    const num = (v, lo, hi) => (typeof v === 'number' && isFinite(v) ? Math.max(lo, Math.min(hi, v)) : null);
    for (const key of ['stars', 'best', 'score']) {
      const src = raw[key] && typeof raw[key] === 'object' ? raw[key] : {};
      for (const [k0, v] of Object.entries(src)) {
        const k = RENAMED[k0] || k0;
        if (!ids.has(k)) continue;
        const n = key === 'stars' ? num(v, 0, 3) : num(v, 0, 1e6);
        if (n != null) p[key][k] = key === 'stars' ? Math.round(n) : n;
      }
    }
    p.unlocked = num(raw.unlocked, 0, LEVELS.length - 1) || 0;
    if (raw.learned && typeof raw.learned === 'object') {
      for (const [k, v] of Object.entries(raw.learned)) { const n = num(v, 0, 1e4); if (n != null) p.learned[k] = n; }
    }
    if (raw.tab === 'test' || (typeof raw.tab === 'number' && WORLDS.some(w => w.n === raw.tab))) p.tab = raw.tab;
    return p;
  }
  // Saved locally (and to native storage in the app), then to the cloud.
  function saveProgress() { ownedCache = null; Online.Store.set(STORE, progress); Online.saveProgressSoon(); }
  // Fold in progress from elsewhere (cloud, native copy, another device).
  // Only ever adds: more stars, better bests.
  function mergeIn(other) {
    const merged = Sync.mergeProgress(progress, cleanProgress(other));
    if (JSON.stringify(merged) === JSON.stringify(Sync.mergeProgress(progress, {}))) return false;
    Object.assign(progress, merged);
    ownedCache = null;
    Online.Store.set(STORE, progress);
    // Stars turning up from the app's native copy or the cloud mean this
    // isn't a first visit after all.
    if ((state.screen === 'menu' && !$('menu').classList.contains('hidden')) || (state.screen === 'landing' && Object.keys(progress.stars).length)) showMenu();
    return true;
  }
  const progress = loadProgress();

  // ---------------------------------------------------------------- skins
  // The rocket's look (js/skins.js): hull, flame, trail and thruster puffs,
  // earned by finishing worlds and collecting stars, or bought in the Shop
  // with STARBUX.
  // Kept on this device and on the pilot's account, which shows it on the
  // leaderboards. Null until a pilot picks one.
  const LOOK = 'thrusterz.look', SEEN = 'thrusterz.skinsSeen';
  let look = Online.Store.get(LOOK);
  let ownedCache = null;
  // Skins earned here, or granted to this account by the server (earned in
  // verified runs, or bought in the Shop).
  function owned() {
    if (!ownedCache) {
      const a = Online.state.account, server = (a && a.player && a.player.skins) || [];
      ownedCache = new Set(Skins.earned(progress.stars, LEVELS).concat(server.filter(id => Skins.byId(id))));
    }
    return ownedCache;
  }
  const myLook = () => Skins.shownLook(look, [...owned()]);
  const newSkins = () => { const seen = Online.Store.get(SEEN) || []; return [...owned()].filter(id => !Skins.standard(Skins.byId(id)) && !seen.includes(id)); };
  const SLOT_NAME = { hull: 'hull', flame: 'flame', trail: 'trail', rcs: 'thrusters', sat: 'satellite' };
  function equip(id) {
    const it = Skins.byId(id), l = Skins.cleanLook(look || myLook());
    l[Skins.slotOf(id)] = id;
    look = l; Online.Store.set(LOOK, look);
    Online.setLook().catch(() => { /* pushed on the next sync */ });
    return it;
  }
  if (/[?&]unlock/.test(location.search)) progress.unlocked = LEVELS.length - 1;
  // ?unlock opens every world (for testing).
  const UNLOCK_ALL = /[?&]unlock/.test(location.search);

  // ---------------------------------------------------------------- setup
  // The canvas fills the screen through CSS; its pixel buffer must always match
  // the box it is actually shown in, or everything is drawn stretched. Phones
  // change that box after the resize event (rotation, browser bars, entering
  // fullscreen), so the frame loop re-checks it every frame.
  // (The layout size, not the on-screen box: on a phone held upright the
  // whole page is drawn sideways, see applyLayout.)
  function resize() {
    applyLayout();
    DPR = Math.min(window.devicePixelRatio || 1, 2);
    W = canvas.clientWidth || window.innerWidth; H = canvas.clientHeight || window.innerHeight;
    canvas.width = Math.round(W * DPR); canvas.height = Math.round(H * DPR);
  }
  function syncSize() {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    if (Math.abs(canvas.clientWidth - W) > 0.5 || Math.abs(canvas.clientHeight - H) > 0.5 || dpr !== DPR) resize();
  }
  // Thrusterz plays sideways. A phone held upright (or with rotation lock on)
  // gets the whole page rotated a quarter turn instead of a "rotate your
  // phone" screen. Layout sizes (--vw, --vh and the short / narrow classes
  // that stand in for size media queries) follow the landscape size.
  let insetProbe = null;
  function safeInsets() {
    if (!insetProbe) {
      insetProbe = document.createElement('div');
      insetProbe.style.cssText = 'position:fixed;visibility:hidden;pointer-events:none;padding-top:env(safe-area-inset-top,0px);padding-bottom:env(safe-area-inset-bottom,0px)';
      document.documentElement.appendChild(insetProbe);
    }
    const cs = getComputedStyle(insetProbe);
    return { top: parseFloat(cs.paddingTop) || 0, bottom: parseFloat(cs.paddingBottom) || 0 };
  }
  function applyLayout() {
    const iw = window.innerWidth, ih = window.innerHeight;
    const phone = window.matchMedia('(pointer: coarse)').matches && Math.min(screen.width, screen.height) < 600;
    // The landing page reads like a web page, so it stays upright.
    const rot = phone && !Bridge.inApp && ih > iw && $('landing').classList.contains('hidden');
    // Keep clear of the status bar and home indicator (top and bottom of the
    // upright screen, which are the game's left and right when sideways).
    const ins = rot ? safeInsets() : { top: 0, bottom: 0 };
    const lw = rot ? ih - ins.top - ins.bottom : iw, lh = rot ? iw : ih, root = document.documentElement;
    root.style.setProperty('--sat', ins.top + 'px');
    root.classList.toggle('rotated', rot);
    root.classList.toggle('short', lh <= 500);
    root.classList.toggle('narrow', lw <= 640);
    root.style.setProperty('--lw', lw + 'px'); root.style.setProperty('--lh', lh + 'px');
    root.style.setProperty('--vw', rot ? lw / 100 + 'px' : '1vw'); root.style.setProperty('--vh', rot ? lh / 100 + 'px' : '1vh');
  }
  window.addEventListener('resize', resize);
  window.addEventListener('orientationchange', () => setTimeout(resize, 50));
  if (window.ResizeObserver) new ResizeObserver(resize).observe(canvas);
  resize();

  function makeStars() {
    let seed = 12345;
    const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
    state.stars = [];
    for (let i = 0; i < 420; i++) {
      state.stars.push({ x: rnd(), y: rnd(), z: 0.2 + rnd() * 0.8, b: 0.3 + rnd() * 0.7, c: rnd() < 0.15 ? (rnd() < 0.5 ? '#ffd9a8' : '#a8c8ff') : '#ffffff' });
    }
  }
  makeStars();

  // ---------------------------------------------------------------- level
  function startLevel(i) {
    state.levelIndex = i;
    const level = LEVELS[i];
    state.mission = new Mission(level);
    state.warp = 0;
    state.throttle = 1;
    state.coach = { done: new Set(), key: null, idle: 0, spinIdle: 0 };
    state.eventsSeen = 0;
    state.rcsWarned = 0;
    state.flow = true;
    state.stageFate = null;
    state.danger = null; state.alarmAt = 0; state.holdStep = -1;
    state.orbitWarnSeen = null;
    state.frameMode = 'auto';
    state.predictScale = 1;
    state.trail = [];
    state.particles = [];
    state.pred = null; state.predDirty = true;
    state.resultShown = false;
    state.endHandled = false;
    state.paused = false;
    state.overload = 0; state.predWall = 0; state.acc = 0;
    state.rec = new Replay.Recorder(level.id, Replay.levelHash(level));
    releaseTouch();
    buildRails();
    const m = state.mission;
    const zoom = Math.min(W, H) / level.view.span;
    state.cam.follow = true;
    state.cam.zoom = state.cam.tzoom = Math.max(zoom * 2.2, Math.min(W, H) / 420);
    state.cam.x = m.ship.x; state.cam.y = m.ship.y;
    // Auto frame off: start in the frame Auto would pick now, and keep it.
    state.lastAutoFrame = null;
    if (!settings.autoFrame) state.frameMode = frameBody();
    // A mission can start in another frame, e.g. to show why switching helps.
    if (level.startFrame) state.frameMode = level.startFrame;
    if (level.startCam === 'overview') { overview(true); state.cam.x = state.cam.tx; state.cam.y = state.cam.ty; state.cam.zoom = state.cam.tzoom; }
    setupHud();
    show('hud');
    hide('menu'); hide('briefing'); hide('result'); hide('pause'); hide('help'); hide('board'); hide('pilot'); hide('report-confirm'); hide('profile'); hide('hangar'); hide('shop');
    state.screen = 'flight';
    $('coach').classList.remove('show');
    startGuide(level);
  }

  // Precompute each orbiting body's path relative to its parent barycenter.
  function buildRails() {
    const sys = state.mission.sys;
    state.rails = [];
    for (const b of sys.bodies) {
      if (!b.orbit || b.hidden || b.noRail) continue;
      const P = sys.period(b.index), pts = [];
      const N = b.orbit.e > 0.3 ? 240 : 128;
      for (let k = 0; k <= N; k++) {
        const t = P * k / N;
        sys.update(t);
        pts.push([sys.px[b.index] - sys.nx[b.parent], sys.py[b.index] - sys.ny[b.parent]]);
      }
      state.rails.push({ body: b.index, parent: b.parent, pts });
    }
    sys.update(0);
  }

  // ------------------------------------------------------- frame / camera
  // The reference frame body, or -1 for inertial.
  function frameBody() {
    const m = state.mission;
    if (state.frameMode === 'inertial') return -1;
    if (state.frameMode === 'auto') {
      // Innermost sphere of influence; outside all of them, the body pulling
      // hardest (e.g. the star you're orbiting).
      const h = m.sys.host(m.ship.x, m.ship.y, m.t);
      return h >= 0 ? h : m.sys.dominant(m.ship.x, m.ship.y, m.t);
    }
    return state.frameMode;
  }

  function frameName() {
    const f = frameBody();
    const name = f < 0 ? 'Inertial' : state.mission.sys.bodies[f].name;
    return state.frameMode === 'auto' ? 'Auto · ' + name : name;
  }

  function deployPayload() {
    const m = state.mission;
    // Tether (experimental): the same button latches onto an anchor in reach
    // and lets go again.
    if (m.status === 'flying' && m.canTether()) {
      state.rec.event('tether');
      m.toggleTether();
      coachDone(m.tether ? 'latch' : 'release');
      state.predDirty = true;
      if (m.tether) { Sound.drop(); toast('Latched: the rope pulls once it goes taut', 1.8); } else { Sound.ping(); toast('Released', 1.2); }
      return;
    }
    if (m.canDrop()) {
      state.rec.event('drop');
      const c = m.release();
      coachDone('drop');
      state.predDirty = true;
      c.path = Phys.predict(m.sys, c, m.t, 400, { bounds: m.level.bounds, maxSteps: 6000 });
      Sound.drop(); Sound.ping();
      toast(c.name + ' released', 1.5);
      return;
    }
    if (!m.canDeploy()) { if (m.status === 'flying') toast(m.landed ? 'Launch first' : 'Nothing to deploy', 1.2); return; }
    state.rec.event('deploy');
    m.deploy();
    Sound.stage();
    coachDone('deploy');
    state.predDirty = true;
    // Show where the spent stage will drift (it can hit things).
    const d = m.debris[m.debris.length - 1];
    d.path = d.fate;
    if (d.fate.kind === 'hit') toast('⚠ Spent stage on collision course with ' + d.fate.name, 3);
    else if (d.fate.kind !== 'cross') toast(m.stageSpec.name + ' deployed', 1.5);
  }

  function toggleGyro() {
    const m = state.mission;
    if (!m.level.ship.canRotate) { toast('No side thrusters on this ship', 1.5); return; }
    if (m.status !== 'flying') return;
    state.rec.event('gyro');
    m.gyro = !m.gyro;
    coachDone('gyro');
    toast(m.gyro ? 'Gyro assist ON · this run is capped at ★★' : 'Gyro assist OFF', 2);
  }

  function cycleFrame() {
    Sound.frame();
    const sys = state.mission.sys;
    const opts = ['auto', 'inertial', ...sys.grav.filter(i => !sys.bodies[i].hidden)];
    const k = opts.indexOf(state.frameMode);
    state.frameMode = opts[(k + 1) % opts.length];
    state.predDirty = true;
    toast('Reference frame: ' + frameName(), 1.5);
  }

  function w2s(x, y) {
    const c = state.cam;
    return [(x - c.x) * c.zoom + W / 2, H / 2 - (y - c.y) * c.zoom];
  }
  function s2w(sx, sy) {
    const c = state.cam;
    return [(sx - W / 2) / c.zoom + c.x, (H / 2 - sy) / c.zoom + c.y];
  }

  // -------------------------------------------------------------- input
  const KEYMAP = {
    Space: 'burn', ArrowLeft: 'rotL', KeyA: 'rotL', ArrowRight: 'rotR', KeyD: 'rotR',
  };
  window.addEventListener('keydown', (e) => {
    if (state.screen === 'briefing' && (e.code === 'Enter' || e.code === 'Space')) { e.preventDefault(); startLevel(state.levelIndex); return; }
    if (state.screen === 'result' && e.code === 'Enter') { e.preventDefault(); $('btn-res-next').click(); return; }
    if (state.screen !== 'flight') return;
    if (e.code === 'Enter' && guiding() && state.guide.view && state.guide.view.ok) { e.preventDefault(); guideOk(); return; }
    if (KEYMAP[e.code] || e.code.startsWith('Arrow')) e.preventDefault();
    if (e.repeat && !['KeyW', 'KeyS'].includes(e.code)) { keys.add(e.code); return; }
    keys.add(e.code);
    if (e.code === 'KeyA' || e.code === 'ArrowLeft') startPulse(1);
    if (e.code === 'KeyD' || e.code === 'ArrowRight') startPulse(-1);
    const m = state.mission;
    switch (e.code) {
      case 'Escape': togglePause(); break;
      case 'KeyR': startLevel(state.levelIndex); break;
      case 'Period': case 'Equal': setWarp(state.warp + 1); break;
      case 'Comma': case 'Minus': setWarp(state.warp - 1); break;
      case 'KeyW': case 'ShiftLeft': state.throttle = Math.min(1, Math.round(state.throttle * 10 + 1) / 10); break;
      case 'KeyS': case 'ControlLeft': state.throttle = Math.max(0.1, Math.round(state.throttle * 10 - 1) / 10); break;
      case 'KeyZ': state.throttle = 1; break;
      case 'KeyG': toggleGyro(); break;
      case 'KeyE': deployPayload(); break;
      case 'KeyV': cycleFrame(); coachDone('frame'); break;
      case 'KeyF': followShip(); break;
      case 'KeyO': overview(); break;
      case 'BracketLeft': state.predictScale = Math.max(0.25, state.predictScale / 1.5); state.predDirty = true; break;
      case 'BracketRight': state.predictScale = Math.min(6, state.predictScale * 1.5); state.predDirty = true; break;
      case 'KeyH': show('help'); state.paused = true; break;
    }
  });
  window.addEventListener('keyup', (e) => keys.delete(e.code));
  window.addEventListener('blur', () => keys.clear());

  function followShip() {
    Sound.camera();
    state.cam.follow = true;
    // Auto zoom: following zooms in close enough to see the ship (off in Settings).
    const close = Math.min(W, H) / 420;
    if (settings.autoZoom && close > state.cam.zoom * 1.05) {
      state.cam.tzoom = close;
      noteOnce('notedZoom', 'Following your ship zooms in. To keep your own zoom, turn off Auto zoom in Settings.');
    }
    coachDone('camera');
  }

  // A one-time note about an automatic camera behaviour and its setting.
  function noteOnce(key, text) {
    if (settings[key]) return;
    settings[key] = true;
    Online.Store.set(SETTINGS, settings);
    toast(text, 5);
  }

  function overview(auto) {
    if (!auto) { coachDone('camera'); Sound.camera(); }
    const v = state.mission.level.view;
    state.cam.follow = false;
    state.cam.tx = v.x; state.cam.ty = v.y;
    state.cam.tzoom = Math.min(W, H) / v.span;
  }

  // Mouse: wheel zoom, drag to pan.
  let drag = null;
  canvas.addEventListener('wheel', (e) => {
    e.preventDefault();
    const c = state.cam, f = Math.exp(-e.deltaY * 0.0015);
    const nz = Math.max(0.02, Math.min(40, c.tzoom * f));
    if (!c.follow) {
      const [wx, wy] = s2w(e.clientX, e.clientY);
      c.tx = wx - (wx - c.tx) * c.zoom / nz; c.ty = wy - (wy - c.ty) * c.zoom / nz;
      c.x = c.tx; c.y = c.ty;
    }
    c.tzoom = nz; c.zoom = nz;
  }, { passive: false });
  canvas.addEventListener('pointerdown', (e) => {
    if (e.pointerType === 'touch') return;
    drag = { x: e.clientX, y: e.clientY, moved: false };
  });
  window.addEventListener('pointermove', (e) => {
    if (!drag) return;
    const dx = e.clientX - drag.x, dy = e.clientY - drag.y;
    if (!drag.moved && Math.hypot(dx, dy) < 4) return;
    drag.moved = true;
    const c = state.cam;
    if (c.follow) { c.follow = false; c.tx = c.x; c.ty = c.y; }
    c.tx -= dx / c.zoom; c.ty += dy / c.zoom; c.x = c.tx; c.y = c.ty;
    drag.x = e.clientX; drag.y = e.clientY;
  });
  window.addEventListener('pointerup', () => { drag = null; });

  // Touch: on-screen buttons + pinch zoom.
  for (const btn of document.querySelectorAll('#touch button')) {
    const k = btn.dataset.key;
    const on = (e) => {
      e.preventDefault();
      if (k === 'warpUp') setWarp(state.warp + 1);
      else if (k === 'warpDown') setWarp(state.warp - 1);
      else if (k === 'frame') { if (state.mission) { cycleFrame(); coachDone('frame'); } }
      else if (k === 'gyro') { if (state.mission) toggleGyro(); }
      else if (k === 'deploy') { if (state.mission) deployPayload(); }
      else if (k === 'cam') { if (state.mission) (state.cam.follow ? overview() : followShip()); }
      else {
        touch[k] = true;
        if (k === 'rotL') startPulse(1);
        if (k === 'rotR') startPulse(-1);
      }
      btn.classList.add('on');
    };
    const off = (e) => { e.preventDefault(); if (k in touch) touch[k] = false; btn.classList.remove('on'); };
    // Capture the pointer so the release always reaches this button, even if
    // the finger slides off it or an overlay appears on top.
    btn.addEventListener('pointerdown', (e) => { try { btn.setPointerCapture(e.pointerId); } catch (err) { /* ignore */ } on(e); });
    btn.addEventListener('pointerup', off);
    btn.addEventListener('pointercancel', off);
    btn.addEventListener('pointerleave', off);
  }
  let pinch = null;
  canvas.addEventListener('touchstart', (e) => {
    if (e.touches.length === 2) {
      const [a, b] = e.touches;
      pinch = { d: Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY), z: state.cam.tzoom };
    }
  }, { passive: true });
  canvas.addEventListener('touchmove', (e) => {
    if (pinch && e.touches.length === 2) {
      const [a, b] = e.touches;
      const d = Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY);
      state.cam.tzoom = state.cam.zoom = Math.max(0.02, Math.min(40, pinch.z * d / pinch.d));
    }
  }, { passive: true });
  canvas.addEventListener('touchend', () => { pinch = null; }, { passive: true });
  const isTouch = () => document.body.classList.contains('touch');
  // On phones the clock (time, warp, frame) sits inside the orbit panel.
  function placeClock() { if (isTouch()) $('orbit').appendChild($('clock')); }
  if (window.matchMedia('(pointer: coarse)').matches) { document.body.classList.add('touch'); placeClock(); }
  window.addEventListener('touchstart', () => {
    if (!isTouch()) { document.body.classList.add('touch'); placeClock(); state.coach.id = null; updateGate(); }
  }, { once: true, passive: true });

  // Phones don't fire a click for a tap made while another finger is down
  // (holding BURN or a rotate button), so pause, retry and every other button
  // would ignore it. Touch taps on buttons are handled on pointerup instead,
  // and the browser's own (possibly missing) click is swallowed.
  const pressed = new Map();
  let swallow = null;
  document.addEventListener('pointerdown', (e) => {
    if (e.pointerType !== 'touch') return;
    const b = e.target.closest && e.target.closest('button');
    if (b && !b.closest('#touch')) pressed.set(e.pointerId, b);
  }, true);
  document.addEventListener('pointercancel', (e) => pressed.delete(e.pointerId), true);
  document.addEventListener('pointerup', (e) => {
    const b = pressed.get(e.pointerId);
    pressed.delete(e.pointerId);
    if (!b || b.disabled) return;
    const t = document.elementFromPoint(e.clientX, e.clientY);
    if (!t || t.closest('button') !== b) return;
    swallow = { el: b, until: performance.now() + 700 };
    b.click();
  }, true);
  // The browser's own click for that tap arrives afterwards, and by then the
  // button may have closed its screen: the click would land on whatever is
  // underneath now (a level card behind a Done button). Swallow it, whatever
  // it hits.
  document.addEventListener('click', (e) => {
    if (!e.isTrusted || !swallow || performance.now() > swallow.until) return;
    e.stopPropagation(); e.preventDefault(); swallow = null;
  }, true);

  // Let go of every held touch control (when a menu or result card covers them).
  function releaseTouch() {
    for (const k of Object.keys(touch)) touch[k] = false;
    for (const b of document.querySelectorAll('#touch button.on')) b.classList.remove('on');
  }

  // A quick tap still fires the side thrusters for a minimum pulse, so every
  // tap is the same small, repeatable nudge.
  const PULSE_MS = 80;
  const pulse = { dir: 0, until: 0 };
  function startPulse(dir) { pulse.dir = dir; pulse.until = performance.now() + PULSE_MS; }

  function controls() {
    let rotate = ((keys.has('ArrowLeft') || keys.has('KeyA') || touch.rotL) ? 1 : 0) -
                 ((keys.has('ArrowRight') || keys.has('KeyD') || touch.rotR) ? 1 : 0);
    if (!rotate && pulse.dir && performance.now() < pulse.until) rotate = pulse.dir;
    return { thrust: keys.has('Space') || touch.burn, throttle: state.throttle, rotate };
  }

  function setWarp(k) {
    const m = state.mission;
    // While the tutorial waits for something else, time stays put.
    const gv = guiding() && state.guide.view;
    if (gv && gv.freeze && !/^warp/.test(gv.ctl || '')) return;
    k = Math.max(0, Math.min(WARPS.length - 1, k));
    const c = controls();
    // An ion engine burns for minutes: warp is allowed while it fires (capped).
    const ion = m.level.ship.ion && c.thrust && !c.rotate;
    if (k > 0 && (c.thrust || c.rotate) && !ion) { toast('Can\'t warp while thrusters fire', 1.2); return; }
    if (ion && k > ION_WARP) { k = ION_WARP; toast('Ion burn: warp up to ' + WARPS[ION_WARP] + '×', 1.2); }
    if (k > 0 && m.status !== 'flying') return;
    if (k !== state.warp) Sound.warp(k - state.warp);
    state.warp = k;
    if (k > 0) coachDone('warp');
  }

  // ---------------------------------------------------------------- update
  let lastTime = performance.now();
  let frameNo = 0;
  // ?debug shows frame timing: fps, average and peak script time per frame.
  const DEBUG = /[?&]debug/.test(location.search);
  const perf = { js: 0, peak: 0, fps: 60 };
  function drawDebug() {
    ctx.setTransform(DPR, 0, 0, DPR, 0, 0);
    ctx.font = '11px ' + getComputedStyle(document.body).getPropertyValue('--mono');
    ctx.fillStyle = 'rgba(0,0,0,0.6)'; ctx.fillRect(W / 2 - 110, H - 22, 220, 18);
    ctx.fillStyle = perf.peak > 12 ? '#ffb35a' : '#7cf7d4'; ctx.textAlign = 'center';
    ctx.fillText(`${perf.fps.toFixed(0)} fps · js ${perf.js.toFixed(1)} ms · peak ${perf.peak.toFixed(1)}`, W / 2, H - 9);
    ctx.textAlign = 'left';
  }
  window.ThrusterzPerf = perf;
  function frame(now) {
    // Checking the canvas box forces a layout; a few times a second is plenty
    // (resize and ResizeObserver catch most changes immediately anyway).
    if (frameNo++ % 10 === 0) syncSize();
    const realDt = Math.min(0.05, (now - lastTime) / 1000);
    lastTime = now;
    // Schedule the next frame first and contain errors: a bug in one frame
    // must never stop the game loop (that reads as a frozen game).
    requestAnimationFrame(frame);
    const t0 = performance.now();
    try {
      const flying = state.screen === 'flight' && !state.paused && $('gate').classList.contains('hidden');
      if (flying) update(realDt);
      // Engine and thrusters fall silent whenever we're not actually flying.
      if (!flying || !state.mission || state.mission.status !== 'flying') { Sound.engine(0); Sound.rcs(false); Sound.storm(0); }
      // Driving music from the first launch until you go back to the menu:
      // through pauses, results, retries and the next briefing, so the flow
      // isn't broken. The calm track is for the menu.
      Sound.musicMode(state.flow && state.screen !== 'menu' ? 'flight' : 'menu');
      render(realDt);
      state.errorFrames = 0;
    } catch (e) {
      if (!state.loggedError) { state.loggedError = true; console.error(e); if (window.__reportCrash) window.__reportCrash('frame', e); }
      // A bug that keeps firing would leave the mission unplayable: stop and
      // offer the pause menu (restart / quit) instead of a broken screen.
      if (++state.errorFrames > 30 && state.screen === 'flight' && !state.paused) {
        state.errorFrames = 0;
        state.paused = true; releaseTouch(); show('pause');
        toast('Something went wrong. Restart the mission to continue.', 4);
      }
    }
    perf.js = perf.js * 0.95 + (performance.now() - t0) * 0.05;
    perf.peak = Math.max(perf.peak * 0.995, performance.now() - t0);
    perf.fps = perf.fps * 0.95 + (realDt > 0 ? 1 / realDt : 60) * 0.05;
    if (DEBUG) drawDebug();
  }

  function update(realDt) {
    const m = state.mission;
    const level = m.level;
    const c = controls();
    // The tutorial can hold time still until you use the control it asks for.
    const gv = guideUpdate(m, c), frozen = !!(gv && gv.freeze);
    if (!frozen && (c.thrust || c.rotate) && state.warp > 0) { state.warp = level.ship.ion && !c.rotate ? Math.min(state.warp, ION_WARP) : 0; }
    // Physics gets a fixed slice of each frame. At high warp near a body the
    // simulation can need more steps than a phone can run in one frame; then
    // it falls a little behind real time instead of stalling the screen, and
    // if that keeps happening the warp steps down.
    // The simulation runs in fixed ticks so a run can be recorded and replayed
    // exactly (leaderboards re-fly every submitted run).
    const budgetEnd = performance.now() + SIM_BUDGET_MS;
    state.acc = frozen ? 0 : state.acc + realDt;
    let behind = false;
    while (state.acc >= Replay.TICK - 1e-9 && m.status === 'flying') {
      if (performance.now() > budgetEnd) { behind = true; state.acc = 0; break; }
      const tc = guiding() ? guideControls(controls()) : controls();
      state.rec.tick(state.warp, tc);
      m.advance(WARPS[state.warp] * Replay.TICK, tc);
      state.acc -= Replay.TICK;
      if (guiding() && guideHalt(m)) { state.acc = 0; break; }
    }
    // The moment a burn ends, show the exact coast path.
    if (state.wasThrusting && !m.thrusting) state.predDirty = true;
    state.wasThrusting = m.thrusting;
    state.overload = behind ? state.overload + 1 : 0;
    if (state.overload > 20 && state.warp > 0) {
      state.overload = 0;
      state.warp--;
      toast('Time warp lowered to ' + WARPS[state.warp] + '× to keep things smooth', 1.8);
    }

    // A hold or orbit confirmation filling up: a rising tick each quarter.
    const hg = m.currentGoal(), need = hg && (hg.type === 'hold' ? hg.hold : (hg.type === 'orbit' || hg.type === 'spread') ? (hg.confirm || 3) : 0);
    const step = need && m.holdTime > 0 ? Math.min(3, Math.floor(4 * m.holdTime / need)) : -1;
    if (step > (state.holdStep == null ? -1 : state.holdStep)) Sound.progress(step);
    state.holdStep = step;
    for (; state.eventsSeen < m.events.length; state.eventsSeen++) {
      const ev = m.events[state.eventsSeen];
      // Each objective but the last (the win has its own fanfare).
      if (ev.type === 'goal' && ev.index < m.level.goals.length - 1) Sound.objective();
      if (ev.type === 'pickup' || ev.type === 'refuel') {
        toast('+' + ev.dv.toFixed(1) + ' Δv ' + (ev.type === 'refuel' ? 'refuelled at ' + m.sys.bodies[ev.body].name : 'collected'), 1.8);
        Sound.pickup();
        confetti(m.ship.x, m.ship.y);
        state.predDirty = true;
      }
      if (ev.type === 'jump') {
        toast('Through the wormhole!', 1.5);
        Sound.warp(1);
        state.trail.push({ t: ev.t, x: m.ship.x, y: m.ship.y, gap: true });
        state.predDirty = true;
      }
    }
    updateCoach(realDt, c);
    if (m.thrusting && !frozen) spawnExhaust(realDt);
    if (m.rotInput && !frozen) spawnRcs(m.rotInput);
    Sound.engine(m.thrusting && !state.paused && !frozen ? state.throttle : 0);
    // Alarm while a crash or zone is close: within 20 s of game time or 4 s
    // of real time, beeping faster in the last few seconds.
    if (state.danger != null && m.status === 'flying' && !m.landed && !frozen) {
      const left = state.danger - m.t, real = left / WARPS[state.warp];
      if (left > 0 && (left < 20 || real < 4)) {
        const urgent = left < 6 || real < 1.5, nowMs = performance.now();
        if (nowMs - (state.alarmAt || 0) > (urgent ? 420 : 800)) { state.alarmAt = nowMs; Sound.alarm(urgent); }
        alarmLesson(m);
      }
    }
    Sound.rcs(!!m.rotInput && !state.paused && !frozen);

    // The Auto frame just switched body: say so once, with how to turn it off.
    if (state.frameMode === 'auto') {
      const f = frameBody();
      if (state.lastAutoFrame != null && f !== state.lastAutoFrame) {
        noteOnce('notedFrame', 'The view now moves with ' + (f < 0 ? 'the stars' : m.sys.bodies[f].name) + ' (Auto frame). To choose the frame yourself, turn off Auto frame in Settings.');
      }
      state.lastAutoFrame = f;
    }
    // Trail (inertial positions, drawn in the current frame).
    const last = state.trail[state.trail.length - 1];
    if (!m.landed && (!last || m.t - last.t > 0.2 * Math.max(1, WARPS[state.warp] / 5))) {
      state.trail.push({ t: m.t, x: m.ship.x, y: m.ship.y });
      if (state.trail.length > 1500) state.trail.shift();
    }

    // Prediction: recompute when burning, or as the coast eats into it.
    const horizon = level.predict * state.predictScale;
    // While burning, the path changes every frame but redrawing it a dozen
    // times a second looks the same and costs far less.
    const now = performance.now();
    if (state.predDirty || !state.pred || m.t - state.predT > horizon * 0.03 || (m.thrusting && !frozen && now - state.predWall > PRED_MS_BURNING)) {
      state.predWall = now;
      computePrediction();
    }

    // An orbit that fits the band but won't really go round: say why, once per try.
    if (m.orbitWarnT != null && m.orbitWarnT !== state.orbitWarnSeen) {
      state.orbitWarnSeen = m.orbitWarnT;
      toast('Not a real orbit yet: ' + m.orbitWarn + '.', 3);
    }
    // The mission can also end outside advance() (e.g. a deploy that dooms the station).
    if (m.status !== 'flying' && !state.endHandled) { state.endHandled = true; onMissionEnd(); }
    if (m.status !== 'flying' && !state.resultShown && performance.now() - state.endTime > state.endDelay) showResult();

    updateParticles(realDt);
    updateCamera(realDt);
    updateHud();
  }

  function computePrediction() {
    const m = state.mission, level = m.level;
    state.predDirty = false;
    state.predT = m.t;
    if (m.landed || m.status !== 'flying') { state.pred = null; return; }
    const horizon = level.predict * state.predictScale;
    // Experimental forces (drag, a sail turning at the current spin) are part
    // of the coast; heating past the limit ends the path (p.burn).
    const p = Phys.predict(m.sys, m.ship, m.t, horizon, { bounds: level.bounds, maxSteps: 8000, ignore: m.ignoreBody, fx: m.coastFx(), heat: true });
    // Closest approach to the active goal.
    const g = m.currentGoal();
    let ca = null;
    if (g) {
      // Escape goals care about the farthest point, everything else the nearest.
      const sign = g.type === 'escape' ? -1 : 1;
      let best = Infinity, bi = -1;
      // A body goal only needs that one body's position at each sample.
      const gi = g.body && !g.lagrange ? m.sys.byId[g.body].index : -1, q = { x: 0, y: 0 }, qp = [0, 0];
      for (let i = 0; i < p.ts.length; i++) {
        if (gi >= 0) { m.sys.posAt(gi, p.ts[i], qp); q.x = qp[0]; q.y = qp[1]; }
        else Object.assign(q, m.goalPoint(g, p.ts[i]));
        const d = Math.hypot(p.xs[i] - q.x, p.ys[i] - q.y);
        if (sign * d < best) { best = sign * d; bi = i; }
      }
      // Shown as altitude above the target's surface (stations and points have none to speak of).
      const R = g.body && !g.lagrange ? m.sys.byId[g.body].radius : 0;
      if (bi > 0) ca = { i: bi, t: p.ts[bi], d: sign * best - (R > 8 ? R : 0), goal: g, far: sign < 0 };
    }
    p.ca = ca;
    p.pickups = new Set();
    for (const b of m.sys.bodies) {
      if (!b.pickup || m.collected.has(b.index)) continue;
      const r2 = (b.radius + 6) ** 2;
      const bp = [0, 0];
      for (let i = 0; i < p.ts.length; i += 1) {
        m.sys.posAt(b.index, p.ts[i], bp);
        if ((p.xs[i] - bp[0]) ** 2 + (p.ys[i] - bp[1]) ** 2 < r2) { p.pickups.add(b.index); break; }
      }
    }
    // First point where the path enters a keep-out zone (zones can move, so
    // check each one where it will be at that moment).
    p.zone = null;
    for (const b of m.sys.bodies) {
      if (!b.keepOut) continue;
      const r2 = b.keepOut * b.keepOut, bp = [0, 0];
      const n = p.zone ? p.zone.i : p.ts.length;
      for (let i = 1; i < n; i++) {
        m.sys.posAt(b.index, p.ts[i], bp);
        if ((p.xs[i] - bp[0]) ** 2 + (p.ys[i] - bp[1]) ** 2 < r2) { p.zone = { i, body: b.index }; break; }
      }
    }
    // Radiation belts: predicted dose along the path, and where it would run out.
    p.dose = 0; p.doseOut = -1;
    const posAtT = (t) => (j) => { const q = [0, 0]; m.sys.posAt(j, t, q); return q; };
    for (const b of m.belts) {
      const bp = [0, 0];
      for (let i = 1; i < p.ts.length && p.doseOut < 0; i++) {
        m.sys.posAt(b.index, p.ts[i], bp);
        const r = Math.hypot(p.xs[i] - bp[0], p.ys[i] - bp[1]);
        if (r >= b.belt.rMin && r <= b.belt.rMax && !m.pocketed(p.xs[i], p.ys[i], p.ts[i], posAtT(p.ts[i]), b.index)) {
          p.dose += (p.ts[i] - p.ts[i - 1]) * (b.belt.rate != null ? b.belt.rate : 1) * m.shieldFactor();
          if (m.dose + p.dose > m.doseLimit) p.doseOut = i;
        }
      }
    }
    // Radiation sources: dose rate at each point (to colour the path) and
    // where the total would pass the limit. A segment is sampled finely
    // enough that a sweeping beam can't slip between samples.
    p.rad = null;
    if (m.sources.length) {
      p.rad = new Float32Array(p.ts.length);
      const buf = m.sys.bodies.map(() => [0, 0]);
      const step = Math.min(1, m.radMaxDt);
      for (let i = 1; i < p.ts.length; i++) {
        const t0 = p.ts[i - 1], dt = p.ts[i] - t0, n = Math.max(1, Math.ceil(dt / step));
        let sum = 0;
        for (let k = 1; k <= n; k++) {
          const f = k / n, t = t0 + dt * f;
          const q = m.radiationAt(p.xs[i - 1] + (p.xs[i] - p.xs[i - 1]) * f, p.ys[i - 1] + (p.ys[i] - p.ys[i - 1]) * f, t, (j) => { m.sys.posAt(j, t, buf[j]); return buf[j]; });
          sum += q.rate;
        }
        // Through the shielding you carry now (if you keep it).
        p.rad[i] = sum / n * m.shieldFactor();
        p.dose += p.rad[i] * dt;
        if (p.doseOut < 0 && m.dose + p.dose > m.doseLimit) p.doseOut = i;
      }
    }
    // Cargo with its own dose limit: the coast path is where it goes if you
    // release it now, so show where it would run out.
    p.cargoOut = -1; p.cargoDose = 0;
    const next = m.canDrop() ? m.cargo[0] : null;
    if (next && next.dose != null) {
      const bp = [0, 0];
      let d = 0;
      for (let i = 1; i < p.ts.length; i++) {
        const dt = p.ts[i] - p.ts[i - 1];
        let rate = p.rad ? p.rad[i] : 0;
        for (const b of m.belts) {
          m.sys.posAt(b.index, p.ts[i], bp);
          const r = Math.hypot(p.xs[i] - bp[0], p.ys[i] - bp[1]);
          if (r >= b.belt.rMin && r <= b.belt.rMax && !m.pocketed(p.xs[i], p.ys[i], p.ts[i], posAtT(p.ts[i]), b.index)) rate += b.belt.rate != null ? b.belt.rate : 1;
        }
        d += rate * dt;
        if (d > next.dose) { p.cargoOut = i; break; }
      }
      p.cargoDose = d;
    }
    // Touchdown speed against the surface (soft landing goals).
    p.impact = p.hit >= 0 ? m.surfaceSpeed(p.hit, p.end, p.tEnd) : 0;
    m.sys.update(m.t);
    state.pred = p;
    // Danger ahead (for the alarm): the path ends in a crash that isn't the
    // goal, or enters a keep-out zone.
    const goodHit = p.hit >= 0 && g && g.type === 'hit' && !g.craft && m.sys.byId[g.body].index === p.hit && m.siteOk(g, p.end.x, p.end.y, p.tEnd) && !(g.maxSpeed && p.impact > g.maxSpeed);
    const tHit = p.hit >= 0 && !goodHit ? p.tEnd : Infinity, tZone = p.zone ? p.ts[p.zone.i] : Infinity;
    const tBurn = p.burn ? p.ts[p.burn.i] : Infinity, tDose = p.doseOut > 0 ? p.ts[p.doseOut] : Infinity;
    const tBad = Math.min(tHit, tZone, tBurn, tDose);
    state.danger = tBad < Infinity ? tBad : null;
    stageFatePreview(m);
  }

  // Where would the spent stage end up if you deployed it now? Only on levels
  // where that matters (something protected, or a zone closed to everything),
  // and not while the engine is firing; a few times a second is plenty.
  function stageFatePreview(m) {
    const guarded = m.sys.bodies.some(b => b.protect || b.zone === 'all');
    if (!guarded || !m.canDeploy() || m.thrusting) { state.stageFate = null; return; }
    const now = performance.now();
    if (state.stageFate && now - state.stageFate.wall < 300) return;
    const s = m.ship, push = 0.4;
    const f = m.debrisFate({ x: s.x, y: s.y, vx: s.vx - push * Math.cos(s.angle), vy: s.vy - push * Math.sin(s.angle) });
    m.sys.update(m.t); // the look-ahead moved the bodies forward; put them back
    const name = f.name;
    const text = f.kind === 'ground' ? 'STAGE NOW → BURNS UP'
      : f.kind === 'gone' ? 'STAGE NOW → LEAVES THE SYSTEM'
      : f.kind === 'safe' ? 'STAGE NOW → SAFE ORBIT'
      : f.kind === 'cross' ? 'STAGE NOW → ORBIT CROSSES ' + (f.zone ? name.toUpperCase() + '\'S ZONE' : name.toUpperCase())
      : f.zone ? 'STAGE NOW → DRIFTS INTO ' + name.toUpperCase() + '\'S ZONE' : 'STAGE NOW → HITS ' + name.toUpperCase();
    state.stageFate = { wall: now, kind: f.kind, text, bad: f.kind === 'cross' || f.kind === 'hit' };
  }

  // Did the ship itself end the mission by hitting its target?
  function shipImpactWin(m) { const g = m.level.goals[m.level.goals.length - 1]; return g.type === 'hit' && !g.craft; }

  // A small buzz on the phone (app only) when a mission ends.
  function haptic(won) { if (settings.haptics) Bridge.haptic(won ? 'success' : 'heavy'); }

  function onMissionEnd() {
    const m = state.mission;
    haptic(m.status === 'won');
    if (m.status === 'won') Sound.win(); else if (m.status === 'crashed') Sound.crash(); else Sound.fail();
    state.endTime = performance.now();
    state.endDelay = 1600;
    // A spent stage doomed to hit something: pull back and let the player see
    // the crossing orbits before the result card covers them.
    if (m.debris.some(d => d.fate && d.fate.kind === 'cross')) { state.endDelay = 4500; if (settings.autoZoom) overview(true); toast('⚠ ' + m.message, 4.5); }
    state.warp = 0;
    if (m.status === 'crashed' || (m.status === 'won' && shipImpactWin(m))) {
      explode(m.ship.x, m.ship.y, m.status === 'won' ? '#9cf7c4' : '#ffb35a');
    }
    if (m.status === 'won') confetti(m.ship.x, m.ship.y);
  }

  function updateCamera(dt) {
    const c = state.cam, m = state.mission;
    const k = 1 - Math.exp(-dt * 6);
    if (c.follow) { c.tx = m.ship.x; c.ty = m.ship.y; }
    // When following, track the ship rigidly so it never lags at high warp.
    if (c.follow) { c.x = c.tx; c.y = c.ty; }
    else { c.x += (c.tx - c.x) * k; c.y += (c.ty - c.y) * k; }
    c.zoom += (c.tzoom - c.zoom) * k;
  }

  // ------------------------------------------------------------ particles
  function spawnExhaust(dt) {
    const s = state.mission.ship;
    // An ion engine's exhaust is a faint blue trickle, not a flame.
    if (state.mission.level.ship.ion) {
      if (Math.random() < 0.5) state.particles.push({ x: s.x - Math.cos(s.angle) * 7 / state.cam.zoom, y: s.y - Math.sin(s.angle) * 7 / state.cam.zoom, vx: -Math.cos(s.angle) * 30 / state.cam.zoom, vy: -Math.sin(s.angle) * 30 / state.cam.zoom, life: 0.5, age: 0, size: 1.5, color: '#8fc0ff' });
      return;
    }
    const n = Math.ceil(60 * dt * state.throttle) + 1;
    const z = state.cam.zoom;
    for (let i = 0; i < n; i++) {
      const a = s.angle + Math.PI + (Math.random() - 0.5) * 0.5;
      const sp = (40 + Math.random() * 60) / z;
      state.particles.push({
        x: s.x - Math.cos(s.angle) * 7 / z, y: s.y - Math.sin(s.angle) * 7 / z,
        vx: Math.cos(a) * sp, vy: Math.sin(a) * sp,
        life: 0.35 + Math.random() * 0.25, age: 0, size: 2 + Math.random() * 2.5, kind: 'fire',
      });
    }
  }
  function spawnRcs(dir) {
    const s = state.mission.ship, z = state.cam.zoom, r = Skins.RCS[myLook().rcs];
    for (const side of [1, -1]) {
      const fwd = side; // nose and tail fire opposite ways
      const ox = Math.cos(s.angle) * 6 * fwd / z, oy = Math.sin(s.angle) * 6 * fwd / z;
      const a = s.angle + Math.PI / 2 * -dir * fwd;
      state.particles.push({
        x: s.x + ox, y: s.y + oy, vx: Math.cos(a) * 50 / z, vy: Math.sin(a) * 50 / z,
        life: r.life, age: 0, size: r.size, kind: 'rcs',
      });
    }
  }
  function explode(x, y, color) {
    const z = state.cam.zoom;
    for (let i = 0; i < 90; i++) {
      const a = Math.random() * TAU, sp = (20 + Math.random() * 120) / z;
      state.particles.push({ x, y, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp, life: 0.6 + Math.random() * 1.2, age: 0, size: 2 + Math.random() * 3, kind: 'boom', color });
    }
  }
  function confetti(x, y) {
    const z = state.cam.zoom, cols = ['#7cf7d4', '#ffd166', '#f78cff', '#8cb8ff'];
    for (let i = 0; i < 70; i++) {
      const a = Math.random() * TAU, sp = (30 + Math.random() * 90) / z;
      state.particles.push({ x, y, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp, life: 1.2 + Math.random(), age: 0, size: 2.5, kind: 'conf', color: cols[i % 4] });
    }
  }
  function updateParticles(dt) {
    const ps = state.particles;
    for (const p of ps) { p.age += dt; p.x += p.vx * dt; p.y += p.vy * dt; p.vx *= 0.98; p.vy *= 0.98; }
    state.particles = ps.filter(p => p.age < p.life);
  }

  // ---------------------------------------------------------------- render
  function render(dt) {
    ctx.setTransform(DPR, 0, 0, DPR, 0, 0);
    ctx.fillStyle = '#05060d';
    ctx.fillRect(0, 0, W, H);
    if (state.mission && state.screen !== 'menu') drawBackdrop(state.mission.level);
    drawStars();
    if (!state.mission || state.screen === 'menu') { drawMenuBackdrop(); return; }
    const m = state.mission, sys = m.sys;
    sys.update(m.t);
    const F = frameBody();
    const fx = F >= 0 ? sys.px[F] : 0, fy = F >= 0 ? sys.py[F] : 0;
    // Display transform for a world point recorded at time t.
    const fp = [0, 0];
    const disp = (x, y, t) => {
      if (F < 0) return w2s(x, y);
      sys.posAt(F, t, fp);
      return w2s(x - fp[0] + fx, y - fp[1] + fy);
    };

    drawRails();
    drawGoals();
    drawRadiation();
    drawTrail(disp);
    drawPrediction(disp);
    drawCrafts(disp);
    sys.update(m.t);
    drawBodies();
    drawParticles();
    drawShip();
    drawNavMarkers();
    drawEdgeIndicator();
    drawGuide();
  }

  function drawStars() {
    const c = state.cam;
    for (const s of state.stars) {
      const x = ((s.x * W * 1.3 - c.x * c.zoom * 0.02 * s.z) % W + W) % W;
      const y = ((s.y * H * 1.3 + c.y * c.zoom * 0.02 * s.z) % H + H) % H;
      ctx.globalAlpha = s.b * 0.8;
      ctx.fillStyle = s.c;
      ctx.fillRect(x, y, s.z * 1.6, s.z * 1.6);
    }
    ctx.globalAlpha = 1;
  }

  // World backdrops. World 2 (Payloads) flies through a green nebula with
  // distant planets: busy space, places to deliver things to. World 3
  // (No-Fly Zones) is a warmer, ember-red nebula, the colour of its zones.
  // The picture is painted once per level and screen size into an offscreen
  // canvas, then drifts very slightly with the camera.
  const THEMES = {
    nebula: {
      base: ['#04110f', '#050b10', '#070612'],
      hues: [[60, 200, 140], [90, 220, 120], [40, 170, 170], [150, 230, 110], [120, 90, 200], [200, 80, 170]],
      dust: '2,6,8', glint: '200,255,220', rim: '160,240,200',
      planets: [['#3f8f7a', '#1b4a44', '#9fe0c0'], ['#8a7fd0', '#2e2a5a', '#c8c0ff'], ['#c9a46a', '#5a4022', '#ffe0a8'], ['#5fa0c8', '#1e3a5a', '#bfe4ff']],
    },
    // World 4 (Pulsar): a cold violet and blue nebula, the pulsar's colours.
    pulsar: {
      base: ['#07061a', '#050714', '#0a0616'],
      hues: [[150, 120, 255], [110, 140, 255], [190, 130, 240], [90, 180, 255], [230, 150, 210], [120, 220, 230]],
      dust: '3,3,10', glint: '225,215,255', rim: '200,190,255',
      planets: [['#7f8ad8', '#262a5a', '#d0d4ff'], ['#b48ad8', '#3a2258', '#f0d0ff'], ['#6aa8c8', '#1e3a52', '#c8ecff'], ['#c9a46a', '#5a4022', '#ffe0a8']],
    },
    ember: {
      base: ['#140806', '#0c0608', '#08060f'],
      hues: [[230, 110, 60], [220, 70, 60], [240, 160, 70], [200, 90, 110], [110, 80, 190], [80, 140, 200]],
      dust: '8,3,4', glint: '255,220,190', rim: '255,190,150',
      planets: [['#c9744a', '#4a1e14', '#ffc6a0'], ['#8a7fd0', '#2e2a5a', '#c8c0ff'], ['#d8b67a', '#5a4022', '#ffe8c0'], ['#a85a6a', '#3a1620', '#ffb8c8']],
    },
  };
  const backdrop = { key: '', canvas: null };
  function drawBackdrop(L) {
    const w = WORLDS.find(x => x.n === worldOf(L));
    if (!w || !THEMES[w.theme]) return;
    const M = 0.06; // drift margin, as a fraction of the screen
    const key = [W, H, DPR, L.id].join(':');
    if (backdrop.key !== key) { backdrop.canvas = paintNebula(Math.ceil(W * (1 + 2 * M)), Math.ceil(H * (1 + 2 * M)), seedOf(L.id), THEMES[w.theme]); backdrop.key = key; }
    const c = state.cam, k = 0.004;
    const ox = Math.max(-1, Math.min(1, -c.x * c.zoom * k / (W * M))) * W * M;
    const oy = Math.max(-1, Math.min(1, c.y * c.zoom * k / (H * M))) * H * M;
    ctx.drawImage(backdrop.canvas, -W * M + ox, -H * M + oy, backdrop.canvas.width / DPR, backdrop.canvas.height / DPR);
  }

  function seedOf(str) { let h = 2166136261; for (const ch of str) h = Math.imul(h ^ ch.charCodeAt(0), 16777619); return (h >>> 0) % 2147483646 + 1; }

  function paintNebula(w, h, seed, th) {
    const cv = document.createElement('canvas');
    cv.width = Math.ceil(w * DPR); cv.height = Math.ceil(h * DPR);
    const g = cv.getContext('2d');
    g.scale(DPR, DPR);
    let x = seed;
    const rnd = () => (x = (x * 16807) % 2147483647) / 2147483647;
    const base = g.createLinearGradient(0, 0, w, h);
    base.addColorStop(0, th.base[0]); base.addColorStop(0.55, th.base[1]); base.addColorStop(1, th.base[2]);
    g.fillStyle = base; g.fillRect(0, 0, w, h);
    // Glowing gas along a wandering band across the screen.
    const ang = rnd() * Math.PI, cx = w * (0.35 + rnd() * 0.3), cy = h * (0.35 + rnd() * 0.3);
    const ux = Math.cos(ang), uy = Math.sin(ang), span = Math.hypot(w, h) * 0.6, S = Math.min(w, h);
    const hues = th.hues;
    g.globalCompositeOperation = 'lighter';
    for (let i = 0; i < 70; i++) {
      const t = (rnd() * 2 - 1) * span, off = (rnd() + rnd() + rnd() - 1.5) * S * 0.35;
      const px = cx + ux * t - uy * off + Math.sin(t / span * 5 + seed) * S * 0.12, py = cy + uy * t + ux * off;
      const r = S * (0.08 + rnd() * 0.3);
      const col = hues[rnd() < 0.82 ? Math.floor(rnd() * 4) : 4 + Math.floor(rnd() * 2)];
      const a = 0.035 + rnd() * 0.06;
      const gr = g.createRadialGradient(px, py, 0, px, py, r);
      gr.addColorStop(0, `rgba(${col[0]},${col[1]},${col[2]},${a})`);
      gr.addColorStop(0.5, `rgba(${col[0]},${col[1]},${col[2]},${a * 0.4})`);
      gr.addColorStop(1, `rgba(${col[0]},${col[1]},${col[2]},0)`);
      g.fillStyle = gr; g.beginPath(); g.arc(px, py, r, 0, TAU); g.fill();
    }
    // Dark dust lanes.
    g.globalCompositeOperation = 'source-over';
    for (let i = 0; i < 18; i++) {
      const t = (rnd() * 2 - 1) * span, off = (rnd() - 0.5) * S * 0.2;
      const px = cx + ux * t - uy * off, py = cy + uy * t + ux * off, r = S * (0.04 + rnd() * 0.12);
      const gr = g.createRadialGradient(px, py, 0, px, py, r);
      gr.addColorStop(0, `rgba(${th.dust},0.35)`); gr.addColorStop(1, `rgba(${th.dust},0)`);
      g.fillStyle = gr; g.beginPath(); g.arc(px, py, r, 0, TAU); g.fill();
    }
    // Faint embedded stars, brighter where the gas is.
    for (let i = 0; i < 260; i++) {
      const px = rnd() * w, py = rnd() * h, b = rnd();
      g.fillStyle = `rgba(${b < 0.2 ? th.glint : '255,255,255'},${0.15 + b * 0.35})`;
      g.fillRect(px, py, b > 0.93 ? 1.6 : 1, b > 0.93 ? 1.6 : 1);
    }
    // Distant planets: one big world low in a corner, a ringed one, a small moon.
    const corner = rnd() < 0.5 ? 1 : -1;
    paintPlanet(g, w * (corner > 0 ? 0.88 : 0.12), h * (0.86 + rnd() * 0.1), S * (0.2 + rnd() * 0.08), rnd, { ring: false, th });
    paintPlanet(g, w * (corner > 0 ? 0.12 + rnd() * 0.12 : 0.76 + rnd() * 0.12), h * (0.14 + rnd() * 0.18), S * (0.035 + rnd() * 0.025), rnd, { ring: true, th });
    paintPlanet(g, w * (0.4 + rnd() * 0.25), h * (0.08 + rnd() * 0.12), S * 0.012, rnd, { ring: false, plain: true, th });
    return cv;
  }

  function paintPlanet(g, px, py, r, rnd, o) {
    const pal = o.th.planets;
    const [mid, dark, lite] = pal[Math.floor(rnd() * pal.length)];
    const lx = -0.5, ly = -0.6; // light comes from the upper left
    g.save();
    g.globalAlpha = 0.42;
    if (o.ring) {
      g.strokeStyle = 'rgba(220,230,210,0.35)'; g.lineWidth = Math.max(1, r * 0.18);
      g.beginPath(); g.ellipse(px, py, r * 2.1, r * 0.55, -0.35, Math.PI, TAU); g.stroke();
    }
    const body = g.createRadialGradient(px + lx * r * 0.5, py + ly * r * 0.5, r * 0.1, px, py, r);
    body.addColorStop(0, lite); body.addColorStop(0.45, mid); body.addColorStop(1, dark);
    g.fillStyle = body; g.beginPath(); g.arc(px, py, r, 0, TAU); g.fill();
    if (!o.plain) {
      // Soft cloud bands, clipped to the disc.
      g.save(); g.beginPath(); g.arc(px, py, r, 0, TAU); g.clip();
      for (let i = 0; i < 7; i++) {
        const y = py - r + (i + rnd()) * (2 * r / 7);
        g.fillStyle = `rgba(255,255,255,${0.03 + rnd() * 0.05})`;
        g.fillRect(px - r, y, 2 * r, r * (0.05 + rnd() * 0.12));
      }
      // Night side.
      const night = g.createRadialGradient(px + lx * r * 0.7, py + ly * r * 0.7, r * 0.6, px + lx * r * 0.2, py + ly * r * 0.2, r * 1.6);
      night.addColorStop(0, 'rgba(0,0,0,0)'); night.addColorStop(1, 'rgba(0,4,6,0.85)');
      g.fillStyle = night; g.fillRect(px - r, py - r, 2 * r, 2 * r);
      g.restore();
      // Thin atmosphere rim.
      g.strokeStyle = `rgba(${o.th.rim},0.25)`; g.lineWidth = Math.max(1, r * 0.03);
      g.beginPath(); g.arc(px, py, r, Math.PI * 0.85, Math.PI * 1.75); g.stroke();
    }
    if (o.ring) {
      g.strokeStyle = 'rgba(220,230,210,0.45)'; g.lineWidth = Math.max(1, r * 0.18);
      g.beginPath(); g.ellipse(px, py, r * 2.1, r * 0.55, -0.35, 0, Math.PI); g.stroke();
    }
    g.restore();
  }

  function drawMenuBackdrop() {
    // Decorative orbiting dots behind the menu.
    const t = performance.now() / 1000, cx = W / 2, cy = H * 0.55;
    ctx.strokeStyle = 'rgba(120,160,255,0.08)';
    ctx.lineWidth = 1;
    for (const r of [140, 230, 340, 470]) { ctx.beginPath(); ctx.arc(cx, cy, r, 0, TAU); ctx.stroke(); }
    const g = ctx.createRadialGradient(cx, cy, 0, cx, cy, 60);
    g.addColorStop(0, 'rgba(255,207,90,0.5)'); g.addColorStop(1, 'rgba(255,207,90,0)');
    ctx.fillStyle = g; ctx.beginPath(); ctx.arc(cx, cy, 60, 0, TAU); ctx.fill();
    [[140, 0.5, '#4f8fe0'], [230, 0.28, '#d9694a'], [340, 0.16, '#d8b67a'], [470, 0.09, '#9fe0f0']].forEach(([r, w, col], i) => {
      const a = t * w + i * 1.7;
      ctx.fillStyle = col; ctx.beginPath(); ctx.arc(cx + r * Math.cos(a), cy + r * Math.sin(a), 5, 0, TAU); ctx.fill();
    });
  }

  function drawRails() {
    const sys = state.mission.sys;
    ctx.lineWidth = 1;
    for (const r of state.rails) {
      const b = sys.bodies[r.body];
      const cx = sys.nx[r.parent], cy = sys.ny[r.parent];
      ctx.strokeStyle = b.kind === 'station' ? 'rgba(230,230,240,0.18)' : hexA(b.color, 0.22);
      ctx.setLineDash(b.kind === 'comet' ? [4, 6] : []);
      ctx.beginPath();
      r.pts.forEach(([x, y], i) => {
        const [sx, sy] = w2s(cx + x, cy + y);
        if (i) ctx.lineTo(sx, sy); else ctx.moveTo(sx, sy);
      });
      ctx.stroke();
    }
    ctx.setLineDash([]);
  }

  function drawGoals() {
    const m = state.mission, sys = m.sys, z = state.cam.zoom;
    const t = performance.now() / 1000;
    m.level.goals.forEach((g, gi) => {
      const done = gi < m.goalIndex || m.done.has(gi), active = gi === m.goalIndex;
      if (done) return;
      const p = m.goalPoint(g);
      const [sx, sy] = w2s(p.x, p.y);
      const alpha = active ? 1 : 0.4;
      if (g.type === 'orbit' || g.type === 'spread') {
        ctx.fillStyle = `rgba(124,247,212,${0.07 * alpha})`;
        ctx.beginPath();
        ctx.arc(sx, sy, g.rMax * z, 0, TAU); ctx.arc(sx, sy, g.rMin * z, 0, TAU, true);
        ctx.fill();
        ctx.strokeStyle = `rgba(124,247,212,${0.45 * alpha})`;
        ctx.setLineDash([6, 6]);
        ctx.beginPath(); ctx.arc(sx, sy, g.rMax * z, 0, TAU); ctx.stroke();
        ctx.beginPath(); ctx.arc(sx, sy, g.rMin * z, 0, TAU); ctx.stroke();
        ctx.setLineDash([]);
      } else if (g.type === 'escape') {
        ctx.strokeStyle = `rgba(247,140,255,${0.55 * alpha})`;
        ctx.lineWidth = 1.5;
        ctx.setLineDash([10, 8]); ctx.lineDashOffset = -t * 15;
        ctx.beginPath(); ctx.arc(sx, sy, g.r * z, 0, TAU); ctx.stroke();
        ctx.setLineDash([]); ctx.lineDashOffset = 0; ctx.lineWidth = 1;
        label(g.label || 'Escape', sx, sy - g.r * z - 8, `rgba(247,140,255,${alpha})`);
      } else if (g.type === 'reach' || g.type === 'rendezvous' || g.type === 'hold') {
        const r = (g.type === 'rendezvous' ? g.dist : g.r) * z;
        ctx.strokeStyle = `rgba(247,140,255,${0.7 * alpha})`;
        ctx.lineWidth = 1.5;
        ctx.setLineDash([8, 6]);
        ctx.lineDashOffset = -t * 20;
        ctx.beginPath(); ctx.arc(sx, sy, Math.max(r, 6), 0, TAU); ctx.stroke();
        ctx.setLineDash([]); ctx.lineDashOffset = 0;
        if (!g.body) {
          // Jump gate: rotating ring.
          ctx.strokeStyle = `rgba(247,140,255,${0.35 * alpha})`;
          for (let k = 0; k < 3; k++) {
            ctx.beginPath(); ctx.arc(sx, sy, Math.max(r * (0.35 + k * 0.18), 3), t * (k + 1) * 0.7, t * (k + 1) * 0.7 + 4); ctx.stroke();
          }
        }
        if (g.label) label(g.label, sx, sy - Math.max(r, 6) - 8, `rgba(247,140,255,${alpha})`);
        ctx.lineWidth = 1;
      } else if (g.type === 'hit' && g.site) {
        // Landing strip painted on the (spinning) surface.
        const b = sys.bodies[p.body], R = b.radius * z;
        const a = g.site.angle + b.spin * m.t;
        ctx.strokeStyle = active ? '#7cf7d4' : 'rgba(124,247,212,0.4)';
        ctx.lineWidth = Math.max(3, R * 0.08);
        ctx.beginPath(); ctx.arc(sx, sy, R + ctx.lineWidth / 2, -a - g.site.width / 2, -a + g.site.width / 2); ctx.stroke();
        ctx.lineWidth = 1;
        const fx = sx + Math.cos(a) * (R + 4), fy = sy - Math.sin(a) * (R + 4);
        ctx.strokeStyle = '#7cf7d4';
        ctx.beginPath(); ctx.moveTo(fx, fy); ctx.lineTo(fx + Math.cos(a) * 14, fy - Math.sin(a) * 14); ctx.stroke();
        label(g.label || 'Landing zone', fx + Math.cos(a) * 30, fy - Math.sin(a) * 30, '#7cf7d4');
      } else if (g.type === 'hit' && active) {
        const b = sys.bodies[p.body];
        const r = b.radius * z + 8 + Math.sin(t * 4) * 3;
        ctx.strokeStyle = 'rgba(247,140,255,0.8)';
        ctx.lineWidth = 1.5;
        for (let k = 0; k < 4; k++) {
          const a = k * Math.PI / 2 + t * 0.5;
          ctx.beginPath(); ctx.arc(sx, sy, r, a - 0.3, a + 0.3); ctx.stroke();
        }
        ctx.lineWidth = 1;
      }
    });
  }

  // Where the ship has been, in the pilot's trail skin.
  function drawTrail(disp) {
    const tr = state.trail;
    if (tr.length < 2) return;
    const pts = [];
    for (const p of tr) { if (p.gap) pts.push(null); pts.push(disp(p.x, p.y, p.t)); }
    const s = state.mission.ship;
    pts.push(w2s(s.x, s.y));
    Skins.drawTrail(ctx, pts, Skins.TRAIL[myLook().trail], performance.now() / 1000);
  }

  function drawPrediction(disp) {
    const p = state.pred, m = state.mission;
    if (!p) return;
    // Only draw the part still ahead of us.
    let i0 = 0;
    while (i0 < p.ts.length - 1 && p.ts[i0 + 1] <= m.t) i0++;
    ctx.lineWidth = 1.6;
    ctx.setLineDash([7, 6]);
    // On a tether the path shown is where you'd go if you let go now.
    const grad = m.thrusting ? 'rgba(255,220,120,0.9)' : m.tether ? 'rgba(124,247,212,0.85)' : 'rgba(125,200,255,0.85)';
    ctx.strokeStyle = grad;
    ctx.beginPath();
    const [s0x, s0y] = w2s(m.ship.x, m.ship.y);
    ctx.moveTo(s0x, s0y);
    let lx = s0x, ly = s0y;
    // The path turns red where it would enter a keep-out zone.
    const zi = p.zone && p.zone.i > i0 ? p.zone.i : -1;
    const jumps = p.jumps && p.jumps.length ? new Set(p.jumps) : null;
    for (let i = i0 + 1; i < p.ts.length; i++) {
      const [sx, sy] = disp(p.xs[i], p.ys[i], p.ts[i]);
      if (jumps && jumps.has(i)) {
        // Through a wormhole: the path picks up again at the other mouth.
        ctx.stroke(); ctx.beginPath(); ctx.moveTo(sx, sy); lx = sx; ly = sy;
        continue;
      }
      if (i === zi) {
        ctx.lineTo(sx, sy); ctx.stroke();
        ctx.strokeStyle = 'rgba(255,107,107,0.85)';
        ctx.beginPath(); ctx.moveTo(sx, sy); lx = sx; ly = sy;
        continue;
      }
      if (Math.abs(sx - lx) + Math.abs(sy - ly) < 2 && i < p.ts.length - 1) continue;
      ctx.lineTo(sx, sy); lx = sx; ly = sy;
    }
    ctx.stroke();
    ctx.setLineDash([]);
    // Radiation along the path: a glowing overlay, brighter where the dose
    // rate is higher (relative to the strongest point ahead).
    if (p.rad) {
      let top = 0;
      for (let i = i0 + 1; i < p.ts.length; i++) top = Math.max(top, p.rad[i]);
      if (top > 0) {
        ctx.lineWidth = 3.2; ctx.lineCap = 'round';
        let [px, py] = w2s(m.ship.x, m.ship.y);
        for (let i = i0 + 1; i < p.ts.length; i++) {
          const [sx, sy] = disp(p.xs[i], p.ys[i], p.ts[i]);
          if (p.rad[i] > 0) {
            ctx.strokeStyle = `rgba(255,${Math.round(150 - 90 * p.rad[i] / top)},60,${(0.35 + 0.55 * p.rad[i] / top).toFixed(2)})`;
            ctx.beginPath(); ctx.moveTo(px, py); ctx.lineTo(sx, sy); ctx.stroke();
          }
          px = sx; py = sy;
        }
        ctx.lineWidth = 1; ctx.lineCap = 'butt';
      }
    }

    const sys = m.sys;
    // Keep-out warning: where the zone will be when the path meets it.
    if (zi > 0) {
      const b = sys.bodies[p.zone.body], bp = [0, 0], t = p.ts[zi];
      sys.posAt(b.index, t, bp);
      const [gx, gy] = disp(bp[0], bp[1], t), [sx, sy] = disp(p.xs[zi], p.ys[zi], t);
      ctx.strokeStyle = 'rgba(255,107,107,0.6)';
      ctx.setLineDash([3, 5]);
      ctx.beginPath(); ctx.arc(gx, gy, b.keepOut * state.cam.zoom, 0, TAU); ctx.stroke();
      ctx.setLineDash([]);
      ctx.fillStyle = '#ff6b6b';
      ctx.beginPath(); ctx.arc(sx, sy, 3.5, 0, TAU); ctx.fill();
      label('KEEP OUT · ' + fmtT(t - m.t), sx, sy - 14, '#ff7a7a');
    }
    // Burning up in an atmosphere, or running out of radiation dose.
    const cargoName = p.cargoOut > 0 && m.cargo[0] ? m.cargo[0].name.toUpperCase() + ' DOSE LIMIT' : '';
    for (const [i, text] of [[p.burn ? p.burn.i : -1, 'BURNS UP'], [p.doseOut, 'DOSE LIMIT'], [p.cargoOut, cargoName]]) {
      if (i <= i0) continue;
      const [sx, sy] = disp(p.xs[i], p.ys[i], p.ts[i]);
      ctx.strokeStyle = '#ff5a5a'; ctx.lineWidth = 2;
      ctx.beginPath(); ctx.moveTo(sx - 6, sy - 6); ctx.lineTo(sx + 6, sy + 6); ctx.moveTo(sx + 6, sy - 6); ctx.lineTo(sx - 6, sy + 6); ctx.stroke();
      ctx.lineWidth = 1;
      label(text + ' · ' + fmtT(p.ts[i] - m.t), sx, sy - 14, '#ff7a7a');
    }
    if (m.tether) {
      const [sx, sy] = w2s(m.ship.x, m.ship.y);
      label('PATH IF RELEASED NOW', sx, sy + 30, '#7cf7d4');
    }
    // Impact marker.
    if (p.hit >= 0) {
      const [sx, sy] = disp(p.end.x, p.end.y, p.tEnd);
      // With cargo aboard that still has to hit something, the coast path is a
      // release preview for the next item in the hold.
      // A spent stage with a landing goal previews the same way before deploying.
      const g = m.currentGoal(), next = m.canDrop() ? m.cargo[0] : m.canDeploy() ? m.stageSpec : null;
      const dropGoal = next && next.id && m.level.goals.find((q, j) => j >= m.goalIndex && !m.done.has(j) && q.craft === next.id && q.type === 'hit');
      const preview = !!dropGoal;
      const tg = preview ? dropGoal : g && !g.craft ? g : null;
      // A stage that would come down inside a zone closed to everything isn't a good drop.
      const zoned = preview && !m.canDrop() && state.stageFate && state.stageFate.bad;
      const fast = tg && tg.maxSpeed && p.impact > tg.maxSpeed;
      const good = !zoned && !fast && tg && tg.type === 'hit' && sys.byId[tg.body].index === p.hit && m.siteOk(tg, p.end.x, p.end.y, p.tEnd);
      ctx.strokeStyle = good ? '#7cf7d4' : '#ff5a5a';
      ctx.lineWidth = 2;
      ctx.beginPath(); ctx.moveTo(sx - 6, sy - 6); ctx.lineTo(sx + 6, sy + 6); ctx.moveTo(sx + 6, sy - 6); ctx.lineTo(sx - 6, sy + 6); ctx.stroke();
      const missedSite = !good && tg && tg.site && sys.byId[tg.body].index === p.hit;
      // Soft landings show the touchdown speed against the limit.
      const spd = tg && tg.maxSpeed && sys.byId[tg.body].index === p.hit ? ' · ' + p.impact.toFixed(1) + ' k/s' + (fast ? ' TOO FAST' : '') : '';
      const what = sys.bodies[p.hit].horizon ? 'EVENT HORIZON ' : good ? (spd ? 'TOUCHDOWN ' : 'IMPACT ') : missedSite ? 'OFF TARGET ' : 'CRASH ';
      label((preview ? (m.canDrop() ? 'DROP NOW → ' : 'DEPLOY NOW → ') : '') + what + sys.bodies[p.hit].name + spd + ' · ' + fmtT(p.tEnd - m.t), sx, sy - 14, good ? '#7cf7d4' : '#ff7a7a');
      ctx.lineWidth = 1;
    }
    // Where the spent stage would end up if deployed now.
    if (state.stageFate) {
      const [sx, sy] = w2s(m.ship.x, m.ship.y);
      label(state.stageFate.text, sx, sy + 30, state.stageFate.bad ? '#ff7a7a' : state.stageFate.kind === 'ground' ? '#7cf7d4' : '#9fb3d8');
    }
    // Closest approach + ghost of the target at that moment.
    const ca = p.ca;
    if (ca && ca.t > m.t && !(p.hit >= 0 && ca.i >= p.ts.length - 2)) {
      const [sx, sy] = disp(p.xs[ca.i], p.ys[ca.i], ca.t);
      const q = m.goalPoint(ca.goal, ca.t);
      const [gx, gy] = disp(q.x, q.y, ca.t);
      ctx.strokeStyle = 'rgba(247,140,255,0.8)';
      ctx.setLineDash([3, 4]);
      ctx.beginPath(); ctx.moveTo(sx, sy); ctx.lineTo(gx, gy); ctx.stroke();
      ctx.setLineDash([]);
      if (q.body >= 0) {
        const b = sys.bodies[q.body];
        ctx.strokeStyle = hexA(b.color, 0.7);
        ctx.setLineDash([4, 4]);
        ctx.beginPath(); ctx.arc(gx, gy, Math.max(b.radius * state.cam.zoom, 4), 0, TAU); ctx.stroke();
        ctx.setLineDash([]);
      }
      ctx.fillStyle = '#f78cff';
      ctx.beginPath(); ctx.arc(sx, sy, 3.5, 0, TAU); ctx.fill();
      label((ca.far ? 'farthest ' : 'closest ') + ca.d.toFixed(0) + ' k · ' + fmtT(ca.t - m.t), sx, sy + 16, '#f78cff');
    }
  }

  function drawBodies() {
    const sys = state.mission.sys, z = state.cam.zoom;
    for (const b of sys.bodies) {
      if (b.hidden || b.radius <= 0) continue;
      const [sx, sy] = w2s(sys.px[b.index], sys.py[b.index]);
      const r = Math.max(b.radius * z, b.kind === 'station' ? 0 : 2.5);
      // Rings around a body (belt, air, rope reach, horizon) can be on screen when the body isn't.
      const reach = Math.max(b.radius, b.belt ? Math.max(...[].concat(b.belt).map(q => q.rMax)) : 0, b.atmosphere ? b.radius + b.atmosphere.height : 0, b.tether ? b.tether.length : 0, b.pw ? 3 * b.pw : 0) * z;
      if (sx < -reach - 200 || sx > W + reach + 200 || sy < -reach - 200 || sy > H + reach + 200) continue;
      if (b.belt) for (const bt of [].concat(b.belt)) drawBelt(sx, sy, b, bt);
      if (b.atmosphere) drawAtmosphere(sx, sy, b);
      if (b.kind === 'wormhole') { drawWormhole(sx, sy, r, b); continue; }
      if (b.tether) { drawAnchor(sx, sy, b); continue; }
      if (b.keepOut) {
        // Keep-out zone: a red dashed fence the ship must stay outside. A
        // zone closed to everything (cargo and spent stages too) is amber,
        // with a solid inner ring.
        const kr = b.keepOut * z, all = b.zone === 'all';
        const rgb = all ? '255,170,70' : '255,107,107';
        ctx.fillStyle = all ? 'rgba(255,170,70,0.08)' : 'rgba(255,90,90,0.05)'; ctx.beginPath(); ctx.arc(sx, sy, kr, 0, TAU); ctx.fill();
        ctx.strokeStyle = 'rgba(' + rgb + ',0.6)'; ctx.setLineDash([5, 5]); ctx.lineDashOffset = -performance.now() / 120;
        ctx.beginPath(); ctx.arc(sx, sy, kr, 0, TAU); ctx.stroke();
        ctx.setLineDash([]); ctx.lineDashOffset = 0;
        if (all && kr > 8) { ctx.strokeStyle = 'rgba(' + rgb + ',0.25)'; ctx.beginPath(); ctx.arc(sx, sy, kr - 3, 0, TAU); ctx.stroke(); }
        if (b.kind === 'rock') drawDebris(sx, sy, b);
        if (kr > 30) label((b.kind === 'rock' ? 'DEBRIS · ' : '') + (all ? 'KEEP OUT · ALL CRAFT' : 'KEEP OUT'), sx, sy - kr - 8, 'rgba(' + rgb + ',0.85)');
      }
      if (b.kind === 'station') { drawStation(sx, sy, b); if (b.depot) drawDepot(sx, sy, b); continue; }
      if (b.kind === 'rock') { drawRock(sx, sy, r, b); continue; }
      if (b.pickup) { if (!state.mission.collected.has(b.index)) drawCanister(sx, sy, b); continue; }
      if (b.kind === 'blackhole') { drawBlackHole(sx, sy, r, b); continue; }
      // Strong gravity round a neutron star or pulsar: the same dashed ring
      // a black hole has, where orbits stop being stable.
      if (b.pw) {
        const ru = 3 * b.pw * z;
        ctx.strokeStyle = 'rgba(255,140,90,0.45)'; ctx.setLineDash([4, 6]); ctx.lineDashOffset = performance.now() / 1000 * 8;
        ctx.beginPath(); ctx.arc(sx, sy, ru, 0, TAU); ctx.stroke();
        ctx.setLineDash([]); ctx.lineDashOffset = 0;
        if (ru > 40) label('NO STABLE ORBITS INSIDE', sx, sy - ru - 8, 'rgba(255,160,110,0.85)');
      }
      const isStar = b.kind === 'star' || b.kind === 'pulsar' || (b.gm >= 30000 && /#ff/.test(b.color));
      if (b.kind === 'comet') drawCometTail(b, sx, sy, r);
      // Glow / atmosphere.
      const glowR = r * (isStar ? 3.2 : 1.35);
      const gl = ctx.createRadialGradient(sx, sy, r * 0.8, sx, sy, glowR);
      gl.addColorStop(0, hexA(b.color, isStar ? 0.55 : 0.25)); gl.addColorStop(1, hexA(b.color, 0));
      ctx.fillStyle = gl; ctx.beginPath(); ctx.arc(sx, sy, glowR, 0, TAU); ctx.fill();
      // Body, lit from the upper left.
      const g = ctx.createRadialGradient(sx - r * 0.4, sy - r * 0.4, r * 0.1, sx, sy, r);
      g.addColorStop(0, isStar ? '#fffbe8' : shade(b.color, 1.35));
      g.addColorStop(0.7, b.color);
      g.addColorStop(1, isStar ? b.color : shade(b.color, 0.45));
      ctx.fillStyle = g; ctx.beginPath(); ctx.arc(sx, sy, r, 0, TAU); ctx.fill();
      // Spin markers so rotation is visible.
      if (b.spin && r > 8) {
        ctx.strokeStyle = 'rgba(0,0,0,0.25)'; ctx.lineWidth = Math.max(1, r * 0.08);
        const a0 = b.spin * state.mission.t;
        for (let k = 0; k < 3; k++) {
          const a = a0 + k * TAU / 3;
          ctx.beginPath(); ctx.arc(sx + Math.cos(a) * r * 0.5, sy - Math.sin(a) * r * 0.5, r * 0.18, 0, TAU); ctx.stroke();
        }
        ctx.lineWidth = 1;
      }
      label(b.name, sx, sy + r + 14, 'rgba(220,228,255,0.75)');
    }
  }

  // Fuel canister: glows green when the predicted path will collect it.
  function drawCanister(sx, sy, b) {
    const t = performance.now() / 1000, hit = state.pred && state.pred.pickups && state.pred.pickups.has(b.index);
    const glow = ctx.createRadialGradient(sx, sy, 2, sx, sy, 22);
    glow.addColorStop(0, hit ? 'rgba(124,247,212,0.55)' : 'rgba(255,179,90,0.5)'); glow.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = glow; ctx.beginPath(); ctx.arc(sx, sy, 22, 0, TAU); ctx.fill();
    ctx.save(); ctx.translate(sx, sy); ctx.rotate(Math.sin(t * 1.5) * 0.3);
    ctx.fillStyle = '#ffb35a'; ctx.strokeStyle = '#7a4a10'; ctx.lineWidth = 1;
    ctx.beginPath(); ctx.roundRect(-4, -7, 8, 14, 2.5); ctx.fill(); ctx.stroke();
    ctx.fillStyle = '#7a4a10'; ctx.fillRect(-4, -2, 8, 1.5);
    ctx.restore();
    if (hit) { ctx.strokeStyle = '#7cf7d4'; ctx.lineWidth = 1.5; ctx.beginPath(); ctx.arc(sx, sy, 13, 0, TAU); ctx.stroke(); ctx.lineWidth = 1; }
    label('+' + b.dv + ' Δv', sx, sy + 24, hit ? '#7cf7d4' : '#ffb35a');
  }

  // Radiation sources: a glow that fades with distance, a pulsar's two
  // sweeping beams, and the shadow cone behind every body that can shade you
  // (drawn over the beams, so a beam visibly stops at a moon).
  function drawRadiation() {
    const m = state.mission;
    if (!m.sources.length) return;
    const sys = m.sys, z = state.cam.zoom, far = Math.max(W, H) * 3 + m.level.bounds * z;
    sys.update(m.t);
    for (const b of m.sources) {
      const R = b.radiation, [sx, sy] = w2s(sys.px[b.index], sys.py[b.index]);
      const col = R.beam ? '190,160,255' : '255,200,110';
      // Falloff: bright at `at`, a quarter as strong at twice the distance.
      const gr = Math.max(40, R.at * 3 * z);
      const g = ctx.createRadialGradient(sx, sy, b.radius * z, sx, sy, gr);
      g.addColorStop(0, `rgba(${col},${R.beam ? 0.18 : 0.32})`); g.addColorStop(0.33, `rgba(${col},${R.beam ? 0.06 : 0.12})`); g.addColorStop(1, `rgba(${col},0)`);
      ctx.fillStyle = g; ctx.beginPath(); ctx.arc(sx, sy, gr, 0, TAU); ctx.fill();
      if (R.beam) {
        const a = R.beam.phase + TAU * m.t / R.beam.period, w = R.beam.width / 2;
        for (const arm of [0, Math.PI]) {
          const a0 = a + arm - w, a1 = a + arm + w;
          const lg = ctx.createLinearGradient(sx, sy, sx + Math.cos(a + arm) * far * 0.25, sy - Math.sin(a + arm) * far * 0.25);
          lg.addColorStop(0, `rgba(${col},0.42)`); lg.addColorStop(1, `rgba(${col},0.1)`);
          ctx.fillStyle = lg;
          ctx.beginPath(); ctx.moveTo(sx, sy);
          ctx.lineTo(sx + Math.cos(a0) * far, sy - Math.sin(a0) * far);
          ctx.lineTo(sx + Math.cos(a1) * far, sy - Math.sin(a1) * far);
          ctx.closePath(); ctx.fill();
          ctx.strokeStyle = `rgba(${col},0.5)`; ctx.lineWidth = 1;
          ctx.beginPath(); ctx.moveTo(sx, sy); ctx.lineTo(sx + Math.cos(a + arm) * far, sy - Math.sin(a + arm) * far); ctx.stroke();
        }
      }
      // Magnetospheres: the bubble this source's particles can't get into,
      // pointing away from it (squeezed while a storm blows).
      if (R.particles || R.storm) {
        const S = R.storm, atStar = !!S && m.stormOn(b, m.t, 0);
        // Each magnetosphere, as the storm is (or isn't) at its planet. Before
        // a storm reaches it: the squeezed shape it will have, as a red dotted
        // line (the strip in between goes out in the storm), pulsing harder
        // in the last minute. During it: the calm shape it will return to.
        for (const c of m.fields) {
          const d = Math.hypot(sys.px[c.index] - sys.px[b.index], sys.py[c.index] - sys.py[b.index]);
          // lv eases 0 → 1 → 0 as the storm builds and dies away there, so the
          // bubble squeezes in and springs back, and its colour follows.
          const lv = S ? m.stormLevel(b, m.t, d) : 0, w = S ? m.stormWindow(b, d) : null;
          drawField(sx, sy, c, lv > 0 ? 1 - (1 - S.squeeze) * lv : 1, lv);
          if (w && m.t < w[0]) drawFieldForecast(sx, sy, c, S.squeeze, w[0] - m.t);
          else if (lv > 0) drawFieldForecast(sx, sy, c, 1, -1);
        }
        if (S && S.speed) drawStormFront(sx, sy, b);
        const lead = S && m.t < S.start ? S.start - m.t : Infinity;
        if (S && (atStar || lead <= 60)) drawStormStar(sx, sy, b, atStar, lead);
      }
      // Shadows. A point source (pulsar) casts a sharp shadow that widens.
      // A disc (star) casts an umbra that narrows and ends behind anything
      // smaller than it, inside a soft penumbra that widens (dose scales
      // with how much of the disc shows; see Mission.radiationAt).
      const Rs = (m._srcSize.get(b.index) || 0) * z;
      for (const c of m.shields) {
        const [cx, cy] = w2s(sys.px[c.index], sys.py[c.index]);
        const dx = cx - sx, dy = cy - sy, d = Math.hypot(dx, dy), rc = c.radius * z;
        if (d <= rc + Rs + 1) continue;
        const ux = dx / d, uy = dy / d, nx = -uy, ny = ux;
        // Tangent lines to the source and the body: sinA = (Rs ∓ rc) / d;
        // `sgn` +1 gives the external pair (umbra), -1 the internal (penumbra).
        const cone = (sgn) => {
          const sa = (Rs - sgn * rc) / d, ca = Math.sqrt(Math.max(0, 1 - sa * sa)), pts = [];
          for (const side of [1, -1]) {
            // Radius at the tangent point, and the line's direction.
            const wx = side * nx * ca + sgn * ux * sa, wy = side * ny * ca + sgn * uy * sa;
            const px = cx + rc * wx, py = cy + rc * wy;
            const vx = ux * ca - sgn * side * nx * sa, vy = uy * ca - sgn * side * ny * sa;
            pts.push([px, py, vx, vy]);
          }
          return pts;
        };
        const shade = (pts, alpha) => {
          const [[p0x, p0y, v0x, v0y], [p1x, p1y, v1x, v1y]] = pts;
          ctx.fillStyle = `rgba(1,2,6,${alpha})`;
          ctx.beginPath(); ctx.moveTo(p0x, p0y);
          // Converging lines (umbra behind a smaller body) meet at the tip.
          const det = v0x * v1y - v0y * v1x;
          const tt = Math.abs(det) > 1e-9 ? ((p1x - p0x) * v1y - (p1y - p0y) * v1x) / det : -1;
          if (tt > 0 && tt < far) ctx.lineTo(p0x + v0x * tt, p0y + v0y * tt);
          else { ctx.lineTo(p0x + v0x * far, p0y + v0y * far); ctx.lineTo(p1x + v1x * far, p1y + v1y * far); }
          ctx.lineTo(p1x, p1y); ctx.closePath(); ctx.fill();
          return tt > 0 && tt < far ? [p0x + v0x * tt, p0y + v0y * tt] : null;
        };
        if (Rs > 0) shade(cone(-1), 0.3);
        const umb = cone(1), tip = shade(umb, 0.72);
        ctx.strokeStyle = 'rgba(124,247,212,0.5)'; ctx.setLineDash([5, 7]);
        ctx.beginPath();
        for (const [px, py, vx, vy] of umb) { ctx.moveTo(px, py); if (tip) ctx.lineTo(tip[0], tip[1]); else ctx.lineTo(px + vx * far, py + vy * far); }
        ctx.stroke();
        ctx.setLineDash([]);
        const th = Math.atan2(dy, dx);
        if (rc > 4 && d < far) label('SHADOW', cx + Math.cos(th) * (rc + 40), cy + Math.sin(th) * (rc + 40), 'rgba(124,247,212,0.75)');
      }
    }
  }

  // A magnetosphere seen from a source at screen (sx, sy): half an ellipse
  // in front (nose out, width across), a band of the same width behind.
  // storm: 0 (calm, blue) to 1 (full storm, red), blended in between.
  function drawField(sx, sy, c, sq, storm) {
    const mix = (a, b2) => a.map((v, i) => v + (b2[i] - v) * storm), rgba = (c4) => `rgba(${c4[0] | 0},${c4[1] | 0},${c4[2] | 0},${c4[3].toFixed(3)})`;
    const z = state.cam.zoom, sys = state.mission.sys, M = c.magnetosphere;
    const [cx, cy] = w2s(sys.px[c.index], sys.py[c.index]);
    const dx = cx - sx, dy = cy - sy, d = Math.hypot(dx, dy);
    if (d <= 0) return;
    const ux = dx / d, uy = dy / d, nx = -uy, ny = ux;
    const nose = M.nose * sq * z, w = M.width * (1 + sq) / 2 * z, tail = M.tail * z;
    const at = (a, p) => [cx + ux * a + nx * p, cy + uy * a + ny * p];
    ctx.beginPath();
    ctx.moveTo(...at(0, w)); ctx.lineTo(...at(tail, w)); ctx.lineTo(...at(tail, -w)); ctx.lineTo(...at(0, -w));
    // Round the nose from (0, -w) through (-nose, 0) back to (0, w).
    for (let k = 1; k <= 24; k++) { const f = Math.PI * k / 24; ctx.lineTo(...at(-nose * Math.sin(f), -w * Math.cos(f))); }
    ctx.closePath();
    const g = ctx.createLinearGradient(...at(-nose, 0), ...at(tail, 0));
    g.addColorStop(0, rgba(mix([110, 170, 255, 0.16], [255, 140, 120, 0.16]))); g.addColorStop(1, 'rgba(110,170,255,0)');
    ctx.fillStyle = g; ctx.fill();
    ctx.strokeStyle = rgba(mix([130, 190, 255, 0.65], [255, 150, 130, 0.7])); ctx.setLineDash([4, 6]); ctx.stroke(); ctx.setLineDash([]);
    if (nose > 30) label('MAGNETOSPHERE', ...at(-nose - 12, 0), rgba(mix([150, 200, 255, 0.85], [255, 160, 140, 0.9])));
  }

  // The outline a magnetosphere will have (sq: its squeeze then). Before a
  // storm (lead s to go): red dots, and the strip it will lose tinted red,
  // flashing faster as the storm nears. lead < 0: during a storm, the calm
  // shape it springs back to, faint blue.
  function drawFieldForecast(sx, sy, c, sq, lead) {
    const z = state.cam.zoom, sys = state.mission.sys, M = c.magnetosphere;
    const [cx, cy] = w2s(sys.px[c.index], sys.py[c.index]);
    const dx = cx - sx, dy = cy - sy, d = Math.hypot(dx, dy);
    if (d <= 0) return;
    const ux = dx / d, uy = dy / d, nx = -uy, ny = ux;
    const at = (a, p) => [cx + ux * a + nx * p, cy + uy * a + ny * p];
    const shape = (s) => {
      const nose = M.nose * s * z, w = M.width * (1 + s) / 2 * z, tail = M.tail * z;
      ctx.moveTo(...at(0, w)); ctx.lineTo(...at(tail, w)); ctx.lineTo(...at(tail, -w)); ctx.lineTo(...at(0, -w));
      for (let k = 1; k <= 24; k++) { const f = Math.PI * k / 24; ctx.lineTo(...at(-nose * Math.sin(f), -w * Math.cos(f))); }
      ctx.closePath();
    };
    if (lead < 0) {
      ctx.beginPath(); shape(1);
      ctx.strokeStyle = 'rgba(130,190,255,0.35)'; ctx.setLineDash([2, 6]); ctx.stroke(); ctx.setLineDash([]);
      return;
    }
    // Pulse: slow far out, quicker in the last minute, fast in the last 10 s.
    const now = performance.now() / 1000, hz = lead <= 10 ? 2.5 : lead <= 60 ? 1 : 0;
    const pulse = hz ? 0.5 + 0.5 * Math.sin(now * TAU * hz) : 0.5;
    const k = lead <= 60 ? 0.55 + 0.45 * pulse : 0.45;
    ctx.beginPath(); shape(1); shape(sq);
    ctx.fillStyle = `rgba(255,90,70,${(0.05 + 0.13 * (lead <= 60 ? pulse : 0)).toFixed(3)})`;
    ctx.fill('evenodd');
    ctx.beginPath(); shape(sq);
    ctx.strokeStyle = `rgba(255,110,90,${k.toFixed(3)})`; ctx.lineWidth = 1.5; ctx.setLineDash([2, 5]); ctx.stroke(); ctx.setLineDash([]); ctx.lineWidth = 1;
    // Label it partway round the nose, clear of the MAGNETOSPHERE label on the axis.
    const nose = M.nose * sq * z, w = M.width * (1 + sq) / 2 * z;
    if (nose > 24) label('STORM EDGE: shrinks to here', ...at(-nose * Math.sin(0.3 * Math.PI) - 8, -w * Math.cos(0.3 * Math.PI) - 10), `rgba(255,140,120,${Math.max(0.6, k).toFixed(2)})`);
  }

  // A storm moving outward: the shell between its front and its back edge,
  // with the front's ring labelled, and when it will reach each planet.
  function drawStormFront(sx, sy, b) {
    const m = state.mission, S = b.radiation.storm, z = state.cam.zoom, sys = m.sys;
    const front = (m.t - S.start) * S.speed, back = Math.max(0, (m.t - S.end) * S.speed);
    if (front <= 0 || back > m.level.bounds * 3) return;
    const pulse = 0.5 + 0.5 * Math.sin(performance.now() / 1000 * TAU * 0.8);
    ctx.beginPath(); ctx.arc(sx, sy, front * z, 0, TAU); if (back > 0) ctx.arc(sx, sy, back * z, 0, TAU, true);
    ctx.fillStyle = 'rgba(255,90,60,0.07)'; ctx.fill();
    ctx.strokeStyle = `rgba(255,120,90,${(0.55 + 0.35 * pulse).toFixed(3)})`; ctx.lineWidth = 2;
    ctx.beginPath(); ctx.arc(sx, sy, front * z, 0, TAU); ctx.stroke();
    if (back > 0) { ctx.lineWidth = 1; ctx.setLineDash([3, 6]); ctx.beginPath(); ctx.arc(sx, sy, back * z, 0, TAU); ctx.stroke(); ctx.setLineDash([]); }
    ctx.lineWidth = 1;
    // Label the front where it crosses the line to the ship.
    const a = Math.atan2(-(m.ship.y - sys.py[b.index]), m.ship.x - sys.px[b.index]);
    label('☄ STORM FRONT', sx + Math.cos(a + 0.12) * front * z, sy + Math.sin(a + 0.12) * front * z, 'rgba(255,150,120,0.95)');
    // When it reaches each planet with a magnetosphere.
    for (const c of m.fields) {
      const d = Math.hypot(sys.px[c.index] - sys.px[b.index], sys.py[c.index] - sys.py[b.index]);
      const w = m.stormWindow(b, d), [cx, cy] = w2s(sys.px[c.index], sys.py[c.index]);
      const txt = m.t < w[0] ? 'storm in ' + fmtT(w[0] - m.t) : m.t < w[1] ? 'storm · ' + fmtT(w[1] - m.t) + ' left' : 'storm passed';
      label(txt, cx, cy - c.radius * z - 26, m.t < w[0] ? 'rgba(255,170,140,0.9)' : m.t < w[1] ? 'rgba(255,120,100,0.95)' : 'rgba(124,247,212,0.8)');
    }
  }

  // A star building up to a storm (last minute: a flickering, swelling
  // corona and flares on its rim) and blowing one (a hot corona, and
  // particles streaming off toward every magnetosphere).
  function drawStormStar(sx, sy, b, storm, lead) {
    const m = state.mission, z = state.cam.zoom, sys = m.sys, now = performance.now() / 1000;
    const r = Math.max(b.radius * z, 6);
    const k = storm ? 1 : Math.max(0, 1 - lead / 60);          // 0 → 1 over the last minute
    const flick = 0.75 + 0.25 * Math.sin(now * (3 + 9 * k)) * Math.sin(now * (1.7 + 5 * k));
    const R = r * (1.6 + 1.6 * k * flick);
    const g = ctx.createRadialGradient(sx, sy, r * 0.9, sx, sy, R);
    g.addColorStop(0, `rgba(255,120,80,${(0.25 + 0.5 * k * flick).toFixed(3)})`); g.addColorStop(1, 'rgba(255,90,60,0)');
    ctx.fillStyle = g; ctx.beginPath(); ctx.arc(sx, sy, R, 0, TAU); ctx.fill();
    // Flares: loops on the rim that come and go.
    ctx.strokeStyle = `rgba(255,170,110,${(0.35 + 0.5 * k).toFixed(3)})`; ctx.lineWidth = Math.max(1, r * 0.06);
    for (let j = 0; j < 5; j++) {
      const a = j * 1.37 + now * 0.15, h = r * (0.25 + 0.5 * k) * (0.5 + 0.5 * Math.sin(now * (1.3 + j * 0.4) + j));
      ctx.beginPath(); ctx.arc(sx + Math.cos(a) * r, sy - Math.sin(a) * r, h, a + Math.PI * 1.5, a + Math.PI * 0.5, true); ctx.stroke();
    }
    ctx.lineWidth = 1;
    if (storm) {
      // Particles streaming out toward each planet with a magnetosphere.
      ctx.strokeStyle = 'rgba(255,150,110,0.55)'; ctx.setLineDash([3, 14]); ctx.lineDashOffset = -now * 120;
      for (const c of m.fields) {
        const [cx, cy] = w2s(sys.px[c.index], sys.py[c.index]);
        const dx = cx - sx, dy = cy - sy, d = Math.hypot(dx, dy), nx = -dy / d, ny = dx / d;
        const spread = c.magnetosphere.width * z * 1.4;
        for (let j = -4; j <= 4; j++) {
          const o = j / 4 * spread;
          ctx.beginPath(); ctx.moveTo(sx + nx * o * 0.08, sy + ny * o * 0.08); ctx.lineTo(cx + nx * o - dx * 0.05, cy + ny * o - dy * 0.05); ctx.stroke();
        }
      }
      ctx.setLineDash([]); ctx.lineDashOffset = 0;
    }
    label(storm ? '☄ STORM' : '☄ STORM BUILDING', sx, sy - r - 22, `rgba(255,140,120,${storm ? 0.95 : (0.6 + 0.4 * flick).toFixed(2)})`);
    // Off screen: a pulsing glow on the screen edge, in the star's direction.
    if (sx < 0 || sx > W || sy < 0 || sy > H) {
      const cx = W / 2, cy = H / 2, dx = sx - cx, dy = sy - cy;
      const f = Math.min(Math.abs((W / 2 - 18) / (dx || 1e-9)), Math.abs((H / 2 - 18) / (dy || 1e-9)));
      const ex = cx + dx * f, ey = cy + dy * f, gr = 40 + 50 * k * flick;
      const eg = ctx.createRadialGradient(ex, ey, 0, ex, ey, gr);
      eg.addColorStop(0, `rgba(255,110,80,${(0.35 + 0.45 * k * flick).toFixed(3)})`); eg.addColorStop(1, 'rgba(255,90,60,0)');
      ctx.fillStyle = eg; ctx.beginPath(); ctx.arc(ex, ey, gr, 0, TAU); ctx.fill();
      const lx = Math.max(70, Math.min(W - 70, ex)), ly = Math.max(24, Math.min(H - 24, ey));
      label('☄ ' + b.name.toUpperCase(), lx, ly, `rgba(255,150,120,${(0.6 + 0.4 * flick).toFixed(2)})`);
    }
  }

  // Radiation belt: a shaded amber ring that brightens while you're in it.
  function drawBelt(sx, sy, b, bt) {
    const z = state.cam.zoom, m = state.mission, sys = m.sys;
    const inside = m.inBelt === b.index && (() => { const r = Math.hypot(m.ship.x - sys.px[b.index], m.ship.y - sys.py[b.index]); return r >= bt.rMin && r <= bt.rMax; })();
    const r0 = bt.rMin * z, r1 = bt.rMax * z;
    ctx.fillStyle = inside ? 'rgba(255,190,60,0.16)' : 'rgba(255,190,60,0.08)';
    ctx.beginPath(); ctx.arc(sx, sy, r1, 0, TAU); ctx.arc(sx, sy, r0, 0, TAU, true); ctx.fill();
    ctx.strokeStyle = 'rgba(255,190,60,0.45)'; ctx.setLineDash([2, 6]);
    ctx.beginPath(); ctx.arc(sx, sy, r0, 0, TAU); ctx.stroke();
    ctx.beginPath(); ctx.arc(sx, sy, r1, 0, TAU); ctx.stroke();
    ctx.setLineDash([]);
    if (r1 - r0 > 18) label('☢ RADIATION BELT', sx, sy - (r0 + r1) / 2 + 4, 'rgba(255,200,90,0.9)');
  }

  // Atmosphere: a soft glow fading out to the top of the layer.
  function drawAtmosphere(sx, sy, b) {
    const z = state.cam.zoom, A = b.atmosphere, c = A.color || b.color;
    const r0 = b.radius * z, r1 = (b.radius + A.height) * z;
    const g = ctx.createRadialGradient(sx, sy, r0 * 0.98, sx, sy, r1);
    g.addColorStop(0, hexA(c, 0.5)); g.addColorStop(0.35, hexA(c, 0.2)); g.addColorStop(1, hexA(c, 0));
    ctx.fillStyle = g; ctx.beginPath(); ctx.arc(sx, sy, r1, 0, TAU); ctx.fill();
    ctx.strokeStyle = hexA(c, 0.3); ctx.setLineDash([3, 7]);
    ctx.beginPath(); ctx.arc(sx, sy, r1, 0, TAU); ctx.stroke();
    ctx.setLineDash([]);
    if (r1 - r0 > 14) label('AIR', sx, sy - r1 + 12, hexA(c, 0.8));
  }

  // Wormhole mouth: counter-turning rings around a dark eye, with a dashed
  // thread to the mouth it leads to.
  function drawWormhole(sx, sy, r, b) {
    const t = performance.now() / 1000, sys = state.mission.sys, R = Math.max(r, 7);
    const o = sys.byId[b.link];
    if (o && b.index < o.index) {
      const [ox, oy] = w2s(sys.px[o.index], sys.py[o.index]);
      ctx.strokeStyle = hexA(b.color, 0.22); ctx.setLineDash([2, 10]); ctx.lineDashOffset = -t * 12;
      ctx.beginPath(); ctx.moveTo(sx, sy); ctx.lineTo(ox, oy); ctx.stroke();
      ctx.setLineDash([]); ctx.lineDashOffset = 0;
    }
    const glow = ctx.createRadialGradient(sx, sy, R * 0.3, sx, sy, R * 2.4);
    glow.addColorStop(0, hexA(b.color, 0.5)); glow.addColorStop(1, hexA(b.color, 0));
    ctx.fillStyle = glow; ctx.beginPath(); ctx.arc(sx, sy, R * 2.4, 0, TAU); ctx.fill();
    ctx.fillStyle = '#0a0414'; ctx.beginPath(); ctx.arc(sx, sy, R * 0.75, 0, TAU); ctx.fill();
    ctx.lineWidth = Math.max(1.2, R * 0.12);
    for (let k = 0; k < 3; k++) {
      const a = t * (k % 2 ? -1.4 : 1.1) * (1 + k * 0.3);
      ctx.strokeStyle = hexA(b.color, 0.9 - k * 0.22);
      ctx.beginPath(); ctx.arc(sx, sy, R * (0.8 + k * 0.22), a, a + 4.2); ctx.stroke();
    }
    ctx.lineWidth = 1;
    label(b.name + (o ? ' → ' + o.name : ''), sx, sy + R * 1.4 + 14, hexA(b.color, 0.95));
  }

  // Tether anchor: a small post with the rope's reach drawn round it.
  function drawAnchor(sx, sy, b) {
    const z = state.cam.zoom, m = state.mission, mine = m.tether && m.tether.body === b.index;
    const inReach = !m.tether && m.tetherInRange() === b.index;
    ctx.strokeStyle = mine ? 'rgba(124,247,212,0.35)' : inReach ? 'rgba(124,247,212,0.8)' : 'rgba(230,230,240,0.35)';
    ctx.setLineDash([5, 6]);
    ctx.beginPath(); ctx.arc(sx, sy, b.tether.length * z, 0, TAU); ctx.stroke();
    ctx.setLineDash([]);
    ctx.fillStyle = '#cfd6e6'; ctx.strokeStyle = '#7f8aa8';
    ctx.beginPath(); ctx.arc(sx, sy, 5, 0, TAU); ctx.fill(); ctx.stroke();
    ctx.fillStyle = '#3a4a72'; ctx.beginPath(); ctx.arc(sx, sy, 2, 0, TAU); ctx.fill();
    label(b.name + (inReach ? ' · E LATCH' : ''), sx, sy + 18, inReach ? '#7cf7d4' : 'rgba(220,228,255,0.75)');
  }

  // Refuelling depot: a fuel ring until used, and the docking distance.
  function drawDepot(sx, sy, b) {
    const m = state.mission, z = state.cam.zoom, used = m.refuelled.has(b.index);
    if (!used) {
      const t = performance.now() / 1000;
      ctx.strokeStyle = 'rgba(255,179,90,' + (0.5 + 0.3 * Math.sin(t * 3)) + ')'; ctx.lineWidth = 1.5;
      ctx.beginPath(); ctx.arc(sx, sy, Math.max(b.depot.dist * z, 14), 0, TAU); ctx.stroke(); ctx.lineWidth = 1;
    }
    label(used ? 'refuelled' : '+' + b.depot.dv + ' Δv', sx, sy - 18, used ? 'rgba(220,228,255,0.6)' : '#ffb35a');
  }

  // Black hole: a dark disc inside a glowing, slowly turning accretion disc.
  // With an event horizon (b.horizon) much bigger than the hole, the horizon
  // is the dark disc, ringed by a thin photon-ring glow, and a dashed ring
  // marks where orbits stop being stable (3 × the strong-gravity radius).
  function drawBlackHole(sx, sy, r, b) {
    if (b.horizon) {
      const z = state.cam.zoom, t = performance.now() / 1000, Rh = Math.max(b.horizon * z, 6);
      if (b.pw) {
        const ru = 3 * b.pw * z;
        ctx.strokeStyle = 'rgba(255,140,90,0.45)'; ctx.setLineDash([4, 6]); ctx.lineDashOffset = t * 8;
        ctx.beginPath(); ctx.arc(sx, sy, ru, 0, TAU); ctx.stroke();
        ctx.setLineDash([]); ctx.lineDashOffset = 0;
        if (ru > 40) label('NO STABLE ORBITS INSIDE', sx, sy - ru - 8, 'rgba(255,160,110,0.85)');
      }
      const ring = ctx.createRadialGradient(sx, sy, Rh, sx, sy, Rh * 1.6);
      ring.addColorStop(0, 'rgba(255,220,170,0.75)'); ring.addColorStop(0.25, 'rgba(255,150,80,0.35)'); ring.addColorStop(1, 'rgba(120,60,200,0)');
      ctx.fillStyle = ring; ctx.beginPath(); ctx.arc(sx, sy, Rh * 1.6, 0, TAU); ctx.fill();
      ctx.fillStyle = '#000'; ctx.beginPath(); ctx.arc(sx, sy, Rh, 0, TAU); ctx.fill();
      ctx.strokeStyle = 'rgba(150,40,40,0.9)'; ctx.lineWidth = 1.5;
      ctx.beginPath(); ctx.arc(sx, sy, Rh, 0, TAU); ctx.stroke(); ctx.lineWidth = 1;
      // The hole itself: a tiny bright point at the centre.
      ctx.fillStyle = 'rgba(255,240,220,0.9)'; ctx.beginPath(); ctx.arc(sx, sy, Math.max(1.5, r * 0.3), 0, TAU); ctx.fill();
      if (Rh > 25) label('EVENT HORIZON', sx, sy + Rh * 0.5, 'rgba(255,120,120,0.8)');
      label(b.name, sx, sy + Rh * 1.6 + 12, 'rgba(220,228,255,0.75)');
      return;
    }
    const t = performance.now() / 1000, R = Math.max(r, 6);
    const halo = ctx.createRadialGradient(sx, sy, R, sx, sy, R * 9);
    halo.addColorStop(0, 'rgba(255,170,90,0.35)'); halo.addColorStop(0.4, 'rgba(180,90,255,0.12)'); halo.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = halo; ctx.beginPath(); ctx.arc(sx, sy, R * 9, 0, TAU); ctx.fill();
    ctx.save(); ctx.translate(sx, sy); ctx.rotate(-0.35);
    for (let k = 0; k < 3; k++) {
      ctx.strokeStyle = `rgba(255,${190 - k * 40},${120 - k * 30},${0.75 - k * 0.2})`;
      ctx.lineWidth = Math.max(1.5, R * (0.55 - k * 0.12));
      ctx.setLineDash([R * 1.6, R * 0.9]); ctx.lineDashOffset = -t * 30 * (k + 1);
      ctx.beginPath(); ctx.ellipse(0, 0, R * (2.6 + k * 0.9), R * (0.8 + k * 0.28), 0, 0, TAU); ctx.stroke();
    }
    ctx.setLineDash([]); ctx.restore();
    ctx.fillStyle = '#000';
    ctx.beginPath(); ctx.arc(sx, sy, R, 0, TAU); ctx.fill();
    ctx.strokeStyle = 'rgba(255,220,170,0.9)'; ctx.lineWidth = 1.5;
    ctx.beginPath(); ctx.arc(sx, sy, R * 1.08, 0, TAU); ctx.stroke();
    ctx.lineWidth = 1;
    label(b.name, sx, sy + R * 3.2 + 12, 'rgba(220,228,255,0.75)');
  }

  // Irregular asteroid: a lumpy polygon whose shape is fixed per rock.
  // A repeatable pseudo-random number in [0, 1) from a string and a counter,
  // so every rock and speck keeps its own look from frame to frame.
  function hash01(s, n) {
    let h = 2166136261 ^ n;
    for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
    h = Math.imul(h ^ (h >>> 13), 1274126177);
    return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
  }

  // Each rock has its own outline (7 to 12 corners, some long and thin),
  // tumble and craters, picked from its id.
  function rockShape(id) {
    const rnd = (n) => hash01(id, n);
    const corners = 7 + Math.floor(rnd(1) * 6), stretch = 1 + rnd(2) * 0.6, pts = [];
    for (let j = 0; j < corners; j++) {
      const a = (j + (rnd(10 + j) - 0.5) * 0.5) / corners * TAU, rr = 0.68 + 0.32 * rnd(30 + j);
      pts.push([Math.cos(a) * rr * stretch, Math.sin(a) * rr / stretch]);
    }
    const craters = [0, 1].map(j => [(rnd(50 + j) - 0.5) * 0.8, (rnd(60 + j) - 0.5) * 0.6, 0.12 + rnd(70 + j) * 0.14]);
    return { pts, craters, spin: (0.15 + rnd(3) * 0.35) * (rnd(4) < 0.5 ? -1 : 1), tone: 0.82 + rnd(5) * 0.3 };
  }
  const rockShapes = new Map();

  function drawRock(sx, sy, r, b) {
    const t = state.mission.t;
    let s = rockShapes.get(b.id);
    if (!s) rockShapes.set(b.id, s = rockShape(b.id));
    ctx.save(); ctx.translate(sx, sy); ctx.rotate(t * s.spin);
    ctx.fillStyle = shade(b.color, s.tone);
    ctx.beginPath();
    s.pts.forEach(([x, y], j) => (j ? ctx.lineTo(x * r, y * r) : ctx.moveTo(x * r, y * r)));
    ctx.closePath(); ctx.fill();
    if (r > 3) {
      ctx.fillStyle = 'rgba(0,0,0,0.22)';
      for (const [x, y, cr] of s.craters) { ctx.beginPath(); ctx.arc(x * r, y * r, cr * r, 0, TAU); ctx.fill(); }
    }
    ctx.restore();
  }

  // A rock carrying a keep-out zone is a debris field: the zone stands for
  // the small debris you can't make out, so it is drawn as a drifting cloud
  // of specks, spread out along the orbit. Its look comes from its id, or
  // from debris: { stretch, density } on the body.
  function debrisCloud(b) {
    const d = b.debris || {}, rnd = (n) => hash01(b.id, 500 + n);
    const stretch = d.stretch != null ? d.stretch : 1.2 + rnd(0) * 1.2;
    const n = Math.min(90, Math.round(b.keepOut * 0.9 * (d.density != null ? d.density : 0.7 + rnd(1) * 0.6)));
    const specks = [];
    for (let i = 0; i < n; i++) {
      // Denser toward the middle, a few clumps, each speck circling slowly.
      const clump = Math.floor(rnd(10 + i * 7) * 3), ca = rnd(2 + clump) * TAU, cd = 0.35 * rnd(5 + clump);
      const rr = Math.sqrt(rnd(11 + i * 7)) * 0.55, a = rnd(12 + i * 7) * TAU;
      specks.push({
        x: Math.cos(ca) * cd + Math.cos(a) * rr, y: Math.sin(ca) * cd + Math.sin(a) * rr,
        size: 0.5 + rnd(13 + i * 7) ** 2 * 2.2, w: (rnd(14 + i * 7) - 0.5) * 0.08, tone: 0.6 + rnd(15 + i * 7) * 0.5,
      });
    }
    return { stretch, specks };
  }
  const debrisClouds = new Map();

  function drawDebris(sx, sy, b) {
    const sys = state.mission.sys, z = state.cam.zoom, t = state.mission.t, R = b.keepOut;
    if (R * z < 6) return;
    let c = debrisClouds.get(b.id);
    if (!c) debrisClouds.set(b.id, c = debrisCloud(b));
    // Spread along the way the field is moving (screen y is flipped).
    const ang = -Math.atan2(sys.vy[b.index], sys.vx[b.index]);
    const ax = Math.cos(ang), ay = Math.sin(ang), k = 1 / Math.sqrt(c.stretch);
    ctx.save(); ctx.translate(sx, sy);
    for (const p of c.specks) {
      const ca = Math.cos(p.w * t), sa = Math.sin(p.w * t);
      let x = (p.x * ca - p.y * sa) * c.stretch * k, y = (p.x * sa + p.y * ca) * k;
      const m = Math.hypot(x, y);
      if (m > 0.9) { x *= 0.9 / m; y *= 0.9 / m; }
      const px = (x * ax - y * ay) * R * z, py = (x * ay + y * ax) * R * z, s = Math.max(0.7, p.size * z);
      ctx.fillStyle = shade(b.color, p.tone);
      ctx.globalAlpha = 0.55 + p.tone * 0.3;
      if (s < 1.8) { ctx.fillRect(px - s / 2, py - s / 2, s, s); continue; }
      // Bigger specks are little jagged shards, tumbling.
      const r0 = p.w * t * 20 + p.tone * 9;
      ctx.beginPath();
      for (let j = 0; j < 4; j++) {
        const a = r0 + j * TAU / 4, q = s * (j % 2 ? 0.45 : 0.75);
        if (j) ctx.lineTo(px + Math.cos(a) * q, py + Math.sin(a) * q); else ctx.moveTo(px + Math.cos(a) * q, py + Math.sin(a) * q);
      }
      ctx.closePath(); ctx.fill();
    }
    ctx.globalAlpha = 1;
    ctx.restore();
  }

  function drawStation(sx, sy, b) {
    const t = performance.now() / 1000;
    ctx.save(); ctx.translate(sx, sy); ctx.rotate(t * 0.3);
    ctx.fillStyle = '#cfd6e6'; ctx.fillRect(-3, -3, 6, 6);
    ctx.fillStyle = '#5b8de0'; ctx.fillRect(-12, -2, 7, 4); ctx.fillRect(5, -2, 7, 4);
    ctx.restore();
    label(b.name, sx, sy + 18, 'rgba(220,228,255,0.75)');
  }

  function drawCometTail(b, sx, sy, r) {
    const sys = state.mission.sys;
    const sun = sys.bodies[b.parent];
    const dx = sys.px[b.index] - sys.px[sun.index], dy = sys.py[b.index] - sys.py[sun.index];
    const d = Math.hypot(dx, dy), len = Math.min(220, 5e5 / (d * d) * 40 + 30);
    const ux = dx / d, uy = -dy / d;
    const g = ctx.createLinearGradient(sx, sy, sx + ux * len, sy + uy * len);
    g.addColorStop(0, 'rgba(200,240,255,0.55)'); g.addColorStop(1, 'rgba(200,240,255,0)');
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.moveTo(sx - uy * r, sy + ux * r);
    ctx.lineTo(sx + ux * len - uy * r * 3, sy + uy * len + ux * r * 3);
    ctx.lineTo(sx + ux * len + uy * r * 3, sy + uy * len - ux * r * 3);
    ctx.lineTo(sx + uy * r, sy - ux * r);
    ctx.fill();
  }

  function drawParticles() {
    const flameSkin = Skins.FLAME[myLook().flame], rcsSkin = Skins.RCS[myLook().rcs];
    for (const p of state.particles) {
      const [sx, sy] = w2s(p.x, p.y);
      const k = 1 - p.age / p.life;
      if (p.kind === 'rcs') { Skins.drawRcsParticle(ctx, sx, sy, k, rcsSkin); continue; }
      if (p.kind === 'fire') {
        ctx.fillStyle = Skins.sparkColor(flameSkin, k, k * 0.8);
      } else {
        ctx.fillStyle = hexA(p.color, k);
      }
      const s = p.size * (p.kind === 'fire' ? (0.5 + k) : 1);
      ctx.fillRect(sx - s / 2, sy - s / 2, s, s);
    }
  }

  // Dashed path of something coasting, recorded at release (inertial frame).
  function drawCoastPath(p, color, disp) {
    if (!p || p.ts.length < 2) return;
    const m = state.mission;
    ctx.strokeStyle = color; ctx.lineWidth = 1.3; ctx.setLineDash([4, 6]);
    ctx.beginPath();
    let started = false;
    for (let i = 0; i < p.ts.length; i += 2) {
      if (p.ts[i] < m.t) continue;
      const [sx, sy] = disp(p.xs[i], p.ys[i], p.ts[i]);
      if (started) ctx.lineTo(sx, sy); else { ctx.moveTo(sx, sy); started = true; }
    }
    ctx.stroke(); ctx.setLineDash([]); ctx.lineWidth = 1;
  }

  // A spent stage whose orbit crosses a protected object's: ring the danger
  // band and mark where the two orbits meet.
  function drawThreat(f, disp) {
    const m = state.mission, sys = m.sys, b = sys.bodies[f.body];
    const pulse = 0.55 + 0.35 * Math.sin(performance.now() / 180);
    if (f.kind === 'cross') {
      const H = f.host;
      const [cx, cy] = w2s(sys.px[H], sys.py[H]);
      ctx.strokeStyle = 'rgba(255,90,90,' + (0.25 * pulse) + ')';
      ctx.lineWidth = Math.max(2, (f.band[1] - f.band[0]) * state.cam.zoom);
      ctx.beginPath(); ctx.arc(cx, cy, (f.band[0] + f.band[1]) / 2 * state.cam.zoom, 0, TAU); ctx.stroke();
      ctx.lineWidth = 1;
      // Crossing points: where the stage's path passes through the station's orbit radius.
      // Where the stage's path enters the danger band.
      let prev = null;
      const inBand = (r) => r >= f.band[0] && r <= f.band[1];
      for (let i = 0; i < f.ts.length; i++) {
        sys.update(f.ts[i]);
        const r = inBand(Math.hypot(f.xs[i] - sys.px[H], f.ys[i] - sys.py[H]));
        if (prev !== null && r && !prev) {
          const [sx, sy] = disp(f.xs[i], f.ys[i], f.ts[i]);
          ctx.strokeStyle = 'rgba(255,90,90,' + pulse + ')'; ctx.lineWidth = 2.5;
          ctx.beginPath(); ctx.moveTo(sx - 7, sy - 7); ctx.lineTo(sx + 7, sy + 7); ctx.moveTo(sx + 7, sy - 7); ctx.lineTo(sx - 7, sy + 7); ctx.stroke();
          ctx.lineWidth = 1;
        }
        prev = r;
      }
      sys.update(m.t);
    }
    const [bx, by] = w2s(sys.px[b.index], sys.py[b.index]);
    ctx.strokeStyle = 'rgba(255,90,90,' + pulse + ')'; ctx.lineWidth = 1.5;
    const gr = b.protect ? b.protectRadius || b.radius : b.keepOut;
    ctx.beginPath(); ctx.arc(bx, by, Math.max(10, gr * state.cam.zoom), 0, TAU); ctx.stroke();
    ctx.lineWidth = 1;
    label(f.zone ? 'ZONE BREACH RISK' : 'COLLISION RISK', bx, by - Math.max(14, gr * state.cam.zoom + 6), '#ff6b6b');
  }

  function drawCrafts(disp) {
    const m = state.mission;
    for (const d of m.debris) {
      if (d.alive) drawCoastPath(d.path, 'rgba(255,107,107,0.55)', disp);
      if (d.fate && (d.fate.kind === 'cross' || d.fate.kind === 'hit')) drawThreat(d.fate, disp);
    }
    for (const c of m.crafts) {
      if (c.alive) drawCoastPath(c.path, 'rgba(124,247,212,0.6)', disp);
      if (!c.alive) { if (!c.exploded) { c.exploded = true; explode(c.x, c.y, '#7cf7d4'); } continue; }
      const [sx, sy] = w2s(c.x, c.y);
      ctx.save(); ctx.translate(sx, sy);
      if (c.sprite === 'shield') { ctx.rotate(-c.angle - performance.now() / 1000 * 0.6); drawShieldJacket(7); }
      else {
        ctx.rotate(-Math.atan2(c.vy, c.vx));
        ctx.fillStyle = '#e8c45a'; ctx.strokeStyle = '#8a6a1a'; ctx.lineWidth = 1;
        ctx.beginPath(); ctx.moveTo(5, 0); ctx.lineTo(-3, -4); ctx.lineTo(-4, 0); ctx.lineTo(-3, 4); ctx.closePath(); ctx.fill(); ctx.stroke();
      }
      ctx.restore();
      label(c.name, sx, sy - 10, '#7cf7d4');
    }
  }

  // Stacked hulls (Saturn V, Shuttle) shed pieces as the mission drops
  // stages: which pieces the rocket has while flying stage k, and which
  // stage k took away when dropped. Satellite stages don't count.
  function stackPieces(m, k) {
    const hull = Skins.HULL[myLook().hull];
    if (!hull.custom) return null;
    return Skins.piecesFor(hull, k, m.stages.filter(st => st.sprite !== 'satellite').length);
  }

  // After a drop, what's left grows to full size over 0.4 s (in real time,
  // so it reads the same at any warp).
  function stackGrow(m, pc) {
    if (!pc || !pc.ship[0]) return 0;
    if (m._growStage !== m.stage) { m._growStage = m.stage; m._growAt = performance.now(); }
    const u = Math.min(1, (performance.now() - m._growAt) / 400);
    return u * u * (3 - 2 * u);
  }

  function drawShip() {
    const m = state.mission, s = m.ship, hull = Skins.HULL[myLook().hull];
    m.debris.forEach((d, k) => {
      if (!d.alive) {
        if (!d.exploded) { d.exploded = true; explode(d.x, d.y, '#ffb35a'); }
        return;
      }
      const [dx, dy] = w2s(d.x, d.y), pc = stackPieces(m, k);
      ctx.save(); ctx.globalAlpha = 0.75; ctx.translate(dx, dy); ctx.rotate(-d.angle);
      if (pc) Skins.drawRocket(ctx, 9, false, hull, pc.dropped[0], pc.dropped[1], pc.ship[0], k ? 1 : 0);
      else drawRocketBody(9, false);
      ctx.restore();
    });
    if (m.status === 'crashed' || (m.status === 'won' && shipImpactWin(m))) return;
    const [sx, sy] = w2s(s.x, s.y);
    if (m.tether) drawRope(sx, sy);
    ctx.save();
    ctx.translate(sx, sy);
    ctx.rotate(-s.angle);
    const sat = m.stageSpec && m.stageSpec.sprite === 'satellite';
    const L = sat ? 4 : 9;
    if (m.level.ship.sail) drawSail(m.sailPush());
    if (m.thrusting && m.level.ship.ion) {
      // Ion engine: a thin, steady blue plume.
      const x0 = -L - 0.5, len = 30 * state.throttle;
      const g = ctx.createLinearGradient(x0, 0, x0 - len, 0);
      g.addColorStop(0, 'rgba(170,220,255,0.95)'); g.addColorStop(0.4, 'rgba(90,150,255,0.6)'); g.addColorStop(1, 'rgba(60,100,255,0)');
      ctx.fillStyle = g;
      ctx.beginPath(); ctx.moveTo(x0, -1.6); ctx.lineTo(x0 - len, -0.4); ctx.lineTo(x0 - len, 0.4); ctx.lineTo(x0, 1.6); ctx.fill();
    } else if (m.thrusting) {
      // Two-tone flame like the icon, in the pilot's chosen colours.
      const pc = sat ? null : stackPieces(m, m.stage);
      Skins.drawFlame(ctx, L, (0.75 + Math.random() * 0.45) * state.throttle, Skins.FLAME[myLook().flame], performance.now() / 1000, sat ? null : hull, pc && pc.ship[0], stackGrow(m, pc));
    }
    const pc = sat ? null : stackPieces(m, m.stage);
    if (sat) drawSatelliteBody();
    // A stacked rocket shows its stages as pieces and keeps its real
    // colours: no payload marker.
    else if (pc) Skins.drawRocket(ctx, L, false, hull, pc.ship[0], pc.ship[1], pc.ship[0], stackGrow(m, pc));
    else drawRocketBody(L, m.canDeploy() || (m.landed && m.stages.length > 1));
    if (m.shieldFactor() < 1) drawShieldJacket(L);
    ctx.restore();
  }

  // A water shield: a blue tank jacketing the hull while it's aboard (and,
  // once dropped, the same tank tumbling on its own).
  function drawShieldJacket(L) {
    const t = performance.now() / 1000;
    ctx.save(); ctx.shadowColor = 'rgba(90,170,255,0.9)'; ctx.shadowBlur = 8;
    ctx.fillStyle = 'rgba(70,150,255,0.5)'; ctx.strokeStyle = 'rgba(170,220,255,1)'; ctx.lineWidth = 1.6;
    ctx.beginPath(); ctx.roundRect(-L - 2, -8, L * 1.7 + 4, 16, 6); ctx.fill(); ctx.stroke();
    ctx.restore();
    ctx.strokeStyle = 'rgba(200,235,255,0.7)'; ctx.lineWidth = 0.8;
    ctx.beginPath();
    for (let x = -L; x <= L * 0.6; x += 1) { const y = 2.5 + Math.sin(x * 0.9 + t * 3) * 0.8; if (x === -L) ctx.moveTo(x, y); else ctx.lineTo(x, y); }
    ctx.stroke(); ctx.lineWidth = 1;
  }

  // The tether from its anchor to the ship: straight when taut, sagging when slack.
  function drawRope(sx, sy) {
    const m = state.mission, sys = m.sys, T = m.tether;
    const [ax, ay] = w2s(sys.px[T.body], sys.py[T.body]);
    const d = Math.hypot(m.ship.x - sys.px[T.body], m.ship.y - sys.py[T.body]);
    const slack = Math.max(0, T.L - d) * state.cam.zoom;
    const mx = (ax + sx) / 2, my = (ay + sy) / 2, len = Math.hypot(sx - ax, sy - ay) || 1;
    ctx.strokeStyle = T.taut ? 'rgba(240,240,250,0.95)' : 'rgba(240,240,250,0.6)'; ctx.lineWidth = T.taut ? 1.6 : 1.2;
    ctx.beginPath(); ctx.moveTo(ax, ay);
    ctx.quadraticCurveTo(mx - (sy - ay) / len * slack * 0.5, my + (sx - ax) / len * slack * 0.5 + slack * 0.3, sx, sy);
    ctx.stroke(); ctx.lineWidth = 1;
  }

  // Solar sail: a wide sheet across the ship (its face is the nose
  // direction), glowing with how hard the light is pushing.
  function drawSail(push) {
    ctx.strokeStyle = 'rgba(200,210,230,0.7)'; ctx.lineWidth = 0.8;
    ctx.beginPath(); ctx.moveTo(4, 0); ctx.lineTo(-3, -16); ctx.moveTo(4, 0); ctx.lineTo(-3, 16); ctx.stroke();
    const g = ctx.createLinearGradient(0, -16, 0, 16);
    const a = 0.35 + 0.6 * push;
    g.addColorStop(0, `rgba(255,214,120,${a})`); g.addColorStop(0.5, `rgba(255,245,210,${a})`); g.addColorStop(1, `rgba(255,214,120,${a})`);
    ctx.fillStyle = g; ctx.strokeStyle = 'rgba(255,230,160,0.9)';
    ctx.beginPath(); ctx.moveTo(-3, -16); ctx.quadraticCurveTo(-6, 0, -3, 16); ctx.lineTo(-5, 16); ctx.quadraticCurveTo(-8, 0, -5, -16); ctx.closePath();
    ctx.fill(); ctx.stroke(); ctx.lineWidth = 1;
  }

  // The satellite in the pilot's chosen satellite skin.
  function drawSatelliteBody() { Skins.drawSatellite(ctx, Skins.SAT[myLook().sat]); }

  // The rocket in the pilot's chosen hull (see js/skins.js). With a payload
  // aboard, the nose is a fairing in the hull's colours.
  function drawRocketBody(L, payload) { Skins.drawRocket(ctx, L, payload, Skins.HULL[myLook().hull]); }

  // Prograde / retrograde / target markers around the ship.
  function drawNavMarkers() {
    const m = state.mission, s = m.ship, sys = m.sys;
    if (m.landed || m.status !== 'flying') return;
    const ref = sys.dominant(s.x, s.y, m.t);
    sys.update(m.t);
    const rvx = s.vx - sys.vx[ref], rvy = s.vy - sys.vy[ref];
    const [sx, sy] = w2s(s.x, s.y);
    const R = 34;
    const pa = Math.atan2(rvy, rvx);
    const mark = (a, draw) => { const x = sx + Math.cos(a) * R, y = sy - Math.sin(a) * R; draw(x, y); };
    ctx.lineWidth = 1.5;
    if (m.level.ship.canRotate || m.level.navMarkers) {
      mark(pa, (x, y) => {
        ctx.strokeStyle = '#8df57a';
        ctx.beginPath(); ctx.arc(x, y, 5, 0, TAU); ctx.stroke();
        ctx.beginPath(); ctx.arc(x, y, 1.2, 0, TAU); ctx.stroke();
        ctx.beginPath(); ctx.moveTo(x, y - 5); ctx.lineTo(x, y - 9); ctx.moveTo(x - 5, y); ctx.lineTo(x - 9, y); ctx.moveTo(x + 5, y); ctx.lineTo(x + 9, y); ctx.stroke();
      });
      mark(pa + Math.PI, (x, y) => {
        ctx.strokeStyle = '#f5d47a';
        ctx.beginPath(); ctx.arc(x, y, 5, 0, TAU); ctx.stroke();
        ctx.beginPath(); ctx.moveTo(x - 3.5, y - 3.5); ctx.lineTo(x + 3.5, y + 3.5); ctx.moveTo(x + 3.5, y - 3.5); ctx.lineTo(x - 3.5, y + 3.5); ctx.stroke();
      });
      const g = m.currentGoal();
      if (g) {
        const q = m.goalPoint(g);
        const ta = Math.atan2(q.y - s.y, q.x - s.x);
        mark(ta, (x, y) => {
          ctx.fillStyle = '#f78cff';
          ctx.beginPath(); ctx.moveTo(x, y - 5); ctx.lineTo(x + 5, y); ctx.lineTo(x, y + 5); ctx.lineTo(x - 5, y); ctx.fill();
        });
      }
      // Heading tick.
      ctx.strokeStyle = 'rgba(255,255,255,0.35)';
      ctx.beginPath(); ctx.arc(sx, sy, R, 0, TAU); ctx.stroke();
      ctx.strokeStyle = 'rgba(255,255,255,0.9)';
      ctx.beginPath();
      ctx.moveTo(sx + Math.cos(s.angle) * (R - 5), sy - Math.sin(s.angle) * (R - 5));
      ctx.lineTo(sx + Math.cos(s.angle) * (R + 5), sy - Math.sin(s.angle) * (R + 5));
      ctx.stroke();
    }
    ctx.lineWidth = 1;
  }

  // Arrow at the screen edge pointing to the ship when it's off-screen.
  function drawEdgeIndicator() {
    const s = state.mission.ship;
    const [sx, sy] = w2s(s.x, s.y);
    if (sx > 0 && sx < W && sy > 0 && sy < H) return;
    const cx = W / 2, cy = H / 2, a = Math.atan2(sy - cy, sx - cx);
    const ex = cx + Math.cos(a) * (Math.min(W, H) / 2 - 30), ey = cy + Math.sin(a) * (Math.min(W, H) / 2 - 30);
    ctx.save(); ctx.translate(ex, ey); ctx.rotate(a);
    ctx.fillStyle = '#ffd166';
    ctx.beginPath(); ctx.moveTo(10, 0); ctx.lineTo(-6, -7); ctx.lineTo(-6, 7); ctx.fill();
    ctx.restore();
    label('ship (F)', ex, ey + 20, '#ffd166');
  }

  function label(text, x, y, color) {
    ctx.font = '600 11px "JetBrains Mono", ui-monospace, monospace';
    ctx.textAlign = 'center';
    ctx.fillStyle = 'rgba(5,6,13,0.6)';
    const w = ctx.measureText(text).width;
    ctx.fillRect(x - w / 2 - 3, y - 10, w + 6, 14);
    ctx.fillStyle = color;
    ctx.fillText(text, x, y);
  }

  // ---------------------------------------------------------------- coach
  // Big contextual prompts that teach the controls, each one dismissed by
  // doing the thing. Mastered prompts stop appearing in later missions.
  const KEY = (k) => `<kbd class="big">${k}</kbd>`;
  const HINTS = {
    drop: { key: (m) => `Path ends on target: press ${KEY('E')} to drop the ${m.cargo[0].name.toLowerCase()}`, touch: (m) => `Path ends on target: tap ${KEY('DROP')} to release the ${m.cargo[0].name.toLowerCase()}` },
    gravityturn: { key: (m) => `Tilt toward the horizon! Hold ${KEY(turnKey(m, false))}: orbit means going sideways fast`, touch: (m) => `Tilt toward the horizon! Hold ${KEY(turnKey(m, true))}: orbit means going sideways fast` },
    deploy: { key: (m) => `${m.stageSpec.name} empty! Press ${KEY('E')} to deploy the ${m.stages[m.stage + 1].name.toLowerCase()}`, touch: (m) => `${m.stageSpec.name} empty! Tap ${KEY('DEPLOY')} to release the ${m.stages[m.stage + 1].name.toLowerCase()}` },
    launch: { key: () => `Press and hold ${KEY('SPACE')} to launch`, touch: () => `Press and hold ${KEY('BURN')} to launch` },
    burn: { key: () => `Hold ${KEY('SPACE')} to fire the main engine`, touch: () => `Hold ${KEY('BURN')} to fire the main engine` },
    rotate: { key: () => `${KEY('A')} ${KEY('D')} fire side thrusters to rotate`, touch: () => `${KEY('⟲')} ${KEY('⟳')} fire side thrusters to rotate` },
    // Positive spin is counter-clockwise (A / ⟲), so the cure is D / ⟳, and vice versa.
    counter: { key: (m) => `Still spinning! Hold ${KEY(m.ship.omega > 0 ? 'D' : 'A')} and it stops at zero`, touch: (m) => `Still spinning! Hold ${KEY(m.ship.omega > 0 ? '⟳' : '⟲')} and it stops at zero` },
    warp: { key: () => `Press ${KEY('.')} to speed up time, ${KEY(',')} to slow down`, touch: () => `Tap ${KEY('»')} to speed up time, ${KEY('«')} to slow down` },
    camera: { key: () => `Press ${KEY('O')} for an overview, ${KEY('F')} to follow your ship`, touch: () => `Tap ${KEY('◎')} to switch between overview and following your ship` },
    frame: { key: () => `Press ${KEY('V')} to view your path relative to another body`, touch: () => `Tap ${KEY('V')} to view your path relative to another body` },
    gyro: { key: () => `${KEY('G')} gyro assist stops spin for you (caps the run at ★★)`, touch: () => `${KEY('G')} gyro assist stops spin for you (caps the run at ★★)` },
    // Experimental mechanics.
    latch: { key: () => `In the tether's reach: press ${KEY('E')} to latch on`, touch: () => `In the tether's reach: tap ${KEY('LATCH')}` },
    release: { key: () => `Swinging! Press ${KEY('E')} to let go when the path points at the target`, touch: () => `Swinging! Tap ${KEY('RELEASE')} when the path points at the target` },
    ionwarp: { key: () => `Ion burns are long: press ${KEY('.')} to warp while it fires (up to 10×)`, touch: () => `Ion burns are long: tap ${KEY('»')} to warp while it fires (up to 10×)` },
  };
  const LEARN_AFTER = { drop: 99, gravityturn: 2, deploy: 99, launch: 99, burn: 2, rotate: 3, counter: 4, warp: 3, camera: 2, frame: 2, gyro: 1, latch: 99, release: 99, ionwarp: 99 };

  // Which rotate control tilts the nose toward the way the launch body spins.
  function turnKey(m, touchUi) {
    const b = m.launchBody != null ? m.sys.bodies[m.launchBody] : null;
    const ccw = !b || b.spin >= 0;
    return touchUi ? (ccw ? '⟲' : '⟳') : (ccw ? 'A' : 'D');
  }

  // Angle between the nose and straight up from the body we launched from.
  function tiltFromVertical(m) {
    const b = m.sys.bodies[m.launchBody];
    m.sys.update(m.t);
    const up = Math.atan2(m.ship.y - m.sys.py[b.index], m.ship.x - m.sys.px[b.index]);
    let d = (m.ship.angle - up) % TAU;
    if (d > Math.PI) d -= TAU; if (d < -Math.PI) d += TAU;
    return Math.abs(d);
  }

  function learned(k) { return (progress.learned && progress.learned[k]) || 0; }

  function coachDone(k) {
    const c = state.coach;
    if (c.done.has(k)) return;
    c.done.add(k);
    progress.learned = progress.learned || {};
    progress.learned[k] = learned(k) + 1;
    saveProgress();
  }

  // A mission that introduces a control always prompts for it.
  function wants(k) {
    if (state.coach.done.has(k)) return false;
    const intro = state.mission && state.mission.level.introduces;
    return (intro && intro.includes(k)) || learned(k) < LEARN_AFTER[k];
  }

  // Cargo aboard, and the coast path ends where the current cargo goal wants
  // it to land: time to press DROP. (Only impact goals have a body to land on.)
  function dropHint(m, g) {
    const p = state.pred;
    return !!g && g.craft && g.type === 'hit' && m.sys.byId[g.body].index === p.hit && m.siteOk(g, p.end.x, p.end.y, p.tEnd);
  }

  function updateCoach(dt, ctl) {
    const m = state.mission, c = state.coach, L = m.level, s = m.ship;
    const active = ctl.thrust || ctl.rotate;
    c.idle = active ? 0 : c.idle + dt;
    c.spinIdle = ctl.rotate || m.gyro ? 0 : c.spinIdle + dt;
    if (m.thrusting) coachDone(m.landed ? 'launch' : 'burn');
    if (!m.landed && m.events.some(e => e.type === 'liftoff')) coachDone('launch');
    if (m.launchBody != null && !m.landed && tiltFromVertical(m) > 0.6) coachDone('gravityturn');
    if (L.ship.ion && m.thrusting && state.warp > 0) coachDone('ionwarp');
    if (ctl.rotate) {
      coachDone('rotate');
      if (c.key === 'counter' && Math.sign(ctl.rotate) !== Math.sign(s.omega)) coachDone('counter');
    }
    const spinning = Math.abs(s.omega) > 0.3 && !m.landed;
    if (c.key === 'counter' && !spinning) coachDone('counter');
    // The step-by-step tutorial does the talking while it runs.
    if (guiding() && state.guide.view && !state.guide.view.hidden) { if (c.id) { c.id = c.key = null; $('coach').classList.remove('show'); } return; }

    const grav = m.sys.grav.filter(i => !m.sys.bodies[i].hidden).length;
    let key = null;
    if (m.status !== 'flying') key = null;
    else if (m.landed) key = 'launch';
    else if (m.canDeploy() && m.stageSpec.fuel <= 1e-9) key = 'deploy';
    else if (m.tether && wants('release')) key = 'release';
    else if (!m.tether && m.tetherInRange() >= 0 && wants('latch')) key = 'latch';
    else if (L.ship.ion && m.thrusting && state.warp === 0 && m.t > 3 && wants('ionwarp')) key = 'ionwarp';
    else if (m.canDrop() && state.pred && state.pred.hit >= 0 && dropHint(m, L.goals[m.goalIndex])) key = 'drop';
    else if (m.launchBody != null && L.ship.canRotate && wants('gravityturn') && m.t - m.liftoffT > 1.2
      && m.t - m.liftoffT < 40 && tiltFromVertical(m) < 0.35) key = 'gravityturn';
    else if (L.ship.canRotate && wants('rotate') && m.t > 0.5) key = 'rotate';
    else if (L.ship.canRotate && spinning && c.spinIdle > 1.2 && wants('counter')) key = 'counter';
    else if (wants('burn') && m.dvUsed() < 1e-6 && m.t > 2) key = 'burn';
    else if (c.idle > 5 && state.warp === 0 && wants('warp')) key = 'warp';
    else if (c.idle > 2 && m.dvUsed() > 0.3 && wants('camera')) key = 'camera';
    else if (grav >= 2 && c.idle > 3 && wants('frame')) key = 'frame';
    else if (L.ship.canRotate && m.t > 25 && c.idle > 2 && wants('gyro') && state.levelIndex >= 9) key = 'gyro';
    const id = key === 'counter' ? key + Math.sign(s.omega) : key;
    if (id === c.id) return;
    c.key = key; c.id = id;
    const el = $('coach');
    if (key) { $('coach-text').innerHTML = HINTS[key][isTouch() ? 'touch' : 'key'](m); el.classList.add('show'); }
    else el.classList.remove('show');
  }

  // ---------------------------------------------------------------- guide
  // Training missions, the first time through, walk you through every move.
  // Each step says exactly what to do and highlights the control (with an
  // arrow on the touch button, or a big keycap on a keyboard). Steps that
  // need an input freeze the game until you use it, and nothing moves on
  // until the step is really done: a burn you let go of too soon freezes
  // again and asks you to keep holding. ?guide forces it on for any visit,
  // ?noguide turns it off (for automated checks that expect time to run).
  const FORCE_GUIDE = /[?&]guide/.test(location.search);
  const NO_GUIDE = /[?&]noguide/.test(location.search);
  const DONE = { done: true };
  const CTRL = {
    burn: ['SPACE', 'BURN'], rotL: ['A', '⟲'], rotR: ['D', '⟳'], warpUp: ['.', '»'], warpDown: [',', '«'],
    over: ['O', '◎'], follow: ['F', '◎'], frame: ['V', 'V'], deploy: ['E', 'DEPLOY'],
  };
  const CTRL_BTN = { burn: 'burn', rotL: 'rotL', rotR: 'rotR', warpUp: 'warpUp', warpDown: 'warpDown', over: 'cam', follow: 'cam', frame: 'frame', deploy: 'deploy' };
  const kc = (c) => KEY(c === 'deploy' && isTouch() && state.mission && state.mission.canDrop() ? 'DROP' : CTRL[c][isTouch() ? 1 : 0]);
  const tapOr = (press) => (isTouch() ? 'Tap' : press);
  const wrapA = (a) => { a %= TAU; if (a > Math.PI) a -= TAU; if (a < -Math.PI) a += TAU; return a; };

  function bodyAt(m, id) {
    const sys = m.sys, i = sys.byId[id].index;
    sys.update(m.t);
    return { x: sys.px[i], y: sys.py[i], vx: sys.vx[i], vy: sys.vy[i], i };
  }
  function relTo(m, id) {
    const b = bodyAt(m, id), s = m.ship;
    return { d: Math.hypot(s.x - b.x, s.y - b.y), v: Math.hypot(s.vx - b.vx, s.vy - b.vy), b };
  }
  // Would the coast path hit this body, even with speed scaled by k?
  function pathHits(m, id, k) {
    const s = m.ship, c = { x: s.x, y: s.y, vx: s.vx * k, vy: s.vy * k, angle: s.angle, omega: s.omega };
    const p = Phys.predict(m.sys, c, m.t, m.level.predict, { bounds: m.level.bounds, maxSteps: 8000, ignore: m.ignoreBody, fx: m.coastFx(), heat: true });
    m.sys.update(m.t);
    return p.hit === m.sys.byId[id].index;
  }
  const angleTo = (m, id) => { const b = bodyAt(m, id); return Math.atan2(b.y - m.ship.y, b.x - m.ship.x); };
  // Direction of travel, measured the way the green / yellow markers are.
  function velAngle(m) {
    const s = m.ship, sys = m.sys, ref = sys.dominant(s.x, s.y, m.t);
    sys.update(m.t);
    return Math.atan2(s.vy - sys.vy[ref], s.vx - sys.vx[ref]);
  }
  // Straight-line miss distance (no gravity) and whether it is still ahead.
  function missBy(m, id) {
    const b = bodyAt(m, id), s = m.ship;
    const rx = b.x - s.x, ry = b.y - s.y, vx = s.vx - b.vx, vy = s.vy - b.vy, v2 = vx * vx + vy * vy;
    if (v2 < 1e-9) return { d: Math.hypot(rx, ry), ahead: false };
    return { d: Math.abs(rx * vy - ry * vx) / Math.sqrt(v2), ahead: rx * vx + ry * vy > 0 };
  }
  const spd = (m, id) => relTo(m, id).v.toFixed(1);
  const atBody = (id, label) => (m) => Object.assign(bodyAt(m, id), { label });
  const atGoal = (label) => (m) => { const g = m.currentGoal(); return g ? Object.assign(m.goalPoint(g), { label }) : null; };
  // Highest point of the orbit round a body (for "burn at the top").
  const apoOf = (id) => (m) => {
    const b = bodyAt(m, id), s = m.ship, mu = m.sys.byId[id].gm;
    const rx = s.x - b.x, ry = s.y - b.y, vx = s.vx - b.vx, vy = s.vy - b.vy, r = Math.hypot(rx, ry);
    const v2 = vx * vx + vy * vy, rv = rx * vx + ry * vy;
    const ex = ((v2 - mu / r) * rx - rv * vx) / mu, ey = ((v2 - mu / r) * ry - rv * vy) / mu, e = Math.hypot(ex, ey);
    const a = 1 / (2 / r - v2 / mu);
    if (!(e > 0.02) || !(a > 0)) return null;
    return { x: b.x - ex / e * a * (1 + e), y: b.y - ey / e * a * (1 + e), label: 'HIGHEST POINT' };
  };

  // Step builders. A step's tick(m, controls, mem) returns DONE or a view:
  // { text, ctl (control to highlight), act (HOLD / PRESS / LET GO), freeze,
  //   ok (show "Got it"), point (world spot to arrow at), arc (turn to show),
  //   hud (HUD element to highlight) }. halt(m), when given, is checked after
  // every physics tick so a step can stop time at exactly the right moment.
  const S = {
    // An explanation; the game waits for "Got it".
    // hud: id of a HUD element to highlight; cam(m): where to point the
    // camera while it is shown ({ x, y, span } or 'follow').
    info: (text, point, hud, cam) => ({
      enter: cam,
      tick: (m, c, mem) => (mem.ok ? DONE : { text: text(m), freeze: true, ok: true, point: point && point(m), hud: typeof hud === 'function' ? hud() : hud }),
    }),
    // Fire the engine and keep firing until done(m). Letting go early
    // freezes the game again until the burn resumes.
    burn: (o) => ({
      burnStep: true,
      halt: o.exact ? o.done : null,
      tick(m, c, mem) {
        if (o.done(m) || !(m.stageSpec && m.stageSpec.fuel > 0)) return DONE;
        if (c.thrust) mem.held = true;
        const text = c.thrust ? o.during(m) : mem.held ? o.again(m) : o.text(m);
        return { text, ctl: 'burn', act: 'HOLD', freeze: !c.thrust, point: o.point && o.point(m), allowBurn: true, hud: o.hud };
      },
    }),
    // Stop firing: frozen until the engine is off.
    // soft: where burning more can't fail the mission (only costs stars),
    // time keeps running and you let go whenever you like.
    release: (text, soft) => ({
      tick: (m, c) => (!c.thrust ? DONE : { text: text(m), ctl: 'burn', act: 'LET GO', freeze: !soft, allowBurn: true }),
    }),
    // Speed up time until WARP reaches WARPS[min].
    warp: (min, text) => ({
      tick: (m) => (state.warp >= min ? DONE : { text: text(m), ctl: 'warpUp', act: isTouch() ? 'TAP' : 'PRESS', freeze: true, hud: 'hud-warp' }),
    }),
    // Back to normal time.
    unwarp: () => ({
      tick: (m) => (state.warp === 0 ? DONE : {
        text: `Almost there! ${tapOr('Press')} ${kc('warpDown')} until time is back to normal: WARP <b>1×</b> (now ${WARPS[state.warp]}×)`,
        ctl: 'warpDown', act: isTouch() ? 'TAP' : 'PRESS', freeze: true, hud: 'hud-warp',
      }),
    }),
    overview: (text) => ({
      tick: (m) => (!state.cam.follow ? DONE : { text: text(m), ctl: 'over', act: isTouch() ? 'TAP' : 'PRESS', freeze: true }),
    }),
    // Back to following the ship (skipped if already following).
    follow: (text) => ({
      tick: (m) => (state.cam.follow ? DONE : { text: text(m), ctl: 'follow', act: isTouch() ? 'TAP' : 'PRESS', freeze: true }),
    }),
    frame: (id, text) => ({
      tick: (m) => (frameBody() === m.sys.byId[id].index ? DONE : { text: text(m), ctl: 'frame', act: isTouch() ? 'TAP' : 'PRESS', freeze: true, hud: 'hud-frame', point: atBody(id, m.sys.byId[id].name.toUpperCase())(m) }),
    }),
    // Nothing shown; time runs until cond(m) (checked every tick with exact).
    when: (cond, exact) => ({
      halt: exact ? cond : null,
      tick: (m) => (cond(m) ? DONE : { hidden: true }),
    }),
    // Frozen until the player deploys a stage or drops cargo.
    deploy: (text, point) => ({
      tick(m, c, mem) {
        const n = m.stage * 100 - m.cargo.length;
        if (mem.n == null) mem.n = n;
        return n !== mem.n ? DONE : { text: text(m), ctl: 'deploy', act: isTouch() ? 'TAP' : 'PRESS', freeze: true, point: point && point(m) };
      },
    }),
    // Time runs; the card explains what is happening until until(m).
    coast: (o) => ({
      halt: o.exact ? o.until : null,
      tick: (m) => (o.until(m) ? DONE : { text: o.text(m), point: o.point && o.point(m) }),
    }),
    // Turn the nose to angle(m) and stop it there: a short push to start a
    // gentle turn, let it coast, then hold the other way at exactly the
    // right moment (worked out from the thrusters' own ramp-up) so it stops
    // dead on target. The game freezes at each moment a key is needed.
    aim: (o) => {
      const tol = o.tol || 0.1;
      const read = (m) => {
        const s = m.ship, want = o.angle(m), err = wrapA(want - s.angle), w = s.omega, dir = err >= 0 ? 1 : -1;
        const toward = w * dir > 1e-4, away = w * dir < -1e-4;
        // How far the nose turns while holding against the spin, plus half
        // a tick so the stop lands centred on the target.
        const stop = spinStopDist(w, m.level.ship.rcs ? m.level.ship.rcs.accel : 1.2) + Math.abs(w) * Replay.TICK / 2;
        // A calm turn: quicker for big swings, slow for small fixes.
        const rate = Math.min(0.9, Math.max(0.1, 0.6 * Math.sqrt(Math.abs(err))));
        return { s, want, err, w, dir, toward, away, rate, mustStop: away || (toward && stop >= Math.abs(err)) };
      };
      return {
        halt: (m) => { const r = read(m); return r.mustStop || (r.toward && m.rotInput === r.dir && Math.abs(r.w) >= r.rate); },
        tick(m, c, mem) {
          const r = read(m), arc = { from: r.s.angle, to: r.want }, point = o.point && o.point(m);
          // Done only with the spin fully stopped (holding against a spin
          // stops it dead): even a slow drift adds up over a long coast.
          if (Math.abs(r.err) < tol && Math.abs(r.w) < 1e-6) return DONE;
          const keyFor = (d) => (d > 0 ? 'rotL' : 'rotR');
          // After a spin is stopped, that key does nothing until it is let
          // go. Time runs once it is released, so the ship can notice.
          const latch = m.rotLatch, clearing = latch && c.rotate !== latch;
          if (latch && c.rotate === latch && ((r.mustStop || mem.stopping) && Math.abs(r.w) >= 1e-6 ? -Math.sign(r.w) : r.dir) === latch) {
            const k = keyFor(latch);
            return { text: `Let go of ${kc(k)}, then press it again`, ctl: k, act: 'LET GO', freeze: true, arc, point };
          }
          // Once told to stop the spin, see it through to a dead stop:
          // switching back mid-way would see-saw for ever.
          if (Math.abs(r.w) < 1e-6) mem.stopping = false;
          if (r.mustStop || mem.stopping) {
            const d = -Math.sign(r.w), k = keyFor(d);
            mem.started = mem.stopping = true;
            return {
              text: r.away && !r.mustStop ? `Stop the spin! <b>HOLD</b> ${kc(k)} until it stops turning`
                : r.away ? `Wrong way! <b>HOLD</b> ${kc(k)} to stop the spin`
                : `<b>NOW!</b> <b>HOLD</b> ${kc(k)} (the other way) to stop on target. It stops by itself at zero, so just hold it.`,
              ctl: k, act: 'HOLD', freeze: c.rotate !== d && !clearing, arc, point,
            };
          }
          const k = keyFor(r.dir);
          if (r.toward && Math.abs(r.w) >= r.rate) {
            mem.started = true;
            if (c.rotate === r.dir) return { text: `<b>Let go</b> of ${kc(k)}! That's enough spin: it keeps turning on its own, nothing slows a spin out here.`, ctl: k, act: 'LET GO', freeze: true, arc, point };
            return { text: `Turning… the game will stop you at the right moment to hold the other way.`, arc, point };
          }
          if (r.toward && c.rotate === r.dir) return { text: `Keep holding ${kc(k)} a moment…`, ctl: k, act: 'HOLD', arc, point };
          let text;
          if (r.toward) text = `A bit more: <b>HOLD</b> ${kc(k)} a moment longer to turn faster`;
          else if (!mem.started && o.intro) text = `${o.intro(m)}<br>Give ${kc(k)} a short push to start turning that way`;
          else if (!mem.started) text = `Give ${kc(k)} a short push to start turning toward ${o.name}`;
          else text = `Nearly lined up. A tiny push on ${kc(k)} to nudge the nose onto ${o.name}`;
          return { text, ctl: k, act: 'HOLD', freeze: c.rotate !== r.dir && !clearing, arc, point };
        },
      };
    },
  };

  // How far the nose still turns while holding against a spin of w, the
  // way the ship's side thrusters ramp up (see Mission#_step).
  function spinStopDist(w, accel) {
    const h = 1 / 120;
    let om = Math.abs(w), held = 0, d = 0;
    for (let n = 0; n < 2000 && om > 0; n++) {
      held += h;
      om -= accel * Math.min(1, 0.3 + held / 0.8) * h;
      if (om > 0) d += om * h;
    }
    return d;
  }

  // Coast in, slow time, flip round and brake to a stop beside a station.
  const arrive = (id, name) => {
    const point = atBody(id, name.replace(/^the /, '').toUpperCase());
    return [
      S.coast({
        text: () => `Coasting toward ${name}… Save your fuel: the engine stays off until it's time to brake, and the game will tell you when.`,
        // Leave room for the turn (about 4 s) and the braking burn.
        until: (m) => { const r = relTo(m, id); return r.d < 30 + r.v * 4 + r.v * r.v / 2 || !missBy(m, id).ahead; },
        exact: true, point,
      }),
      S.unwarp(),
      S.follow(() => `Zoom back in on your ship: ${tapOr('press')} ${kc('follow')}`),
      S.aim({
        angle: (m) => velAngle(m) + Math.PI, name: 'the yellow ✕', tol: 0.15,
        intro: () => `Time to stop! Your engine only pushes forward, so turn round to face the <b>yellow ✕</b>: it points straight back the way you're going.`,
      }),
      S.burn({
        text: () => `Facing backwards. Now <b>HOLD</b> ${kc('burn')} to brake`,
        during: (m) => `Braking… keep holding! Speed ${spd(m, id)}, bring it down to 0`,
        again: (m) => `Not stopped yet! <b>HOLD</b> ${kc('burn')} to keep braking (speed ${spd(m, id)})`,
        done: (m) => relTo(m, id).v < 0.2, exact: true,
      }),
      S.release(() => `Stopped! <b>Let go</b> of ${kc('burn')} now, or you'll start going backwards.`),
      S.coast({ text: () => `Parked beside ${name}. Nice flying!`, until: () => false, point }),
    ];
  };

  const GUIDES = {
    liftoff: [
      S.info(() => `This is <b>your ship</b>, sitting on the little asteroid Pebble.<br>Your mission: fly into the green planet <b>Verdant</b>.`,
        (m) => [{ x: m.ship.x, y: m.ship.y, label: 'YOUR SHIP' }, atBody('verdant', 'VERDANT')(m)]),
      S.info(() => `This bar is your <b>fuel</b>. It's counted as <b>Δv</b> ("delta-v"): the total amount you can change your speed by. Every burn uses some, and there's no refuelling.<br>Fuel left over earns stars, but don't worry about that yet: you can come back for ★★★ later.`, null, 'gauge-fuel'),
      S.burn({
        text: () => `Press and <b>HOLD</b> ${kc('burn')} to fire your engine`,
        during: () => `Keep holding ${kc('burn')}… building up speed`,
        again: () => `Not fast enough yet! <b>HOLD</b> ${kc('burn')} until the dashed line (your path) reaches Verdant`,
        // A fresh prediction, not the drawn path: that one refreshes only
        // every few frames while burning, and until you're clear of Pebble's
        // surface it ignores Pebble, so it can say "Verdant" a moment too
        // soon. And with margin: it must still hit at 95% of your speed.
        done: (m) => !m.landed && m.ignoreBody == null && pathHits(m, 'verdant', 0.95),
        point: atBody('verdant', 'VERDANT'), hud: 'gauge-fuel',
      }),
      S.release(() => `That's enough: the dashed line hits Verdant, so you'll get there. Let go of ${kc('burn')} whenever you like (or burn it all, it's fine).`, true),
      S.coast({ text: () => `That's it! The dashed line always shows where you're going. Just watch.`, until: () => false, point: atBody('verdant', 'VERDANT') }),
    ],
    point: [
      S.info(() => `No gravity out here: once you're moving, you keep going in a straight line.<br>Your nose points the wrong way. The <b>beacon</b> is over here.`, atBody('beacon', 'BEACON')),
      S.info(() => `Your <b>objective</b> is always here. The numbers under it show how you're doing: your distance to the beacon now, and how close you need to get (under 40).`, null, 'mission'),
      S.info(() => `New this mission: <b>side thrusters</b> (RCS) to turn the ship. This bar is their own fuel, in seconds of firing, separate from the engine's Δv. Turning uses it.<br><b>SPIN</b> shows how fast you're turning.`, null, 'gauge-rcs'),
      S.aim({ angle: (m) => angleTo(m, 'beacon'), name: 'the beacon', tol: 0.06, point: atBody('beacon', 'BEACON') }),
      S.burn({
        text: () => `Nose on target! Now <b>HOLD</b> ${kc('burn')} to fly toward the beacon`,
        during: (m) => `Keep holding… speed ${spd(m, 'beacon')} of 1.8`,
        again: (m) => `Keep going! <b>HOLD</b> ${kc('burn')} until your speed reaches 1.8 (now ${spd(m, 'beacon')})`,
        done: (m) => relTo(m, 'beacon').v >= 1.8, exact: true, point: atBody('beacon', 'BEACON'),
      }),
      S.release(() => `That's enough to coast all the way there. Let go of ${kc('burn')} whenever you like: burning longer just gets you there sooner.`, true),
      S.warp(3, () => `It's a long way. ${tapOr('Press')} ${kc('warpUp')} to speed up time: keep going until WARP reads <b>10×</b> (now ${WARPS[state.warp]}×)`),
      S.coast({ text: () => `Coasting to the beacon… The pink label on the dashed line says how close your path gets to it, and how long until then. ${kc('warpUp')} goes faster, ${kc('warpDown')} slower.`, until: () => false, point: atBody('beacon', 'BEACON') }),
    ],
    stop: [
      S.info(() => `Your engine only pushes <b>forward</b>, and nothing slows you down out here.<br>To stop, you turn round and burn the other way. First, get moving toward <b>Buoy 7</b>.`, atBody('buoy', 'BUOY 7')),
      S.info(() => `To <b>park</b>, both numbers under the objective must turn green:<br><b>dist</b> how far you are from the buoy (under 60)<br><b>rel v</b> your speed relative to it (under 1). Flying past fast doesn't count.`, null, 'mission'),
      S.aim({ angle: (m) => angleTo(m, 'buoy'), name: 'Buoy 7', tol: 0.08, point: atBody('buoy', 'BUOY 7') }),
      S.burn({
        text: () => `Pointing at the buoy. <b>HOLD</b> ${kc('burn')} to get moving. Only use about half your fuel (the Δv bar): stopping takes as much as starting.`,
        during: (m) => `Keep holding… speed ${spd(m, 'buoy')} of 1.5`,
        again: (m) => `Keep going! <b>HOLD</b> ${kc('burn')} until your speed reaches 1.5 (now ${spd(m, 'buoy')})`,
        done: (m) => relTo(m, 'buoy').v >= 1.5, exact: true, point: atBody('buoy', 'BUOY 7'), hud: 'gauge-fuel',
      }),
      S.release(() => `<b>Let go</b> of ${kc('burn')}! You'll keep this speed all the way, and the rest of your fuel is for braking.`),
      S.warp(3, () => `${tapOr('Press')} ${kc('warpUp')} to speed up time while you coast: keep going until WARP reads <b>10×</b> (now ${WARPS[state.warp]}×)`),
      ...arrive('buoy', 'Buoy 7'),
    ],
    longcoast: [
      S.info(() => `The outpost is a <b>long</b> way off, and you're already pointing straight at it.`, atBody('outpost', 'OUTPOST')),
      S.burn({
        text: () => `<b>HOLD</b> ${kc('burn')} to get moving. Like last time, keep enough fuel to stop at the other end.`,
        during: (m) => `Keep holding… speed ${spd(m, 'outpost')} of 1.5`,
        again: (m) => `Keep going! <b>HOLD</b> ${kc('burn')} until your speed reaches 1.5 (now ${spd(m, 'outpost')})`,
        done: (m) => relTo(m, 'outpost').v >= 1.5, exact: true, point: atBody('outpost', 'OUTPOST'), hud: 'gauge-fuel',
      }),
      S.release(() => `<b>Let go</b> of ${kc('burn')}! Save the rest for braking.`),
      S.overview(() => `The outpost is far off screen. ${tapOr('Press')} ${kc('over')} to zoom out and see the whole trip: you, the outpost and the dashed line between`),
      S.warp(4, () => `At this speed the trip takes ages. ${tapOr('Press')} ${kc('warpUp')} to speed up time: keep going until WARP reads <b>25×</b> (now ${WARPS[state.warp]}×)`),
      ...arrive('outpost', 'the outpost'),
    ],
    bigpicture: [
      S.info(() => `You're in orbit round the planet <b>Terra</b>. You need to fly through a <b>gate</b> far out on the other side, too far to see from here.`, atGoal('GATE')),
      S.overview(() => `${tapOr('Press')} ${kc('over')} to zoom out and see the whole picture`),
      S.info(() => `This panel describes your orbit round Terra:<br><b>ALT</b> your height above the surface · <b>SPD</b> your speed<br><b>AP</b> the highest point of your orbit · <b>PE</b> the lowest point`, null, 'orbit'),
      S.burn({
        text: () => `See the dashed line? That's your path: right now it just circles Terra.<br><b>HOLD</b> ${kc('burn')} and watch it stretch out toward the gate`,
        during: () => `Keep holding… watch the dashed line grow toward the gate, and <b>AP</b> (your highest point) climb`, hud: 'hud-ap',
        again: () => `Not there yet! <b>HOLD</b> ${kc('burn')} until the dashed line reaches the gate`,
        done: (m) => !!(state.pred && state.pred.ca && state.pred.ca.d < 40),
        point: atGoal('GATE'),
      }),
      S.release(() => `<b>Let go</b> of ${kc('burn')}! The dashed line runs through the gate, so now you just coast.`),
      S.warp(1, () => `${tapOr('Press')} ${kc('warpUp')} to speed up time`),
      S.coast({ text: () => `Coasting to the gate… ${tapOr('Press')} ${kc('follow')} any time to follow your ship again.`, until: () => false, point: atGoal('GATE') }),
    ],
    movingframe: [
      S.info(() => `Let's zoom way out. In the middle is <b>Sol</b>, the Sun, and the big circle is <b>Terra's orbit</b>. Terra races round it, and you're in orbit round Terra, so you get carried along too.`,
        atBody('terra', 'TERRA (AND YOU)'), null, (m) => ({ x: 0, y: 0, span: 19000 })),
      S.info(() => `Closer in. See <b>FRAME</b>? It says <b>Inertial</b>: the camera is fixed to the distant stars. Seen that way, Terra drags you along so fast that your path (the dashed line) is a long smear.`,
        atBody('terra', 'TERRA'), 'hud-frame', (m) => Object.assign(bodyAt(m, 'terra'), { span: 4500 })),
      S.info(() => `A <b>reference frame</b> is whose point of view you watch from.<br>Toss a ball on a moving train: to someone on the train it just goes up and down. To someone on the platform it streaks along with the train. Same ball, different point of view.`, null, 'hud-frame'),
      S.frame('terra', () => `Now ride along with Terra: ${tapOr('press')} ${kc('frame')} until FRAME reads <b>Terra</b>, and watch the dashed line (now: ${frameName()})`),
      S.info(() => `From Terra's point of view Terra stands still, and the smear becomes a <b>loop</b>: your orbit round Terra. Nothing about your flight changed, only the point of view.`, apoOf('terra'), null,
        (m) => Object.assign(bodyAt(m, 'terra'), { span: 900 })),
      S.follow(() => `${tapOr('Press')} ${kc('follow')} to zoom back in on your ship`),
      S.info(() => `The loop is stretched. Your job: make it <b>round</b>, by burning at its <b>highest point</b>.`, apoOf('terra')),
      S.info(() => `How orbit objectives work: under the objective, <b>low</b> and <b>high</b> are your orbit's lowest and highest points right now. <b>Both</b> must sit inside the band (210 to 290 k).<br>Then keep the engine off for 3 s while the game confirms it.`, null, 'mission'),
      S.warp(1, () => `${tapOr('Press')} ${kc('warpUp')} to speed up time and coast up there`),
      S.coast({
        text: () => `Coasting up to the highest point… the game will stop you there.`,
        until: (m) => {
          const b = bodyAt(m, 'terra'), s = m.ship, rx = s.x - b.x, ry = s.y - b.y, r = Math.hypot(rx, ry);
          const vr = (rx * (s.vx - b.vx) + ry * (s.vy - b.vy)) / r;
          // Right at the top: just before it, prograde still points upward.
          return vr <= 0 && r > 200;
        },
        exact: true, point: apoOf('terra'),
      }),
      S.unwarp(),
      S.aim({
        angle: velAngle, name: 'the green ⊕', tol: 0.15,
        intro: () => `You're at the top. Turn to face the <b>green ⊕</b> marker: the way you're moving (prograde).`,
      }),
      S.burn({
        text: () => `Now <b>HOLD</b> ${kc('burn')} to speed up and round out the loop`,
        during: (m) => { const g = m.currentGoal(), o = m.orbitAbout(m.goalPoint(g), g.body, m.ship); return `Keep holding… low point ${Math.max(0, o.pe - 50).toFixed(0)} k, raise it to 210 k`; },
        again: () => `Not round yet! <b>HOLD</b> ${kc('burn')} to keep raising the low side of the loop`,
        done: (m) => { const g = m.currentGoal(), o = m.orbitAbout(m.goalPoint(g), g.body, m.ship); return o.bound && o.pe >= 268 && o.ap <= 335; },
        exact: true,
      }),
      S.release(() => `<b>Let go</b> of ${kc('burn')}! Your orbit is round.`),
      S.coast({ text: () => `Engine off… the bar under the objective fills as your orbit is confirmed. (If something would break the orbit, such as a moon or the ground, you'd get "Not a real orbit yet" instead.)`, until: () => false }),
    ],
    leanburn: [
      S.info(() => `You're already drifting right, but the dashed line passes <b>below</b> the depot.<br>Stopping and starting again would waste fuel. Instead, nudge your path <b>sideways</b>.`, atBody('depot', 'DEPOT')),
      S.info(() => `Watch the clock: <b>T+</b> is how long the mission has been running, and after the slash is the time limit. Run out and the mission fails.`, null, 'hud-time'),
      S.aim({ angle: () => Math.PI / 2, name: 'straight up', tol: 0.1, intro: () => `First, point the nose <b>straight up ↑</b>.` }),
      S.burn({
        text: () => `Now a <b>short</b> burn: <b>HOLD</b> ${kc('burn')} and watch the dashed line swing up toward the depot`,
        during: () => `Keep holding… the dashed line is swinging up`,
        again: () => `Not yet! <b>HOLD</b> ${kc('burn')} until the dashed line passes right beside the depot`,
        done: (m) => missBy(m, 'depot').d < 30, exact: true, point: atBody('depot', 'DEPOT'),
      }),
      S.release(() => `<b>Let go</b> of ${kc('burn')}! The path now passes just beside the depot (straight into it would be a crash).`),
      S.warp(4, () => `${tapOr('Press')} ${kc('warpUp')} to speed up time while you drift: keep going until WARP reads <b>25×</b> (now ${WARPS[state.warp]}×)`),
      ...arrive('depot', 'the depot'),
    ],
  };

  // Lessons: the first mission that brings in something new (a control, a
  // readout or a rule) stops to explain it at the moment it matters,
  // highlights it and, for a new control, waits until you use it. Between
  // stops you fly the mission yourself.
  // Where a goal's landing site is on its (spinning) body right now.
  const siteOf = (gi, label) => (m) => {
    const g = m.level.goals[gi], b = bodyAt(m, g.body), B = m.sys.byId[g.body];
    const a = g.site.angle + B.spin * m.t;
    return { x: b.x + Math.cos(a) * B.radius, y: b.y + Math.sin(a) * B.radius, label };
  };
  // The coast path ends on this goal's body, inside its site.
  const pathEndsIn = (m, gi) => {
    const g = m.level.goals[gi], p = state.pred;
    return !!p && p.hit >= 0 && p.hit === m.sys.byId[g.body].index && m.siteOk(g, p.end.x, p.end.y, p.tEnd);
  };
  const tiltOf = (m, id) => {
    const b = bodyAt(m, id), up = Math.atan2(m.ship.y - b.y, m.ship.x - b.x);
    return Math.abs(wrapA(m.ship.angle - up));
  };
  // The mission's overview, to show something that starts off screen.
  const overviewCam = (m) => ({ x: m.level.view.x, y: m.level.view.y, span: m.level.view.span });
  const LESSONS = {
    reachorbit: [
      S.info(() => `New: <b>launching</b> from the ground. Orbit means going <b>sideways</b> fast enough that you keep falling round the planet instead of into it.<br>Burn straight up first to clear the ground, and the game will stop you when it's time to tilt.`,
        (m) => ({ x: m.ship.x, y: m.ship.y, label: 'YOUR SHIP' })),
      S.when((m) => !m.landed && m.liftoffT != null && m.t - m.liftoffT > 1.2, true),
      {
        tick(m, c, mem) {
          if (tiltOf(m, 'gaia') > 0.6) return DONE;
          const k = m.sys.byId.gaia.spin >= 0 ? 'rotL' : 'rotR', d = k === 'rotL' ? 1 : -1;
          return { text: `Clear of the ground. Now tilt toward the horizon, the way Gaia spins (its spin gives you free speed): <b>HOLD</b> ${kc(k)} while you keep burning`, ctl: k, act: 'HOLD', freeze: c.rotate !== d };
        },
      },
      S.info(() => `Keep burning sideways and watch <b>PE</b>, the lowest point of your orbit. While it's below the ground your path still comes down. Once PE is above 30 k, you're in orbit: let go.`, null, 'hud-pe'),
    ],
    deorbit: [
      S.info(() => `New control: <b>gyro assist</b>. ${tapOr('Press')} ${KEY('G')} and the side thrusters stop any spin for you, so the nose holds still. Handy, but a run that uses it earns at most <b>★★</b>.`,
        null, () => (isTouch() ? 'btn-gyro' : 'gyro-row')),
    ],
    eventhorizon: [
      S.info(() => `New kind of objective: <b>escape</b>. Instead of reaching something, get far enough away from the black hole (the objective shows how far).<br>The label on your dashed path now says <b>farthest</b>: how far out your path will take you.`, null, 'mission'),
    ],
    lagrange: [
      S.info(() => `New kind of objective: <b>hold</b>. L4 isn't an object, it's a point in space that rides along with Vesta (the game marks it).<br>Get within 40 k of it, moving <b>with</b> it, and stay there: the bar under the objective fills over 30 s.`, atGoal('L4'), 'mission'),
    ],
    satellite: [
      S.info(() => `New: a <b>two-stage</b> rocket. The <b>Booster</b> is at the bottom, the <b>Satellite</b> on top, and each has its own fuel bar.<br>Launch and tilt toward the horizon as in Reach Orbit. The game will stop you when the booster runs dry.`, null, 'stage-gauges'),
      S.when((m) => m.canDeploy() && m.stageSpec.fuel <= 1e-9, true),
      S.deploy(() => `Booster empty! Dead weight now. ${tapOr('Press')} ${kc('deploy')} to drop it and fly on with the satellite.`),
      S.info(() => `Booster away (its path is drawn as it falls). The satellite is much lighter, so its small tank goes a long way: this is its fuel bar. Coast to the top of the arc and burn prograde until PE clears the ground.`, null, 'sg-1'),
    ],
    releasepoint: [
      S.info(() => `New: <b>cargo</b>. The pod has no engine: once dropped it just coasts, so your dashed path is exactly where it will go.<br>Burn retrograde until the path ends in the green drop zone. The game will stop you there.`, siteOf(0, 'DROP ZONE'), 'cargo-row'),
      S.when((m) => m.canDrop() && pathEndsIn(m, 0)),
      S.deploy(() => `Your path ends in the drop zone (the label says <b>DROP NOW → IMPACT</b>). ${tapOr('Press')} ${kc('deploy')} to release the pod.`, siteOf(0, 'DROP ZONE')),
      S.info(() => `Pod away! But <b>your</b> path still hits the ground too. Burn prograde to climb back into a safe orbit.`),
    ],
    splashdown: [
      S.info(() => `Spent boosters fall back to the ground, so they're aimed at a safe <b>splash zone</b>. The label by your path says where a stage dropped right now would come down.<br>Climb steeply. The game will stop you when the booster would land in the zone.`, siteOf(0, 'SPLASH ZONE')),
      S.when((m) => m.canDeploy() && pathEndsIn(m, 0)),
      S.deploy(() => `<b>DEPLOY NOW → IMPACT</b>: dropped here, the booster lands in the splash zone. ${tapOr('Press')} ${kc('deploy')} to drop it. Any fuel left in it is lost, so the satellite has to make up the rest.`, siteOf(0, 'SPLASH ZONE')),
    ],
    clearstation: [
      S.info(() => `Spent stages drift <b>forever</b>, and they can hit things. The red dashed line from your ship shows where a stage dropped right now would go, and its label says whether that orbit crosses the station's. If it crosses, they meet eventually.`, atBody('kepler', 'KEPLER STATION'), null, overviewCam),
      S.follow(() => `${tapOr('Press')} ${kc('follow')} to zoom back in on your ship`),
    ],
    fueldepot: [
      S.info(() => `New: <b>pickups</b>. Fly your path through the fuel canister to top up your tank. It glows green when your dashed path will pass through it.`, atBody('canister', 'FUEL'), null, overviewCam),
      S.follow(() => `${tapOr('Press')} ${kc('follow')} to zoom back in on your ship`),
    ],
    nofly: [
      S.info(() => `New: a <b>keep-out zone</b>, the red ring round the guard satellite. It moves with the guard, and flying into it fails the mission.<br>Your dashed path turns <b>red</b> where it would cross the zone, and an alarm sounds.`, atBody('guard', 'KEEP OUT'), null, overviewCam),
      S.follow(() => `${tapOr('Press')} ${kc('follow')} to zoom back in on your ship`),
      S.when((m) => !!(state.pred && state.pred.zone)),
      S.info(() => `Your path now crosses the zone: see the red stretch? Don't fly that path. Wait for the guard to move on, or change your burn, until the path stays clear.`, atBody('guard', 'KEEP OUT')),
    ],
    cleanzone: [
      S.info(() => `New: an <b>amber</b> zone is closed to <b>everything</b>: your ship, dropped cargo and spent stages. A stage dropped on an orbit that crosses the zone's band will drift in sooner or later. Before you deploy, the label by your ship says where the stage would end up.`, atBody('haven', 'CLOSED ZONE'), null, overviewCam),
      S.follow(() => `${tapOr('Press')} ${kc('follow')} to zoom back in on your ship`),
    ],
    spinburn: [
      S.info(() => `Your side thrusters have only <b>1 second</b> of propellant left (the RCS bar). That's a few taps: enough to start a slow spin, not to aim every burn. Make each tap count.`, null, 'gauge-rcs'),
    ],
    sunburn: [
      S.info(() => `New: <b>radiation</b>. Ardent's glow is strongest close in (four times as strong at half the distance).<br>This is your <b>dose</b>: the total radiation you've taken. Hit the limit and the mission fails.`, null, 'gauge-mech'),
      S.info(() => `The glow along your dashed path shows where you'd take radiation: the brighter, the worse. Plan paths that spend as little time as possible in the bright part.`, atBody('ardent', 'ARDENT')),
    ],
    sendrelease: [
      S.info(() => `New: <b>cargo with its own dose limit</b>. The probe is shielded while it's aboard, but once dropped it has to land before it takes 55 Sv. A mark on your dashed path shows where it would reach its limit if you dropped it now.`, atBody('cinder', 'CINDER')),
    ],
    shadedrop: [
      S.info(() => `New: <b>shadows</b> block radiation. Behind Veil is a dark cone, the <b>umbra</b>, where you take none, inside a lighter penumbra. The glow on your dashed path goes out where it passes through shade.`, atBody('veil', 'VEIL')),
    ],
    beacon: [
      S.info(() => `New: a <b>pulsar</b>. Pharos sweeps two narrow beams round like a lighthouse: inside a beam the dose is huge, outside there's none.<br>Skerry casts a sharp shadow wedge, and Lee Light marks it.`, atBody('leelight', 'LEE LIGHT')),
    ],
    stormwarn: [
      S.info(() => `New: a <b>magnetosphere</b>, Halde's blue bubble. Inside it the star's wind can't reach you. The ring is a <b>radiation belt</b>: 1 Sv every second you're in it, so cross it fast.`, atBody('halde', 'HALDE')),
      S.info(() => `A <b>storm</b> is scheduled: the warning at the bottom counts down to it. When it hits it squashes the bubble in past your orbit, so be under the belt by then.`, null, 'alert'),
    ],
  };

  // The first time the crash alarm ever sounds (in any mission, once the
  // mission's own guide has finished), stop and say what it means.
  function alarmLesson(m) {
    if (NO_GUIDE || guiding() || (progress.learned && progress.learned.alarmNote)) return;
    progress.learned = progress.learned || {};
    progress.learned.alarmNote = 1;
    saveProgress();
    const p = state.pred, crash = p && p.hit >= 0 && p.end ? { x: p.end.x, y: p.end.y, label: 'CRASH HERE' } : null;
    state.guide = {
      id: 'alarm', free: true, i: 0, mem: [{}], view: null, over: false, sig: null, html: null,
      steps: [S.info(() => `Hear that beeping? It's the <b>crash alarm</b>: your dashed path ends in a crash${p && p.zone ? ' or runs into a zone' : ''} that isn't your target. It beeps faster as it gets closer.<br>Change your path in time, or it happens.`, () => crash)],
    };
  }

  // Lessons already finished this session (a retry skips them).
  const lessonsSeen = new Set();
  function startGuide(L) {
    const def = GUIDES[L.id] || LESSONS[L.id];
    const free = !GUIDES[L.id];
    state.guide = def && !NO_GUIDE && (FORCE_GUIDE || !progress.stars[L.id]) && !(free && lessonsSeen.has(L.id) && !FORCE_GUIDE)
      ? { id: L.id, steps: def, free, i: 0, mem: [{}], view: null, over: false, sig: null, html: null }
      : null;
    guideRender(null);
  }
  const guiding = () => !!(state.guide && !state.guide.over);

  // Advance through finished steps and work out what to show this frame.
  function guideUpdate(m, c) {
    const g = state.guide;
    if (!g || g.over) return null;
    let v = null;
    if (m.status === 'flying') {
      while (g.i < g.steps.length) {
        const st = g.steps[g.i], mem = g.mem[g.i];
        if (!mem.entered) { mem.entered = true; if (st.enter) guideCam(st.enter(m)); }
        v = st.tick(m, c, mem);
        if (!v.done) break;
        v = null; g.i++; g.mem[g.i] = {};
      }
    }
    if (!v) { g.over = true; if (g.free && g.i >= g.steps.length) lessonsSeen.add(g.id); }
    // In Training the engine stays off between burns while another burn is
    // still to come, so the fuel it needs (braking, mostly) can't be spent
    // early. Once no burn is left there's nothing to save it for, and
    // lessons in later missions leave the flying to you anyway.
    if (v) {
      const later = g.steps.slice(g.i + 1).some((st) => st.burnStep);
      v.lockEngine = !g.free && later && !v.allowBurn;
      v.locked = !!(v.lockEngine && c.thrust && !v.freeze && !v.hidden);
      v.burnedBefore = g.steps.slice(0, g.i).some((st) => st.burnStep);
    }
    g.view = v;
    guideRender(v && !v.hidden ? v : null);
    return v;
  }
  // While the tutorial runs, the engine fires only when a step asks for it.
  function guideControls(c) {
    const v = guiding() && !state.guide.free && state.guide.view;
    if (v && c.thrust && v.lockEngine) c.thrust = false;
    return c;
  }
  // Point the camera somewhere for a step ({ x, y, span }) or back at the ship.
  function guideCam(to) {
    if (!to) return;
    const c = state.cam;
    if (to === 'follow') { c.follow = true; return; }
    c.follow = false; c.tx = to.x; c.ty = to.y; c.tzoom = Math.min(W, H) / to.span;
  }
  // After each physics tick: should time stop right here?
  function guideHalt(m) {
    const g = state.guide, st = g && !g.over && g.steps[g.i];
    return !!(st && st.halt && st.halt(m));
  }
  function guideOk() {
    const g = state.guide;
    if (g && !g.over && g.view && g.view.ok) g.mem[g.i].ok = true;
  }

  const guideRowEl = (v) => {
    const el = v && v.hud && $(v.hud);
    // A readout in its own row lights the row; one in a grid, just itself.
    return el ? (/^hud-/.test(el.id) && !el.parentElement.classList.contains('grid') ? el.parentElement : el) : null;
  };
  // An element's box in layout pixels relative to the HUD (getBoundingClientRect
  // would be rotated on a phone held upright).
  function layoutRect(el) {
    let x = 0, y = 0;
    const w = el.offsetWidth, h = el.offsetHeight;
    for (let e = el; e && e.id !== 'hud'; e = e.offsetParent) { x += e.offsetLeft; y += e.offsetTop; }
    return { x, y, w, h };
  }
  function topPanel(el) {
    let p = el && el.closest('.panel');
    while (p && p.parentElement && p.parentElement.closest('.panel')) p = p.parentElement.closest('.panel');
    return p;
  }
  function guideRender(v) {
    const g = state.guide, el = $('guide');
    $('hud').classList.toggle('guide-frozen', !!(v && v.freeze));
    el.classList.toggle('show', !!v);
    el.classList.toggle('frozen', !!(v && v.freeze));
    const sig = v ? [v.ctl, v.hud, isTouch()].join('|') : '';
    if (!g || sig !== g.sig) {
      if (g) g.sig = sig;
      const btn = v && v.ctl ? CTRL_BTN[v.ctl] : null;
      for (const b of document.querySelectorAll('#touch button')) b.classList.toggle('guide-hl', !!btn && b.dataset.key === btn);
      const hp = v && v.hud ? topPanel($(v.hud)) : null;
      for (const p of document.querySelectorAll('#hud .panel')) p.classList.toggle('guide-hl', p === hp);
      // The exact readout too (a readout's whole row), with an arrow at it
      // from whichever side has room.
      for (const r of document.querySelectorAll('#hud .guide-row')) r.classList.remove('guide-row', 'from-left', 'from-right');
      const row = guideRowEl(v);
      if (row) {
        const rr = layoutRect(row);
        row.classList.add('guide-row', rr.x + rr.w / 2 > W / 2 ? 'from-left' : 'from-right');
      }
    }
    if (!v) return;
    const key = v.ctl && !isTouch()
      ? `<div class="g-key"><span class="g-arrow">▼</span><kbd class="big">${CTRL[v.ctl][0]}</kbd><span class="g-act">${v.act || ''}</span></div>`
      : '';
    const lock = !v.locked ? '' : `<div class="g-lock">${v.burnedBefore
      ? 'Engine off for now: you\'ll need the rest of your fuel for the next burn. The tutorial will tell you when.'
      : 'Not yet: the tutorial will tell you when to burn.'}</div>`;
    const html = `<div class="g-head"><span class="g-badge">${v.freeze ? (v.ok ? '⏸ PAUSED' : '⏸ PAUSED · YOUR MOVE') : 'TUTORIAL'}</span>`
      + `<button id="guide-skip" class="g-skip">Skip tutorial</button></div>`
      + `<div class="g-text">${v.text}</div>${lock}${key}`
      + (v.ok ? `<button id="guide-ok" class="primary">Got it ▸${isTouch() ? '' : ' <span class="g-hint">Enter</span>'}</button>` : '');
    if (html === g.html) return;
    g.html = html;
    el.innerHTML = html;
    const ok = $('guide-ok');
    if (ok) ok.onclick = guideOk;
    $('guide-skip').onclick = () => { if (state.guide) { state.guide.over = true; guideRender(null); } };
  }

  // Place the card wherever it hides least of what matters: the ship above
  // all, then the turn arrow, the targets, the path between ship and
  // target, and whatever is highlighted. Phones favour the left side (the
  // middle of the screen is where the flying happens); a step keeps its spot
  // unless moving uncovers something. (Layout sizes, not screen boxes: on a
  // phone held upright the whole page is drawn sideways.)
  function placeGuideCard(g, v, sx, sy, pts) {
    const card = $('guide');
    if (!card.offsetHeight) return;
    if (g.placeStep !== g.i) { g.placeStep = g.i; g.place = null; }
    // Re-check a few times a second (measuring forces a layout).
    if (g.place && (g.placeTick = (g.placeTick || 0) + 1) % 8) return;
    const touchUi = isTouch();
    const full = Math.min(touchUi ? 560 : 580, W * (touchUi ? 0.6 : 1) - 32);
    const side = Math.min(touchUi ? 340 : 380, W * (touchUi ? 0.42 : 0.36));
    const prev = g.place;
    card.style.width = full + 'px';
    const hFull = card.offsetHeight;
    card.style.width = side + 'px';
    const hSide = Math.min(H - 40, card.offsetHeight);
    const top0 = touchUi ? 52 : Math.max(60, H * 0.12), bot0 = touchUi ? 120 : 110;
    const midY = Math.max(top0, Math.min((H - hSide) / 2, H - hSide - bot0));
    const pref = touchUi
      ? { leftMid: 0, leftLow: 0.05, rightMid: 0.15, top: 0.2, bottom: 0.3, middle: 0.4 }
      : { top: 0, leftMid: 0.1, rightMid: 0.1, leftLow: 0.15, bottom: 0.2, middle: 0.4 };
    const spots = [
      { k: 'top', x: W / 2, w: full, y: top0, h: hFull },
      { k: 'bottom', x: W / 2, w: full, y: H - hFull - bot0, h: hFull },
      { k: 'leftMid', x: 12 + side / 2, w: side, y: midY, h: hSide },
      { k: 'leftLow', x: 12 + side / 2, w: side, y: H - hSide - bot0, h: hSide },
      { k: 'rightMid', x: W - 12 - side / 2, w: side, y: midY, h: hSide },
      { k: 'middle', x: W / 2, w: full, y: (H - hFull) / 2, h: hFull },
    ];
    const avoid = [{ x: sx, y: sy, r: 40, w: 10 }];
    if (v.arc) avoid.push({ x: sx, y: sy, r: 70, w: 4 }, { x: sx + Math.cos(v.arc.to) * 120, y: sy - Math.sin(v.arc.to) * 120, r: 25, w: 2 });
    for (const q of pts) {
      if (!q.on) continue;
      avoid.push({ x: q.x, y: q.y - 20, r: 40, w: 3 });
      // The stretch of space between ship and target.
      for (let k = 1; k < 6; k++) avoid.push({ x: sx + (q.x - sx) * k / 6, y: sy + (q.y - sy) * k / 6, r: 15, w: 0.5 });
    }
    // Boxes: the highlighted readout, the highlighted button and its arrow,
    // and the objective panel.
    const boxes = [];
    const row = guideRowEl(v);
    if (row) boxes.push({ ...layoutRect(row), w2: 5 });
    const btn = v.ctl && touchUi && document.querySelector(`#touch button[data-key="${CTRL_BTN[v.ctl]}"]`);
    if (btn) { const b = layoutRect(btn); boxes.push({ x: b.x, y: b.y - 50, w: b.w, h: b.h + 50, w2: 5 }); }
    boxes.push({ ...layoutRect($('mission')), w2: 1 });
    const cost = (sp) => {
      const l = sp.x - sp.w / 2, r = sp.x + sp.w / 2, t = sp.y, b = sp.y + sp.h;
      let sum = pref[sp.k];
      for (const a of avoid) {
        const dx = Math.max(0, l - a.x, a.x - r), dy = Math.max(0, t - a.y, a.y - b);
        if (Math.hypot(dx, dy) < a.r) sum += a.w;
      }
      for (const q of boxes) if (q.x < r + 8 && q.x + q.w > l - 8 && q.y < b + 8 && q.y + q.h > t - 8) sum += q.w2;
      return sum;
    };
    let best = spots.reduce((x, y) => (cost(y) < cost(x) ? y : x));
    const cur = prev && spots.find((sp) => sp.k === prev.k);
    if (cur && cost(cur) - cost(best) < 1) best = cur;
    g.place = best;
    card.style.width = best.w + 'px';
    card.style.left = best.x + 'px';
    card.style.top = Math.max(8, best.y) + 'px';
  }

  // World-space pointers: a spotlight on what matters, an arrow at the
  // target and, for turns, which way to turn and where to stop.
  function drawGuide() {
    const g = state.guide, v = g && !g.over && g.view, m = state.mission;
    if (!v || v.hidden) return;
    const now = performance.now() / 1000, bob = Math.sin(now * 6) * 5;
    const [sx, sy] = w2s(m.ship.x, m.ship.y);
    // One target or several (e.g. "this is your ship" and the planet).
    const pts = (Array.isArray(v.point) ? v.point : v.point ? [v.point] : []).filter(Boolean).map((q) => {
      const [px, py] = w2s(q.x, q.y);
      return { x: px, y: py, label: q.label || '', on: px > 30 && px < W - 30 && py > 30 && py < H - 30 };
    });
    const pt = pts[0] || null;
    placeGuideCard(g, v, sx, sy, pts);
    if (v.freeze) {
      // Dim everything but the ship and the targets.
      ctx.fillStyle = 'rgba(3, 4, 10, 0.5)';
      ctx.beginPath(); ctx.rect(0, 0, W, H);
      ctx.moveTo(sx + 70, sy); ctx.arc(sx, sy, 70, 0, TAU);
      for (const q of pts) if (q.on && Math.hypot(q.x - sx, q.y - sy) > 110) { ctx.moveTo(q.x + 46, q.y); ctx.arc(q.x, q.y, 46, 0, TAU); }
      ctx.fill('evenodd');
    }
    ctx.save();
    ctx.strokeStyle = ctx.fillStyle = '#7cf7d4';
    ctx.shadowColor = 'rgba(124, 247, 212, 0.8)'; ctx.shadowBlur = 10;
    for (const pt of pts) {
      if (pt.on) {
        ctx.lineWidth = 3;
        ctx.beginPath(); ctx.arc(pt.x, pt.y, 20 + Math.sin(now * 5) * 4, 0, TAU); ctx.stroke();
        const ay = pt.y - 30 + bob;
        ctx.beginPath(); ctx.moveTo(pt.x, ay); ctx.lineTo(pt.x - 11, ay - 16); ctx.lineTo(pt.x + 11, ay - 16); ctx.fill();
        ctx.shadowBlur = 0; label(pt.label, pt.x, ay - 22, '#7cf7d4');
        ctx.shadowBlur = 10;
      } else {
        // Off screen: an arrow at the edge pointing the way.
        const a = Math.atan2(pt.y - H / 2, pt.x - W / 2), rr = Math.min(W, H) / 2 - 50;
        const ex = W / 2 + Math.cos(a) * (rr + bob), ey = H / 2 + Math.sin(a) * (rr + bob);
        ctx.save(); ctx.translate(ex, ey); ctx.rotate(a);
        ctx.beginPath(); ctx.moveTo(18, 0); ctx.lineTo(-10, -13); ctx.lineTo(-10, 13); ctx.fill();
        ctx.restore();
        ctx.shadowBlur = 0; label(pt.label + ' (that way)', ex, ey + 30, '#7cf7d4');
        ctx.shadowBlur = 10;
      }
    }
    if (v.arc) {
      // Curved arrow round the ship from the nose to where it should point.
      const R = 52, a0 = v.arc.from, a1 = v.arc.to, err = wrapA(a1 - a0), dir = err >= 0 ? 1 : -1;
      ctx.shadowBlur = 8; ctx.lineWidth = 4;
      if (Math.abs(err) > 0.05) {
        ctx.beginPath(); ctx.arc(sx, sy, R, -a0, -(a0 + err), dir > 0); ctx.stroke();
        const ex = sx + Math.cos(a1) * R, ey = sy - Math.sin(a1) * R, ta = a1 + dir * Math.PI / 2;
        const tx = Math.cos(ta), ty = -Math.sin(ta), nx = -ty, ny = tx;
        ctx.beginPath(); ctx.moveTo(ex + tx * 12, ey + ty * 12); ctx.lineTo(ex + nx * 9, ey + ny * 9); ctx.lineTo(ex - nx * 9, ey - ny * 9); ctx.fill();
      }
      // Where the nose should end up.
      ctx.setLineDash([6, 6]); ctx.lineWidth = 2.5;
      ctx.beginPath(); ctx.moveTo(sx + Math.cos(a1) * 20, sy - Math.sin(a1) * 20); ctx.lineTo(sx + Math.cos(a1) * 110, sy - Math.sin(a1) * 110); ctx.stroke();
      ctx.setLineDash([]);
      ctx.shadowBlur = 0;
      const lx = sx + Math.cos(a1) * 128, ly = sy - Math.sin(a1) * 128 + 4;
      if (!(pt && pt.on && Math.hypot(pt.x - lx, pt.y - ly) < 90)) label('POINT HERE', lx, ly, '#7cf7d4');
    }
    ctx.restore();
  }

  // Keycap chips listing the controls a mission uses (briefing screen).
  function controlChips(L) {
    const t = isTouch();
    const chips = [[t ? 'BURN' : 'SPACE', 'main engine']];
    if (L.ship.canRotate) chips.push([t ? '⟲ ⟳' : 'A D', 'rotate'], [t ? '« »' : ', .', 'time warp']);
    else chips.push([t ? '« »' : ', .', 'time warp']);
    const grav = L.bodies.filter(b => b.gm > 0 && !b.hidden).length;
    chips.push([t ? '◎' : 'F O', 'follow / overview']);
    if (L.ship.stages.length > 1) chips.push([t ? 'DEPLOY' : 'E', 'drop a spent stage']);
    if (L.ship.cargo && L.ship.cargo.length) chips.push([t ? 'DROP' : 'E', 'release cargo']);
    if (L.bodies.some(b => b.tether)) chips.push([t ? 'LATCH' : 'E', 'latch onto / let go of the tether']);
    if (grav >= 2) chips.push(['V', 'reference frame']);
    if (L.ship.canRotate) chips.push(['G', 'gyro assist (★★ max)']);
    return chips.map(([k, d]) => `<span class="chip"><kbd>${k}</kbd> ${d}</span>`).join('');
  }

  // ------------------------------------------------------------------ HUD
  function setupHud() {
    const m = state.mission, L = m.level;
    $('hud-level').textContent = (L.test ? 'Experimental' : (worldOf(L) > 1 ? worldOf(L) + '-' : worldOf(L) === 0 ? 'Training ' : 'Mission ') + missionNum(state.levelIndex)) + ' · ' + L.teaches;
    $('hud-name').textContent = L.name;
    $('gauge-rcs').style.display = L.ship.rcs ? '' : 'none';
    $('gyro-row').style.display = L.ship.canRotate ? '' : 'none';
    $('stage-row').style.display = L.ship.stages.length > 1 ? '' : 'none';
    $('cargo-row').style.display = L.ship.cargo && L.ship.cargo.length ? '' : 'none';
    // Multi-stage ships get one fuel gauge per stage; single-stage ships keep one Δv bar.
    const multi = L.ship.stages.length > 1;
    $('gauge-fuel').style.display = multi ? 'none' : '';
    $('stage-gauges').innerHTML = multi ? L.ship.stages.map((st, k) => `<div class="gauge" id="sg-${k}">
        <div class="glabel"><span>${st.name} Δv</span><span id="sg-v-${k}"></span></div>
        <div class="bar ${k === L.ship.stages.length - 1 ? 'payload' : ''}"><div id="sg-b-${k}"></div></div></div>`).join('') : '';
    $('gauge-fuel').classList.remove('spent');
    document.body.classList.toggle('no-rotate', !L.ship.canRotate);
    setupMechHud(m);
    renderGoals();
  }

  // Experimental mechanics get one extra gauge (heat, dose, sail push) and
  // one status row, built on demand so the page markup stays the same.
  function setupMechHud(m) {
    const L = m.level, B = L.bodies;
    if (!$('gauge-mech')) {
      const g = document.createElement('div');
      g.className = 'gauge'; g.id = 'gauge-mech';
      g.innerHTML = '<div class="glabel"><span id="mech-label"></span><span id="mech-val"></span></div><div class="bar"><div id="mech-bar"></div></div>';
      const r = document.createElement('div');
      r.className = 'row'; r.id = 'mech-row';
      r.innerHTML = '<span class="k" id="mech-key"></span> <span id="mech-text"></span>';
      const before = $('status-rows');
      before.parentNode.insertBefore(g, before);
      before.parentNode.insertBefore(r, before);
    }
    const gauge = B.some(b => b.atmosphere) ? 'heat' : B.some(b => b.belt || b.radiation) ? 'dose' : L.ship.sail ? 'sail' : null;
    const row = B.some(b => b.tether) ? 'tether' : B.some(b => b.depot) ? 'depot' : B.some(b => b.kind === 'wormhole') ? 'wormhole'
      : B.some(b => b.radiation) ? 'radiation'
      : B.some(b => b.horizon) ? 'horizon' : L.ship.ion ? 'ion' : L.goals.some(g => g.maxSpeed) ? 'touchdown'
      : B.some(b => b.atmosphere) ? 'air' : L.ship.sail ? 'sail' : B.some(b => b.belt) ? 'belt' : null;
    state.mech = { gauge, row };
    $('gauge-mech').style.display = gauge ? '' : 'none';
    $('mech-row').style.display = row ? '' : 'none';
    $('mech-label').textContent = { heat: 'Heat', dose: 'Dose', sail: 'Sail push' }[gauge] || '';
  }

  // A scheduled storm: a warning bottom-centre, steady at first, flashing
  // inside the last minute (fast in the last 10 s), then how long it has to
  // run, then a few seconds of "storm over".
  let alertKey = '';
  const clock = (t) => { const n = Math.max(0, Math.ceil(t)); return Math.floor(n / 60) + ':' + String(n % 60).padStart(2, '0'); };
  // A quick full-screen wash (red as a storm hits, cool as it passes).
  function screenWash(kind) {
    const el = $('storm-wash');
    el.className = ''; void el.offsetWidth; el.className = kind;
  }
  // The storm's sound, every frame: a low rumble that swells in the last
  // minute, then a roar while it blows where you are (muffled inside a
  // magnetosphere), fading as it dies away.
  function stormSound(m, cls) {
    let level = 0, muffled = false;
    for (const b of m.sources) {
      const S = b.radiation.storm;
      if (!S || m.status !== 'flying' || state.paused) continue;
      const d = Math.hypot(m.ship.x - m.sys.px[b.index], m.ship.y - m.sys.py[b.index]);
      const lv = m.stormLevel(b, m.t, d), [t0] = m.stormWindow(b, d);
      level = lv > 0 ? 0.35 + 0.65 * lv : m.t < t0 && t0 - m.t < 60 ? 0.25 * (1 - (t0 - m.t) / 60) : 0;
      muffled = m.radField >= 0;
    }
    Sound.storm(level, muffled);
  }
  function updateAlert(m) {
    const el = $('alert');
    let cls = '', html = '';
    for (const b of m.sources) {
      const S = b.radiation.storm;
      if (!S || m.status !== 'flying') continue;
      // A moving storm is timed to when its front reaches you, where you are now.
      m.sys.update(m.t);
      const [t0, t1] = m.stormWindow(b, Math.hypot(m.ship.x - m.sys.px[b.index], m.ship.y - m.sys.py[b.index]));
      if (m.t < t0) {
        const lead = t0 - m.t;
        cls = lead <= 10 ? 'now' : lead <= 60 ? 'soon' : 'far';
        html = '☄ STORM IN ' + clock(lead) + '<span class="small">' + (S.speed ? 'the front reaches you here then: outrun it, or get into a magnetosphere' : m.fields.length ? 'the magnetosphere shrinks to the red dotted line' : b.name + ' is about to flare') + '</span>';
      } else if (m.t < t1) {
        cls = 'on';
        html = '☄ STORM · ' + clock(t1 - m.t) + ' LEFT<span class="small">' + (m.radField >= 0 ? 'sheltered inside ' + m.sys.bodies[m.radField].name + '\'s magnetosphere' : m.radRate > 0 ? 'exposed · ' + m.radRate.toFixed(2) + ' Sv/s' : 'out of the storm') + '</span>';
      } else if (m.t < t1 + 4) { cls = 'over'; html = 'STORM OVER'; }
      break;
    }
    stormSound(m, cls);
    const key = cls + html;
    if (key === alertKey) return;
    // The moment the storm reaches you: a red wash over the screen, a whoosh
    // and (app, Vibration on) a buzz. When it has passed: a cool wash.
    if (cls === 'on' && !/^on/.test(alertKey)) { haptic(false); screenWash('hit'); Sound.stormHit(); }
    if (cls === 'over' && !/^over/.test(alertKey)) { screenWash('clear'); Sound.stormEnd(); }
    alertKey = key;
    el.className = cls; el.innerHTML = html;
    $('edge-alert').className = cls === 'soon' || cls === 'now' || cls === 'on' ? cls : '';
    document.body.classList.toggle('alerting', !!cls);
    // Phones: sit just above the middle buttons (warp, frame, camera).
    if (cls && isTouch()) {
      const mid = document.querySelector('#touch .tgroup.small');
      const top = mid && mid.getBoundingClientRect().top;
      if (top > 0) document.body.style.setProperty('--alert-bottom', Math.round(window.innerHeight - top + 6) + 'px');
    }
  }

  function updateMechHud(m) {
    const M = state.mech, sys = m.sys, s = m.ship, p = state.pred;
    if (!M) return;
    if (M.gauge === 'heat') {
      const A = m.heatBody >= 0 && m.heatBody != null ? sys.bodies[m.heatBody].atmosphere : sys.bodies[sys.atmo[0]].atmosphere;
      const k = Math.min(1, m.heat / A.heatLimit);
      $('mech-val').textContent = m.heat > 0 ? Math.round(100 * k) + '%' : 'out of the air';
      $('mech-bar').style.width = (100 * k) + '%';
      $('mech-bar').style.background = k > 0.7 ? 'linear-gradient(90deg, #ff6b6b, #ffb35a)' : '';
    } else if (M.gauge === 'dose') {
      // Belts: 1 Sv per second inside. Sources: their rate where you are.
      const lim = m.doseLimit;
      $('mech-val').textContent = m.dose.toFixed(1) + '/' + lim + ' Sv';
      $('mech-bar').style.width = Math.min(100, 100 * m.dose / lim) + '%';
      $('mech-bar').style.background = m.inBelt >= 0 || m.radRate > 0 || m.dose > lim * 0.7 ? 'linear-gradient(90deg, #ff6b6b, #ffb35a)' : '';
    } else if (M.gauge === 'sail') {
      const k = m.sailPush();
      $('mech-val').textContent = Math.round(100 * k) + '%';
      $('mech-bar').style.width = (100 * k) + '%';
    }
    const key = $('mech-key'), text = $('mech-text'), E = isTouch() ? '' : ' · E ';
    let k = '', t = '';
    switch (M.row) {
      case 'tether': {
        k = 'TETHER';
        if (m.tether) t = (m.tether.taut ? '<span class="ok">taut, swinging</span>' : 'slack') + (E ? E + 'releases' : '');
        else if (m.tetherInRange() >= 0) t = '<span class="ok">in reach</span>' + (E ? E + 'latches' : '');
        else t = 'out of reach';
        break;
      }
      case 'depot': {
        k = 'DEPOT';
        const b = m.depots[0];
        if (m.refuelled.has(b.index)) t = '<span class="ok">refuelled +' + b.depot.dv + ' Δv</span>';
        else {
          sys.update(m.t);
          const d = Math.hypot(s.x - sys.px[b.index], s.y - sys.py[b.index]), rv = Math.hypot(s.vx - sys.vx[b.index], s.vy - sys.vy[b.index]);
          t = `+${b.depot.dv} Δv · <span class="${d < b.depot.dist ? 'ok' : ''}">dist ${U(d.toFixed(0), 'k')}</span> · <span class="${rv < b.depot.relVel ? 'ok' : ''}">rel v ${U(rv.toFixed(2), 'k/s')}</span>`;
        }
        break;
      }
      case 'wormhole':
        k = 'WORMHOLE';
        t = m.jumps ? '<span class="ok">through</span>' : p && p.jumps && p.jumps.length ? '<span class="ok">path goes through</span>' : 'path misses the mouth';
        break;
      case 'horizon': {
        k = 'HORIZON';
        const b = sys.bodies.find(q => q.horizon);
        sys.update(m.t);
        const r = Math.hypot(s.x - sys.px[b.index], s.y - sys.py[b.index]);
        t = (r - b.horizon).toFixed(0) + ' above' + (b.pw && r < 3 * b.pw ? ' · <span class="warn">no stable orbit here</span>' : '');
        break;
      }
      case 'ion': k = 'ION'; t = m.thrusting ? 'burning · warp up to 10×' : 'tiny thrust, very long burns'; break;
      case 'touchdown': {
        k = 'TOUCHDOWN';
        const g = m.level.goals.find(q => q.maxSpeed);
        t = 'gentle under ' + g.maxSpeed + ' k/s' + (p && p.hit >= 0 ? ' · path hits at <span class="' + (p.impact <= g.maxSpeed ? 'ok' : 'warn') + '">' + p.impact.toFixed(1) + '</span>' : '');
        break;
      }
      case 'sail': k = 'SAIL'; t = 'steer with rotation only'; break;
      case 'radiation': {
        k = 'RADIATION';
        const beam = m.sources.some(b => b.radiation.beam);
        t = m.radRate > 0 && m.radField >= 0 ? '<span class="ok">inside ' + sys.bodies[m.radField].name + '\'s magnetosphere</span> · ' + m.radRate.toFixed(2) + ' Sv/s'
          : m.radRate > 0 && m.radShade >= 0 ? '<span class="warn">half-shadow of ' + sys.bodies[m.radShade].name + ' · ' + m.radRate.toFixed(2) + ' Sv/s</span>'
          : m.radRate > 0 ? '<span class="warn">exposed · ' + m.radRate.toFixed(2) + ' Sv/s</span>'
          : m.radShade >= 0 ? '<span class="ok">in ' + sys.bodies[m.radShade].name + '\'s shadow</span>'
          : m.radField >= 0 ? '<span class="ok">inside ' + sys.bodies[m.radField].name + '\'s magnetosphere</span>'
          : '<span class="ok">' + (beam ? 'out of the beam' : 'clear') + '</span>';

        // Shielding aboard.
        const sf = m.shieldFactor();
        if (sf < 1) t += ' · <span class="ok">shield blocks ' + Math.round(100 * (1 - sf)) + '%</span>';
        // Released cargo with its own limit.
        for (const c of m.crafts) if (c.alive && c.doseLimit != null) t += ' · ' + c.name + ' ' + c.dose.toFixed(1) + '/' + c.doseLimit + ' Sv';
        break;
      }
    }
    key.textContent = k; text.innerHTML = t;
  }

  function renderGoals() {
    const m = state.mission, L = m.level;
    const ul = $('hud-goals');
    ul.innerHTML = '';
    L.goals.forEach((g, i) => {
      const li = document.createElement('li');
      const done = i < m.goalIndex || m.done.has(i);
      li.className = done ? 'done' : i === m.goalIndex ? 'active' : '';
      li.innerHTML = `<span class="chk">${done ? '✓' : i === m.goalIndex ? '▸' : '·'}</span><span>${goalText(g, m)}</span>`;
      if (i === m.goalIndex && ['orbit', 'rendezvous', 'hold', 'escape', 'spread', 'reach'].includes(g.type)) {
        li.innerHTML += `<div class="sub" id="goal-sub"></div>`;
      }
      ul.appendChild(li);
    });
    state.renderedGoal = m.goalIndex;
  }

  // Units: distances in klicks (k), speeds and Δv in klicks per second.
  // Distances from a body are shown as altitude above its surface.
  const U = (v, unit) => v + '<i class="u"> ' + unit + '</i>';
  const alt = (m, g, r) => r - (g.body ? m.sys.byId[g.body].radius : 0);

  function goalText(g, m) {
    if (g.craft) {
      const c = (m.level.ship.cargo || []).concat(m.level.ship.stages).find(x => x.id === g.craft);
      return (c ? c.name : g.craft) + ': ' + goalText(Object.assign({}, g, { craft: null }), m);
    }
    const name = g.body ? m.sys.byId[g.body].name : (g.label || 'target');
    switch (g.type) {
      case 'hit': return g.site ? `Land in the zone on ${name}` : g.deorbit ? `Deorbit into ${name}` : g.maxSpeed ? `Land on ${name} slower than ${g.maxSpeed} k/s` : 'Impact ' + name;
      case 'reach': return 'Reach ' + (g.label || name);
      case 'orbit': return `Orbit ${name} at ${alt(m, g, g.rMin)}–${alt(m, g, g.rMax)} k${g.dir ? (g.dir > 0 ? ' counter-clockwise' : ' clockwise') : ''}${g.after ? ' at T+' + fmtT(g.after) : ''}`;
      case 'hold': return `Park at ${g.label || name} for ${g.hold}s`;
      case 'escape': return `Get ${alt(m, g, g.r)} k from ${name}`;
      case 'rendezvous': return `Rendezvous with ${name}`;
      case 'spread': return `Spread ${g.crafts.length} satellites ≥${Math.round(g.minSep * 180 / Math.PI)}° apart, orbit at ${alt(m, g, g.rMin)}–${alt(m, g, g.rMax)} k`;
    }
    return '';
  }

  function updateHud() {
    const m = state.mission, L = m.level, s = m.ship, sys = m.sys;
    if (state.renderedGoal !== m.goalIndex || state.renderedDone !== m.done.size) { renderGoals(); state.renderedDone = m.done.size; }
    $('hud-time').textContent = fmtT(m.t);
    // The mission clock: how long you have, amber in the last quarter, red in the last tenth.
    const left = 1 - m.t / L.tMax;
    $('hud-tmax').textContent = ' / ' + fmtLimit(L.tMax);
    $('hud-tmax').className = 'tmax' + (left < 0.1 ? ' bad' : left < 0.25 ? ' warn' : '');
    $('hud-warp').textContent = WARPS[state.warp] + '×';
    $('hud-warp').className = state.warp ? 'warn' : '';
    $('hud-frame').textContent = frameName();
    const dv = m.dvRemaining();
    if (L.ship.stages.length > 1) {
      // One gauge per stage; dropped stages grey out as jettisoned.
      m.stages.forEach((st, k) => {
        const v = m.stageDv(k);
        $('sg-v-' + k).innerHTML = k < m.stage ? 'jettisoned' : U(v.toFixed(2), 'k/s');
        $('sg-b-' + k).style.width = (100 * v / m.stageDv0[k]) + '%';
        $('sg-' + k).classList.toggle('spent', k < m.stage);
        $('sg-' + k).classList.toggle('active-stage', k === m.stage);
      });
    } else {
      $('hud-dv-label').textContent = 'Δv';
      $('hud-dv').innerHTML = U(dv.toFixed(2), 'k/s');
      $('bar-fuel').style.width = (100 * dv / m.dv0) + '%';
    }
    if (L.ship.rcs) {
      $('hud-rcs').textContent = m.rcsFuel.toFixed(1) + 's';
      $('bar-rcs').style.width = (100 * m.rcsFuel / m.rcsFuel0) + '%';
      // A real budget (World 3): warn once at a quarter left, and when empty.
      const low = m.rcsFuel0 < 30 && m.rcsFuel < m.rcsFuel0 * 0.25;
      $('gauge-rcs').classList.toggle('low', low);
      const lvl = !low ? 0 : m.rcsFuel <= 0 ? 2 : 1;
      if (lvl > (state.rcsWarned || 0) && m.status === 'flying') {
        toast(lvl === 2 ? 'Side thrusters empty: you can no longer turn or stop a spin.' : 'Side thrusters low: tap, don\'t hold.', 3);
        Sound.warn();
      }
      state.rcsWarned = Math.max(state.rcsWarned || 0, lvl);
    }
    $('hud-throttle').textContent = Math.round(state.throttle * 100) + '%';
    $('bar-throttle').style.width = (state.throttle * 100) + '%';
    const spin = m.ship.omega * 180 / Math.PI;
    $('hud-spin').textContent = Math.abs(spin) < 0.05 ? '0°/s' : (spin > 0 ? '⟲ ' : '⟳ ') + Math.abs(spin).toFixed(1) + '°/s';
    $('hud-spin').className = Math.abs(spin) < 0.05 ? 'ok' : Math.abs(spin) > 30 ? 'warn' : '';
    $('hud-gyro').textContent = m.gyro ? 'ON · max ★★' : (m.assisted ? 'OFF · max ★★' : 'OFF');
    $('hud-gyro').className = m.gyro || m.assisted ? 'warn' : '';
    $('btn-gyro').classList.toggle('on', m.gyro);
    $('btn-gyro').classList.toggle('capped', m.gyro || m.assisted);
    const tether = m.status === 'flying' && m.canTether();
    document.body.classList.toggle('can-deploy', m.canDeploy() || m.canDrop() || tether);
    const dropBtn = document.querySelector('#touch button.deploy');
    if (dropBtn) dropBtn.textContent = tether ? (m.tether ? 'RELEASE' : 'LATCH') : m.canDrop() ? 'DROP' : 'DEPLOY';
    updateMechHud(m);
    updateAlert(m);
    if (L.ship.cargo && L.ship.cargo.length) {
      $('hud-cargo').textContent = m.cargo.length ? m.cargo.map(c => c.name).join(', ') + (isTouch() ? '' : ' · E drops') : 'all dropped';
    }
    if (L.ship.stages.length > 1) {
      $('hud-stage').textContent = m.stageSpec.name + (m.canDeploy() ? (isTouch() ? '' : ' · E deploys ' + m.stages[m.stage + 1].name) : '');
    }
    $('btn-gyro').style.visibility = L.ship.canRotate ? '' : 'hidden';

    // Osculating orbit about the dominant body.
    const ref = sys.dominant(s.x, s.y, m.t);
    sys.update(m.t);
    const b = sys.bodies[ref];
    const rx = s.x - sys.px[ref], ry = s.y - sys.py[ref];
    const vx = s.vx - sys.vx[ref], vy = s.vy - sys.vy[ref];
    const r = Math.hypot(rx, ry), v = Math.hypot(vx, vy);
    const eps = v * v / 2 - b.gm / r;
    const hmom = rx * vy - ry * vx;
    const e = Math.sqrt(Math.max(0, 1 + 2 * eps * hmom * hmom / (b.gm * b.gm)));
    $('hud-ref').textContent = b.name;
    $('hud-ref-label').textContent = eps < 0 && !L.zeroG ? 'Orbiting' : 'Near';
    $('hud-alt').innerHTML = U((r - b.radius).toFixed(0), 'k');
    $('hud-spd').innerHTML = U(v.toFixed(2), 'k/s');
    // Zero-G: no orbit to speak of, so no high or low point. Near a black
    // hole's strong gravity a Newtonian orbit would mislead, so none either.
    if (L.zeroG || b.pw) { $('hud-ap').textContent = '–'; $('hud-pe').textContent = '–'; $('hud-pe').className = ''; }
    else if (eps < 0) {
      const a = -b.gm / (2 * eps);
      $('hud-ap').innerHTML = U((a * (1 + e) - b.radius).toFixed(0), 'k');
      const pe = a * (1 - e) - b.radius;
      $('hud-pe').innerHTML = U(pe.toFixed(0), 'k');
      $('hud-pe').className = pe < 0 ? 'warn' : '';
    } else {
      $('hud-ap').textContent = 'escape';
      const pe = hmom * hmom / (b.gm * (1 + e)) - b.radius;
      $('hud-pe').innerHTML = U(pe.toFixed(0), 'k');
      $('hud-pe').className = pe < 0 ? 'warn' : '';
    }

    // Goal-specific live readouts.
    const g = m.currentGoal();
    const sub = $('goal-sub');
    const subj = g && g.craft ? m.craftById(g.craft) : s;
    if (g && sub && g.type === 'spread') {
      const st = m.spreadState(g), pct = Math.min(100, 100 * m.holdTime / (g.confirm || 3));
      const sep = isFinite(st.sep) ? Math.round(st.sep * 180 / Math.PI) + '°' : '–';
      sub.innerHTML = `<div class="minibar"><div style="width:${pct}%"></div></div><span>in band <span class="${st.inBand === st.total ? 'ok' : 'warn'}">${st.inBand}/${st.total}</span> · spacing <span class="${st.sep >= g.minSep ? 'ok' : 'warn'}">${sep}</span></span>`;
    } else if (g && sub && !subj) {
      sub.innerHTML = `<span>Drop the ${goalText(g, m).split(':')[0]} when it's on the right path</span>`;
    } else if (g && sub) {
      const q = m.goalPoint(g);
      const d = Math.hypot(subj.x - q.x, subj.y - q.y);
      if (g.type === 'orbit') {
        // Show the orbit's lowest and highest points against the band.
        const o = m.orbitAbout(q, g.body, subj), conf = g.confirm || 3;
        const pct = Math.min(100, 100 * m.holdTime / conf);
        const R = m.sys.byId[g.body].radius, fmt = (v) => (isFinite(v) ? (v - R).toFixed(0) : '∞');
        const lowOk = o.pe >= g.rMin, highOk = o.bound && o.ap <= g.rMax, dirOk = !g.dir || g.dir === o.dir;
        const state = !dirOk ? '<span class="warn">wrong direction</span>'
          : lowOk && highOk ? (m.thrusting && subj === s ? 'engine off to lock' : '<span class="ok">locking orbit…</span>')
          : !o.bound ? '<span class="warn">escaping</span>' : '';
        sub.innerHTML = `<div class="minibar"><div style="width:${pct}%"></div></div>`
          + `<span>low <span class="${lowOk ? 'ok' : 'warn'}">${fmt(o.pe)}</span> · high <span class="${highOk ? 'ok' : 'warn'}">${fmt(o.ap)}</span></span> ${state}`;
      } else if (g.type === 'hold') {
        const pct = Math.min(100, 100 * m.holdTime / g.hold);
        const rv = Math.hypot(subj.vx - q.vx, subj.vy - q.vy), lim = g.relVel || 1;
        sub.innerHTML = `<div class="minibar"><div style="width:${pct}%"></div></div><span>${m.holdTime.toFixed(0)}/${g.hold}s · <span class="${d < g.r ? 'ok' : ''}">dist ${U(d.toFixed(0) + ' / <' + g.r, 'k')}</span> · <span class="${rv < lim ? 'ok' : 'warn'}">rel v ${U(rv.toFixed(2) + ' / <' + lim, 'k/s')}</span></span>`;
      } else if (g.type === 'escape') {
        sub.innerHTML = `<span>distance ${U(alt(m, g, d).toFixed(0) + ' / ' + alt(m, g, g.r), 'k')}</span>`;
      } else if (g.type === 'rendezvous') {
        const rv = Math.hypot(subj.vx - q.vx, subj.vy - q.vy);
        sub.innerHTML = `<span class="${d < g.dist ? 'ok' : ''}">dist ${U(d.toFixed(1) + ' / <' + g.dist, 'k')}</span> · <span class="${rv < g.relVel ? 'ok' : ''}">rel v ${U(rv.toFixed(2) + ' / <' + g.relVel, 'k/s')}</span>`;
      } else if (g.type === 'reach') {
        sub.innerHTML = `<span class="${d < g.r ? 'ok' : ''}">dist ${U(d.toFixed(0) + ' / <' + g.r, 'k')}</span>`;
      }
    }
    const p = state.pred;
    let tgt = '';
    if (m.landed) tgt = isTouch() ? 'Hold BURN to lift off' : 'Hold SPACE to lift off';
    else if (p && p.ca) tgt = isTouch()
      ? `${p.ca.far ? 'Farthest' : 'Closest'} <b>${U(p.ca.d.toFixed(0), 'k')}</b> · ${fmtT(p.ca.t - m.t)}`
      : `${p.ca.far ? 'Farthest point' : 'Closest approach'} <b>${U(p.ca.d.toFixed(0), 'k')}</b> in ${fmtT(p.ca.t - m.t)}`;
    if (dv <= 1e-6 && m.status === 'flying') tgt += '<div class="warn">Out of fuel — R to retry</div>';
    $('hud-target').innerHTML = tgt;
  }

  function toast(msg, secs) {
    const el = $('toast');
    el.textContent = msg;
    el.classList.add('show');
    clearTimeout(state.toastTimer);
    state.toastTimer = setTimeout(() => el.classList.remove('show'), secs * 1000);
  }

  // -------------------------------------------------------------- screens
  function show(id) { if (id === 'pause') fillPause(); $(id).classList.remove('hidden'); }
  // The pause card repeats the briefing: its hints matter most when you're
  // about to restart.
  function fillPause() {
    const L = state.mission && state.mission.level;
    if (!L) return;
    $('pause-num').textContent = missionLabel(state.levelIndex);
    $('pause-name').textContent = L.name;
    $('pause-intro').textContent = L.intro;
    $('pause-obj').textContent = L.objective;
  }
  function hide(id) { $(id).classList.add('hidden'); }

  // The menu shows one world at a time as tabs (plus the test levels). A
  // world opens once the world before it has earned enough stars; every
  // mission inside an open world is playable.
  const TEST_TAB = 'test';
  const worldStars = (n) => worldLevels(n).reduce((a, l) => a + (progress.stars[l.id] || 0), 0);
  function worldOpen(n) {
    const w = WORLDS.find(x => x.n === n);
    if (!w || !w.unlock || UNLOCK_ALL || worldBought(n)) return true;
    return worldOpen(n - 1) && worldStars(n - 1) >= w.unlock;
  }
  // Opened early in the Shop (the stars still count, and still open it).
  function worldBought(n) { return Economy.worldsOwned(Online.ownedItems()).includes(n); }
  function levelOpen(i) { return LEVELS[i].test || worldOpen(worldOf(LEVELS[i])); }

  function defaultTab() {
    // The furthest open world you've started that still has missions without
    // stars; a new pilot starts at the first (Training).
    let tab = null;
    for (const w of WORLDS) {
      const ls = worldLevels(w.n);
      if (worldOpen(w.n) && ls.some(l => !progress.stars[l.id]) && (tab == null || ls.some(l => progress.stars[l.id]))) tab = w.n;
    }
    return tab != null ? tab : WORLDS[WORLDS.length - 1].n;
  }

  function showMenu() {
    state.screen = 'menu';
    state.flow = false;
    hide('hud'); hide('briefing'); hide('result'); hide('pause'); hide('help'); hide('board'); hide('pilot'); hide('report-confirm'); hide('profile'); hide('hangar'); hide('shop');
    leaveLanding();
    show('menu');
    const hasTests = LEVELS.some(l => l.test);
    if (state.menuTab == null || (state.menuTab !== TEST_TAB && !WORLDS.some(w => w.n === state.menuTab))) state.menuTab = progress.tab != null ? progress.tab : defaultTab();
    renderMenuTop();
    $('hangar-new').classList.toggle('hidden', !newSkins().length);
    const tabs = $('world-tabs');
    tabs.innerHTML = '';
    for (const w of WORLDS) {
      const open = worldOpen(w.n), max = worldLevels(w.n).length * 3;
      const b = document.createElement('button');
      b.className = 'wtab w' + w.n + (state.menuTab === w.n ? ' active' : '') + (open ? '' : ' locked');
      b.setAttribute('role', 'tab');
      b.setAttribute('aria-selected', state.menuTab === w.n);
      b.innerHTML = `<span class="wnum">${worldName(w.n)}</span><span class="wname">${w.name}</span>`
        + `<span class="wstars">${open ? '★ ' + worldStars(w.n) + '/' + max : '🔒 ' + w.unlock + '★'}</span>`;
      b.onclick = () => selectTab(w.n);
      tabs.appendChild(b);
    }
    if (hasTests) {
      const b = document.createElement('button');
      b.className = 'wtab tests' + (state.menuTab === TEST_TAB ? ' active' : '');
      b.setAttribute('role', 'tab');
      b.innerHTML = '<span class="wnum">Experimental</span><span class="wname">New ideas</span>';
      b.onclick = () => selectTab(TEST_TAB);
      tabs.appendChild(b);
    }
    renderTab();
    const act = tabs.querySelector('.wtab.active');
    if (act && tabs.scrollWidth > tabs.clientWidth) tabs.scrollLeft = Math.max(0, act.offsetLeft - tabs.offsetLeft - (tabs.clientWidth - act.offsetWidth) / 2);
  }

  // Menu corners: pilot name and stars across every world.
  function renderMenuTop() {
    const a = Online.state.account, p = a && a.player;
    $('menu-pilot').textContent = p ? p.name : 'Pilot';
    const ls = LEVELS.filter(l => !l.test), got = ls.reduce((x, l) => x + (progress.stars[l.id] || 0), 0);
    $('menu-stars').innerHTML = `★ ${got} <span class="of">/ ${ls.length * 3}</span>`;
    $('menu-bux').textContent = Online.shopAvailable() && p ? Economy.fmt(Online.balance()) : '';
  }

  function selectTab(t) {
    state.menuTab = t; progress.tab = t; saveProgress();
    showMenu();
  }

  function renderTab() {
    const t = state.menuTab, grid = $('world-grid'), info = $('world-info');
    grid.innerHTML = '';
    grid.className = 'level-grid' + (t === TEST_TAB ? ' tests' : ' w' + t);
    const list = LEVELS.map((L, i) => [L, i]).filter(([L]) => t === TEST_TAB ? L.test : !L.test && worldOf(L) === t);
    const open = t === TEST_TAB || worldOpen(t);
    if (t === TEST_TAB) info.innerHTML = '<span class="k">Experimental levels: new mechanics to try out. They may change, or grow into a world of their own.</span>';
    else if (open) info.innerHTML = `<span class="k">${worldStars(t)} of ${list.length * 3} ★ earned</span>`;
    else {
      const w = WORLDS.find(x => x.n === t), have = worldStars(t - 1);
      info.innerHTML = `<span class="lock">🔒 Earn ${w.unlock} ★ in ${worldName(t - 1)} to open ${w.name}</span>`
        + `<div class="unlockbar"><div style="width:${Math.min(100, 100 * have / w.unlock)}%"></div></div>`
        + `<span class="k">${have} / ${w.unlock} ★ · ${Math.max(0, w.unlock - have)} to go</span>`
        + (Economy.item('world.' + t) ? `<button class="wi-shop online-only">Open it now for ${Economy.fmt(Economy.priceOf('world.' + t))}</button>` : '');
    }
    if (t !== TEST_TAB && Skins.ALL.some(x => x.world === t)) info.appendChild(worldRewards(t));
    if (t !== TEST_TAB) {
      const b = document.createElement('button');
      b.className = 'wi-board online-only'; b.textContent = '🏆 World leaderboard';
      b.onclick = () => showBoard({ world: t }, 'menu');
      info.prepend(b);
    }
    const wiShop = info.querySelector('.wi-shop');
    if (wiShop) wiShop.onclick = () => showShop('menu', 'world.' + t);
    grid.classList.toggle('locked', !open);
    const nextUp = open ? list.find(([L]) => !progress.stars[L.id]) : null;
    for (const [L, i] of list) {
      // Every mission in an open world is playable; the first uncleared one is marked next up.
      const stars = progress.stars[L.id] || 0;
      const next = nextUp && nextUp[1] === i;
      const card = document.createElement('button');
      card.className = 'level-card' + (stars ? ' cleared' : '') + (next ? ' next' : '') + (L.test ? ' test' : '');
      card.disabled = !open;
      card.innerHTML = `<div class="num">${L.test ? 'EXP' : String(missionNum(i)).padStart(2, '0')}</div>
        <div class="lname">${L.name}</div>
        <div class="lteach">${L.teaches}</div>
        <div class="lstars">${starStr(stars)}${next ? '<span class="nexttag">Next up</span>' : ''}</div>`;
      if (open) card.addEventListener('click', () => showBriefing(i));
      grid.appendChild(card);
    }
  }

  // The skins a world awards, with how close you are to each; tap for the Hangar.
  function worldRewards(n) {
    const row = document.createElement('div');
    row.className = 'rewards';
    for (const it of Skins.ALL.filter(x => x.world === n)) {
      const got = owned().has(it.id), pr = Skins.progressOf(it, progress.stars, LEVELS);
      const b = document.createElement('button');
      b.className = 'reward' + (got ? ' got' : '');
      b.innerHTML = `<canvas class="rw-icon"></canvas><span class="rw-txt"><span class="rw-name"></span><span class="rw-req">${got ? '✓ Earned' : (it.need === 'three' ? '★★★ every mission' : 'Clear every mission') + ` · ${pr.have}/${pr.of}`}</span></span>`;
      b.querySelector('.rw-name').textContent = it.name + ' ' + SLOT_NAME[Skins.slotOf(it.id)];
      b.onclick = () => showHangar('menu');
      row.appendChild(b);
      requestAnimationFrame(() => skinIcon(b.querySelector('canvas'), it.id));
    }
    return row;
  }
  // A small picture of a skin on your rocket: hulls and flames with the
  // flame lit, trails behind it, thruster puffs firing.
  // `id` may list several skins ("gold,goldflame") to show a set together.
  function skinIcon(canvas, id, t) {
    const ids = id.split(','), l = myLook();
    for (const x of ids) l[Skins.slotOf(x)] = x;
    const slot = ids.length > 1 ? 'hull' : Skins.slotOf(id);
    canvas.dataset.skin = id;
    Skins.drawIcon(canvas, l, { show: ['trail', 'rcs', 'sat'].includes(slot) ? slot : 'flame', t, f: t == null ? null : 0.8 + 0.2 * Math.sin(t * 23 + id.length) });
  }
  // While the Hangar or Shop is open, its pictures move: flames flicker and
  // pulse, trails flow, thruster puffs fire. About 30 frames a second.
  let iconRaf = 0, iconLast = 0;
  function animateIcons(now) {
    const scr = ['hangar', 'shop'].find(id => !$(id).classList.contains('hidden'));
    if (!scr) { iconRaf = 0; return; }
    if (now - iconLast > 33) {
      iconLast = now;
      const t = now / 1000;
      if (scr === 'hangar') Skins.drawIcon($('hangar-preview'), hangarPreview || myLook(), { show: hangarShow, f: 0.75 + Math.random() * 0.3, t });
      for (const c of $(scr).querySelectorAll('canvas[data-skin]')) skinIcon(c, c.dataset.skin, t);
    }
    iconRaf = requestAnimationFrame(animateIcons);
  }
  const startIcons = () => { if (!iconRaf) iconRaf = requestAnimationFrame(animateIcons); };

  // Missions are numbered within their world: "World 2 · Mission 5 of 30".
  const worldOf = (L) => L.world != null ? L.world : 1;
  // World 0 is Training; the rest are numbered.
  const worldName = (n) => n === 0 ? 'Training' : 'World ' + n;
  const worldLevels = (n) => LEVELS.filter(l => !l.test && worldOf(l) === n);
  function missionNum(i) { return worldLevels(worldOf(LEVELS[i])).indexOf(LEVELS[i]) + 1; }
  function missionLabel(i) {
    const L = LEVELS[i];
    return L.test ? 'Experimental level' : `${worldName(worldOf(L))} · Mission ${missionNum(i)} of ${worldLevels(worldOf(L)).length}`;
  }
  function nextIndex(i) {
    const j = i + 1;
    return j < LEVELS.length && !!LEVELS[j].test === !!LEVELS[i].test && levelOpen(j) ? j : -1;
  }

  function starStr(n) { return '★'.repeat(n) + '<span class="dim">' + '★'.repeat(3 - n) + '</span>'; }

  function showBriefing(i) {
    state.levelIndex = i;
    state.screen = 'briefing';
    const L = LEVELS[i];
    hide('menu'); hide('result'); hide('hud');
    $('brief-num').textContent = missionLabel(i);
    $('brief-name').textContent = L.name;
    $('brief-teaches').textContent = L.teaches;
    $('brief-intro').textContent = L.intro;
    $('brief-obj').textContent = L.objective;
    const tank = new Mission(L).dv0;
    $('brief-stats').innerHTML = `<span><span class="k">Δv</span> ${tank.toFixed(1)} k/s</span>
      <span><span class="k">★★★ under</span> ${L.par} k/s</span>
      ${L.ship.canRotate ? '<span><span class="k">Gyro assist</span> optional, max ★★</span>' : ''}`;
    $('brief-controls').innerHTML = controlChips(L);
    show('briefing');
  }

  function showResult() {
    state.resultShown = true;
    releaseTouch();
    const m = state.mission, L = m.level;
    const won = m.status === 'won';
    const stars = m.stars();
    state.worldUnlocked = null;
    state.skinsEarned = [];
    if (won) {
      const wasOpen = WORLDS.map(w => worldOpen(w.n)), hadSkins = owned();
      progress.unlocked = Math.max(progress.unlocked, Math.min(LEVELS.length - 1, state.levelIndex + 1));
      progress.stars[L.id] = Math.max(progress.stars[L.id] || 0, stars);
      const opened = WORLDS.find((w, k) => !wasOpen[k] && worldOpen(w.n));
      if (opened) { state.worldUnlocked = opened; progress.tab = opened.n; }
      if (!progress.best[L.id] || m.dvUsed() < progress.best[L.id]) progress.best[L.id] = m.dvUsed();
      progress.score = progress.score || {};
      state.newBest = m.score() > (progress.score[L.id] || 0);
      if (state.newBest) progress.score[L.id] = m.score();
      saveProgress();
      state.skinsEarned = [...owned()].filter(id => !hadSkins.has(id));
    }
    state.screen = 'result';
    $('res-title').textContent = won ? 'Mission complete' : 'Mission failed';
    $('res-title').className = won ? 'ok' : 'bad';
    $('res-stars').innerHTML = won ? starStr(stars) : '';
    $('res-score').innerHTML = won
      ? `<span class="k">SCORE</span>${m.score().toLocaleString()}<span class="pb">${state.newBest ? 'New best!' : 'Best ' + (progress.score[L.id] || 0).toLocaleString()}</span>`
      : '';
    $('res-msg').textContent = !won ? m.message
      : stars === 3 ? 'Textbook flying.'
      : m.assisted && m.dvUsed() <= L.par ? 'Gyro assist was on, so this run tops out at two stars. Fly without it for three.'
      : `Use ≤ ${L.par} Δv${m.assisted ? ' without gyro assist' : ''} for three stars.`;
    if (state.worldUnlocked) $('res-msg').innerHTML += `<span class="unlocked">🔓 World ${state.worldUnlocked.n} · ${state.worldUnlocked.name} is open!</span>`;
    for (const id of state.skinsEarned) {
      const it = Skins.byId(id), el = document.createElement('button');
      el.className = 'unlocked skin-earned';
      el.innerHTML = `<canvas class="rw-icon" data-skin="${id}"></canvas><span></span>`;
      el.querySelector('span').textContent = `New ${SLOT_NAME[Skins.slotOf(id)]}: ${it.name}! Tap to equip it in the Hangar.`;
      el.onclick = () => showHangar('result');
      $('res-msg').appendChild(el);
      requestAnimationFrame(() => skinIcon(el.querySelector('canvas'), id));
    }
    $('res-stats').innerHTML = `<span><span class="k">Δv used</span> ${m.dvUsed().toFixed(2)} k/s</span>
      <span><span class="k">Time</span> ${fmtT(m.t)}</span>
      ${progress.best[L.id] ? `<span><span class="k">Best</span> ${progress.best[L.id].toFixed(2)} k/s</span>` : ''}`;
    const hasNext = nextIndex(state.levelIndex) >= 0;
    $('btn-res-next').style.display = won && hasNext ? '' : 'none';
    $('btn-res-retry').className = won && hasNext ? '' : 'primary';
    show('result');
    $('res-online').innerHTML = '';
    if (won && !L.test) submitRun(L);
  }

  // ------------------------------------------------------------ phone gate
  // Phones play fullscreen (held upright, the game is drawn sideways; see
  // applyLayout). Leaving fullscreen or switching apps pauses the mission.
  const fsEl = () => document.fullscreenElement || document.webkitFullscreenElement;
  const fsSupported = () => !!(document.fullscreenEnabled || document.webkitFullscreenEnabled);
  // Inside the native app (mobile/, for the app stores) the game is already
  // fullscreen, so it counts the same as a home-screen web app.
  const nativeApp = () => Bridge.inApp;
  const standalone = () => nativeApp() || window.matchMedia('(display-mode: fullscreen), (display-mode: standalone)').matches || navigator.standalone === true;
  const isIOS = () => /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  let fsUnavailable = false; // set when the browser refuses fullscreen

  function gateReason() {
    // The landing page asks for fullscreen itself, when you tap Play.
    if (!isTouch() || state.screen === 'landing') return null;
    if (!fsEl() && !standalone() && fsSupported() && !fsUnavailable) return 'fullscreen';
    return null;
  }

  function pauseMission() {
    if (state.screen === 'flight' && !state.paused && !state.resultShown) {
      state.paused = true; releaseTouch(); show('pause');
    }
  }

  function updateGate() {
    const reason = gateReason();
    if (!reason) { hide('gate'); return; }
    pauseMission();
    keys.clear(); for (const k in touch) touch[k] = false;
    $('gate-icon').textContent = '⛶';
    $('gate-title').textContent = state.screen === 'flight' ? 'Paused' : 'Full screen';
    $('gate-msg').textContent = 'Thrusterz needs the whole screen so your thumbs have room.';
    $('btn-gate').classList.remove('hidden');
    $('gate-tip').textContent = isIOS() && !standalone() ? 'For true full screen on iPhone: Share → Add to Home Screen, then launch Thrusterz from there.' : '';
    $('gate').dataset.reason = reason;
    show('gate');
  }

  async function enterFullscreen() {
    const el = document.documentElement;
    try {
      if (el.requestFullscreen) await el.requestFullscreen({ navigationUI: 'hide' });
      else if (el.webkitRequestFullscreen) el.webkitRequestFullscreen();
      else fsUnavailable = true;
    } catch (e) { fsUnavailable = true; }
    try { if (screen.orientation && screen.orientation.lock) await screen.orientation.lock('landscape'); } catch (e) { /* not allowed here */ }
    setTimeout(updateGate, 150);
  }

  $('btn-gate').onclick = enterFullscreen;
  ['resize', 'orientationchange'].forEach(ev => window.addEventListener(ev, updateGate));
  document.addEventListener('fullscreenchange', updateGate);
  document.addEventListener('webkitfullscreenchange', updateGate);
  document.addEventListener('visibilitychange', () => { if (document.hidden) pauseMission(); });
  window.addEventListener('blur', pauseMission);

  function togglePause() {
    state.paused = !state.paused;
    if (state.paused) { releaseTouch(); show('pause'); state.screen = 'flight'; }
    else { hide('pause'); hide('help'); }
  }

  $('btn-brief-go').onclick = () => startLevel(state.levelIndex);
  $('btn-brief-back').onclick = showMenu;
  // After a first win, ask for a pilot name before moving on (see offerWelcome).
  $('btn-res-menu').onclick = () => offerWelcome(showMenu);
  $('btn-res-retry').onclick = () => { hide('result'); startLevel(state.levelIndex); };
  $('btn-res-next').onclick = () => offerWelcome(() => { hide('result'); showBriefing(nextIndex(state.levelIndex)); });
  $('btn-resume').onclick = togglePause;
  $('btn-restart').onclick = () => { hide('pause'); startLevel(state.levelIndex); };
  // Quick restart beside pause: tap once to arm ("Restart?"), again to go.
  let restartArmed = 0;
  $('btn-quick-restart').onclick = () => {
    const b = $('btn-quick-restart');
    if (performance.now() < restartArmed) {
      restartArmed = 0; b.classList.remove('ask'); b.textContent = '↺';
      startLevel(state.levelIndex);
      return;
    }
    restartArmed = performance.now() + 2500;
    b.classList.add('ask'); b.textContent = 'Restart?';
    setTimeout(() => { if (performance.now() >= restartArmed) { b.classList.remove('ask'); b.textContent = '↺'; } }, 2600);
  };
  $('btn-quit').onclick = () => { state.paused = false; showMenu(); };
  $('btn-help').onclick = () => { hide('pause'); show('help'); };
  $('btn-help-menu').onclick = () => show('help');
  $('btn-help-close').onclick = () => {
    hide('help');
    if (state.screen === 'flight' && state.paused) { state.paused = false; }
  };
  $('btn-pause').onclick = togglePause;
  $('btn-gyro').onclick = () => { if (state.mission) toggleGyro(); };

  // ---------------------------------------------------------------- utils
  function fmtT(t) {
    t = Math.max(0, t);
    if (t < 60) return t.toFixed(1) + 's';
    if (t >= 3600) return Math.floor(t / 3600) + 'h' + String(Math.floor(t % 3600 / 60)).padStart(2, '0') + 'm';
    const mnt = Math.floor(t / 60), sec = Math.floor(t % 60);
    return mnt + 'm' + String(sec).padStart(2, '0') + 's';
  }
  // Time limits read as round figures: "15m", "6m40s", "45s".
  function fmtLimit(t) {
    if (t < 60) return Math.round(t) + 's';
    const mnt = Math.floor(t / 60), sec = Math.round(t % 60);
    return sec ? mnt + 'm' + String(sec).padStart(2, '0') + 's' : mnt + 'm';
  }
  function parseHex(c) {
    const h = c.replace('#', '');
    return [parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16)];
  }
  function hexA(c, a) { const [r, g, b] = parseHex(c); return `rgba(${r},${g},${b},${a})`; }
  function shade(c, k) {
    const [r, g, b] = parseHex(c).map(v => Math.max(0, Math.min(255, Math.round(v * k))));
    return `rgb(${r},${g},${b})`;
  }

  // ---------------------------------------------------------- online
  document.body.classList.toggle('online', Online.available());
  Online.bindLook(() => (look ? Skins.cleanLook(look) : null));
  // A pilot restoring their account on a new device gets their rocket back,
  // and skins the server has granted count here too.
  Online.onChange((st) => {
    ownedCache = null;
    const p = st.account && st.account.player;
    if (!look && p && p.look && (p.look.hull !== Skins.DEFAULT.hull || p.look.flame !== Skins.DEFAULT.flame)) { look = Skins.cleanLook(p.look); Online.Store.set(LOOK, look); }
  });
  Online.bindProgress(() => ({ unlocked: progress.unlocked, stars: progress.stars, best: progress.best, score: progress.score, learned: progress.learned }), mergeIn);
  const fmtVal = (kind, v) => (kind === 'time' ? fmtT(v) : Math.round(v).toLocaleString());

  async function submitRun(L) {
    const el = $('res-online');
    el.textContent = 'Checking your run for the leaderboard…';
    const r = await Online.submitRun(state.rec.toJSON());
    if (state.screen !== 'result') return;
    if (r.run) {
      el.innerHTML = `Leaderboard: <b>#${r.rank.score}</b> of ${r.total} by score · <b>#${r.rank.time}</b> fastest (${fmtT(r.best.time)})`;
      if (r.bux && r.bux.earned > 0) {
        const b = document.createElement('span');
        b.className = 'bux-earned';
        b.textContent = `+${Economy.fmt(r.bux.earned)} ${Economy.NAME} · you have ${Economy.fmt(r.bux.balance)}`;
        el.appendChild(b);
      }
    } else if (r.queued) el.textContent = 'Offline: your run will be submitted when you reconnect.';
    else if (r.unavailable) el.textContent = '';
    else el.textContent = 'Leaderboard: ' + r.error;
  }

  // Leaderboard screen: a whole world (total score; total time once every
  // mission is done) or a single mission, picked from a list.
  let boardSel = null, boardKind = 'score', boardReturn = null;
  function fillBoardPick() {
    const sel = $('board-pick');
    if (sel.options.length) return;
    for (const w of WORLDS) {
      const o = document.createElement('option');
      o.value = 'w' + w.n; o.textContent = (w.n ? `World ${w.n} · ${w.name}` : w.name) + ' (all missions)';
      sel.appendChild(o);
    }
    for (const w of WORLDS) {
      const g = document.createElement('optgroup');
      g.label = w.n ? `World ${w.n} · ${w.name}` : w.name;
      for (const L of worldLevels(w.n)) {
        const i = LEVELS.indexOf(L), o = document.createElement('option');
        o.value = 'm' + i; o.textContent = `${w.n || 'T'}-${missionNum(i)} ${L.name}`;
        g.appendChild(o);
      }
      sel.appendChild(g);
    }
  }
  // sel: { world: n } or { level: index }
  function showBoard(sel, from) {
    boardReturn = from;
    fillBoardPick();
    hide(from); show('board');
    pickBoard(sel);
  }
  function pickBoard(sel) {
    boardSel = sel;
    $('board-pick').value = sel.world != null ? 'w' + sel.world : 'm' + sel.level;
    if (sel.world != null) {
      const w = WORLDS.find(x => x.n === sel.world);
      $('board-title').textContent = w.name;
      $('board-eyebrow').textContent = `Leaderboard · ${worldName(w.n)} · all ${worldLevels(w.n).length} missions`;
    } else {
      $('board-title').textContent = LEVELS[sel.level].name;
      $('board-eyebrow').textContent = 'Leaderboard · ' + missionLabel(sel.level);
    }
    loadBoard();
  }
  async function loadBoard() {
    const list = $('board-list'), me = $('board-me'), sel = boardSel, kind = boardKind;
    for (const b of document.querySelectorAll('.board-tabs button')) b.classList.toggle('active', b.dataset.kind === kind);
    list.innerHTML = '<li class="empty">Loading…</li>'; me.textContent = '';
    try {
      const r = await Online.board(sel.world != null ? { world: sel.world } : { level: LEVELS[sel.level].id }, kind);
      if (boardSel !== sel || boardKind !== kind) return;
      const empty = sel.world != null && kind === 'time' ? 'No one has finished every mission yet.' : 'No runs yet. Be the first!';
      list.innerHTML = '';
      if (!r.top.length) { const li = document.createElement('li'); li.className = 'empty'; li.textContent = empty; list.appendChild(li); }
      for (const e of r.top) {
        const li = document.createElement('li');
        const hiddenName = !e.me && hiddenNames[e.id] === e.name;
        if (e.me) li.className = 'me';
        li.innerHTML = `<span class="rk">#${e.rank}</span><span class="nm"><canvas class="lb-ship" aria-hidden="true"></canvas><span class="nmt"></span></span><span>${fmtVal(kind, e.value)}</span>`;
        li.querySelector('.nmt').textContent = hiddenName ? 'Hidden pilot' : e.name;
        if (hiddenName) li.querySelector('.nm').classList.add('hidden-name');
        // Tap a pilot to see their profile (reporting a name is in there).
        if (e.id) { li.classList.add('tappable'); li.onclick = () => showPilot(e, hiddenName); }
        list.appendChild(li);
        // Your own row shows the look you've picked, even before the server has it.
        Skins.drawIcon(li.querySelector('.lb-ship'), e.me ? myLook() : e.look);
      }
      if (r.me) me.textContent = `You: #${r.me.rank} of ${r.total} · ${fmtVal(kind, r.me.value)}`;
      else if (sel.world != null) {
        const p = r.progress;
        me.textContent = kind === 'time'
          ? `World time counts once you finish all ${r.missions} missions` + (p ? ` · ${p.done} of ${p.of} done` : '')
          : 'Finish any mission in this world to get on the board';
      } else me.textContent = r.total ? `${r.total} pilots · finish the mission to get on the board` : '';
    } catch (e) {
      list.innerHTML = '';
      const li = document.createElement('li'); li.className = 'empty'; li.textContent = e.offline ? 'You\'re offline.' : e.message; list.appendChild(li);
    }
  }
  // A pilot's profile, from a leaderboard row: their verified stars,
  // missions cleared, and each world's stars, score and place. Reporting an
  // offensive name lives here, behind a confirm, so a stray tap on the board
  // never reports anyone.
  // Reporting a name hides it for you at once; the server resets names
  // that several pilots report.
  const HIDDEN = 'thrusterz.hiddenNames';
  const hiddenNames = Online.Store.get(HIDDEN) || {};
  let pilotShown = null;
  async function showPilot(e, hiddenName) {
    pilotShown = e;
    hide('board'); show('pilot');
    hide('report-confirm');
    $('pc-eyebrow').textContent = e.me ? 'Pilot · you' : 'Pilot';
    $('pc-name').textContent = hiddenName ? 'Hidden pilot' : e.name;
    $('pc-name').classList.toggle('hidden-name', !!hiddenName);
    $('pc-since').textContent = ''; $('pc-stats').innerHTML = ''; $('pc-worlds').innerHTML = '';
    $('pc-status').className = 'small'; $('pc-status').textContent = 'Loading…';
    $('btn-pc-report').style.display = e.me || hiddenName ? 'none' : '';
    try {
      const r = await Online.pilot(e.id);
      if (pilotShown !== e) return;
      $('pc-status').textContent = '';
      if (r.pilot.created) $('pc-since').textContent = 'Flying since ' + new Date(r.pilot.created).toLocaleDateString(undefined, { month: 'long', year: 'numeric' });
      $('pc-stats').innerHTML = `<span><span class="k">Stars</span> ★ ${r.stars} / ${r.maxStars}</span><span><span class="k">Missions cleared</span> ${r.cleared} / ${r.missions}</span>`;
      for (const w of r.worlds) {
        const W = WORLDS.find(x => x.n === w.world), li = document.createElement('li');
        li.innerHTML = `<span class="pw-name"></span><span class="pw-stars">★ ${w.stars} / ${w.missions * 3}</span>`
          + `<span class="pw-score">${w.score == null ? '—' : `<b>${Math.round(w.score).toLocaleString()}</b> · #${w.rank} of ${w.pilots}`}</span>`
          + `<span class="pw-bar"><span style="width:${(100 * w.stars / (w.missions * 3)).toFixed(1)}%"></span></span>`;
        li.querySelector('.pw-name').textContent = W ? (W.n ? `${W.n}. ${W.name}` : W.name) : 'World ' + w.world;
        $('pc-worlds').appendChild(li);
      }
    } catch (err) {
      if (pilotShown !== e) return;
      $('pc-status').className = 'small warn';
      $('pc-status').textContent = err.offline ? 'You\'re offline.' : err.message;
    }
  }
  $('btn-pc-close').onclick = () => { pilotShown = null; hide('pilot'); show('board'); };
  // Report name → "Are you sure?" pop-up. Cancel, Escape or a tap outside
  // the dialog backs out.
  $('btn-pc-report').onclick = () => {
    if (!pilotShown) return;
    $('rc-name').textContent = '“' + pilotShown.name + '”';
    show('report-confirm');
    $('btn-report-cancel').focus();
  };
  const cancelReport = () => hide('report-confirm');
  $('btn-report-cancel').onclick = cancelReport;
  $('report-confirm').addEventListener('click', (ev) => { if (ev.target === $('report-confirm')) cancelReport(); });
  $('report-confirm').addEventListener('keydown', (ev) => { if (ev.key === 'Escape') { ev.stopPropagation(); cancelReport(); } });
  $('btn-report-go').onclick = async () => {
    const e = pilotShown; if (!e) return;
    hide('report-confirm');
    hiddenNames[e.id] = e.name; Online.Store.set(HIDDEN, hiddenNames);
    pilotShown = null; hide('pilot'); show('board');
    loadBoard();
    try { await Online.report(e.id); toast('Thanks. That name is hidden for you and has been reported.', 2.5); }
    catch (err) { toast(err.offline ? 'Hidden for you. You\'re offline, so it wasn\'t reported.' : 'Hidden for you. ' + err.message, 2.5); }
  };

  $('board-pick').onchange = () => {
    const v = $('board-pick').value;
    pickBoard(v[0] === 'w' ? { world: +v.slice(1) } : { level: +v.slice(1) });
  };
  for (const b of document.querySelectorAll('.board-tabs button')) b.onclick = () => { boardKind = b.dataset.kind; loadBoard(); };
  $('btn-board-close').onclick = () => { hide('board'); show(boardReturn || 'menu'); };
  $('btn-boards-menu').onclick = () => showBoard({ world: typeof state.menuTab === 'number' ? state.menuTab : 1 }, 'menu');
  $('btn-brief-board').onclick = () => showBoard({ level: state.levelIndex }, 'briefing');
  $('btn-res-board').onclick = () => showBoard({ level: state.levelIndex }, 'result');

  // Hangar: every hull and flame, how to earn the ones you haven't, and
  // which you're flying. Tap an earned one to equip it, a locked one to
  // preview it.
  let hangarReturn = null, hangarPreview = null, hangarShow = 'flame';
  function showHangar(from) {
    if (from !== 'shop') hangarReturn = from;
    hangarPreview = null;
    hide(from); show('hangar');
    renderHangar();
    Online.Store.set(SEEN, [...owned()]);
    $('hangar-new').classList.add('hidden');
    startIcons();
  }
  const SLOT_TITLES = { hull: 'Hulls', flame: 'Flames', trail: 'Trails', rcs: 'Thrusters', sat: 'Satellites' };
  // How an item is earned, in words.
  function howToEarn(it) {
    if (it.shop) return `${Economy.fmt(Economy.priceOf(it.id))} in the Shop`;
    if (it.stars != null) return `Collect ${it.stars} ★`;
    if (it.world == null) return 'Standard issue';
    return (it.need === 'three' ? '★★★ every mission in ' : 'Clear every mission in ') + worldName(it.world);
  }
  function renderHangar() {
    const fresh = new Set(newSkins()), cur = myLook(), wrap = $('hangar-slots');
    wrap.innerHTML = '';
    for (const [slot, items] of Object.entries(Skins.SLOTS)) {
      const h = document.createElement('div'); h.className = 'hg-h'; h.textContent = SLOT_TITLES[slot];
      const grid = document.createElement('div'); grid.className = 'skin-grid';
      wrap.append(h, grid);
      for (const it of items) {
        const got = owned().has(it.id), on = cur[slot] === it.id;
        const pr = Skins.progressOf(it, progress.stars, LEVELS);
        const t = document.createElement('button');
        t.className = 'skin-tile' + (got ? '' : ' locked') + (on ? ' on' : '') + (it.shop ? ' shop' : '') + (it.gold ? ' gold-skin' : '');
        const req = howToEarn(it);
        t.innerHTML = `<canvas class="sk-icon"></canvas><span class="sk-name"></span>`
          + `<span class="sk-req">${got && !Skins.standard(it) ? '✓ ' : ''}${got && it.shop ? 'Bought' : req}</span>`
          + (got ? `<span class="sk-state">${on ? 'Equipped' : 'Tap to equip'}</span>`
            : it.shop ? '<span class="sk-state">🛒 See the Shop</span>'
            : `<span class="sk-state">🔒 ${pr.have} / ${pr.of}</span><span class="sk-bar"><span style="width:${pr.of ? 100 * pr.have / pr.of : 0}%"></span></span>`)
          + (fresh.has(it.id) ? '<span class="newtag">New</span>' : '');
        t.querySelector('.sk-name').textContent = it.name;
        t.title = it.desc;
        t.onclick = () => {
          hangarShow = ['trail', 'rcs', 'sat'].includes(slot) ? slot : 'flame';
          if (got) { equip(it.id); hangarPreview = null; renderHangar(); return; }
          hangarPreview = Object.assign(myLook(), { [slot]: it.id });
          if (it.shop) showShop('hangar');
          else toast(`${it.name}: ${req.charAt(0).toLowerCase() + req.slice(1)} to earn it`, 2.2);
        };
        grid.appendChild(t);
        requestAnimationFrame(() => skinIcon(t.querySelector('canvas'), it.id));
      }
    }
  }
  $('btn-hangar-menu').onclick = () => showHangar('menu');
  $('btn-hangar-close').onclick = () => {
    hide('hangar');
    if (hangarReturn === 'result') { show('result'); for (const c of document.querySelectorAll('#res-msg canvas[data-skin]')) skinIcon(c, c.dataset.skin); }
    else showMenu();
  };

  // Shop: skins and early world openings, bought with STARBUX
  // (js/economy.js), which pilots earn by flying or buy in packs from the App
  // Store (js/online.js; the server verifies every purchase and keeps the
  // balance). Everything in the game can still be earned by flying: worlds
  // open with stars, and the skins sold here are extras, never the ones
  // earned in play.
  let shopReturn = null, shopPrices = {}, shopBusy = null, shopConfirm = null;
  function showShop(from, focus) {
    if (from !== 'hangar' || !shopReturn) shopReturn = from;
    if (from === 'hangar') hide('hangar');
    else hide(from);
    show('shop');
    shopConfirm = null;
    shopStatus('');
    renderShop();
    startIcons();
    if (focus) { const el = document.querySelector(`#shop [data-item="${focus}"]`); if (el) el.scrollIntoView({ block: 'center' }); }
    Online.prices(Economy.PACKS.map(p => p.id)).then((p) => { shopPrices = p; if (!$('shop').classList.contains('hidden')) renderShop(); }).catch(() => {});
    Online.refreshAccount().catch(() => {});
  }
  function shopStatus(text, warn) { const st = $('shop-status'); st.className = 'small' + (warn ? ' warn' : ''); st.textContent = text; }
  const RARITY_ORDER = Object.keys(Economy.RARITIES);
  function renderShop() {
    const can = Online.shopAvailable(), bal = Online.balance(), mine = new Set(Online.ownedItems());
    $('shop-bal').textContent = Economy.fmt(bal);
    $('shop-bal').title = `${bal.toLocaleString()} ${Economy.NAME}`;
    const E = Economy.EARN, f = Economy.fmt;
    $('shop-earn').textContent = `Earn ${Economy.NAME} by flying: ${f(E.clear)} the first time you clear a mission, ${f(E.star)} for each star, ${f(E.worldClear)} for clearing every mission in a world and ${f(E.worldThree)} more for three stars on all of them.`;
    $('shop-note').textContent = !can ? `The Shop needs a connection to your pilot account.`
      : Online.packsAvailable() ? (Online.pendingBux() ? `Adding ${Economy.NAME} from your last purchase…` : '')
      : Bridge.inApp ? 'Purchases aren\'t available on this device.'
      : `${Economy.NAME} packs are sold in the Thrusterz app for iPhone and iPad. ${Economy.NAME} you buy or earn there can be spent here once you restore your account.`;
    // Skins and worlds, bought with STARBUX.
    const skins = Economy.SHOP_SKINS.slice().sort((x, y) => x.price - y.price || RARITY_ORDER.indexOf(x.rarity) - RARITY_ORDER.indexOf(y.rarity));
    const worlds = WORLDS.filter(w => Economy.item('world.' + w.n)).map(w => Economy.item('world.' + w.n));
    const groups = { skins: skins.filter(x => !x.skin.gold), gold: skins.filter(x => x.skin.gold), worlds };
    for (const [kind, list] of Object.entries(groups)) {
      const grid = $('shop-' + kind);
      grid.innerHTML = '';
      for (const it of list) {
        const have = it.kind === 'world' ? mine.has(it.id) : owned().has(it.id);
        const alreadyOpen = it.kind === 'world' && !have && worldOpen(it.world);
        const t = document.createElement('div');
        t.className = 'skin-tile shop-tile' + (have ? ' on' : '') + (kind === 'gold' ? ' gold' : '');
        t.dataset.item = it.id;
        const name = it.kind === 'world' ? `Open ${worldName(it.world)} now` : it.skin.name;
        const sub = it.kind === 'world' ? `Every mission in ${worldName(it.world)} · ${WORLDS.find(w => w.n === it.world).name}, without waiting for the stars` : it.skin.desc;
        const label = have ? '✓ Owned' : alreadyOpen ? '✓ Open' : shopBusy === it.id ? '…' : shopConfirm === it.id ? `Buy for ${f(it.price)}?` : f(it.price);
        t.innerHTML = (it.kind === 'world' ? `<span class="shop-world w${it.world}">${it.world}</span>` : '<canvas class="sk-icon"></canvas>')
          + '<span class="sk-name"></span>'
          + (it.kind === 'skin' ? `<span class="rarity r-${it.rarity}">${Economy.RARITIES[it.rarity].name} ${SLOT_NAME[Skins.slotOf(it.id)]}</span>` : '')
          + '<span class="sk-req"></span>'
          + `<button class="buy${shopConfirm === it.id ? ' confirm' : ''}${!have && !alreadyOpen && bal < it.price ? ' short' : ''}"></button>`;
        t.querySelector('.sk-name').textContent = name;
        t.querySelector('.sk-req').textContent = sub;
        const btn = t.querySelector('.buy');
        btn.textContent = label;
        btn.disabled = have || alreadyOpen || !can || !!shopBusy;
        btn.onclick = () => spendOn(it);
        grid.appendChild(t);
        if (it.kind === 'skin') requestAnimationFrame(() => skinIcon(t.querySelector('canvas'), it.id));
      }
    }
    // STARBUX packs, bought with real money.
    const packs = $('shop-packs');
    packs.innerHTML = '';
    for (const pk of Economy.PACKS) {
      const t = document.createElement('div');
      t.className = 'skin-tile shop-tile pack' + (pk.tag ? ' tagged' : '');
      t.dataset.item = pk.id;
      t.innerHTML = '<span class="pack-amt"></span><span class="sk-name"></span>' + (pk.tag ? '<span class="newtag pack-tag"></span>' : '') + '<button class="buy"></button>';
      t.querySelector('.pack-amt').textContent = f(pk.bux);
      t.querySelector('.sk-name').textContent = pk.name;
      if (pk.tag) t.querySelector('.pack-tag').textContent = pk.tag;
      const btn = t.querySelector('.buy');
      btn.textContent = shopBusy === pk.id ? '…' : (shopPrices[pk.id] || pk.price);
      btn.disabled = !Online.packsAvailable() || !!shopBusy;
      btn.onclick = () => buyPack(pk);
      packs.appendChild(t);
    }
  }
  // Spending asks once: the first tap turns the price into "Buy for …?".
  async function spendOn(it) {
    const bal = Online.balance();
    if (bal < it.price) {
      shopConfirm = null; renderShop();
      shopStatus(`You need ${Economy.fmt(it.price - bal)} more. Earn them by flying, or get a pack below.`, true);
      $('shop-packs').scrollIntoView({ block: 'center', behavior: 'smooth' });
      return;
    }
    if (shopConfirm !== it.id) { shopConfirm = it.id; shopStatus(''); renderShop(); return; }
    shopConfirm = null; shopBusy = it.id; shopStatus(''); renderShop();
    try {
      const wasOpen = WORLDS.map(w => worldOpen(w.n));
      await Online.spend(it.id);
      ownedCache = null;
      if (it.kind === 'skin') {
        equip(it.id);
        toast(`${it.skin.name} is yours, and on your rocket.`, 2.5);
      } else {
        const opened = WORLDS.find((w, k) => !wasOpen[k] && worldOpen(w.n));
        if (opened) { progress.tab = opened.n; saveProgress(); }
        toast(opened ? `${worldName(opened.n)} · ${opened.name} is open.` : 'Done!', 2.5);
      }
      if (Bridge.inApp) Bridge.haptic('success');
    } catch (e) {
      shopStatus(e.offline ? 'You\'re offline. Try again when you\'re connected.' : e.message, true);
    }
    shopBusy = null; renderShop();
  }
  async function buyPack(pk) {
    shopConfirm = null; shopBusy = pk.id; shopStatus(''); renderShop();
    try {
      const n = await Online.buyPack(pk.id);
      toast(n ? `Thanks! ${Economy.fmt(n)} added.` : `Thanks! Your ${Economy.NAME} will be added as soon as you're connected.`, 2.5);
      if (Bridge.inApp) Bridge.haptic('success');
    } catch (e) {
      if (!/cancel/i.test(e.message)) shopStatus(e.offline ? 'You\'re offline. Try again when you\'re connected.' : e.message, true);
    }
    shopBusy = null; renderShop();
  }
  $('btn-shop-menu').onclick = () => showShop('menu');
  $('btn-shop-hangar').onclick = () => showShop('hangar');
  $('btn-shop-getbux').onclick = () => $('shop-packs').scrollIntoView({ block: 'center', behavior: 'smooth' });
  Online.onChange(() => { if (!$('shop').classList.contains('hidden') && !shopBusy) renderShop(); });
  $('btn-shop-close').onclick = () => {
    hide('shop');
    if (shopReturn === 'hangar') { showHangar('shop'); shopReturn = null; }
    else { shopReturn = null; showMenu(); }
  };

  // Pilot profile: name, Sign in with Apple, restore code.
  function renderProfile() {
    const a = Online.state.account, p = a && a.player;
    const total = Object.values(progress.stars).reduce((x, y) => x + y, 0);
    const max = LEVELS.filter(l => !l.test).length * 3;
    $('pf-name').textContent = p ? p.name : 'Pilot';
    $('pf-stats').innerHTML = `<span><span class="k">Stars</span> ${total} / ${max}</span><span><span class="k">Missions</span> ${Object.keys(progress.stars).length}</span>`;
    if (document.activeElement !== $('pf-name-input')) $('pf-name-input').value = p ? p.name : '';
    $('pf-code').textContent = p ? p.code : '····-····-····';
    $('pf-apple-row').style.display = Online.appleAvailable() ? '' : 'none';
    $('btn-pf-apple').style.display = p && p.apple ? 'none' : '';
    $('btn-pf-delete').style.display = p ? '' : 'none';
    $('pf-apple-state').textContent = p && p.apple ? '✓ Signed in with Apple. Your stars follow your Apple ID.' : '';
    const st = Online.state.status, el = $('pf-status');
    el.className = 'small' + (st === 'offline' ? ' warn' : '');
    el.textContent = !Online.available() ? 'Accounts and leaderboards work in the app and on the website.'
      : st === 'syncing' ? 'Syncing…' : st === 'synced' ? '✓ Your progress is saved to the cloud.'
      : st === 'offline' ? 'Offline. Your progress is safe on this device and will sync later.'
      : Online.state.lastError || '';
  }
  async function showProfile() {
    hide('menu'); show('profile'); renderProfile();
    if (Online.available()) {
      try { await Online.ensureAccount(); await Online.syncNow(); } catch (e) { /* status shows it */ }
      renderProfile();
    }
  }
  const busy = async (btn, fn) => {
    btn.disabled = true;
    try { await fn(); } catch (e) { $('pf-status').className = 'small warn'; $('pf-status').textContent = e.message; btn.disabled = false; return; }
    btn.disabled = false; renderProfile();
  };
  $('btn-profile').onclick = showProfile;
  // In the app, open the website's copy of the privacy policy in Safari.
  if (Bridge.inApp) {
    const a = document.querySelector('#profile a.plain');
    a.href = ((window.THRUSTERZ_CONFIG || {}).apiBase || '') + '/privacy.html';
    a.onclick = (e) => { e.preventDefault(); Bridge.open(a.href); };
  }
  $('btn-pf-close').onclick = () => { hide('profile'); showMenu(); };
  $('btn-pf-rename').onclick = () => busy($('btn-pf-rename'), async () => { await Online.rename($('pf-name-input').value); toast('Name saved', 1.2); });
  $('btn-pf-restore').onclick = () => busy($('btn-pf-restore'), async () => {
    const code = $('pf-restore-input').value.trim();
    if (!code) throw new Error('Enter a restore code first');
    await Online.restore(code);
    $('pf-restore-input').value = '';
    toast('Account restored. Your stars are back.', 2);
  });
  $('btn-pf-apple').onclick = () => busy($('btn-pf-apple'), async () => { await Online.signInWithApple(); toast('Signed in with Apple', 1.5); });
  $('btn-pf-delete').onclick = () => busy($('btn-pf-delete'), async () => {
    if (!Online.state.account) throw new Error('There is no online account on this device');
    if (!confirm('Delete your pilot account? Your name, leaderboard runs and cloud save are removed for good. Stars on this device stay.')) return;
    await Online.deleteAccount();
    toast('Account deleted', 1.5);
  });
  $('btn-pf-copy').onclick = async () => {
    const a = Online.state.account; if (!a) return;
    try { await navigator.clipboard.writeText(a.player.code); toast('Restore code copied', 1.2); } catch (e) { toast(a.player.code, 3); }
  };
  Online.onChange(() => {
    if (!$('profile').classList.contains('hidden')) renderProfile();
    if (state.screen === 'menu') renderMenuTop();
  });

  // In the app, the native copy of progress survives the OS clearing WebView
  // storage; fold it back in, then sync with the cloud.
  Online.Store.getNative(STORE).then((p) => { if (p) mergeIn(p); }).finally(() => {
    Online.start();
    if (new URLSearchParams(location.search).has('welcome') && !$('menu').classList.contains('hidden')) offerWelcome(showMenu, true);
  });

  // ------------------------------------------------------------ settings
  // Sound effects, music and (in the app) vibration. Kept on this device.
  const SETTINGS = 'thrusterz.settings';
  const settings = Object.assign({ sfxVol: 0.8, musicVol: 0.5, haptics: true, ignoreSilent: true, autoFrame: true, autoZoom: true }, Online.Store.get(SETTINGS) || {});
  if (/iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1)) document.body.classList.add('ios');
  // Settings saved before the volume sliders had on/off switches. Music was
  // off by default then, so only a switched-off sound effects carries over.
  if (settings.sfx === false) settings.sfxVol = 0;
  delete settings.sfx; delete settings.music;
  // Tilt to steer was removed; forget its switch and one-time note.
  delete settings.tilt; delete settings.notedTilt;
  Sound.configure(settings);
  if (Bridge.inApp) document.body.classList.add('in-app');
  // Browsers only allow sound after a tap or key press.
  // iOS only lets a tap's end (touchend / pointerup) start audio in some
  // contexts, so try on both ends of a touch.
  ['pointerdown', 'pointerup', 'touchend', 'keydown'].forEach(ev => window.addEventListener(ev, () => Sound.unlock(), true));
  document.addEventListener('click', (e) => { if (e.target.closest && e.target.closest('button') && !e.target.closest('#touch')) Sound.click(); }, true);
  document.addEventListener('visibilitychange', () => { if (document.hidden) Sound.suspend(); else Sound.resume(); });
  let settingsReturn = null;
  function renderSettings() {
    for (const b of document.querySelectorAll('#settings .toggle')) b.setAttribute('aria-pressed', String(!!settings[b.dataset.set]));
    for (const [id, key] of [['set-sfx', 'sfxVol'], ['set-music', 'musicVol']]) {
      $(id).value = Math.round(settings[key] * 100);
      $(id + '-v').textContent = settings[key] > 0 ? Math.round(settings[key] * 100) + '%' : 'Off';
    }
    $('set-version').textContent = 'Version ' + ((window.THRUSTERZ_CONFIG || {}).version || '1.0') + ' · audio ' + Sound.status();
  }
  function showSettings(from) { settingsReturn = from; hide(from); renderSettings(); show('settings'); setTimeout(renderSettings, 400); }
  for (const b of document.querySelectorAll('#settings .toggle')) {
    b.onclick = () => {
      settings[b.dataset.set] = !settings[b.dataset.set];
      Online.Store.set(SETTINGS, settings);
      Sound.unlock(); Sound.configure(settings);
      if (b.dataset.set === 'haptics' && settings.haptics) Bridge.haptic('success');
      renderSettings();
    };
  }
  for (const [id, key] of [['set-sfx', 'sfxVol'], ['set-music', 'musicVol']]) {
    $(id).addEventListener('input', () => {
      settings[key] = +$(id).value / 100;
      Sound.unlock(); Sound.configure(settings); renderSettings();
    });
    // Save, and let you hear the new effects level.
    $(id).addEventListener('change', () => { Online.Store.set(SETTINGS, settings); if (key === 'sfxVol') Sound.drop(); });
  }
  $('btn-settings-menu').onclick = () => showSettings('menu');
  $('btn-settings-pause').onclick = () => showSettings('pause');
  $('btn-settings-close').onclick = () => { hide('settings'); if (settingsReturn === 'menu') showMenu(); else show(settingsReturn || 'menu'); };
  // In the app, open the website's support and privacy pages in Safari.
  if (Bridge.inApp) {
    for (const id of ['set-support', 'set-privacy']) {
      const a = $(id), url = ((window.THRUSTERZ_CONFIG || {}).apiBase || '') + '/' + a.getAttribute('href');
      a.href = url; a.onclick = (e) => { e.preventDefault(); Bridge.open(url); };
    }
  }

  // After the first mission you win, ask for a pilot name and hand out the
  // restore code, so nobody loses their stars. Play first, sign up later:
  // by then there's something worth saving. Asked once; Pilot has it all later.
  const WELCOMED = 'thrusterz.welcomed';
  let afterWelcome = null;
  function offerWelcome(then, force) {
    const stars = Object.values(progress.stars).reduce((a, b) => a + b, 0);
    // Not for automated browsers unless asked (?welcome).
    if (!force && (!Online.available() || stars === 0 || Online.Store.get(WELCOMED) || navigator.webdriver)) { then(); return; }
    afterWelcome = then;
    hide('menu'); hide('result'); show('welcome');
    $('wl-ask').classList.remove('hidden'); $('wl-done').classList.add('hidden');
    if (!isTouch()) setTimeout(() => $('wl-name').focus(), 50);
  }
  function endWelcome() {
    Online.Store.set(WELCOMED, true); hide('welcome');
    const then = afterWelcome || showMenu; afterWelcome = null; then();
  }
  $('btn-wl-save').onclick = async () => {
    const btn = $('btn-wl-save'), st = $('wl-status');
    btn.disabled = true; st.className = 'small'; st.textContent = 'Saving…';
    try {
      const p = await Online.rename($('wl-name').value);
      Online.Store.set(WELCOMED, true);
      $('wl-code').textContent = p.code;
      $('wl-title').textContent = 'Welcome aboard, ' + p.name + '.';
      $('wl-ask').classList.add('hidden'); $('wl-done').classList.remove('hidden');
    } catch (e) {
      st.className = 'small warn';
      st.textContent = e.offline ? 'You\'re offline. You can set your name later under Pilot.' : e.message;
    }
    btn.disabled = false;
  };
  $('wl-name').addEventListener('keydown', (e) => { if (e.key === 'Enter') $('btn-wl-save').click(); e.stopPropagation(); });
  for (const [input, btn] of [['pf-name-input', 'btn-pf-rename'], ['pf-restore-input', 'btn-pf-restore']]) {
    $(input).addEventListener('keydown', (e) => { if (e.key === 'Enter') { $(btn).click(); $(input).blur(); } e.stopPropagation(); });
  }
  // On a phone the keyboard hides the field: lift it (and its button) to the
  // top while typing. Dropping it waits a moment after blur so a tap on its
  // button lands before the row moves back.
  {
    let dropT = 0;
    const vv = window.visualViewport;
    const follow = () => document.documentElement.style.setProperty('--kb-top', (vv ? vv.offsetTop : 0) + 'px');
    if (vv) { vv.addEventListener('resize', follow); vv.addEventListener('scroll', follow); }
    document.addEventListener('focusin', (e) => {
      const row = e.target.closest && e.target.closest('.pf-inline');
      if (!row || !isTouch()) return;
      clearTimeout(dropT);
      document.querySelectorAll('.pf-inline.lifted').forEach(r => { if (r !== row) r.classList.remove('lifted'); });
      row.classList.add('lifted'); follow();
    });
    document.addEventListener('focusout', (e) => {
      const row = e.target.closest && e.target.closest('.pf-inline');
      if (!row || row.contains(e.relatedTarget)) return;
      dropT = setTimeout(() => { if (!row.contains(document.activeElement)) row.classList.remove('lifted'); }, 350);
    });
  }
  $('btn-wl-skip').onclick = endWelcome;
  $('btn-wl-go').onclick = endWelcome;
  $('btn-wl-copy').onclick = async () => {
    const code = $('wl-code').textContent;
    try { await navigator.clipboard.writeText(code); toast('Restore code copied', 1.2); } catch (e) { toast(code, 3); }
  };

  // ------------------------------------------------------------- landing
  // First visit: say what the game is, then one tap into the first Training
  // mission (it takes seconds and the coach prompts teach it), a way past
  // Training for pilots who know orbits, and a restore code for returning
  // pilots on a new device. Anyone with stars, or who has been past it
  // once, goes straight to the menu.
  const VISITED = 'thrusterz.visited';
  function leaveLanding() {
    if ($('landing').classList.contains('hidden')) return;
    Online.Store.set(VISITED, true);
    hide('landing');
    resize(); // a phone held upright goes back to drawing the game sideways
    updateGate();
  }
  function showLanding() {
    state.screen = 'landing';
    hide('menu'); show('landing');
    resize();
  }
  $('btn-ld-play').onclick = () => {
    // Fullscreen has to start from the tap itself.
    if (isTouch() && !fsEl() && !standalone() && fsSupported()) enterFullscreen();
    leaveLanding();
    startLevel(0);
  };
  $('btn-ld-skip').onclick = () => { state.menuTab = 1; progress.tab = 1; saveProgress(); showMenu(); };
  $('btn-ld-restore').onclick = () => {
    $('ld-restore').classList.toggle('hidden');
    if (!$('ld-restore').classList.contains('hidden')) $('ld-restore-input').focus();
  };
  $('btn-ld-restore-go').onclick = async () => {
    const btn = $('btn-ld-restore-go'), st = $('ld-status'), code = $('ld-restore-input').value.trim();
    st.className = 'small';
    if (!code) { st.className = 'small warn'; st.textContent = 'Enter your restore code first.'; return; }
    btn.disabled = true; st.textContent = 'Restoring…';
    try {
      await Online.restore(code);
      Online.Store.set(WELCOMED, true);
      $('ld-restore-input').value = '';
      showMenu();
      toast('Welcome back. Your stars are restored.', 2);
    } catch (e) {
      st.className = 'small warn';
      st.textContent = e.offline ? 'You\'re offline. Try again when you\'re connected.' : e.message;
    }
    btn.disabled = false;
  };
  $('ld-restore-input').addEventListener('keydown', (e) => { if (e.key === 'Enter') $('btn-ld-restore-go').click(); e.stopPropagation(); });
  // In the app, a returning pilot can also sign in with Apple.
  $('btn-ld-apple').style.display = Online.appleAvailable() ? '' : 'none';
  $('btn-ld-apple').onclick = async () => {
    const btn = $('btn-ld-apple'), st = $('ld-status');
    btn.disabled = true; st.className = 'small'; st.textContent = 'Signing in…';
    try {
      const p = await Online.signInWithApple();
      Online.Store.set(WELCOMED, true);
      showMenu();
      toast(`Welcome back, ${p.name}. Your stars are restored.`, 2.5);
    } catch (e) {
      st.className = 'small warn';
      st.textContent = e.offline ? 'You\'re offline. Try again when you\'re connected.' : e.message;
    }
    btn.disabled = false;
  };

  // ---------------------------------------------------------------- boot
  const qs = new URLSearchParams(location.search);
  const firstVisit = () => Object.keys(progress.stars).length === 0 && !Online.Store.get(VISITED) && !Online.Store.get(WELCOMED);
  if (qs.has('level')) {
    const i = Math.max(0, Math.min(LEVELS.length - 1, (+qs.get('level') || 1) - 1));
    progress.unlocked = Math.max(progress.unlocked, i);
    leaveLanding();
    startLevel(i);
  } else if (qs.has('landing') || (firstVisit() && !navigator.webdriver && !qs.has('unlock'))) showLanding();
  else showMenu();
  updateGate();
  requestAnimationFrame(frame);

  // Crash reports: uncaught errors anywhere, plus errors the frame loop caught.
  function reportCrash(where, err) {
    const L = state.mission && state.mission.level;
    Online.crash({ where, msg: (err && (err.message || err.reason && err.reason.message)) || String(err), stack: (err && (err.stack || err.reason && err.reason.stack)) || '', level: L ? L.id : '' });
  }
  window.addEventListener('error', (e) => reportCrash('error', e.error || { message: e.message, stack: (e.filename || '') + ':' + e.lineno }));
  window.addEventListener('unhandledrejection', (e) => reportCrash('promise', e.reason || e));
  window.__reportCrash = reportCrash;

  // Expose for debugging / automated testing.
  window.Thrusterz = { state, startLevel, showMenu, showBriefing, levelCount: LEVELS.length, controls, settings,
    // Tests: redraw the HUD now, without waiting for an animation frame.
    refreshHud: () => { if (state.mission) updateHud(); } };
})();
