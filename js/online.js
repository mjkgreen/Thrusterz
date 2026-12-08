// Online features: a pilot account that is created on first use, cloud saves,
// restore codes, Sign in with Apple, and leaderboard runs. Everything here is
// optional: offline (or with no server) the game plays exactly the same, runs
// wait in a queue, and the next successful call catches up.
(function (root) {
  'use strict';

  const CFG = root.THRUSTERZ_CONFIG || {};
  const Bridge = root.Bridge || { inApp: false };
  const native = () => Bridge.inApp;

  // The website talks to its own /api; the app to the configured server.
  function apiBase() {
    if (native()) return CFG.apiBase || null;
    if (/^https?:$/.test(location.protocol)) return '';
    return null; // file:// — no server
  }

  // ------------------------------------------------------------ storage
  // localStorage is the fast synchronous copy. In the app every write is also
  // mirrored to native storage, which the OS doesn't clear under storage
  // pressure the way it can clear WebView storage.
  const Store = {
    get(k) { try { return JSON.parse(localStorage.getItem(k)); } catch (e) { return null; } },
    set(k, v) {
      const s = JSON.stringify(v);
      try { localStorage.setItem(k, s); } catch (e) { /* full or blocked */ }
      if (Bridge.inApp) Bridge.save(k, s);
    },
    // Native copy, as the app had it at launch.
    async getNative(k) {
      try { const s = Bridge.inApp ? Bridge.stored(k) : null; return s ? JSON.parse(s) : null; } catch (e) { return null; }
    },
  };

  const ACCOUNT = 'thrusterz.account.v1';
  const QUEUE = 'thrusterz.runs.v1';
  const IAP = 'thrusterz.iap.v1';
  const listeners = [];
  const state = {
    account: Store.get(ACCOUNT),   // { player, token }
    status: apiBase() == null ? 'unavailable' : 'idle', // idle | syncing | synced | offline | unavailable
    queue: Store.get(QUEUE) || [],
    // Purchases the store has completed that the server hasn't confirmed
    // yet: { productId, jws, transactionId }. They count at once on this
    // device, and are claimed on the account when the server is reachable.
    pendingIap: Store.get(IAP) || [],
    lastError: '',
  };
  const emit = () => listeners.forEach(f => { try { f(state); } catch (e) { /* ignore */ } });
  const setStatus = (s, err) => { state.status = s; state.lastError = err || ''; emit(); };

  async function api(method, route, body, query) {
    const base = apiBase();
    if (base == null) throw Object.assign(new Error('Online features need the app or the website'), { offline: true });
    const headers = { 'Content-Type': 'application/json' };
    if (state.account && state.account.token) headers.Authorization = 'Bearer ' + state.account.token;
    let r;
    try {
      const ctl = typeof AbortController !== 'undefined' ? new AbortController() : null;
      const timer = ctl && setTimeout(() => ctl.abort(), 15000);
      r = await fetch(base + '/api/' + route + (query ? '?' + new URLSearchParams(query) : ''), { method, headers, body: body ? JSON.stringify(body) : undefined, signal: ctl && ctl.signal });
      if (timer) clearTimeout(timer);
    } catch (e) { throw Object.assign(new Error('No connection'), { offline: true }); }
    let data = null;
    try { data = await r.json(); } catch (e) { /* not JSON: no API here */ }
    if (!data) throw Object.assign(new Error('Server unavailable'), { offline: true });
    if (!r.ok) throw Object.assign(new Error(data.error || 'Request failed'), { status: r.status });
    return data;
  }

  function saveAccount(a) { state.account = a; Store.set(ACCOUNT, a); emit(); }

  // Create the account the first time anything needs one.
  async function ensureAccount() {
    if (state.account && state.account.token) return state.account;
    const r = await api('POST', 'player');
    saveAccount({ player: r.player, token: r.token });
    return state.account;
  }

  // If the server says our session is gone, forget it (a new one is made next time).
  const guard = async (fn) => {
    try { return await fn(); } catch (e) {
      if (e.status === 401 && state.account) { saveAccount(null); }
      throw e;
    }
  };

  // ------------------------------------------------------------ progress
  let pushTimer = null, getLocal = null, applyMerged = null;
  // The game registers how to read its progress and how to take a merged copy.
  function bindProgress(read, apply) { getLocal = read; applyMerged = apply; }

  function saveProgressSoon() {
    if (apiBase() == null) return;
    clearTimeout(pushTimer);
    pushTimer = setTimeout(() => syncNow().catch(() => {}), 1500);
  }

  async function syncNow() {
    if (!getLocal || apiBase() == null) return;
    setStatus('syncing');
    try {
      await guard(async () => {
        await ensureAccount();
        const r = await api('PUT', 'progress', { progress: getLocal() });
        if (applyMerged) applyMerged(r.progress);
        await flushRuns();
        if (state.pendingIap.length) await claimPurchases(state.pendingIap);
        await pushLook();
      });
      setStatus('synced');
    } catch (e) {
      setStatus(e.offline ? 'offline' : 'idle', e.message);
      throw e;
    }
  }

  // ------------------------------------------------------------ runs
  // Every win is queued, then submitted; the server re-flies it and ranks it.
  // A verified run reports the pilot's STARBUX balance (flying pays some).
  function noteBux(r) {
    const p = state.account && state.account.player;
    if (r && r.bux && p && p.bux !== r.bux.balance) saveAccount(Object.assign({}, state.account, { player: Object.assign({}, p, { bux: r.bux.balance }) }));
  }

  async function submitRun(log) {
    if (apiBase() == null) return { queued: false, unavailable: true };
    state.queue.push(log);
    if (state.queue.length > 50) state.queue.shift();
    Store.set(QUEUE, state.queue);
    try {
      return await guard(async () => {
        await ensureAccount();
        const r = await api('POST', 'runs', { log });
        state.queue = state.queue.filter(x => x !== log); Store.set(QUEUE, state.queue);
        noteBux(r);
        return r;
      });
    } catch (e) {
      if (!e.offline) { state.queue = state.queue.filter(x => x !== log); Store.set(QUEUE, state.queue); }
      return { queued: !!e.offline, error: e.message };
    }
  }

  async function flushRuns() {
    for (const log of state.queue.slice()) {
      try { noteBux(await api('POST', 'runs', { log })); } catch (e) { if (e.offline) return; }
      state.queue = state.queue.filter(x => x !== log); Store.set(QUEUE, state.queue);
    }
  }

  // ------------------------------------------------------------ account
  // which: { level: id } for one mission, { world: n } for a whole world.
  // Report another pilot's name (once per name; enough reports reset it).
  const report = (player) => guard(async () => { await ensureAccount(); return api('POST', 'report', { player }); });

  // Crash reports: anonymous, a handful per session, never the same twice.
  const sentCrashes = new Set();
  function crash(info) {
    const key = String(info.msg).slice(0, 120);
    if (!available() || sentCrashes.size >= 5 || sentCrashes.has(key)) return;
    sentCrashes.add(key);
    const version = (window.THRUSTERZ_CONFIG || {}).version;
    api('POST', 'crash', Object.assign({ version }, info)).catch(() => { /* offline: drop it */ });
  }

  // A pilot's public profile (opened from a leaderboard row).
  const pilot = (id) => api('GET', 'pilot', null, { id });
  const board = (which, kind) => api('GET', 'board', null, Object.assign({ kind }, typeof which === 'string' ? { level: which } : which));

  // The rocket look shown beside your name on the leaderboards. The game
  // registers how to read it; it's pushed when it differs from the server's.
  let getLook = null;
  const bindLook = (read) => { getLook = read; };
  async function pushLook() {
    const look = getLook && getLook(), p = state.account && state.account.player;
    if (!look || (p && JSON.stringify(p.look) === JSON.stringify(look))) return;
    const r = await api('PATCH', 'player', { look });
    saveAccount(Object.assign({}, state.account, { player: r.player }));
  }
  const setLook = () => (apiBase() == null ? Promise.resolve() : guard(async () => { await ensureAccount(); await pushLook(); }));

  // ------------------------------------------------------------ shop
  // STARBUX (js/economy.js): the balance lives on the pilot's account, so it
  // follows the pilot to any device. Packs are bought through the App Store
  // (the shell's StoreKit bridge) and the server verifies each signed
  // transaction before crediting it; spending happens on the server too. On
  // a local dev server, ?shopdev buys packs for free, to try the Shop out.
  const iapAvailable = () => native() && !!Bridge.iap;
  const devShop = () => !native() && /[?&]shopdev/.test(location.search);
  // Can this device buy packs? (Spending only needs the server.)
  const packsAvailable = () => iapAvailable() || devShop();
  const shopAvailable = () => apiBase() != null;
  const balance = () => { const p = state.account && state.account.player; return (p && p.bux) || 0; };
  const savePending = () => { Store.set(IAP, state.pendingIap); emit(); };
  function addPending(t) {
    if (!t || !t.jws || state.pendingIap.some(x => x.transactionId === t.transactionId)) return;
    state.pendingIap.push({ productId: t.productId, jws: t.jws, transactionId: t.transactionId });
    savePending();
  }
  // Hand transactions to the server. Ones it has credited (now or before)
  // are finished with the store, so it stops replaying them; ones it
  // rejects are dropped. Anything else is kept and sent again next sync.
  async function claimPurchases(list) {
    if (!list.length) return null;
    await ensureAccount();
    let r = null, rejected = false;
    try { r = await api('POST', 'purchase', { transactions: list.map(t => t.jws) }); }
    catch (e) { if (e.status !== 422) throw e; rejected = true; }
    if (r) saveAccount(Object.assign({}, state.account, { player: r.player }));
    const done = new Set(((r && r.claimed) || []).map(String));
    for (const t of list) {
      const claimed = done.has(String(t.transactionId));
      if (claimed) Bridge.send('iapFinish', { transactionId: t.transactionId });
      if (claimed || rejected) state.pendingIap = state.pendingIap.filter(x => x.transactionId !== t.transactionId);
    }
    savePending();
    return r;
  }
  // STARBUX packs bought on this device that the server hasn't credited yet.
  const pendingBux = () => state.pendingIap.length;
  // Localized prices from the App Store: { productId: '$0.99' }.
  async function prices(ids) {
    if (!iapAvailable()) return {};
    const list = await Bridge.call('iapProducts', { skus: ids });
    return Object.fromEntries((list || []).map(x => [x.id, x.displayPrice]));
  }
  // Buy a STARBUX pack. Resolves with the STARBUX credited (0 if the server
  // couldn't be reached: the purchase is kept and credited on the next sync).
  async function buyPack(productId) {
    if (devShop()) {
      return guard(async () => {
        await ensureAccount();
        const r = await api('POST', 'purchase', { dev: productId });
        saveAccount(Object.assign({}, state.account, { player: r.player }));
        return r.credited;
      });
    }
    const t = await Bridge.call('iapBuy', { sku: productId });
    addPending(t);
    try { const r = await guard(() => claimPurchases([t])); return (r && r.credited) || 0; } catch (e) { return 0; }
  }
  // Spend STARBUX on a Shop item (a skin id, or 'world.<n>').
  function spend(item) {
    return guard(async () => {
      await ensureAccount();
      const r = await api('POST', 'purchase', { item });
      saveAccount(Object.assign({}, state.account, { player: r.player }));
      return r.player;
    });
  }
  // Worlds opened early with STARBUX ('world.<n>' ids on the account).
  function ownedItems() {
    const p = state.account && state.account.player;
    return (p && p.owns) || [];
  }
  // Fetch the account again (to pick up STARBUX earned from runs sent
  // while the Shop was closed, say).
  const refreshAccount = () => (apiBase() == null || !state.account ? Promise.resolve() : guard(async () => {
    const r = await api('GET', 'player');
    saveAccount(Object.assign({}, state.account, { player: r.player }));
  }));
  // The store replays transactions it hasn't seen finished (a purchase that
  // completed while the game was closed, say). The shell passes them here.
  root.__iapUpdate = (t) => { addPending(t); if (apiBase() != null) guard(() => claimPurchases([t])).catch(() => {}); };

  async function rename(name) {
    return guard(async () => {
      await ensureAccount();
      const r = await api('PATCH', 'player', { name });
      saveAccount(Object.assign({}, state.account, { player: r.player }));
      return r.player;
    });
  }

  // Switch this device to another account (restore code or Apple), merging
  // what's on the device into it so nothing is lost either way.
  async function adopt(r) {
    const local = getLocal ? getLocal() : {};
    saveAccount({ player: r.player, token: r.token });
    if (applyMerged) applyMerged(r.progress || {});
    await api('PUT', 'progress', { progress: Object.assign({}, local) }).then(x => applyMerged && applyMerged(x.progress)).catch(() => {});
    setStatus('synced');
    return r.player;
  }

  async function restore(code) { return adopt(await api('POST', 'restore', { code })); }

  const appleAvailable = () => native() && Bridge.appleSignIn;

  // The native sheet returns Apple's identity token and one-time code.
  async function appleToken() {
    const r = await Bridge.call('appleSignIn');
    if (!r || !r.identityToken) throw new Error('Sign in with Apple did not return a token');
    return { identityToken: r.identityToken, authorizationCode: r.authorizationCode };
  }

  // Signed in with a code-only account: link Apple to it. Otherwise sign in.
  async function signInWithApple() {
    const tok = await appleToken();
    if (state.account && state.account.token) {
      try {
        const r = await api('POST', 'apple', Object.assign({ link: true }, tok));
        saveAccount(Object.assign({}, state.account, { player: r.player }));
        return r.player;
      } catch (e) {
        if (e.status !== 409) throw e;
        // That Apple ID already has a pilot: switch to it (keeping local stars).
      }
    }
    return adopt(await api('POST', 'apple', tok));
  }

  // Delete the account and everything the server holds about it. Stars on
  // this device stay; a fresh account is made the next time one is needed.
  async function deleteAccount() {
    if (!(state.account && state.account.token)) return;
    await api('DELETE', 'player');
    state.queue = []; Store.set(QUEUE, []);
    saveAccount(null);
    setStatus('idle');
  }

  // At startup: pull the native copies (they survive WebView storage being
  // cleared), then sync with the server in the background.
  async function start() {
    if (iapAvailable()) Bridge.send('iapReady');
    const acct = await Store.getNative(ACCOUNT);
    if (acct && acct.token && !(state.account && state.account.token)) saveAccount(acct);
    const q = await Store.getNative(QUEUE);
    if (Array.isArray(q) && !state.queue.length) state.queue = q;
    if (apiBase() != null && (state.account || (getLocal && Object.keys((getLocal() || {}).stars || {}).length))) syncNow().catch(() => {});
  }

  const Online = {
    state, Store, start, bindProgress, bindLook, setLook, saveProgressSoon, syncNow, submitRun, board, rename, restore, report, crash,
    signInWithApple, appleAvailable, ensureAccount, deleteAccount, pilot,
    shopAvailable, packsAvailable, iapAvailable, balance, pendingBux, ownedItems, prices, buyPack, spend, refreshAccount,
    available: () => apiBase() != null,
    onChange: (f) => listeners.push(f),
    native,
  };
  root.Online = Online;
})(window);
