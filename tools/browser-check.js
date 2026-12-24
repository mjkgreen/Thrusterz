// Browser checks: runs the real game in headless Chromium and fails on any
// page error, freeze or dead button.   npm run test:browser
//   1. every mission loads, flies and renders
//   2. random input on every mission (burn, rotate, drop, warp, camera)
//   3. pause and retry work with another finger held down (phones)
//   4. corrupted saved progress never breaks the menu
//   5. the game loop never stops (sim time keeps advancing)
//   6. the Training tutorial freezes until the control it asks for is used
'use strict';
let playwright;
try { playwright = require('playwright'); } catch (e) { playwright = require('/opt/node22/lib/node_modules/playwright'); }

// Served over HTTP like the website and app (WebKit won't load fonts from file://).
let URL = '';
let failed = 0;
let lastCheck = '(none yet)';
const check = (name, ok, info) => { console.log((ok ? 'ok   ' : 'FAIL ') + name + (info ? '  ' + info : '')); if (!ok) failed++; lastCheck = name; };
// A hung page (headless WebKit on CI has stalled mid-run with no output
// until the job's time limit) fails fast and says where, instead.
const within = (ms, what, fn) => {
  let timer;
  return Promise.race([fn(), new Promise((_, no) => { timer = setTimeout(() => no(new Error(what + ': no answer from the page in ' + ms / 1000 + ' s')), ms); })])
    .finally(() => clearTimeout(timer));
};
// Close a page or context without waiting on it for long: a page that has
// gone silent in headless WebKit may never finish closing, and an unguarded
// close hung the whole run (CI, after the mission loop).
const closeSoon = (x) => Promise.race([Promise.resolve().then(() => x.close()).catch(() => {}), new Promise(r => setTimeout(r, 5000))]);
setTimeout(() => {
  console.error('FAIL browser checks still running after 8 minutes; the last check that finished was: ' + lastCheck);
  process.exit(1);
}, 8 * 60e3).unref();

(async () => {
  const server = require('./dev-server.js');
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  URL = 'http://127.0.0.1:' + server.address().port + '/index.html';
  // BROWSER=webkit runs the same checks in Safari's engine (where installed).
  const engine = process.env.BROWSER === 'webkit' ? 'webkit' : 'chromium';
  const browser = await playwright[engine].launch(engine === 'chromium' && process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {});
  console.log('engine: ' + engine);
  const errors = [];
  const watch = (p) => {
    p.on('pageerror', e => errors.push(e.message));
    p.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
  };

  // 1 + 2 + 5: every mission, plain and with random input.
  {
    // Headless WebKit on CI now and then stops answering altogether (a
    // different mission each time, the same commit passing on the next
    // run). A mission whose page goes silent is tried once more on a fresh
    // page; only a second silence fails, which is what a real hang does.
    const openMissionPage = async () => {
      const page = await browser.newPage({ viewport: { width: 1000, height: 600 } });
      watch(page);
      await page.goto(URL + '?unlock&noguide');
      await page.waitForTimeout(300);
      // Headless WebKit can take a moment to start delivering animation frames
      // on a fresh page: wait for the first mission's clock to move once before
      // checking that it never stops.
      await page.evaluate(() => { window.Thrusterz.startLevel(0); document.getElementById('gate').classList.add('hidden'); });
      await page.waitForFunction(() => window.Thrusterz.state.mission.t > 0, null, { timeout: 5000 }).catch(() => {});
      return page;
    };
    let p = await openMissionPage();
    const n = await p.evaluate(() => window.Thrusterz.levelCount);
    const levelIds = await p.evaluate(() => window.Levels.LEVELS.map(l => l.id));
    let seed = 7; const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
    const stalled = [], retried = [];
    const runMission = async (i) => {
      await p.evaluate((i) => { window.Thrusterz.startLevel(i); document.getElementById('gate').classList.add('hidden'); }, i);
      const t0 = await p.evaluate(() => window.Thrusterz.state.mission.t);
      for (let k = 0; k < 8; k++) {
        const r = rnd();
        const key = r < 0.3 ? 'Space' : r < 0.45 ? 'KeyA' : r < 0.6 ? 'KeyD' : r < 0.72 ? 'KeyE' : r < 0.82 ? 'Period' : r < 0.9 ? 'KeyV' : 'KeyO';
        await p.keyboard.down(key); await p.waitForTimeout(30 + rnd() * 150); await p.keyboard.up(key);
      }
      let r = await p.evaluate(() => { const S = window.Thrusterz.state; return { t: S.mission.t, status: S.mission.status, paused: S.paused }; });
      // A stray window blur (headless WebKit sends them) pauses the mission on
      // purpose. That isn't a stall, but the loop must run again once unpaused.
      if (r.status === 'flying' && !(r.t > t0) && r.paused) {
        await p.evaluate(() => { window.Thrusterz.state.paused = false; document.getElementById('pause').classList.add('hidden'); });
        await p.waitForTimeout(400);
        r = await p.evaluate(() => { const S = window.Thrusterz.state; return { t: S.mission.t, status: S.mission.status, paused: S.paused }; });
      }
      // Slow frames aren't a stall (headless WebKit on CI can run the first
      // mission at a few frames a second): give the clock a few seconds.
      if (r.status === 'flying' && !(r.t > t0)) {
        await p.waitForFunction((t0) => { const m = window.Thrusterz.state.mission; return m.status !== 'flying' || m.t > t0; }, t0, { timeout: 3000 }).catch(() => {});
        r = await p.evaluate(() => { const S = window.Thrusterz.state; return { t: S.mission.t, status: S.mission.status, paused: S.paused }; });
      }
      if (r.status === 'flying' && !(r.t > t0)) {
        // Say why: which screen, overlays, and whether frames are arriving.
        const why = await p.evaluate(async () => {
          const S = window.Thrusterz.state, vis = (id) => !document.getElementById(id).classList.contains('hidden');
          let frames = 0; const t1 = S.mission.t;
          await new Promise(res => { const end = performance.now() + 500; const f = () => { frames++; if (performance.now() < end) requestAnimationFrame(f); else res(); }; requestAnimationFrame(f); });
          return { screen: S.screen, paused: S.paused, gate: vis('gate'), pause: vis('pause'), result: vis('result'), resultShown: S.resultShown,
            t0: t1, t: S.mission.t, warp: S.warp, frames, hidden: document.hidden, focus: document.hasFocus() };
        });
        stalled.push(i + ' ' + JSON.stringify(why));
      }
      // Fast-forward whatever state the random input left, and draw it: 20
      // short steps rather than one long blocking call (WebKit on CI has
      // crashed the page here), naming the mission if the page dies anyway.
      try {
        for (let t = 0; t < 20; t++) {
          const flying = await p.evaluate(() => { const m = window.Thrusterz.state.mission; if (m.status === 'flying') m.advance(20, { thrust: false, throttle: 1, rotate: 0 }); return m.status === 'flying'; });
          if (!flying) break;
        }
        await p.evaluate(() => { window.Thrusterz.state.predDirty = true; });
        await p.waitForTimeout(60);
        await p.evaluate(() => { const S = window.Thrusterz.state; S.paused = false; ['pause', 'result', 'help'].forEach(id => document.getElementById(id).classList.add('hidden')); });
      } catch (e) {
        throw new Error(`page died fast-forwarding mission ${i} (${levelIds[i]}): ${e.message}`);
      }
    };
    // One page for all 140 missions builds up memory, and headless WebKit's
    // stalls came late in the run (missions 73, 83, 89, 134 on one CI run,
    // none before): start a fresh page every so often. The checks are the
    // same on every page.
    const FRESH_EVERY = 25;
    for (let i = 0; i < n; i++) {
      const what = `mission ${i} (${levelIds[i]})`;
      if (i > 0 && i % FRESH_EVERY === 0) {
        const old = p;
        await closeSoon(old);
        p = await within(60e3, what + ' (opening a fresh page)', openMissionPage);
      }
      try {
        await within(60e3, what, () => runMission(i));
      } catch (e) {
        if (!/no answer from the page/.test(e.message) || retried.length >= 3) throw e;
        retried.push(what);
        console.log(`note: ${what}: the page stopped answering; trying it again on a fresh page`);
        // The silent page may not even close: don't wait on it for long.
        const old = p;
        await closeSoon(old);
        p = await within(60e3, what + ' (opening a fresh page)', openMissionPage);
        await within(60e3, what + ' (second try, on a fresh page)', () => runMission(i));
      }
    }
    if (retried.length) console.log('note: retried on a fresh page: ' + retried.join(', '));
    check(`all ${n} missions load and run under random input`, errors.length === 0, errors.slice(0, 3).join(' | '));
    check('the game loop never stalls', stalled.length === 0, stalled.join(','));
    errors.length = 0;
    await closeSoon(p);
  }

  // 2b. A flight recorded by the real game loop replays identically in Node
  //     (what the leaderboard server does with a submitted run).
  {
    globalThis.Phys = globalThis.Phys || require('../js/physics.js');
    const { Mission } = require('../js/flight.js');
    const { LEVELS } = require('../js/levels.js');
    const Replay = require('../js/replay.js');
    // Each flight is bounded like the mission loop's: a page that goes
    // silent is tried once more on a fresh page, and only a second silence
    // fails (a real hang).
    const openPage = async () => {
      const page = await browser.newPage({ viewport: { width: 1000, height: 600 } });
      watch(page);
      await page.goto(URL + '?unlock&noguide');
      await page.waitForTimeout(300);
      return page;
    };
    const fly = async (page, i) => {
      await page.evaluate((i) => { window.Thrusterz.startLevel(i); document.getElementById('gate').classList.add('hidden'); }, i);
      for (const [key, ms] of [['KeyA', 300], ['Space', 900], ['KeyD', 200], ['KeyE', 50], ['Space', 600], ['Period', 50], ['Period', 50], ['KeyG', 50]]) {
        await page.keyboard.down(key); await page.waitForTimeout(ms); await page.keyboard.up(key);
      }
      await page.waitForTimeout(800);
      return page.evaluate(() => { const S = window.Thrusterz.state, m = S.mission; S.paused = true; return { log: JSON.parse(JSON.stringify(S.rec)), t: m.t, x: m.ship.x, y: m.ship.y, status: m.status, id: m.level.id }; });
    };
    let p = await within(60e3, 'replay check (opening the page)', openPage);
    const bad = [];
    for (const i of [3, 12, 30, 36, 59]) {
      const what = `replay check, mission ${i}`;
      let r;
      try {
        r = await within(60e3, what, () => fly(p, i));
      } catch (e) {
        if (!/no answer from the page/.test(e.message)) throw e;
        console.log(`note: ${what}: the page stopped answering; trying it again on a fresh page`);
        await closeSoon(p);
        p = await within(60e3, what + ' (opening a fresh page)', openPage);
        r = await within(60e3, what + ' (second try, on a fresh page)', () => fly(p, i));
      }
      const L = LEVELS.find(l => l.id === r.id), m = Replay.replay(L, r.log, Mission);
      if (!(m.t === r.t && m.ship.x === r.x && m.ship.y === r.y && m.status === r.status)) bad.push(`${r.id} (browser t=${r.t} x=${r.x}, node t=${m.t} x=${m.ship.x})`);
    }
    check('flights recorded in the browser replay exactly in Node', bad.length === 0, bad.join('; '));
    await closeSoon(p);
  }

  // 3. Two-finger taps on a phone: pause and retry while BURN is held.
  //    (Raw multi-touch input needs Chromium's DevTools protocol.)
  if (engine === 'chromium') {
    const ctx = await browser.newContext({ viewport: { width: 844, height: 390 }, isMobile: true, hasTouch: true });
    const p = await ctx.newPage();
    watch(p);
    const cdp = await ctx.newCDPSession(p);
    await p.goto(URL + '?unlock&noguide');
    await p.waitForTimeout(300);
    await p.evaluate(() => { window.Thrusterz.startLevel(4); document.getElementById('gate').classList.add('hidden'); });
    await p.waitForTimeout(400);
    const at = (sel) => p.evaluate((sel) => { const r = document.querySelector(sel).getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; }, sel);
    const T = (type, pts) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: pts });
    const burn = await at('#touch .burn'), pause = await at('#btn-pause');
    await T('touchStart', [{ x: burn.x, y: burn.y, id: 1 }]);
    await p.waitForTimeout(150);
    await T('touchStart', [{ x: burn.x, y: burn.y, id: 1 }, { x: pause.x, y: pause.y, id: 2 }]);
    await p.waitForTimeout(60);
    await T('touchEnd', [{ x: pause.x, y: pause.y, id: 2 }]);
    await p.waitForTimeout(250);
    check('pause works while BURN is held', await p.evaluate(() => window.Thrusterz.state.paused));
    check('pausing releases the held engine', await p.evaluate(() => !window.Thrusterz.state.mission.thrusting || window.Thrusterz.state.paused));
    await p.evaluate(() => { const S = window.Thrusterz.state; S.paused = false; document.getElementById('pause').classList.add('hidden'); S.mission.status = 'crashed'; S.mission.message = 'test'; });
    await p.waitForTimeout(2200);
    const retry = await at('#btn-res-retry');
    await T('touchStart', [{ x: burn.x, y: burn.y, id: 1 }, { x: retry.x, y: retry.y, id: 3 }]);
    await p.waitForTimeout(60);
    await T('touchEnd', [{ x: retry.x, y: retry.y, id: 3 }]);
    await p.waitForTimeout(250);
    check('retry works while BURN is held', await p.evaluate(() => window.Thrusterz.state.mission.status === 'flying' && document.getElementById('result').classList.contains('hidden')));
    await T('touchEnd', [{ x: burn.x, y: burn.y, id: 1 }]);
    await p.waitForTimeout(200);
    const before = await p.evaluate(() => window.Thrusterz.state.paused);
    await T('touchStart', [{ x: pause.x, y: pause.y, id: 4 }]); await p.waitForTimeout(50); await T('touchEnd', [{ x: pause.x, y: pause.y, id: 4 }]);
    await p.waitForTimeout(400);
    check('a single tap fires exactly once', (await p.evaluate(() => window.Thrusterz.state.paused)) === !before);
    check('no page errors on touch', errors.length === 0, errors.slice(0, 3).join(' | '));
    errors.length = 0;
    await closeSoon(ctx);
  }

  // 3c. Phones: held upright, the game is drawn sideways (no "rotate your
  //     phone" screen), and every briefing fits with Launch on screen.
  for (const [w, h] of [[390, 844], [740, 360]]) {
    const ctx = await browser.newContext({ viewport: { width: w, height: h }, isMobile: true, hasTouch: true });
    const p = await ctx.newPage();
    watch(p);
    await p.goto(URL + '?unlock&noguide');
    await p.waitForTimeout(500);
    const r = await p.evaluate(async () => {
      const T = window.Thrusterz, lh = parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--lh')) || innerHeight;
      const over = [];
      for (let i = 0; i < T.levelCount; i++) {
        T.showBriefing(i);
        await new Promise(r => requestAnimationFrame(r));
        const b = document.getElementById('btn-brief-go').getBoundingClientRect();
        if (b.bottom > innerHeight + 1 || b.right > innerWidth + 1 || b.top < -1 || b.left < -1) over.push(i + 1);
      }
      // A full leaderboard (20 rows) still shows its Done button.
      document.getElementById('briefing').classList.add('hidden');
      document.getElementById('board').classList.remove('hidden');
      document.getElementById('board-list').innerHTML = Array.from({ length: 20 }, (_, i) => `<li><span class="rk">#${i + 1}</span><span class="nm">Pilot</span><span>4,780</span></li>`).join('');
      await new Promise(r => requestAnimationFrame(r));
      const d = document.getElementById('btn-board-close').getBoundingClientRect();
      if (d.bottom > innerHeight + 1 || d.right > innerWidth + 1 || d.top < -1 || d.left < -1) over.push('board');
      document.getElementById('board').classList.add('hidden');
      const c = document.querySelector('canvas');
      return { rotated: document.documentElement.classList.contains('rotated'), cw: c.clientWidth, ch: c.clientHeight, over: over.join(','), lh, gate: document.getElementById('gate').dataset.reason || '' };
    });
    if (h > w) check('a phone held upright plays sideways (no rotate screen)', r.rotated && r.cw === h && r.ch === w && r.gate !== 'rotate', JSON.stringify(r));
    check(`${w}x${h}: every briefing's Launch button (and a full leaderboard's Done) is on screen`, r.over === '', r.over);
    await closeSoon(ctx);
    errors.length = 0;
  }

  // 3d. A tap that closes a screen must not also hit what appears under it
  //     (Settings' Done sits over a level card on the menu).
  {
    const ctx = await browser.newContext({ viewport: { width: 844, height: 390 }, isMobile: true, hasTouch: true });
    const p = await ctx.newPage();
    watch(p);
    await p.goto(URL + '?unlock&noguide');
    await p.waitForTimeout(400);
    await p.evaluate(() => { document.getElementById('gate').classList.add('hidden'); document.getElementById('btn-settings-menu').click(); });
    await p.waitForTimeout(200);
    await p.tap('#btn-settings-close');
    await p.waitForTimeout(500);
    const brief = await p.isVisible('#briefing'), menu = await p.isVisible('#menu');
    check('closing a screen with a tap does not tap what is underneath', menu && !brief, `menu ${menu} briefing ${brief}`);
    await closeSoon(ctx);
    errors.length = 0;
  }

  // 3. First visit (as a real browser, not an automated one): the landing
  //    page, Play straight into the first mission, the pilot name asked only
  //    after the first win, then on to the next mission; a return visit goes
  //    straight to the menu.
  {
    const ctx = await browser.newContext({ viewport: { width: 1000, height: 600 } });
    await ctx.addInitScript(() => Object.defineProperty(Navigator.prototype, 'webdriver', { get: () => false }));
    // The win below is faked, so the server's replay check would refuse the run.
    await ctx.route('**/api/runs', r => r.fulfill({ contentType: 'application/json', body: '{}' }));
    const p = await ctx.newPage();
    watch(p);
    await p.goto(URL);
    await p.waitForTimeout(300);
    const landing = await p.isVisible('#landing') && !(await p.isVisible('#menu'));
    await p.click('#btn-ld-play');
    const flying = await p.evaluate(() => window.Thrusterz.state.screen === 'flight' && window.Thrusterz.state.levelIndex === 0 && document.getElementById('landing').classList.contains('hidden'));
    await p.evaluate(() => { const m = window.Thrusterz.state.mission; m.status = 'won'; });
    await p.waitForSelector('#result:not(.hidden)', { timeout: 5000 }).catch(() => {});
    await p.click('#btn-res-next');
    const asked = await p.isVisible('#welcome');
    await p.click('#btn-wl-skip');
    const nextBrief = await p.isVisible('#briefing') && await p.evaluate(() => window.Thrusterz.state.levelIndex === 1);
    await p.reload(); await p.waitForTimeout(300);
    const back = await p.isVisible('#menu') && !(await p.isVisible('#landing'));
    check('first visit: landing, Play flies mission 1, name asked after the first win, return visit goes to the menu', landing && flying && asked && nextBrief && back && errors.length === 0, JSON.stringify({ landing, flying, asked, nextBrief, back }) + ' ' + errors.slice(0, 2).join(' | '));
    await closeSoon(ctx);
    errors.length = 0;
  }

  // 3a. First launch: a new pilot is asked for a name and gets a restore code.
  {
    const p = await browser.newPage({ viewport: { width: 1000, height: 600 } });
    watch(p);
    await p.goto(URL + '?welcome');
    await p.waitForTimeout(600);
    const shown = await p.isVisible('#welcome');
    await p.fill('#wl-name', 'Test Pilot'); await p.click('#btn-wl-save');
    await p.waitForSelector('#wl-done:not(.hidden)', { timeout: 5000 }).catch(() => {});
    const code = await p.textContent('#wl-code');
    await p.click('#btn-wl-go'); await p.waitForTimeout(200);
    check('first launch asks for a name and hands out a restore code', shown && /^[A-Z2-9]{4}-[A-Z2-9]{4}-[A-Z2-9]{4}$/.test(code) && await p.isVisible('#menu'), code);
    await closeSoon(p);
    errors.length = 0;
  }

  // 3b. The bundled app page (mobile/assets/game/game.html) talking to a fake
  //     native shell: saved data handed in at launch, saves sent back, Sign in
  //     with Apple answered, haptics, no fullscreen prompt on a phone.
  if (engine === 'chromium') {
    require('./build-mobile.js');
    const html = require('fs').readFileSync(require('path').join(__dirname, '..', 'mobile', 'assets', 'game', 'game.html'), 'utf8');
    const ctx = await browser.newContext({ viewport: { width: 844, height: 390 }, isMobile: true, hasTouch: true });
    const p = await ctx.newPage();
    watch(p);
    await p.route('https://app.thrusterz.game/', r => r.fulfill({ contentType: 'text/html', body: html }));
    // Stand in for the live API (whatever js/config.js points at), so the
    // test never depends on the real server.
    const cfg = {}; new Function('window', require('fs').readFileSync(require('path').join(__dirname, '..', 'js', 'config.js'), 'utf8'))(cfg);
    await p.route(cfg.THRUSTERZ_CONFIG.apiBase.replace(/\/$/, '') + '/**', r => r.fulfill({ status: 503, contentType: 'application/json',
      headers: { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'Content-Type, Authorization', 'Access-Control-Allow-Methods': 'GET, POST, PUT, PATCH, DELETE, OPTIONS' },
      body: '{"error":"offline in test"}' }));
    await p.addInitScript(() => {
      window.__sent = [];
      window.__THRUSTERZ_NATIVE = { platform: 'ios', appleSignIn: true, store: { 'thrusterz.progress.v1': JSON.stringify({ stars: { liftoff: 3, point: 2 }, best: {}, unlocked: 1 }) } };
      window.ReactNativeWebView = { postMessage: (s) => {
        const m = JSON.parse(s); window.__sent.push(m);
        if (m.type === 'appleSignIn') setTimeout(() => window.__nativeReply(m.id, false, 'Sign in was cancelled'), 10);
      } };
    });
    await p.goto('https://app.thrusterz.game/');
    await p.waitForTimeout(600);
    const r = await p.evaluate(async () => {
      const gateHidden = document.getElementById('gate').classList.contains('hidden');
      const stars = document.querySelector('.wtab.active .wstars').textContent;
      let apple = null;
      try { await window.Bridge.call('appleSignIn'); } catch (e) { apple = e.message; }
      window.Thrusterz.startLevel(0);
      const m = window.Thrusterz.state.mission; m.status = 'crashed'; m.message = 'x';
      await new Promise(res => setTimeout(res, 300));
      return { gateHidden, stars, apple, sent: window.__sent.map(x => x.type + (x.key ? ':' + x.key : '') + (x.kind ? ':' + x.kind : '')) };
    });
    check('app shell: saved stars handed in at launch appear', /★ 5\/21/.test(r.stars), r.stars);
    check('app shell: no fullscreen prompt inside the app', r.gateHidden);
    check('app shell: progress is saved back to native storage', r.sent.includes('set:thrusterz.progress.v1'), r.sent.join(','));
    check('app shell: Sign in with Apple answers come back (here: cancelled)', r.apple === 'Sign in was cancelled', r.apple);
    check('app shell: a crash buzzes', r.sent.includes('haptic:heavy'), r.sent.join(','));
    const real = errors.filter(e => !/Failed to load resource/.test(e)); // the fake API's 503s
    check('app shell: no page errors', real.length === 0, real.slice(0, 3).join(' | '));
    errors.length = 0;
    await closeSoon(ctx);
  }

  // 4. Corrupted or outdated saves.
  {
    const p = await browser.newPage();
    watch(p);
    await p.goto(URL);
    const bad = ['{not json', '"text"', 'null', '[]', '{"stars":"x","best":[1],"unlocked":"lots","tab":99}', '{"stars":{"liftoff":7,"test-satellite":3,"gone":2},"learned":{"burn":"x"}}'];
    let ok = true;
    for (const v of bad) {
      await p.evaluate((v) => localStorage.setItem('thrusterz.progress.v1', v), v);
      await p.reload(); await p.waitForTimeout(200);
      if (!(await p.evaluate(() => document.querySelectorAll('.level-card').length > 0))) ok = false;
    }
    check('corrupted saves never break the menu', ok && errors.length === 0, errors.slice(0, 3).join(' | '));
    await closeSoon(p);
  }

  // 5. Auto frame and auto zoom can be turned off: the frame stays on the
  //    body you start around, and following the ship keeps your zoom.
  {
    const p = await browser.newPage({ viewport: { width: 1000, height: 600 } });
    watch(p);
    await p.addInitScript(() => localStorage.setItem('thrusterz.settings', JSON.stringify({ autoFrame: false, autoZoom: false })));
    await p.goto(URL + '?unlock&noguide');
    await p.waitForTimeout(300);
    const r = await p.evaluate(async () => {
      const T = window.Thrusterz, S = T.state;
      T.startLevel(T.state ? window.Levels.LEVELS.findIndex(l => l.id === 'moonshot') : 0);
      document.getElementById('gate').classList.add('hidden');
      const frame = S.frameMode;
      // Zoom out, then ask to follow: the zoom must stay where it is.
      S.cam.follow = false; S.cam.zoom = S.cam.tzoom = 0.05;
      window.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyF' }));
      await new Promise(res => setTimeout(res, 200));
      return { frame, tzoom: S.cam.tzoom, follow: S.cam.follow };
    });
    check('with Auto frame and Auto zoom off, the frame is fixed and following keeps your zoom',
      typeof r.frame === 'number' && r.tzoom === 0.05 && r.follow && errors.length === 0, JSON.stringify(r) + ' ' + errors.slice(0, 2).join(' | '));
    errors.length = 0;
    await closeSoon(p);
  }

  // 6. Storm Warning: the bottom-centre warning escalates (steady, then
  //    flashing in the last minute) and reports the storm while it blows.
  {
    const p = await browser.newPage({ viewport: { width: 1000, height: 600 } });
    watch(p);
    await p.goto(URL + '?unlock&noguide');
    await p.waitForTimeout(300);
    const r = await p.evaluate(async () => {
      const T = window.Thrusterz, S = T.state, wait = (ms) => new Promise(res => setTimeout(res, ms));
      T.startLevel(window.Levels.LEVELS.findIndex(l => l.id === 'test-storm'));
      document.querySelectorAll('.screen').forEach(e => e.classList.add('hidden'));
      const el = document.getElementById('alert'), out = {};
      // The HUD normally refreshes on animation frames, which headless WebKit
      // doesn't always deliver in time (and a stray blur pauses the mission):
      // unpause and refresh it directly before reading the warning.
      const at = async (t) => {
        const m = S.mission;
        while (m.t < t) m.advance(0.25, { thrust: false, throttle: 1, rotate: 0 });
        S.paused = false; document.getElementById('pause').classList.add('hidden');
        T.refreshHud();
        await wait(50);
        return [el.className, el.textContent];
      };
      out.far = await at(5); out.soon = await at(30); out.on = await at(76);
      out.row = document.getElementById('mech-text').textContent;
      return out;
    });
    check('storm warning: steady, then flashing, then the storm itself, bottom-centre (not in the HUD row)',
      r.far[0] === 'far' && /STORM IN 1:1/.test(r.far[1]) && r.soon[0] === 'soon' && /STORM IN 0:4/.test(r.soon[1]) && r.on[0] === 'on' && /LEFT/.test(r.on[1]) && !/storm in/i.test(r.row), JSON.stringify(r));
    check('no page errors in Storm Warning', errors.length === 0, errors.slice(0, 3).join(' | '));
    errors.length = 0;
    await closeSoon(p);
  }

  // 7. Training tutorial: the first mission waits, frozen, for each "Got it" and
  // then for BURN (highlighted), and time only runs while BURN is held.
  {
    const p = await browser.newPage({ viewport: { width: 1000, height: 600 } });
    watch(p);
    await p.goto(URL + '?unlock&guide');
    await p.waitForTimeout(300);
    await p.evaluate(() => { window.Thrusterz.startLevel(0); document.getElementById('gate').classList.add('hidden'); });
    await p.waitForTimeout(400);
    const look = () => p.evaluate(() => {
      const g = document.getElementById('guide');
      return { show: g.classList.contains('show'), frozen: g.classList.contains('frozen'), ok: !!document.getElementById('guide-ok'),
        key: (g.querySelector('.g-key kbd') || {}).textContent || null, t: window.Thrusterz.state.mission.t };
    });
    const a = await look();
    check('tutorial: first step is frozen with a "Got it" button', a.show && a.frozen && a.ok && a.t === 0, JSON.stringify(a));
    // Click through the explanations to the first thing to do.
    for (let k = 0; k < 5 && (await look()).ok; k++) { await p.click('#guide-ok'); await p.waitForTimeout(300); }
    const b = await look();
    check('tutorial: then waits, frozen, for SPACE', b.frozen && b.key === 'SPACE' && b.t === 0, JSON.stringify(b));
    await p.keyboard.down('Space');
    await p.waitForTimeout(500);
    const c = await look();
    await p.keyboard.up('Space');
    check('tutorial: holding SPACE lets time run', c.t > 0 && !c.frozen, JSON.stringify(c));
    // A lesson in a later mission (the first two-stage rocket): explains,
    // then leaves the flying to you, engine and all.
    await p.evaluate(() => { window.Thrusterz.startLevel(window.Levels.LEVELS.findIndex(l => l.id === 'satellite')); });
    await p.waitForTimeout(400);
    const d = await look();
    await p.click('#guide-ok');
    await p.keyboard.down('Space');
    await p.waitForTimeout(500);
    const e = await p.evaluate(() => ({ t: window.Thrusterz.state.mission.t, thr: window.Thrusterz.state.mission.thrusting, show: document.getElementById('guide').classList.contains('show') }));
    await p.keyboard.up('Space');
    check('lesson: first new mechanic explained, frozen, then free flight with the engine', d.frozen && d.ok && e.t > 0 && e.thr && !e.show, JSON.stringify([d, e]));
    check('no page errors in the tutorial', errors.length === 0, errors.slice(0, 3).join(' | '));
    errors.length = 0;
    await closeSoon(p);
  }

  // 8. The Shop: a pack, then a ship (two taps), which is then flown.
  {
    const p = await browser.newPage({ viewport: { width: 1000, height: 600 } });
    watch(p);
    await p.goto(URL + '?unlock&noguide&shopdev');
    await p.waitForTimeout(300);
    const tap = (sel) => p.evaluate((s) => document.querySelector(s).click(), sel);
    const coins = () => p.evaluate(() => window.Online.balance());
    const until = (fn) => p.waitForFunction(fn, null, { timeout: 10000 }).then(() => true, () => false);
    await p.evaluate(async () => { await window.Online.ensureAccount(); });
    await tap('#btn-shop-menu');
    const { pack, ship } = await p.evaluate(() => ({ pack: window.Economy.packs[1], ship: window.Economy.items().find(x => x.rarity === 'common') }));
    await tap(`#shop [data-item="${pack.id}"] .buy`);
    await until(() => window.Online.balance() > 0);
    check('shop: a pack adds its coins', await coins() === pack.coins, String(await coins()));
    await until(() => !document.querySelector('#shop .buy:disabled') || document.querySelectorAll('#shop .buy:not(:disabled)').length > 5);
    await tap(`#shop [data-item="${ship.id}"] .buy`);
    await p.waitForTimeout(300);
    const one = await coins();
    await tap(`#shop [data-item="${ship.id}"] .buy`);
    await until(() => window.Online.state.account.player.skins.length > 0);
    check('shop: one tap only asks, the second buys and equips', one === pack.coins && await coins() === pack.coins - ship.price
      && await p.evaluate(() => JSON.parse(localStorage.getItem('thrusterz.look')).hull) === ship.id, one + ' -> ' + await coins());
    check('no page errors in the Shop', errors.length === 0, errors.slice(0, 3).join(' | '));
    errors.length = 0;
    await closeSoon(p);
  }

  await closeSoon(browser);
  server.close();
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
