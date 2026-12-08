// API tests against the local server with the in-memory store: accounts,
// restore codes, Sign in with Apple, cloud saves and replay-checked runs.
//   node tools/test-api.js   (part of npm test)
'use strict';
delete process.env.UPSTASH_REDIS_REST_URL; delete process.env.KV_REST_API_URL;
const crypto = require('crypto');
globalThis.Phys = require('../js/physics.js');
const { Mission } = require('../js/flight.js');
const { LEVELS } = require('../js/levels.js');
const Replay = require('../js/replay.js');

let failed = 0;
const check = (name, ok, info) => { console.log((ok ? 'ok   ' : 'FAIL ') + name + (info ? '  ' + info : '')); if (!ok) failed++; };

// Fake Apple: a local RSA key whose public half is served as Apple's JWKS.
const { publicKey, privateKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
const jwk = Object.assign(publicKey.export({ format: 'jwk' }), { kid: 'test', alg: 'RS256', use: 'sig' });
const realFetch = globalThis.fetch;
globalThis.fetch = (url, opts) => (String(url) === 'https://appleid.apple.com/auth/keys'
  ? Promise.resolve({ json: async () => ({ keys: [jwk] }) }) : realFetch(url, opts));
process.env.APPLE_CLIENT_ID = 'com.example.thrusterz';
const appleToken = (sub, aud = process.env.APPLE_CLIENT_ID) => {
  const enc = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');
  const head = enc({ alg: 'RS256', kid: 'test' }), body = enc({ iss: 'https://appleid.apple.com', aud, sub, exp: Math.floor(Date.now() / 1000) + 600 });
  return head + '.' + body + '.' + crypto.sign('RSA-SHA256', Buffer.from(head + '.' + body), privateKey).toString('base64url');
};

// A real winning run: fly Deorbit tick by tick and record it.
function winningLog(wait = 0) {
  const L = LEVELS.find(l => l.id === 'deorbit');
  for (let turn = 30; turn <= 160; turn += 4) for (let burn = 100; burn <= 260; burn += 20) {
    const m = new Mission(L), rec = new Replay.Recorder(L.id, Replay.levelHash(L));
    const plan = [[wait, { thrust: false, throttle: 1, rotate: 0 }, 0], [turn, { thrust: false, throttle: 1, rotate: 1 }, 0], [turn, { thrust: false, throttle: 1, rotate: -1 }, 0], [burn, { thrust: true, throttle: 1, rotate: 0 }, 0], [4000, { thrust: false, throttle: 1, rotate: 0 }, 3]];
    for (const [n, c, w] of plan) for (let k = 0; k < n && m.status === 'flying'; k++) { rec.tick(w, c); m.advance(Replay.WARPS[w] * Replay.TICK, c); }
    if (m.status === 'won') return { log: JSON.parse(JSON.stringify(rec)), m };
  }
  return null;
}

// A stand-in for Apple's certificates: root -> intermediate -> leaf, with the
// App Store OIDs (unless oids: false). Reuses another set's root if given.
const { execFileSync } = require('child_process');
function makeTestPki(opts = {}) {
  const dir = require('fs').mkdtempSync(require('path').join(require('os').tmpdir(), 'pki-'));
  const ssl = (...a) => execFileSync('openssl', a, { cwd: dir, stdio: 'pipe' });
  const fs = require('fs'), at = (f) => require('path').join(dir, f);
  if (opts.root) { fs.writeFileSync(at('root.key'), opts.root.rootKey); fs.writeFileSync(at('root.pem'), opts.root.rootPem); }
  else {
    ssl('ecparam', '-name', 'prime256v1', '-genkey', '-noout', '-out', 'root.key');
    ssl('req', '-x509', '-new', '-key', 'root.key', '-subj', '/CN=Test Root', '-days', '30', '-out', 'root.pem', '-addext', 'basicConstraints=critical,CA:TRUE', '-addext', 'keyUsage=critical,keyCertSign,cRLSign');
  }
  const issue = (name, ca, ext) => {
    ssl('ecparam', '-name', 'prime256v1', '-genkey', '-noout', '-out', name + '.key');
    ssl('req', '-new', '-key', name + '.key', '-subj', '/CN=Test ' + name, '-out', name + '.csr');
    fs.writeFileSync(at(name + '.ext'), ext);
    ssl('x509', '-req', '-in', name + '.csr', '-CA', ca + '.pem', '-CAkey', ca + '.key', '-CAcreateserial', '-days', '30', '-out', name + '.pem', '-extfile', name + '.ext');
  };
  issue('mid', 'root', 'basicConstraints=critical,CA:TRUE\n' + (opts.oids === false ? '' : '1.2.840.113635.100.6.2.1=ASN1:NULL\n'));
  issue('leaf', 'mid', 'basicConstraints=critical,CA:FALSE\n' + (opts.oids === false ? '' : '1.2.840.113635.100.6.11.1=ASN1:NULL\n'));
  const der = (f) => new crypto.X509Certificate(fs.readFileSync(at(f))).raw;
  return {
    x5c: ['leaf.pem', 'mid.pem', 'root.pem'].map(f => der(f).toString('base64')),
    leafKey: fs.readFileSync(at('leaf.key')), rootKey: fs.readFileSync(at('root.key')), rootPem: fs.readFileSync(at('root.pem')),
    rootSha: crypto.createHash('sha256').update(der('root.pem')).digest('hex'),
  };
}
function signedTxn(payload, pki) {
  const enc = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');
  const data = enc({ alg: 'ES256', x5c: pki.x5c }) + '.' + enc(payload);
  return data + '.' + crypto.sign('sha256', Buffer.from(data), { key: pki.leafKey, dsaEncoding: 'ieee-p1363' }).toString('base64url');
}

(async () => {
  const server = require('./dev-server.js');
  await new Promise(r => server.listen(0, r));
  const base = 'http://127.0.0.1:' + server.address().port;
  const call = async (method, route, body, token, query) => {
    const r = await realFetch(base + '/api/' + route + (query ? '?' + new URLSearchParams(query) : ''), {
      method, headers: Object.assign({ 'Content-Type': 'application/json' }, token ? { Authorization: 'Bearer ' + token } : {}), body: body ? JSON.stringify(body) : undefined,
    });
    return { status: r.status, body: await r.json().catch(() => null) };
  };

  // Accounts
  const a = await call('POST', 'player');
  check('create a player', a.status === 200 && a.body.token && /^[A-Z2-9]{4}-[A-Z2-9]{4}-[A-Z2-9]{4}$/.test(a.body.player.code), JSON.stringify(a.body && a.body.player));
  const tokA = a.body.token;
  check('who am I', (await call('GET', 'player', null, tokA)).body.player.id === a.body.player.id);
  check('a bad token is refused', (await call('GET', 'player', null, a.body.player.id + '.nope')).status === 401);
  check('rename', (await call('PATCH', 'player', { name: '  Ace  Pilot!! ' }, tokA)).body.player.name === 'Ace Pilot');
  check('rude names are refused', (await call('PATCH', 'player', { name: 'sh1tlord' }, tokA)).status === 400 || (await call('PATCH', 'player', { name: 'fuckface' }, tokA)).status === 400);
  check('too-short names are refused', (await call('PATCH', 'player', { name: 'a' }, tokA)).status === 400);

  // Cloud save
  await call('PUT', 'progress', { progress: { stars: { liftoff: 2, point: 3 }, best: { liftoff: 9 }, unlocked: 3 } }, tokA);
  const merged = await call('PUT', 'progress', { progress: { stars: { liftoff: 3, point: 1 }, best: { liftoff: 12 }, score: { liftoff: 5000 } } }, tokA);
  const pr = merged.body.progress;
  check('cloud save keeps the best of both', pr.stars.liftoff === 3 && pr.stars.point === 3 && pr.best.liftoff === 9 && pr.score.liftoff === 5000 && pr.unlocked === 3, JSON.stringify(pr));

  // Restore on a second device
  const r = await call('POST', 'restore', { code: a.body.player.code.toLowerCase().replace(/-/g, ' ') });
  check('restore with the code (any case, any spacing)', r.status === 200 && r.body.player.id === a.body.player.id && r.body.progress.stars.point === 3);
  check('both devices stay signed in', (await call('GET', 'player', null, tokA)).status === 200 && (await call('GET', 'player', null, r.body.token)).status === 200);
  check('a wrong code is refused', (await call('POST', 'restore', { code: 'AAAA-BBBB-CCCC' })).status === 404);

  // Sign in with Apple
  const ap = await call('POST', 'apple', { identityToken: appleToken('apple-user-1'), link: true }, tokA);
  check('link Apple to an account', ap.status === 200 && ap.body.player.apple === true, JSON.stringify(ap.body));
  const ap2 = await call('POST', 'apple', { identityToken: appleToken('apple-user-1') });
  check('Sign in with Apple on a new device finds the account', ap2.status === 200 && ap2.body.player.id === a.body.player.id && ap2.body.progress.stars.liftoff === 3);
  check('an Apple token for another app is refused', (await call('POST', 'apple', { identityToken: appleToken('x', 'com.evil.app') })).status === 401);
  const forged = appleToken('apple-user-1').split('.'); forged[2] = forged[2].slice(0, -4) + 'AAAA';
  check('a forged Apple token is refused', (await call('POST', 'apple', { identityToken: forged.join('.') })).status === 401);

  // Runs and leaderboards
  const win = winningLog();
  check('found a winning Deorbit run to submit', !!win);
  const sub = await call('POST', 'runs', { log: win.log }, tokA);
  check('a real run is verified and ranked', sub.status === 200 && sub.body.run.score === win.m.score() && sub.body.rank.score === 1, JSON.stringify(sub.body));
  const tampered = JSON.parse(JSON.stringify(win.log)); tampered.ticks[2][0] = 5; // burn far too short
  check('a tampered run is rejected', (await call('POST', 'runs', { log: tampered }, tokA)).status === 422);
  check('a run for an old version of the mission is refused', (await call('POST', 'runs', { log: Object.assign({}, win.log, { hash: 'old' }) }, tokA)).status === 409);
  check('garbage is refused', (await call('POST', 'runs', { log: { v: 1, level: 'deorbit', ticks: 'x' } }, tokA)).status === 400);
  check('runs need an account', (await call('POST', 'runs', { log: win.log })).status === 401);

  const b = await call('POST', 'player'); await call('PATCH', 'player', { name: 'Second' }, b.body.token);
  const tokB = () => b.body.token;
  // Player B dawdles for 3 s before starting: slower, so lower score too.
  const slow = winningLog(180).log;
  const subB = await call('POST', 'runs', { log: slow }, b.body.token);
  check('a second, slower pilot ranks second', subB.status === 200 && subB.body.rank.score === 2 && subB.body.rank.time === 2, JSON.stringify(subB.body && subB.body.rank));
  const board = await call('GET', 'board', null, tokA, { level: 'deorbit', kind: 'time' });
  check('time board: fastest first, names shown, me marked', board.body.top.length === 2 && board.body.top[0].name === 'Ace Pilot' && board.body.top[0].me && board.body.top[0].value <= board.body.top[1].value && board.body.me.rank === 1, JSON.stringify(board.body));
  const again = await call('POST', 'runs', { log: slow }, tokA);
  check('a worse repeat does not lower your best', again.body.best.score === sub.body.run.score && again.body.rank.score === 1);

  // World boards: total score over the world's missions; a world time only
  // once every mission in it has been finished.
  const core = require('../api/_lib/core.js'), store = require('../api/_lib/store.js').getStore();
  const w1 = core.WORLD_LEVELS[1];
  check('world 1 run reports world progress', sub.body.world && sub.body.world.score === sub.body.run.score && sub.body.world.time === null && sub.body.world.done === 1 && sub.body.world.of === w1.length, JSON.stringify(sub.body.world));
  let ws = await call('GET', 'board', null, tokA, { world: 1, kind: 'score' });
  check('world score board ranks total score', ws.status === 200 && ws.body.top.length === 2 && ws.body.top[0].me && ws.body.top[0].value === sub.body.run.score && ws.body.missions === w1.length, JSON.stringify(ws.body));
  let wt = await call('GET', 'board', null, tokA, { world: 1, kind: 'time' });
  check('no world time until every mission is done', wt.status === 200 && wt.body.total === 0 && wt.body.me === null && wt.body.progress.done === 1, JSON.stringify(wt.body));
  // Pretend A has finished every other world-1 mission in 100 s each.
  for (const L of w1) if (L.id !== 'deorbit') { await store.zadd(core.boardKey(L) + ':score', a.body.player.id, 1000, 'GT'); await store.zadd(core.boardKey(L) + ':time', a.body.player.id, 100, 'LT'); }
  const last = await call('POST', 'runs', { log: win.log }, tokA);
  const wantTime = +(100 * (w1.length - 1) + sub.body.best.time).toFixed(2);
  check('finishing the world posts a world time', last.body.world.time === wantTime && last.body.world.done === w1.length, JSON.stringify(last.body.world));
  wt = await call('GET', 'board', null, tokA, { world: 1, kind: 'time' });
  check('world time board shows it', wt.body.total === 1 && wt.body.me.rank === 1 && wt.body.top[0].value === wantTime, JSON.stringify(wt.body));
  check('unknown worlds are refused', (await call('GET', 'board', null, null, { world: 9 })).status === 404 && (await call('GET', 'board', null, null, { world: '__proto__' })).status === 404);
  check('world 2 board starts empty', (await call('GET', 'board', null, tokA, { world: 2, kind: 'score' })).body.total === 0);

  // Pilot profiles: verified stars only, per-world score and place.
  let pf = await call('GET', 'pilot', null, b.body.token, { id: a.body.player.id });
  const w1row = pf.body.worlds && pf.body.worlds.find(w => w.world === 1);
  check('a pilot profile shows verified stars and world standing', pf.status === 200 && pf.body.pilot.name === 'Ace Pilot' && !pf.body.me
    && pf.body.stars === win.m.stars() && pf.body.cleared === 1 && w1row.score > 0 && w1row.rank === 1 && w1row.pilots === 2, JSON.stringify(pf.body));
  await call('PUT', 'progress', { progress: { stars: Object.fromEntries(LEVELS.filter(l => !l.test).map(l => [l.id, 3])) } }, tokA);
  pf = await call('GET', 'pilot', null, null, { id: a.body.player.id });
  check('claimed stars that were never flown don\'t count', pf.status === 200 && pf.body.stars === win.m.stars(), JSON.stringify({ stars: pf.body.stars }));
  check('your own profile is marked as yours', (await call('GET', 'pilot', null, tokA, { id: a.body.player.id })).body.me === true);
  check('unknown pilots are refused', (await call('GET', 'pilot', null, null, { id: 'nobody' })).status === 404 && (await call('GET', 'pilot', null, null, {})).status === 404);
  // Runs flown before verified stars were kept are filled in from their replays.
  await store.del('vstars:' + b.body.player.id);
  const pb = await store.get('player:' + b.body.player.id); delete pb.vstarsFilled; await store.set('player:' + b.body.player.id, pb);
  pf = await call('GET', 'pilot', null, null, { id: b.body.player.id });
  check('older runs are counted from their stored replays', pf.body.cleared === 1 && pf.body.stars >= 1, JSON.stringify({ stars: pf.body.stars, cleared: pf.body.cleared }));
  // Skins: granted from verified stars only, shown on the boards once earned.
  const look = (body, id) => (body.top.find(e => e.id === id) || {}).look;
  const lookA = await call('PATCH', 'player', { look: { hull: 'checker', flame: 'crimson' } }, tokA);
  check('a pilot can pick a look', lookA.status === 200 && lookA.body.player.look.hull === 'checker' && lookA.body.player.name === 'Ace Pilot', JSON.stringify(lookA.body));
  let lb = await call('GET', 'board', null, tokA, { level: 'deorbit', kind: 'score' });
  const Skins = require('../js/skins.js');
  check('unearned skins show as the defaults', JSON.stringify(look(lb.body, a.body.player.id)) === JSON.stringify(Skins.DEFAULT), JSON.stringify(lb.body.top));
  // Pretend A has three-starred every other world-1 mission (verified), then fly Deorbit again.
  const vs = (await store.get('vstars:' + a.body.player.id)) || {};
  for (const L of w1) if (L.id !== 'deorbit') vs[L.id] = 3;
  await store.set('vstars:' + a.body.player.id, vs);
  const grant = await call('POST', 'runs', { log: win.log }, tokA);
  const three = win.m.stars() === 3;
  check('clearing every mission in a world grants its hull', grant.body.skins.includes('checker') && grant.body.skins.includes('crimson') === three, JSON.stringify(grant.body.skins));
  lb = await call('GET', 'board', null, tokB(), { level: 'deorbit', kind: 'score' });
  check('earned skins show on the leaderboard', look(lb.body, a.body.player.id).hull === 'checker' && look(lb.body, a.body.player.id).flame === (three ? 'crimson' : 'standard'), JSON.stringify(look(lb.body, a.body.player.id)));
  check('skins stay granted', (await call('GET', 'player', null, tokA)).body.player.skins.includes('checker'));
  await call('PATCH', 'player', { look: { hull: 'chrome', flame: 'nope' } }, b.body.token);
  lb = await call('GET', 'board', null, tokA, { level: 'deorbit', kind: 'score' });
  check('a pilot cannot show skins they have not earned', JSON.stringify(look(lb.body, b.body.player.id)) === JSON.stringify(Skins.DEFAULT), JSON.stringify(look(lb.body, b.body.player.id)));
  check('your own row carries your look', lb.body.me.look.hull === 'checker', JSON.stringify(lb.body.me));

  // Shop: signed App Store transactions, checked against a pinned root. The
  // test makes its own root, intermediate and leaf (with Apple's OIDs).
  const pki = makeTestPki();
  process.env.APPLE_ROOT_SHA256 = pki.rootSha;
  const Economy = require('../js/economy.js');
  const PACK1 = 'com.thrusterz.app.starbux.tier1', PACK2 = 'com.thrusterz.app.starbux.tier2';
  const txn = (fields, chain = pki) => signedTxn(Object.assign({ bundleId: 'com.thrusterz.app', productId: PACK1, transactionId: '2000001', originalTransactionId: '2000001', type: 'Consumable', signedDate: Date.now() }, fields), chain);
  const bal = async (tok) => (await call('GET', 'player', null, tok)).body.player.bux;

  // STARBUX for flying: paid once per verified star, never twice.
  const vsB = (await store.get('vstars:' + b.body.player.id)) || {};
  const startB = await bal(b.body.token);
  check('flying earns STARBUX from verified stars', startB === Economy.flightBux(vsB, LEVELS) && startB > 0, JSON.stringify({ startB, vsB }));
  const balA = await bal(tokA);
  check('a world cleared pays its bonus', balA === Economy.flightBux((await store.get('vstars:' + a.body.player.id)), LEVELS) && balA >= Economy.EARN.worldClear, String(balA));
  const flyAgain = await call('POST', 'runs', { log: win.log }, tokA);
  check('flying the same mission again pays nothing more', flyAgain.status === 200 && flyAgain.body.bux.earned === 0 && flyAgain.body.bux.balance === balA, JSON.stringify(flyAgain.body.bux));

  // Buying STARBUX: signed App Store transactions, checked against a pinned
  // root. The test makes its own root, intermediate and leaf (with Apple's OIDs).
  check('purchases need an account', (await call('POST', 'purchase', { transactions: [txn({})] })).status === 401);
  const buy = await call('POST', 'purchase', { transactions: [txn({})] }, b.body.token);
  check('a signed STARBUX pack is verified and credited', buy.status === 200 && buy.body.credited === Economy.PACK[PACK1].bux && buy.body.player.bux === startB + Economy.PACK[PACK1].bux && buy.body.claimed[0] === '2000001', JSON.stringify(buy.body));
  const twice = await call('POST', 'purchase', { transactions: [txn({})] }, b.body.token);
  check('the same transaction is never credited twice', twice.status === 200 && twice.body.credited === 0 && twice.body.claimed[0] === '2000001' && twice.body.player.bux === buy.body.player.bux, JSON.stringify(twice.body));
  check('another account cannot claim it again', (await call('POST', 'purchase', { transactions: [txn({})] }, tokA)).body.credited === 0);
  const forgedTxn = txn({}).split('.'); forgedTxn[1] = Buffer.from(JSON.stringify({ bundleId: 'com.thrusterz.app', productId: 'com.thrusterz.app.starbux.tier4', transactionId: '9', signedDate: Date.now() })).toString('base64url');
  check('an edited transaction is refused', (await call('POST', 'purchase', { transactions: [forgedTxn.join('.')] }, b.body.token)).status === 422);
  check('a purchase for another app is refused', (await call('POST', 'purchase', { transactions: [txn({ bundleId: 'com.other.app', transactionId: '3' })] }, b.body.token)).status === 422);
  check('a refunded purchase is refused', (await call('POST', 'purchase', { transactions: [txn({ revocationDate: Date.now(), transactionId: '4' })] }, b.body.token)).status === 422);
  check('an unknown product is refused', (await call('POST', 'purchase', { transactions: [txn({ productId: 'com.thrusterz.app.free.money', transactionId: '5' })] }, b.body.token)).status === 422);
  const other = makeTestPki();
  check('a chain not ending at the pinned root is refused', (await call('POST', 'purchase', { transactions: [txn({ transactionId: '6' }, other)] }, b.body.token)).status === 422);
  check('certificates without the App Store OIDs are refused', (await call('POST', 'purchase', { transactions: [txn({ transactionId: '7' }, makeTestPki({ oids: false, root: pki }))] }, b.body.token)).status === 422);
  const big = await call('POST', 'purchase', { transactions: [txn({ productId: PACK2, transactionId: '2000002', originalTransactionId: '2000002' })] }, b.body.token);
  check('a second purchase of a pack is credited too', big.body.credited === Economy.PACK[PACK2].bux, JSON.stringify(big.body));

  // Spending STARBUX in the Shop.
  const before = big.body.player.bux;
  const tiger = await call('POST', 'purchase', { item: 'tiger' }, b.body.token);
  check('a skin bought with STARBUX is owned and paid for', tiger.status === 200 && tiger.body.player.skins.includes('tiger') && tiger.body.player.bux === before - Economy.priceOf('tiger'), JSON.stringify(tiger.body));
  check('a skin cannot be bought twice', (await call('POST', 'purchase', { item: 'tiger' }, b.body.token)).status === 409);
  check('earned skins are not for sale', (await call('POST', 'purchase', { item: 'checker' }, b.body.token)).status === 404 && (await call('POST', 'purchase', { item: '__proto__' }, b.body.token)).status === 404);
  const poor = await call('POST', 'purchase', { item: 'gold' }, tokA);
  check('a skin you cannot afford is refused, and costs nothing', poor.status === 402 && (await bal(tokA)) === balA, JSON.stringify(poor.body));
  await call('PATCH', 'player', { look: { hull: 'tiger' } }, b.body.token);
  lb = await call('GET', 'board', null, tokA, { level: 'deorbit', kind: 'score' });
  check('a bought skin shows on the leaderboard', look(lb.body, b.body.player.id).hull === 'tiger', JSON.stringify(look(lb.body, b.body.player.id)));
  const w2 = await call('POST', 'purchase', { item: 'world.2' }, b.body.token);
  check('a world can be opened early with STARBUX', w2.status === 200 && w2.body.player.owns.includes('world.2') && w2.body.player.bux === tiger.body.player.bux - Economy.WORLD_PRICE, JSON.stringify(w2.body));
  check('world 1 is not for sale', (await call('POST', 'purchase', { item: 'world.1' }, b.body.token)).status === 404);
  const dev = await call('POST', 'purchase', { dev: PACK1 }, b.body.token);
  check('test purchases work on a local server', dev.status === 200 && dev.body.credited === Economy.PACK[PACK1].bux);
  check('test purchases of unknown products are refused', (await call('POST', 'purchase', { dev: 'nope' }, b.body.token)).status === 404);

  // Reporting a pilot name: once per reporter; three different reporters
  // reset it to the neutral default.
  const rowB = (await call('GET', 'board', null, tokA, { level: 'deorbit', kind: 'score' })).body.top.find(e => e.name === 'Second');
  check('leaderboard rows carry the pilot id for reporting', !!(rowB && rowB.id), JSON.stringify(rowB));
  check('you cannot report yourself', (await call('POST', 'report', { player: a.body.player.id }, tokA)).status === 400);
  const r1 = await call('POST', 'report', { player: rowB.id }, tokA);
  await call('POST', 'report', { player: rowB.id }, tokA); // same reporter again: counted once
  const nameAfterOne = (await call('GET', 'player', null, b.body.token)).body.player.name;
  check('a report is taken, a repeat report is not counted twice', r1.status === 200 && nameAfterOne === 'Second', nameAfterOne);
  for (let k = 0; k < 2; k++) { const x = await call('POST', 'player'); await call('POST', 'report', { player: rowB.id }, x.body.token); }
  const reset = (await call('GET', 'player', null, b.body.token)).body.player.name;
  check('three reports reset a name to the default', /^Pilot-/.test(reset), reset);
  check('reports need an account and a real pilot', (await call('POST', 'report', { player: rowB.id })).status === 401 && (await call('POST', 'report', { player: 'nobody' }, tokA)).status === 404);

  // Crash reports: anyone may send a short one; only the admin key reads them.
  check('a crash report is accepted', (await call('POST', 'crash', { msg: 'TypeError: x is undefined', stack: 'at frame (game.js:1:1)', level: 'deorbit', version: '1.0.0' })).status === 200);
  process.env.ADMIN_KEY = 'test-admin';
  const list = await realFetch(base + '/api/crash', { headers: { 'x-admin-key': 'test-admin' } }).then(r => r.json());
  check('crash reports are readable with the admin key only', list.crashes && list.crashes[0].msg.startsWith('TypeError') && (await call('GET', 'crash')).status === 403, JSON.stringify(list).slice(0, 120));

  // Account deletion (required by the App Store), including Apple revocation.
  const ec = crypto.generateKeyPairSync('ec', { namedCurve: 'P-256' });
  Object.assign(process.env, { APPLE_TEAM_ID: 'TEAM', APPLE_KEY_ID: 'KEY', APPLE_PRIVATE_KEY: ec.privateKey.export({ type: 'pkcs8', format: 'pem' }) });
  const appleCalls = [];
  const prevFetch = globalThis.fetch;
  globalThis.fetch = async (url, opts) => {
    if (/appleid\.apple\.com\/auth\/(token|revoke)/.test(url)) {
      const f = new URLSearchParams(opts.body), secret = f.get('client_secret').split('.');
      const okSig = crypto.verify('sha256', Buffer.from(secret[0] + '.' + secret[1]), { key: ec.publicKey, dsaEncoding: 'ieee-p1363' }, Buffer.from(secret[2], 'base64url'));
      appleCalls.push({ url: String(url), okSig, form: Object.fromEntries(f) });
      return { ok: true, json: async () => ({ refresh_token: 'rt-1' }) };
    }
    return prevFetch(url, opts);
  };
  const c = await call('POST', 'player');
  await call('POST', 'apple', { identityToken: appleToken('apple-user-del'), authorizationCode: 'code-1', link: true }, c.body.token);
  await call('POST', 'runs', { log: win.log }, c.body.token);
  const del = await call('DELETE', 'player', null, c.body.token);
  const after = await call('GET', 'board', null, null, { level: 'deorbit', kind: 'score' });
  check('delete account removes it everywhere', del.status === 200 && (await call('GET', 'player', null, c.body.token)).status === 401
    && !after.body.top.some(e => e.value === win.m.score() && e.name.startsWith('Pilot-')) && after.body.total === 2
    && (await call('POST', 'restore', { code: c.body.player.code })).status === 404
    && (await call('GET', 'board', null, null, { world: 1, kind: 'score' })).body.total === 2, JSON.stringify(after.body.top));
  check('deleting revokes the Sign in with Apple token', del.body.appleRevoked === true && appleCalls.length === 2 && appleCalls.every(x => x.okSig)
    && appleCalls[1].url.endsWith('/revoke') && appleCalls[1].form.token === 'rt-1', JSON.stringify(appleCalls.map(x => x.url)));

  server.close();
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
