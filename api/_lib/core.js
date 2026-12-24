// Thrusterz API: player accounts, cloud saves and replay-verified leaderboards.
// Every route is a plain (req, res) handler so it runs on Vercel Functions and
// under tools/dev-server.js alike.
'use strict';
const crypto = require('crypto');
const { getStore } = require('./store');

// The game's own simulation, so the server can re-fly submitted runs.
// (Plain relative requires so Vercel's bundler includes these files.)
globalThis.Phys = globalThis.Phys || require('../../js/physics.js');
const { Mission } = require('../../js/flight.js');
const { LEVELS } = require('../../js/levels.js');
const Replay = require('../../js/replay.js');
const { mergeProgress } = require('../../js/sync.js');
const Skins = require('../../js/skins.js');
const Economy = require('../../js/economy.js');
const AppleIap = require('./apple-iap.js');

const LEVEL_BY_ID = Object.fromEntries(LEVELS.filter(l => !l.test).map(l => [l.id, l]));
const HASHES = Object.fromEntries(Object.values(LEVEL_BY_ID).map(l => [l.id, Replay.levelHash(l)]));
const boardKey = (L) => 'board:' + L.id + ':' + HASHES[L.id];

// World boards rank the sum of a pilot's best runs over a world's missions.
// The key carries a hash of every mission's hash, so changing any mission
// starts a fresh world board, as it does for the mission's own board.
const WORLD_LEVELS = {};
const worldOf = (L) => L.world != null ? L.world : 1; // world 0 is Training
for (const L of Object.values(LEVEL_BY_ID)) (WORLD_LEVELS[worldOf(L)] = WORLD_LEVELS[worldOf(L)] || []).push(L);
const fnv = (str) => { let h = 0x811c9dc5; for (let i = 0; i < str.length; i++) { h ^= str.charCodeAt(i); h = Math.imul(h, 0x01000193) >>> 0; } return h.toString(36); };
const WORLD_KEYS = Object.fromEntries(Object.entries(WORLD_LEVELS).map(([n, ls]) => [n, 'wboard:' + n + ':' + fnv(ls.map(boardKey).join('|'))]));

// Recompute one pilot's world totals from their mission bests. Score counts
// every mission flown; time only once every mission in the world is done.
async function updateWorld(store, n, playerId) {
  const ls = WORLD_LEVELS[n], key = WORLD_KEYS[n];
  const vals = await store.zscores(ls.flatMap(L => [boardKey(L) + ':score', boardKey(L) + ':time']), playerId);
  let score = 0, time = 0, flown = 0, done = 0;
  for (let i = 0; i < ls.length; i++) {
    if (vals[2 * i] != null) { score += vals[2 * i]; flown++; }
    if (vals[2 * i + 1] != null) { time += vals[2 * i + 1]; done++; }
  }
  if (flown) await store.zadd(key + ':score', playerId, score, 'GT');
  if (done === ls.length) await store.zadd(key + ':time', playerId, +time.toFixed(2), 'LT');
  return { score, time: done === ls.length ? +time.toFixed(2) : null, done, of: ls.length };
}

// ------------------------------------------------------------------ http
class HttpError extends Error { constructor(status, message) { super(message); this.status = status; } }

function cors(res) {
  // Auth is a bearer token, never a cookie, so any origin (the web build, the
  // iOS app's WebView) may call the API.
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, PATCH, DELETE, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');
  res.setHeader('Access-Control-Max-Age', '86400');
}

function send(res, status, body) {
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json');
  res.setHeader('Cache-Control', 'no-store');
  res.end(JSON.stringify(body));
}

async function readBody(req) {
  if (req.body !== undefined) return typeof req.body === 'string' ? JSON.parse(req.body || '{}') : req.body || {};
  let raw = '';
  for await (const chunk of req) { raw += chunk; if (raw.length > 2e6) throw new HttpError(413, 'Request too large'); }
  return raw ? JSON.parse(raw) : {};
}

// Wrap a route: CORS, JSON errors, method check.
function route(methods, fn) {
  return async (req, res) => {
    cors(res);
    if (req.method === 'OPTIONS') { res.statusCode = 204; return res.end(); }
    try {
      if (!methods.includes(req.method)) throw new HttpError(405, 'Method not allowed');
      const body = req.method === 'GET' ? {} : await readBody(req).catch(() => { throw new HttpError(400, 'Bad JSON'); });
      const url = new URL(req.url, 'http://x');
      const store = getStore();
      if (!store) throw new HttpError(503, 'Online features are not set up on this server yet');
      send(res, 200, await fn({ req, body, query: Object.fromEntries(url.searchParams), store }));
    } catch (e) {
      if (!(e instanceof HttpError)) console.error(e);
      send(res, e.status || 500, { error: e.status ? e.message : 'Server error' });
    }
  };
}

// --------------------------------------------------------------- players
const rand = (n) => crypto.randomBytes(n);
const sha = (s) => crypto.createHash('sha256').update(s).digest('hex');
const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; // no 0/O, 1/I
function restoreCode() {
  const b = rand(12);
  let s = '';
  for (let i = 0; i < 12; i++) s += CODE_ALPHABET[b[i] % CODE_ALPHABET.length];
  return s.slice(0, 4) + '-' + s.slice(4, 8) + '-' + s.slice(8);
}
const normCode = (c) => String(c || '').toUpperCase().replace(/[^A-Z0-9]/g, '').replace(/(.{4})(.{4})(.{4})/, '$1-$2-$3');

const BLOCKED = ['fuck', 'shit', 'cunt', 'nigg', 'fag', 'bitch', 'whore', 'slut', 'rape', 'nazi', 'hitler', 'penis', 'vagina', 'dick', 'cock', 'pussy', 'asshole'];
function cleanName(name) {
  const n = String(name || '').replace(/[^A-Za-z0-9 _.-]/g, '').replace(/\s+/g, ' ').trim().slice(0, 16);
  if (n.length < 3) throw new HttpError(400, 'Names need 3–16 letters, numbers, spaces, _ . or -');
  // Undo the usual l33t substitutions before checking.
  const flat = n.toLowerCase().replace(/[0134578]/g, (d) => ({ 0: 'o', 1: 'i', 3: 'e', 4: 'a', 5: 's', 7: 't', 8: 'b' })[d]).replace(/[^a-z]/g, '');
  if (BLOCKED.some(w => flat.includes(w))) throw new HttpError(400, 'Please pick a different name');
  return n;
}

function publicPlayer(p) { return { id: p.id, name: p.name, code: p.code, apple: !!p.appleSub, created: p.created, look: Skins.cleanLook(p.look) }; }

// A device session: "<playerId>.<secret>". Only the secret's hash is stored.
async function newSession(store, p) {
  const secret = rand(24).toString('base64url');
  p.tokens = (p.tokens || []).concat(sha(secret)).slice(-10); // up to 10 devices
  await store.set('player:' + p.id, p);
  return p.id + '.' + secret;
}

async function createPlayer(store) {
  let id;
  do { id = rand(9).toString('base64url'); } while (await store.get('player:' + id));
  let code;
  do { code = restoreCode(); } while (!(await store.setnx('code:' + code, id)));
  const p = { id, name: 'Pilot-' + id.slice(0, 4).toUpperCase(), code, created: Date.now(), tokens: [] };
  const token = await newSession(store, p);
  return { player: p, token };
}

async function authed(req, store, optional) {
  const h = req.headers.authorization || req.headers.Authorization || '';
  const m = /^Bearer ([A-Za-z0-9_-]+)\.([A-Za-z0-9_-]+)$/.exec(h);
  if (!m) { if (optional) return null; throw new HttpError(401, 'Sign in required'); }
  const p = await store.get('player:' + m[1]);
  if (!p || !(p.tokens || []).includes(sha(m[2]))) { if (optional) return null; throw new HttpError(401, 'Session expired'); }
  return p;
}

async function limit(store, key, max, seconds) {
  const n = await store.incr('rate:' + key + ':' + Math.floor(Date.now() / 1000 / seconds), seconds);
  if (n > max) throw new HttpError(429, 'Too many requests, slow down');
}

function clientIp(req) { return String(req.headers['x-forwarded-for'] || req.socket && req.socket.remoteAddress || 'local').split(',')[0].trim(); }

// ------------------------------------------------------- verified stars
// Each pilot's best verified stars per mission ("stars:<id>", a sorted set of
// mission id -> stars that only ever goes up), kept from the runs the server
// re-flies, so profiles and coins can't be faked. The first time a pilot is
// looked at, it is filled in from what was kept before it existed: the older
// "vstars:<id>" record and the replays stored for leaderboards.
const LEVEL_LIST = Object.values(LEVEL_BY_ID);
async function verifiedStars(store, p) {
  const key = 'stars:' + p.id, done = 'starsfilled:' + p.id;
  if (!(await store.get(done))) {
    const old = (await store.get('vstars:' + p.id)) || {};
    for (let i = 0; i < LEVEL_LIST.length; i += 25) {
      const part = LEVEL_LIST.slice(i, i + 25);
      const bests = await store.mget(part.map(L => 'best:' + boardKey(L) + ':' + p.id));
      for (let k = 0; k < part.length; k++) {
        const s = Math.max(old[part[k].id] || 0, (bests[k] && bests[k].run && bests[k].run.stars) || 0);
        if (s) await store.zadd(key, part[k].id, s, 'GT');
      }
    }
    await store.set(done, 1); // last, so a request cut short starts over (harmlessly)
  }
  return Object.fromEntries(await store.zrange(key, 0, -1));
}

// ------------------------------------------------------------- the wallet
// Per pilot: "coins:<id>" the balance, "ledger:<id>" every coin earned or
// spent and every skin gained, oldest first, "paid:<id>" the rewards already
// paid and "items:<id>" the skins they have. All of it changes only through
// store.post, which is atomic; none of it lives on the player record, which
// isn't.
const post = (store, p, entries) => store.post('coins:' + p.id, 'ledger:' + p.id, entries);
const ledgerRow = (amount, why, more) => Object.assign({ at: Date.now(), amount, why }, more);

// Pay a pilot whatever their verified stars have earned and hasn't been paid
// yet, coins and skins alike. Safe to call any time: it's how new stars pay,
// and how pilots with stars from before the economy get theirs.
async function settle(store, p) {
  const stars = await verifiedStars(store, p);
  const [paid, items] = await store.hkeys(['paid:' + p.id, 'items:' + p.id]);
  const isPaid = new Set(paid), has = new Set(items);
  const due = Economy.rewards(stars, LEVEL_LIST).filter(r => !isPaid.has(r.id));
  const won = Skins.earned(stars, LEVEL_LIST).filter(id => !Skins.standard(Skins.byId(id)) && !has.has(id));
  const r = await post(store, p, [
    ...due.map(d => ({ once: 'paid:' + p.id, field: d.id, amount: d.amount, row: ledgerRow(d.amount, 'reward', { ref: d.id }) })),
    ...won.map(id => ({ once: 'items:' + p.id, field: id, amount: 0, row: ledgerRow(0, 'earned', { ref: id }) })),
  ]);
  const earned = due.reduce((a, d, i) => a + (r.results[i] === 'ok' ? d.amount : 0), 0);
  const skins = won.filter((id, i) => r.results[due.length + i] === 'ok');
  return { stars, balance: r.balance, earned, skins, items: items.concat(won) };
}

// The signed-in pilot's own view of their account, wallet included.
const WORLDS = Object.keys(WORLD_LEVELS).map(Number);
async function account(store, p, settled) {
  const s = settled || await settle(store, p);
  return Object.assign(publicPlayer(p), { coins: s.balance, skins: s.items, mastered: WORLDS.filter(w => Economy.mastered(w, s.stars, LEVEL_LIST)) });
}

// --------------------------------------------------------- Sign in with Apple
let appleKeys = null, appleKeysAt = 0;
async function verifyAppleToken(idToken) {
  const aud = (process.env.APPLE_CLIENT_IDS || process.env.APPLE_CLIENT_ID || '').split(',').map(s => s.trim()).filter(Boolean);
  if (!aud.length) throw new HttpError(501, 'Sign in with Apple is not configured on the server');
  const parts = String(idToken || '').split('.');
  if (parts.length !== 3) throw new HttpError(400, 'Bad Apple token');
  const header = JSON.parse(Buffer.from(parts[0], 'base64url').toString());
  const claims = JSON.parse(Buffer.from(parts[1], 'base64url').toString());
  if (!appleKeys || Date.now() - appleKeysAt > 3600e3) {
    appleKeys = (await (await fetch('https://appleid.apple.com/auth/keys')).json()).keys;
    appleKeysAt = Date.now();
  }
  const jwk = appleKeys.find(k => k.kid === header.kid);
  if (!jwk || header.alg !== 'RS256') throw new HttpError(401, 'Unknown Apple key');
  const ok = crypto.verify('RSA-SHA256', Buffer.from(parts[0] + '.' + parts[1]), crypto.createPublicKey({ key: jwk, format: 'jwk' }), Buffer.from(parts[2], 'base64url'));
  if (!ok) throw new HttpError(401, 'Apple token signature is invalid');
  if (claims.iss !== 'https://appleid.apple.com' || !aud.includes(claims.aud) || claims.exp * 1000 < Date.now()) throw new HttpError(401, 'Apple token is expired or not for this app');
  return claims;
}

// Apple requires that deleting an account also revokes its Sign in with Apple
// tokens. With APPLE_TEAM_ID, APPLE_KEY_ID and APPLE_PRIVATE_KEY (a .p8 key
// with Sign in with Apple enabled) set, the server trades the one-time
// authorization code for a refresh token at sign-in and revokes it on delete.
function appleClientSecret(clientId) {
  const { APPLE_TEAM_ID: team, APPLE_KEY_ID: kid } = process.env;
  const pem = (process.env.APPLE_PRIVATE_KEY || '').replace(/\\n/g, '\n');
  if (!team || !kid || !pem) return null;
  const enc = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');
  const now = Math.floor(Date.now() / 1000);
  const data = enc({ alg: 'ES256', kid }) + '.' + enc({ iss: team, iat: now, exp: now + 300, aud: 'https://appleid.apple.com', sub: clientId });
  const sig = crypto.sign('sha256', Buffer.from(data), { key: pem, dsaEncoding: 'ieee-p1363' });
  return data + '.' + sig.toString('base64url');
}
async function appleForm(endpoint, fields) {
  const r = await fetch('https://appleid.apple.com/auth/' + endpoint, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams(fields).toString() });
  return endpoint === 'token' ? r.json() : r.ok;
}
async function appleRefreshToken(code, clientId) {
  const secret = code && appleClientSecret(clientId);
  if (!secret) return null;
  try {
    const j = await appleForm('token', { client_id: clientId, client_secret: secret, code, grant_type: 'authorization_code' });
    return j.refresh_token || null;
  } catch (e) { return null; }
}
async function appleRevoke(p) {
  const secret = p.appleRefresh && appleClientSecret(p.appleAud);
  if (!secret) return false;
  try { return await appleForm('revoke', { client_id: p.appleAud, client_secret: secret, token: p.appleRefresh, token_type_hint: 'refresh_token' }); } catch (e) { return false; }
}

// ---------------------------------------------------------------- routes
const routes = {
  // POST: create an account (first launch). GET: who am I. PATCH: rename.
  player: route(['GET', 'POST', 'PATCH', 'DELETE'], async ({ req, body, store }) => {
    if (req.method === 'POST') {
      await limit(store, 'new:' + clientIp(req), 20, 3600);
      const { player, token } = await createPlayer(store);
      return { player: await account(store, player), token };
    }
    const p = await authed(req, store);
    if (req.method === 'DELETE') {
      // Delete everything the server holds about this pilot.
      const revoked = await appleRevoke(p);
      const boards = Object.values(LEVEL_BY_ID).map(boardKey).concat(Object.values(WORLD_KEYS));
      await store.zremAll(boards.flatMap(k => [k + ':score', k + ':time']), p.id);
      for (const L of Object.values(LEVEL_BY_ID)) await store.del('best:' + boardKey(L) + ':' + p.id);
      await store.del('progress:' + p.id);
      for (const k of ['vstars:', 'stars:', 'starsfilled:', 'coins:', 'ledger:', 'paid:', 'items:']) await store.del(k + p.id);
      await store.del('code:' + p.code);
      if (p.appleSub) await store.del('apple:' + p.appleSub);
      await store.del('player:' + p.id);
      return { deleted: true, appleRevoked: revoked };
    }
    if (req.method === 'PATCH') {
      if (body.name !== undefined) {
        await limit(store, 'name:' + p.id, 10, 3600);
        p.name = cleanName(body.name);
      }
      // The look a pilot wants on the leaderboards. Parts not earned yet (say,
      // the runs that earn them are still queued offline) are kept but shown
      // as the defaults until the server has verified them.
      if (body.look !== undefined) {
        await limit(store, 'look:' + p.id, 60, 3600);
        p.look = Skins.cleanLook(body.look);
      }
      await store.set('player:' + p.id, p);
    }
    return { player: await account(store, p) };
  }),

  // Restore an account on a new device with its code.
  restore: route(['POST'], async ({ req, body, store }) => {
    await limit(store, 'restore:' + clientIp(req), 10, 600);
    const id = await store.get('code:' + normCode(body.code));
    const p = id && await store.get('player:' + id);
    if (!p) throw new HttpError(404, 'No account with that code');
    const token = await newSession(store, p);
    return { player: await account(store, p), token, progress: (await store.get('progress:' + p.id)) || {} };
  }),

  // Sign in with Apple. Signed in already: link Apple to this account.
  // Not signed in: return the linked account, or make a new one.
  apple: route(['POST'], async ({ req, body, store }) => {
    await limit(store, 'apple:' + clientIp(req), 20, 600);
    const claims = await verifyAppleToken(body.identityToken), sub = claims.sub;
    const linked = await store.get('apple:' + sub);
    const me = await authed(req, store, true);
    const attach = async (p) => {
      p.appleSub = sub; p.appleAud = claims.aud;
      const refresh = await appleRefreshToken(body.authorizationCode, claims.aud);
      if (refresh) p.appleRefresh = refresh;
      await store.set('player:' + p.id, p); await store.set('apple:' + sub, p.id);
    };
    if (me && body.link) {
      if (linked && linked !== me.id) throw new HttpError(409, 'That Apple ID is already linked to another pilot');
      await attach(me);
      return { player: await account(store, me) };
    }
    let p = linked && await store.get('player:' + linked);
    if (!p) { p = (await createPlayer(store)).player; await attach(p); }
    else if (!p.appleRefresh && body.authorizationCode) await attach(p);
    const token = await newSession(store, p);
    return { player: await account(store, p), token, progress: (await store.get('progress:' + p.id)) || {} };
  }),

  // Cloud save. PUT merges the device's progress in and returns the result.
  progress: route(['GET', 'PUT'], async ({ req, body, store }) => {
    const p = await authed(req, store);
    let saved = (await store.get('progress:' + p.id)) || {};
    if (req.method === 'PUT') {
      await limit(store, 'save:' + p.id, 60, 60);
      saved = mergeProgress(saved, body.progress);
      await store.set('progress:' + p.id, saved);
    }
    return { progress: saved };
  }),

  // Submit a finished run: the server re-flies the recorded inputs and ranks
  // the result it computes itself.
  runs: route(['POST'], async ({ req, body, store }) => {
    const p = await authed(req, store);
    await limit(store, 'run:' + p.id, 30, 60);
    const log = body.log, L = log && Object.hasOwn(LEVEL_BY_ID, log.level) && LEVEL_BY_ID[log.level];
    if (!L || !Replay.validLog(log)) throw new HttpError(400, 'Not a valid run');
    if (log.hash !== HASHES[L.id]) throw new HttpError(409, 'This mission has changed; update the game to submit runs');
    const m = Replay.replay(L, log, Mission);
    if (m.status !== 'won') throw new HttpError(422, 'The run could not be verified');
    const run = { score: m.score(), time: +m.t.toFixed(2), dv: +m.dvUsed().toFixed(3), stars: m.stars(), at: Date.now() };
    const key = boardKey(L);
    const prevScore = await store.zscore(key + ':score', p.id), prevTime = await store.zscore(key + ':time', p.id);
    await store.zadd(key + ':score', p.id, run.score, 'GT');
    await store.zadd(key + ':time', p.id, run.time, 'LT');
    if (prevScore == null || run.score > prevScore) await store.set('best:' + key + ':' + p.id, { run, log }); // replay kept for ghosts / audits
    const world = await updateWorld(store, worldOf(L), p.id);
    await store.zadd('stars:' + p.id, L.id, run.stars, 'GT');
    const paid = await settle(store, p);
    const rank = async (kind) => { const r = await store.zrank(key + ':' + kind, p.id, kind === 'score'); return r == null ? null : r + 1; };
    return { world, run, skins: paid.skins, coins: { earned: paid.earned, balance: paid.balance }, best: { score: Math.max(run.score, prevScore || 0), time: prevTime == null ? run.time : Math.min(prevTime, run.time) }, rank: { score: await rank('score'), time: await rank('time') }, total: await store.zcard(key + ':score') };
  }),

  // Leaderboard for one mission (?level=id) or a whole world (?world=n),
  // with &kind=score|time.
  board: route(['GET'], async ({ req, query, store }) => {
    const L = Object.hasOwn(LEVEL_BY_ID, query.level) && LEVEL_BY_ID[query.level];
    const W = Object.hasOwn(WORLD_KEYS, query.world) && WORLD_KEYS[query.world];
    if (!L && !W) throw new HttpError(404, query.world != null ? 'Unknown world' : 'Unknown mission');
    const kind = query.kind === 'time' ? 'time' : 'score', desc = kind === 'score';
    const key = (L ? boardKey(L) : W) + ':' + kind;
    const me = await authed(req, store, true);
    // Looking at a world board also brings your own total up to date (it
    // covers runs flown before world boards existed).
    const progress = W && me ? await updateWorld(store, query.world, me.id) : undefined;
    const top = await store.zrange(key, 0, 19, desc);
    const players = await store.mget(top.map(([id]) => 'player:' + id));
    const items = await store.hkeys(top.map(([id]) => 'items:' + id).concat(me ? 'items:' + me.id : []));
    let mine = null;
    if (me) {
      const r = await store.zrank(key, me.id, desc);
      if (r != null) mine = { rank: r + 1, value: await store.zscore(key, me.id), name: me.name, look: Skins.shownLook(me.look, items[top.length]) };
    }
    return {
      level: L ? L.id : undefined, world: L ? undefined : +query.world, missions: L ? undefined : WORLD_LEVELS[query.world].length, kind, total: await store.zcard(key),
      top: top.map(([id, value], i) => ({ rank: i + 1, id, name: players[i] ? players[i].name : 'Pilot', value, me: !!me && me.id === id, look: players[i] ? Skins.shownLook(players[i].look, items[i]) : Skins.DEFAULT })),
      me: mine, progress,
    };
  }),
};

// A pilot's public profile, opened from the leaderboards (?id=<player id>):
// name, when they started, verified stars and missions cleared, and for each
// world its stars, total score and place on the world board.
routes.pilot = route(['GET'], async ({ req, query, store }) => {
  await limit(store, 'pilot:' + clientIp(req), 120, 60);
  const id = typeof query.id === 'string' && query.id.length < 40 ? query.id : '';
  const p = id && await store.get('player:' + id);
  if (!p) throw new HttpError(404, 'No such pilot');
  const me = await authed(req, store, true);
  const vstars = await verifiedStars(store, p);
  const worlds = [];
  for (const [n, ls] of Object.entries(WORLD_LEVELS)) {
    const key = WORLD_KEYS[n] + ':score';
    const score = await store.zscore(key, p.id), r = score == null ? null : await store.zrank(key, p.id, true);
    worlds.push({
      world: +n, missions: ls.length,
      cleared: ls.filter(L => vstars[L.id]).length,
      stars: ls.reduce((a, L) => a + (vstars[L.id] || 0), 0),
      score, rank: r == null ? null : r + 1, pilots: score == null ? null : await store.zcard(key),
    });
  }
  return {
    pilot: { id: p.id, name: p.name, created: p.created },
    me: !!me && me.id === p.id,
    stars: worlds.reduce((a, w) => a + w.stars, 0), maxStars: LEVEL_LIST.length * 3,
    cleared: worlds.reduce((a, w) => a + w.cleared, 0), missions: LEVEL_LIST.length,
    worlds,
  };
});

// The economy as it stands (js/economy-config.js), so the game always shows the
// names and prices this server will charge.
routes.shop = route(['GET'], async () => ({ config: Economy.config }));

// Buying things. One route, three requests:
//   { item, price }: spend coins on a ship. `price` is what the pilot was
//     shown: if it has changed since, nothing is charged.
//   { transactions: [jws] }: coin packs bought from the App Store. The app
//     sends the signed transactions it holds (after a purchase, and at launch
//     for unfinished ones). Each is verified (api/_lib/apple-iap.js) and
//     credited once, ever, to the first account that sends it. `claimed` lists
//     the ones the server has, so the app can finish them with the store;
//     `rejected` the ones it won't take, by their place in the list.
//   { dev: packId }: a pack without paying, only on the in-memory store.
const packEntry = (once, field, pack, more) => ({ once, field, amount: pack.coins, row: ledgerRow(pack.coins, 'pack', Object.assign({ ref: pack.id }, more)) });
routes.purchase = route(['POST'], async ({ req, body, store }) => {
  const p = await authed(req, store);
  await limit(store, 'purchase:' + p.id, 60, 600);
  const s = await settle(store, p);

  if (body.item !== undefined) {
    const it = Economy.item(body.item);
    if (!it || !Skins.byId(it.id)) throw new HttpError(404, 'That isn\'t in the Shop');
    if (s.items.includes(it.id)) throw new HttpError(409, 'You already have that');
    if (it.masterWorld != null && !Economy.mastered(it.masterWorld, s.stars, LEVEL_LIST)) throw new HttpError(403, `Earn three stars on every mission in World ${it.masterWorld} first`);
    if (body.price !== it.price) throw new HttpError(412, 'The price has changed. Take another look before you buy.');
    const r = await post(store, p, [{ once: 'items:' + p.id, field: it.id, amount: -it.price, row: ledgerRow(-it.price, 'bought', { ref: it.id }) }]);
    if (r.results[0] === 'dup') throw new HttpError(409, 'You already have that');
    if (r.results[0] === 'poor') throw new HttpError(402, `That costs ${it.price} ${Economy.name}; you have ${r.balance}`);
    return { player: await account(store, p, Object.assign({}, s, { balance: r.balance, items: s.items.concat(it.id) })) };
  }

  const entries = [], txns = [], rejected = [];
  if (body.dev !== undefined) {
    if (store.kind !== 'memory') throw new HttpError(403, 'Test purchases only work on a local server');
    const pack = Economy.pack(body.dev);
    if (!pack) throw new HttpError(404, 'Unknown product');
    entries.push(packEntry('devtx', rand(9).toString('hex'), pack, { env: 'dev' }));
  }
  const bundleId = process.env.APPLE_BUNDLE_ID || 'com.thrusterz.app';
  (Array.isArray(body.transactions) ? body.transactions.slice(0, 50) : []).forEach((jws, index) => {
    try {
      const t = AppleIap.verifyTransaction(jws, { bundleId, sells: (id) => !!Economy.pack(id) });
      const txn = String(t.transactionId);
      txns.push(txn);
      entries.push(packEntry('iaptx:' + txn, 'claimed', Economy.pack(t.productId), { txn, player: p.id, env: t.environment }));
    } catch (e) {
      if (!(e instanceof AppleIap.IapError)) throw e;
      rejected.push({ index, error: e.message });
    }
  });
  const r = await post(store, p, entries);
  const credited = entries.reduce((a, e, i) => a + (r.results[i] === 'ok' ? e.amount : 0), 0);
  return { player: await account(store, p, Object.assign({}, s, { balance: r.balance })), credited, claimed: txns, rejected };
});

// Pilot names other players find offensive: each account may report a name
// once; after REPORTS_TO_RESET different reporters the name goes back to the
// neutral default (the player can pick a new one, which starts clean).
const REPORTS_TO_RESET = 3;
routes.report = route(['POST'], async ({ req, body, store }) => {
  const me = await authed(req, store);
  await limit(store, 'report:' + me.id, 20, 3600);
  const target = typeof body.player === 'string' && body.player.length < 40 ? body.player : '';
  const p = target && await store.get('player:' + target);
  if (!p) throw new HttpError(404, 'No such pilot');
  if (p.id === me.id) throw new HttpError(400, 'That\'s you');
  const nameKey = p.id + ':' + p.name;
  if (!(await store.setnx('reported:' + nameKey + ':' + me.id, 1))) return { reported: true, reset: false };
  const n = await store.incr('reports:' + nameKey);
  let reset = false;
  if (n >= REPORTS_TO_RESET && !/^Pilot-/.test(p.name)) {
    p.name = 'Pilot-' + p.id.slice(0, 4).toUpperCase();
    p.nameReset = Date.now();
    await store.set('player:' + p.id, p);
    reset = true;
  }
  return { reported: true, reset };
});

// Crash reports from the game: short, anonymous, newest kept. Reading them
// needs the ADMIN_KEY environment variable (GET /api/crash with header
// x-admin-key).
const clip = (v, n) => String(v == null ? '' : v).slice(0, n);
routes.crash = route(['GET', 'POST'], async ({ req, body, store }) => {
  if (req.method === 'GET') {
    const key = process.env.ADMIN_KEY;
    if (!key || req.headers['x-admin-key'] !== key) throw new HttpError(403, 'Not allowed');
    return { crashes: await store.lrange('crashes', 0, 199) };
  }
  await limit(store, 'crash:' + clientIp(req), 30, 3600);
  const c = { at: Date.now(), msg: clip(body.msg, 300), stack: clip(body.stack, 1500), level: clip(body.level, 40), version: clip(body.version, 20), where: clip(body.where, 20), ua: clip(req.headers['user-agent'], 200) };
  if (!c.msg) throw new HttpError(400, 'Empty report');
  await store.lpush('crashes', c, 500);
  return { ok: true };
});

module.exports = { routes, HttpError, mergeProgress, cleanName, normCode, HASHES, WORLD_LEVELS, boardKey };
