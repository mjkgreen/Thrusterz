// Storage for the API: Upstash Redis over its REST API when configured
// (UPSTASH_REDIS_REST_URL / _TOKEN, or Vercel KV's KV_REST_API_URL / _TOKEN),
// otherwise an in-memory store for local development and tests.
'use strict';

// Changes to a pilot's wallet, all in one atomic step, so two requests at the
// same moment can't spend the same coins, pay a reward twice or lose a
// purchase. For each entry in turn: if its field is already in its `once` hash
// it has happened before ('dup'); if it would take the balance below zero it
// is refused ('poor'); otherwise the balance moves, the field is claimed and
// the row is added to the ledger ('ok').
//   KEYS: balance, ledger, then each entry's `once` hash
//   ARGV: for each entry: field, amount, ledger row
const POST_LUA = `
local bal = tonumber(redis.call('GET', KEYS[1]) or '0')
local out = {}
for i = 1, #KEYS - 2 do
  local field, amount, row = ARGV[i * 3 - 2], tonumber(ARGV[i * 3 - 1]), ARGV[i * 3]
  if redis.call('HEXISTS', KEYS[i + 2], field) == 1 then out[i] = 'dup'
  elseif amount < 0 and bal + amount < 0 then out[i] = 'poor'
  else
    bal = bal + amount
    redis.call('HSET', KEYS[i + 2], field, row)
    redis.call('RPUSH', KEYS[2], row)
    redis.call('SET', KEYS[1], string.format('%d', bal))
    out[i] = 'ok'
  end
end
out[#KEYS - 1] = string.format('%d', bal)
return out`;

function redisStore(url, token) {
  const cmd = async (...args) => {
    const r = await fetch(url, { method: 'POST', headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' }, body: JSON.stringify(args) });
    const j = await r.json();
    if (j.error) throw new Error('redis: ' + j.error);
    return j.result;
  };
  // Several commands in one round trip (Upstash's /pipeline endpoint).
  const pipeline = async (cmds) => {
    if (!cmds.length) return [];
    const r = await fetch(url.replace(/\/$/, '') + '/pipeline', { method: 'POST', headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' }, body: JSON.stringify(cmds) });
    const j = await r.json();
    if (!Array.isArray(j)) throw new Error('redis: ' + (j && j.error));
    return j.map((x) => { if (x.error) throw new Error('redis: ' + x.error); return x.result; });
  };
  return {
    kind: 'redis',
    get: async (k) => { const v = await cmd('GET', k); return v == null ? null : JSON.parse(v); },
    set: async (k, v) => { await cmd('SET', k, JSON.stringify(v)); },
    setnx: async (k, v) => (await cmd('SET', k, JSON.stringify(v), 'NX')) === 'OK',
    del: async (k) => { await cmd('DEL', k); },
    incr: async (k, ttl) => { const n = await cmd('INCR', k); if (n === 1 && ttl) await cmd('EXPIRE', k, ttl); return n; },
    // Sorted sets. better: 'GT' keeps the higher score, 'LT' the lower.
    zadd: async (k, member, score, better) => { await cmd('ZADD', k, better, score, member); },
    zscore: async (k, member) => { const v = await cmd('ZSCORE', k, member); return v == null ? null : +v; },
    zrank: async (k, member, desc) => cmd(desc ? 'ZREVRANK' : 'ZRANK', k, member),
    zrange: async (k, start, stop, desc) => {
      const flat = await cmd(desc ? 'ZREVRANGE' : 'ZRANGE', k, start, stop, 'WITHSCORES');
      const out = [];
      for (let i = 0; i < flat.length; i += 2) out.push([flat[i], +flat[i + 1]]);
      return out;
    },
    zcard: async (k) => cmd('ZCARD', k),
    zrem: async (k, member) => { await cmd('ZREM', k, member); },
    // One member's score in each of several sorted sets.
    zscores: async (keys, member) => (await pipeline(keys.map(k => ['ZSCORE', k, member]))).map(v => (v == null ? null : +v)),
    zremAll: async (keys, member) => { await pipeline(keys.map(k => ['ZREM', k, member])); },
    // Capped lists, newest first (crash reports).
    lpush: async (k, v, max) => { await pipeline([['LPUSH', k, JSON.stringify(v)], ['LTRIM', k, 0, max - 1]]); },
    lrange: async (k, start, stop) => (await cmd('LRANGE', k, start, stop)).map(v => JSON.parse(v)),
    // The fields of each of several hashes.
    hkeys: async (keys) => (keys.length ? pipeline(keys.map(k => ['HKEYS', k])) : []),
    // entries: [{ once, field, amount, row }]. See POST_LUA.
    post: async (balance, ledger, entries) => {
      if (!entries.length) return { balance: +(await cmd('GET', balance)) || 0, results: [] };
      const out = await cmd('EVAL', POST_LUA, entries.length + 2, balance, ledger, ...entries.map(e => e.once), ...entries.flatMap(e => [e.field, e.amount, JSON.stringify(e.row)]));
      return { balance: +out.pop(), results: out };
    },
    mget: async (keys) => (keys.length ? (await cmd('MGET', ...keys)).map(v => (v == null ? null : JSON.parse(v))) : []),
  };
}

function memoryStore() {
  const kv = new Map(), z = new Map(), lists = new Map(), hashes = new Map();
  const upTo = (list, start, stop) => list.slice(start, stop === -1 ? undefined : stop + 1); // stop is included; -1 is the end
  const zs = (k) => { if (!z.has(k)) z.set(k, new Map()); return z.get(k); };
  const sorted = (k, desc) => [...zs(k).entries()].sort((a, b) => (desc ? b[1] - a[1] : a[1] - b[1]) || (a[0] < b[0] ? -1 : 1));
  return {
    kind: 'memory',
    get: async (k) => (kv.has(k) ? JSON.parse(kv.get(k)) : null),
    set: async (k, v) => { kv.set(k, JSON.stringify(v)); },
    setnx: async (k, v) => { if (kv.has(k)) return false; kv.set(k, JSON.stringify(v)); return true; },
    del: async (k) => { kv.delete(k); z.delete(k); lists.delete(k); hashes.delete(k); },
    incr: async (k) => { const n = (kv.has(k) ? JSON.parse(kv.get(k)) : 0) + 1; kv.set(k, JSON.stringify(n)); return n; },
    zadd: async (k, member, score, better) => {
      const s = zs(k), old = s.get(member);
      if (old == null || (better === 'GT' ? score > old : score < old)) s.set(member, score);
    },
    zscore: async (k, member) => (zs(k).has(member) ? zs(k).get(member) : null),
    zrank: async (k, member, desc) => { const i = sorted(k, desc).findIndex(e => e[0] === member); return i < 0 ? null : i; },
    zrange: async (k, start, stop, desc) => upTo(sorted(k, desc), start, stop),
    zcard: async (k) => zs(k).size,
    zrem: async (k, member) => { zs(k).delete(member); },
    zscores: async (keys, member) => keys.map(k => (zs(k).has(member) ? zs(k).get(member) : null)),
    zremAll: async (keys, member) => { for (const k of keys) zs(k).delete(member); },
    lpush: async (k, v, max) => { const l = lists.get(k) || []; l.unshift(JSON.stringify(v)); lists.set(k, l.slice(0, max)); },
    lrange: async (k, start, stop) => upTo(lists.get(k) || [], start, stop).map(v => JSON.parse(v)),
    hkeys: async (keys) => keys.map(k => [...(hashes.get(k) || new Map()).keys()]),
    post: async (balance, ledger, entries) => {
      let bal = kv.has(balance) ? JSON.parse(kv.get(balance)) : 0;
      const results = entries.map((e) => {
        const h = hashes.get(e.once) || new Map();
        if (h.has(e.field)) return 'dup';
        if (e.amount < 0 && bal + e.amount < 0) return 'poor';
        bal += e.amount;
        const row = JSON.stringify(e.row);
        h.set(e.field, row); hashes.set(e.once, h);
        kv.set(balance, JSON.stringify(bal));
        lists.set(ledger, (lists.get(ledger) || []).concat(row));
        return 'ok';
      });
      return { balance: bal, results };
    },
    mget: async (keys) => keys.map(k => (kv.has(k) ? JSON.parse(kv.get(k)) : null)),
    _reset: () => { kv.clear(); z.clear(); lists.clear(); hashes.clear(); },
  };
}

let store = null;
function getStore() {
  if (store) return store;
  const url = process.env.UPSTASH_REDIS_REST_URL || process.env.KV_REST_API_URL;
  const token = process.env.UPSTASH_REDIS_REST_TOKEN || process.env.KV_REST_API_TOKEN;
  if (url && token) store = redisStore(url, token);
  // On Vercel, memory would be wiped between requests: refuse instead of
  // silently losing accounts. Locally and in tests, memory is fine.
  else if (process.env.VERCEL) return null;
  else store = memoryStore();
  return store;
}

module.exports = { getStore, memoryStore, redisStore };
