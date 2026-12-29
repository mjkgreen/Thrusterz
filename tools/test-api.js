// API tests against the local server with the in-memory store: accounts,
// restore codes, Sign in with Apple, cloud saves and replay-checked runs.
//   node tools/test-api.js   (part of npm test)
'use strict';
// With --redis the same tests run on a real Redis (a throwaway one, needs
// redis-server) behind a stand-in for Upstash's REST API, to exercise the
// atomic wallet script the live game uses.
const REDIS = process.argv.includes('--redis');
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
  const redis = REDIS && await require('./fake-upstash.js').start();
  if (redis) Object.assign(process.env, { UPSTASH_REDIS_REST_URL: redis.url, UPSTASH_REDIS_REST_TOKEN: 'test' });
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
  // Runs flown before stars had their own store are filled in from what was
  // kept then (the vstars record and the stored replays), and pay coins once.
  const idA = a.body.player.id, idB = b.body.player.id;
  const forget = async (id) => { for (const k of ['stars:', 'starsfilled:', 'coins:', 'ledger:', 'paid:', 'items:']) await store.del(k + id); };
  await forget(idB);
  pf = await call('GET', 'pilot', null, null, { id: idB });
  check('older runs are counted from their stored replays', pf.body.cleared === 1 && pf.body.stars >= 1, JSON.stringify({ stars: pf.body.stars, cleared: pf.body.cleared }));
  await forget(idB); await store.set('vstars:' + idB, { liftoff: 3 });
  pf = await call('GET', 'pilot', null, null, { id: idB });
  check('and from the older record of verified stars', pf.body.cleared === 2 && pf.body.stars >= 4, JSON.stringify({ stars: pf.body.stars }));
  // Skins: granted from verified stars only, shown on the boards once earned.
  const look = (body, id) => (body.top.find(e => e.id === id) || {}).look;
  const lookA = await call('PATCH', 'player', { look: { hull: 'checker', flame: 'crimson' } }, tokA);
  check('a pilot can pick a look', lookA.status === 200 && lookA.body.player.look.hull === 'checker' && lookA.body.player.name === 'Ace Pilot', JSON.stringify(lookA.body));
  let lb = await call('GET', 'board', null, tokA, { level: 'deorbit', kind: 'score' });
  const Skins = require('../js/skins.js');
  check('unearned skins show as the defaults', JSON.stringify(look(lb.body, a.body.player.id)) === JSON.stringify(Skins.DEFAULT), JSON.stringify(lb.body.top));
  // Pretend A has three-starred every other world-1 mission (verified), then fly Deorbit again.
  for (const L of w1) if (L.id !== 'deorbit') await store.zadd('stars:' + idA, L.id, 3, 'GT');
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

  // The economy: coins for verified stars, paid once each.
  const Economy = require('../js/economy.js');
  const Config = Economy.config;
  const wallet = async (tok) => (await call('GET', 'player', null, tok)).body.player;
  const bal = async (tok) => (await wallet(tok)).coins;
  const starsOf = async (id) => Object.fromEntries(await store.zrange('stars:' + id, 0, -1));
  const due = async (id) => Economy.rewards(await starsOf(id), LEVELS.filter(l => !l.test)).reduce((s, r) => s + r.amount, 0);
  const ledger = async (id) => (await store.lrange('ledger:' + id, 0, -1));
  const adds = async (id) => (await ledger(id)).reduce((s, r) => s + r.amount, 0);
  const shop = await call('GET', 'shop');
  check('the game can fetch the prices and rewards', shop.status === 200 && JSON.stringify(shop.body.config) === JSON.stringify(Config));
  const nearly = await bal(tokA);
  for (const L of w1) await store.zadd('stars:' + idA, L.id, 3, 'GT');
  const startB = await bal(tokB()), balA = await bal(tokA);
  check('verified stars pay the configured rewards', startB === (await due(idB)) && startB > 0, String(startB));
  check('mastering a world pays its bonus', balA - nearly === (3 - win.m.stars()) * Config.rewards[1].each + (three ? 0 : Config.rewards[1].mastery) && balA === (await due(idA)), nearly + ' -> ' + balA);
  const flyAgain = await call('POST', 'runs', { log: win.log }, tokA);
  check('flying the same mission again pays nothing more', flyAgain.status === 200 && flyAgain.body.coins.earned === 0 && flyAgain.body.coins.balance === balA, JSON.stringify(flyAgain.body.coins));
  const f = await call('POST', 'player');
  const burst = await Promise.all([1, 2, 3, 4].map(() => call('POST', 'runs', { log: win.log }, f.body.token)));
  check('the same win sent four times at once pays once', burst.reduce((s, r) => s + r.body.coins.earned, 0) === Config.rewards[1].each * (1 + win.m.stars()) && (await bal(f.body.token)) === Config.rewards[1].each * (1 + win.m.stars()), JSON.stringify(burst.map(r => r.body.coins)));
  check('claimed stars that were never flown pay nothing', await (async () => {
    const before = await bal(f.body.token);
    await call('PUT', 'progress', { progress: { stars: Object.fromEntries(LEVELS.filter(l => !l.test).map(l => [l.id, 3])) } }, f.body.token);
    return (await bal(f.body.token)) === before;
  })());

  // Buying packs: signed App Store transactions, checked against a pinned
  // root. The test makes its own root, intermediate and leaf (with Apple's OIDs).
  const pki = makeTestPki();
  process.env.APPLE_ROOT_SHA256 = pki.rootSha;
  const [P1, P2] = Config.packs, TOP = Config.packs[Config.packs.length - 1];
  const txn = (fields, chain = pki) => signedTxn(Object.assign({ bundleId: 'com.thrusterz.app', productId: P1.id, transactionId: '2000001', originalTransactionId: '2000001', type: 'Consumable', environment: 'Sandbox', signedDate: Date.now() }, fields), chain);
  const send = (list, tok = tokB()) => call('POST', 'purchase', { transactions: list }, tok);
  const refused = (r) => r.status === 200 && r.body.credited === 0 && r.body.claimed.length === 0 && r.body.rejected.length === 1;
  check('purchases need an account', (await call('POST', 'purchase', { transactions: [txn({})] })).status === 401);
  const buys = await Promise.all([send([txn({})]), send([txn({}), txn({})]), send([txn({})], tokA)]);
  check('one transaction sent four times at once, by two accounts, is credited once', buys.reduce((s, r) => s + r.body.credited, 0) === P1.coins && buys.every(r => r.body.claimed.every(t => t === '2000001'))
    && (await bal(tokB())) + (await bal(tokA)) === startB + balA + P1.coins, JSON.stringify(buys.map(r => r.body.credited)));
  const forgedTxn = txn({}).split('.'); forgedTxn[1] = Buffer.from(JSON.stringify({ bundleId: 'com.thrusterz.app', productId: TOP.id, transactionId: '9', signedDate: Date.now() })).toString('base64url');
  check('an edited transaction is refused', refused(await send([forgedTxn.join('.')])));
  check('a purchase for another app is refused', refused(await send([txn({ bundleId: 'com.other.app', transactionId: '3' })])));
  check('a refunded purchase is refused', refused(await send([txn({ revocationDate: Date.now(), transactionId: '4' })])));
  check('an unknown product is refused', refused(await send([txn({ productId: 'com.thrusterz.app.free.money', transactionId: '5' })])));
  check('a chain not ending at the pinned root is refused', refused(await send([txn({ transactionId: '6' }, makeTestPki())])));
  check('certificates without the App Store OIDs are refused', refused(await send([txn({ transactionId: '7' }, makeTestPki({ oids: false, root: pki }))])));
  const mixed = await send(['junk', txn({ productId: P2.id, transactionId: '2000002' })]);
  check('one bad transaction does not hold up a good one', mixed.body.credited === P2.coins && mixed.body.rejected[0].index === 0 && mixed.body.claimed[0] === '2000002', JSON.stringify(mixed.body.rejected));

  // Spending.
  const ofRarity = (r) => Economy.items().filter(x => x.rarity === r);
  const [c1, c2] = ofRarity('common'), rare = ofRarity('rare')[0], great = ofRarity('greatest')[0];
  const buy = (it, tok = tokB(), price = it.price) => call('POST', 'purchase', { item: it.id, price }, tok);
  const before = await bal(tokB());
  const got = await buy(c1);
  check('a skin bought with coins is owned and paid for', got.status === 200 && got.body.player.skins.includes(c1.id) && got.body.player.coins === before - c1.price, JSON.stringify(got.body.player));
  check('a skin cannot be bought twice', (await buy(c1)).status === 409);
  check('a stale price is refused, and costs nothing', (await buy(c2, tokB(), 1)).status === 412 && (await call('POST', 'purchase', { item: c2.id }, tokB())).status === 412 && (await bal(tokB())) === before - c1.price);
  check('earned skins and made-up ones are not for sale', (await call('POST', 'purchase', { item: 'checker' }, tokB())).status === 404 && (await call('POST', 'purchase', { item: '__proto__' }, tokB())).status === 404);
  const g = await call('POST', 'player');
  check('a skin you cannot afford is refused', (await buy(rare, g.body.token)).status === 402 && (await bal(g.body.token)) === 0);
  await store.post('coins:' + g.body.player.id, 'ledger:' + g.body.player.id, [{ once: 'test', field: 'g', amount: c1.price, row: { amount: c1.price } }]);
  const race = await Promise.all(ofRarity('common').slice(0, 5).map(it => buy(it, g.body.token)));
  check('five purchases at once cannot spend the same coins', race.filter(r => r.status === 200).length === 1 && race.filter(r => r.status === 402).length === 4 && (await bal(g.body.token)) === 0, JSON.stringify(race.map(r => r.status)));
  await send([txn({ productId: TOP.id, transactionId: '2000003' })]);
  check('a Greatest Ship needs its world mastered, coins or not', (await buy(great)).status === 403);
  for (const L of LEVELS) if (!L.test && L.world === great.masterWorld) await store.zadd('stars:' + idB, L.id, 3, 'GT');
  check('and can be bought once it is', (await buy(great)).status === 200);
  check('the ledger adds up to the balance', (await adds(idB)) === (await bal(tokB())) && (await adds(idA)) === (await bal(tokA)));
  await call('PATCH', 'player', { look: { hull: c1.id } }, tokB());
  lb = await call('GET', 'board', null, tokA, { level: 'deorbit', kind: 'score' });
  check('a bought skin shows on the leaderboard', look(lb.body, idB).hull === c1.id, JSON.stringify(look(lb.body, idB)));
  if (store.kind === 'memory') {
    const dev = await call('POST', 'purchase', { dev: P1.id }, tokB());
    check('test purchases work on a local server', dev.status === 200 && dev.body.credited === P1.coins);
    check('test purchases of unknown products are refused', (await call('POST', 'purchase', { dev: 'nope' }, tokB())).status === 404);
  } else check('test purchases are refused with a real database', (await call('POST', 'purchase', { dev: P1.id }, tokB())).status === 403);
  await call('DELETE', 'player', null, f.body.token); await call('DELETE', 'player', null, g.body.token);
  check('deleting an account deletes its wallet', (await ledger(f.body.player.id)).length === 0 && !(await store.get('coins:' + f.body.player.id)) && Object.keys(await starsOf(f.body.player.id)).length === 0);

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
  if (redis) redis.stop();
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
