// Difficulty score for every mission, averaged per chapter, so the curve
// across the whole game can be checked as worlds are built or reworked.
//   node tools/difficulty.js            table per chapter, writes docs/difficulty.html
//   node tools/difficulty.js missions   one row per mission
//
// The score (0 to 100) adds up six measures, each scaled 0..1:
//   fuel        25  how little spare fuel: tank ÷ par from 2.0 (0) down to 1.0 (1)
//   window      20  how tight the windows are: the winning plan flown 24 times
//                   the way an average player flies it (below), and the share
//                   of those flights that lose
//   steps       20  player actions in the winning plan (burns, drops, stages,
//                   closing in on a target), from 1 (0) to 8 or more (1)
//   goals       10  parts of the mission, from 1 (0) to 4 or more (1)
//   constraints 15  things that can end the mission besides fuel: keep-out
//                   zones, zones closed to everything, rocks, side-thruster
//                   budgets, radiation, strong gravity, protected bodies,
//                   cargo dose limits; 4 or more is 1
//   unstable    10  the start is already moving somewhere you don't want
// A mission with no proof to fly (Training, World 1) has no window measure;
// it is scored on the other measures, scaled back up to 100.
//
// The average player, for the window measure (the same human errors World 4
// uses for tol): every action they time or judge by eye is off by up to
//   wait or departure ±2 s · burn length ±4% · release or staging ±1.5 s ·
//   aim away from prograde/retrograde ±0.06 rad
// (uniformly, independently); a step that fires the engine ends ±4% off in
// the speed it gave. Plans are the scripted proofs (Worlds 2-4), each moved
// to the most forgiving version nearby before it is measured (see
// windowTightness). Training and World 1 have no proofs, so their windows
// aren't measured (WINDOW_W1).
'use strict';
const fs = require('fs');
const path = require('path');
globalThis.Phys = require('../js/physics.js');
const { Mission } = require('../js/flight.js');
const { LEVELS } = require('../js/levels.js');
const AP = require('./autopilot.js');
const PROOFS = require('./proofs.js');
const { CHECK } = require('./check-levels.js');

const WEIGHTS = { fuel: 25, window: 20, steps: 20, goals: 10, constraints: 15, unstable: 10 };
const RUNS = 24;
const ERR = { wait: 2, burn: 0.04, release: 1.5, aim: 0.06 };
const clamp01 = (x) => Math.max(0, Math.min(1, x));
const WORLD_NAMES = ['Training', 'Flight School', 'Payloads', 'No-Fly Zones', 'Pulsar'];

// Player actions in a proof: fly it and count the steps that fire the
// engine, drop cargo or stage (waits, coasts and turns alone are not
// actions, so a plan written as many small control steps isn't inflated).
const stepCache = new Map();
function proofSteps(level) {
  const pr = PROOFS[level.id];
  if (!pr) return null;
  if (stepCache.has(level.id)) return stepCache.get(level.id);
  const fired = new Set();
  const st = pr.script(pr.p, AP).map((s, i) => {
    if (s.control) return Object.assign({}, s, { control: (m, ctx) => { const c = s.control(m, ctx); if (c && c.thrust) fired.add(i); return c; } });
    if (s.burn != null) return Object.assign({}, s, { until: (m, ctx) => { const done = s.until ? s.until(m, ctx) : false; if (!done) fired.add(i); return done; } });
    return s;
  });
  AP.fly(level, st, pr.opts);
  let n = fired.size;
  st.forEach((s) => { if (s.launch) n += 2; else if (s.drop || s.deploy) n += 1; });
  stepCache.set(level.id, n);
  return n;
}

// ------------------------------------------------------------ windows
const rng = (seed) => () => (seed = (seed * 16807) % 2147483647) / 2147483647;
const jit = (r, e) => (r() * 2 - 1) * e;

// A proof flown by an average player: waits and releases are off in time,
// aims are off in angle, and every burn ends with a small error in the
// speed it gave (±4% of that step's Δv, along the thrust), which covers
// plain burns and hand-flown controllers alike. A launch (a whole ascent of
// many small decisions) is flown as written.
function humanProof(level, pr, r) {
  const out = [];
  for (const s0 of pr.script(pr.p, AP)) {
    let s = s0;
    if (s.wait != null) { out.push(Object.assign({}, s, { wait: Math.max(0, s.wait + jit(r, ERR.wait)) })); continue; }
    if (s.drop || s.deploy) { const d = jit(r, ERR.release); if (d > 0) out.push({ wait: d }); out.push(s); continue; }
    if (typeof s.burn === 'number') s = Object.assign({}, s, { burn: s.burn + jit(r, ERR.aim) });
    if (s.burn != null || s.control) {
      const e = jit(r, ERR.burn), rec = {};
      out.push({ fn: (m) => { rec.dv = m.dvUsed(); } }, s, { fn: (m) => {
        const dv = m.dvUsed() - rec.dv, sh = m.ship;
        if (dv > 0 && m.status === 'flying') { sh.vx += Math.cos(sh.angle) * dv * e; sh.vy += Math.sin(sh.angle) * dv * e; }
      } });
      continue;
    }
    out.push(s);
  }
  return out;
}

// Share of average-player flights that lose (null: no plan to fly).
// Proofs are often tuned to the cheapest win, at the very edge of their
// window, and a sensible player doesn't fly at the edge: so first look near
// the plan for the version an average player wins most often (a short hill
// climb, the same error draws for every candidate), then measure that one.
// Results are cached in tools/difficulty-cache.json per mission and plan.
//
// WINDOW_W1: World 1 has no scripted proofs, only the solver's timetables
// ("burn at 12 s for 3 s, then at 80 s"). A timetable can't react: once the
// first burn is a little off, the later ones fire at the wrong moment, where
// a player would wait for the low point and watch the path. Its windows
// read as far too tight, so World 1 isn't measured until it has proofs.
const Replay = require('../js/replay.js');
const CACHE = path.join(__dirname, 'difficulty-cache.json');
let cache = null;
const SEARCH = 14, PROBE = 12;

function windowTightness(level) {
  const pr = PROOFS[level.id];
  if (!pr) return null;  // see WINDOW_W1 below
  const key = Replay.levelHash(level) + ':' + JSON.stringify(pr.p) + ':' + RUNS + ':v2';
  if (!cache) cache = fs.existsSync(CACHE) ? JSON.parse(fs.readFileSync(CACHE, 'utf8')) : {};
  if (cache[level.id] && cache[level.id].key === key) return cache[level.id].loss;
  const seed0 = 1 + [...level.id].reduce((a, c) => (a * 31 + c.charCodeAt(0)) % 99991, 7);
  const flyOnce = (p, r) => AP.fly(level, humanProof(level, Object.assign({}, pr, { p }), r), pr.opts).won;
  const rate = (p, n, seed) => { const r = rng(seed); let w = 0; for (let k = 0; k < n; k++) if (flyOnce(p, r)) w++; return w / n; };
  const scale = pr.scale || [];
  let best = pr.p.slice(), bestRate = rate(best, PROBE, seed0);
  const pick = rng(seed0 + 17);
  for (let it = 0; it < SEARCH && bestRate < 1; it++) {
    const cand = best.map((v, i) => v + (pick() * 2 - 1) * 0.5 * (scale[i] || 0));
    const cr = rate(cand, PROBE, seed0);
    if (cr > bestRate) { best = cand; bestRate = cr; }
  }
  const loss = 1 - rate(best, RUNS, seed0 + 101);
  cache[level.id] = { key, loss, p: best.map(v => +v.toFixed(4)) };
  fs.writeFileSync(CACHE, JSON.stringify(cache, null, 1) + '\n');
  return loss;
}

function constraints(l) {
  const bs = l.bodies, sh = l.ship, list = [];
  if (bs.some(b => b.keepOut && b.zone !== 'all')) list.push('zones');
  if (bs.some(b => b.zone === 'all')) list.push('closed zones');
  if (bs.some(b => b.kind === 'rock')) list.push('rocks');
  if (sh.rcs && sh.rcs.fuel < 60) list.push('thruster budget');
  if (bs.some(b => b.radiation || b.belt)) list.push('radiation');
  if (bs.some(b => b.pw || b.horizon)) list.push('strong gravity');
  if (bs.some(b => b.protect)) list.push('protected');
  if ((sh.cargo || []).some(c => c.dose != null)) list.push('cargo dose');
  return list;
}

const unstable = (l) => { const s = l.ship.start || {}; return !!(s.conic || s.free || (s.orbit && s.orbit.speed && s.orbit.speed !== 1)); };

function score(l) {
  const slack = new Mission(l).dv0 / l.par;
  const steps = proofSteps(l) != null ? proofSteps(l) : CHECK[l.id] ? CHECK[l.id].burns : l.goals.length;
  const cons = constraints(l);
  const windowT = windowTightness(l);
  const parts = {
    fuel: clamp01((2 - slack) / 1),
    window: windowT,
    steps: clamp01((steps - 1) / 7),
    goals: clamp01((l.goals.length - 1) / 3),
    constraints: clamp01(cons.length / 4),
    unstable: unstable(l) ? 1 : 0,
  };
  const keys = Object.keys(WEIGHTS).filter(k => parts[k] != null);
  const total = keys.reduce((a, k) => a + WEIGHTS[k] * parts[k], 0) * 100 / keys.reduce((a, k) => a + WEIGHTS[k], 0);
  return { id: l.id, name: l.name, slack, steps, goals: l.goals.length, cons, unstable: parts.unstable, windowT, parts, score: total };
}

// Missions in game order, grouped into chapters of six within each world
// (World 1 has no chapters of its own, so it is grouped in sixes too).
function chapters() {
  const out = [];
  for (let w = 0; w < WORLD_NAMES.length; w++) {
    const ls = LEVELS.filter(l => (l.world != null ? l.world : /^test-/.test(l.id) ? -1 : 1) === w);
    const size = w === 0 ? ls.length : 6;
    for (let i = 0; i < ls.length; i += size) {
      const ms = ls.slice(i, i + size).map(score);
      const mean = (f) => ms.reduce((a, m) => a + f(m), 0) / ms.length;
      out.push({
        world: w, chapter: w === 0 ? 0 : i / 6 + 1, label: w === 0 ? 'T' : w + '·' + (i / 6 + 1), missions: ms,
        score: mean(m => m.score), slack: mean(m => m.slack), steps: mean(m => m.steps), goals: mean(m => m.goals),
        cons: mean(m => m.cons.length), unstable: mean(m => m.unstable),
        windowT: (() => { const w = ms.filter(m => m.windowT != null); return w.length ? w.reduce((a, m) => a + m.windowT, 0) / w.length : null; })(),
      });
    }
  }
  return out;
}

function html(chs) {
  const data = JSON.stringify(chs.map(c => ({
    w: c.world, label: c.label, score: +c.score.toFixed(1), slack: +c.slack.toFixed(2), steps: +c.steps.toFixed(2),
    goals: +c.goals.toFixed(2), cons: +c.cons.toFixed(2), unstable: +c.unstable.toFixed(2), win: c.windowT == null ? null : +c.windowT.toFixed(2),
    ms: c.missions.map(m => ({ n: m.name, s: +m.score.toFixed(1), slack: +m.slack.toFixed(2), steps: m.steps, goals: m.goals, cons: m.cons.join(', ') || 'none', u: m.unstable, win: m.windowT == null ? null : Math.round(m.windowT * 100) })),
  })));
  return `<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>Thrusterz difficulty by chapter</title>
<style>
.viz-root { color-scheme: light; --surface-1: #ffffff; --surface-2: #f4f4f2; --text-primary: #191919; --text-secondary: #666666; --grid: #e6e6e3; --series-1: #257de0; }
@media (prefers-color-scheme: dark) { :root:where(:not([data-theme="light"])) .viz-root { color-scheme: dark; --surface-1: #191919; --surface-2: #222220; --text-primary: #efefef; --text-secondary: #9c9c9c; --grid: #333331; --series-1: #338ced; } }
:root[data-theme="dark"] .viz-root { color-scheme: dark; --surface-1: #191919; --surface-2: #222220; --text-primary: #efefef; --text-secondary: #9c9c9c; --grid: #333331; --series-1: #338ced; }
body { margin: 0; }
.viz-root { background: var(--surface-1); color: var(--text-primary); font: 14px/1.4 system-ui, -apple-system, sans-serif; padding: 24px 28px 40px; min-height: 100vh; box-sizing: border-box; }
h1 { font-size: 20px; margin: 0 0 4px; } h2 { font-size: 15px; margin: 28px 0 2px; }
p.sub { color: var(--text-secondary); margin: 0 0 12px; max-width: 900px; }
svg text { fill: var(--text-secondary); font-size: 11px; }
svg .ink { fill: var(--text-primary); }
.grid line { stroke: var(--grid); }
.band { fill: var(--surface-2); }
.line { fill: none; stroke: var(--series-1); stroke-width: 2; }
.dot { fill: var(--series-1); opacity: 0.28; }
.marker { fill: var(--series-1); stroke: var(--surface-1); stroke-width: 2; }
.hit { fill: transparent; cursor: pointer; }
.small { display: grid; grid-template-columns: repeat(auto-fill, minmax(520px, 1fr)); gap: 8px 24px; }
#tip { position: fixed; pointer-events: none; background: var(--surface-1); color: var(--text-primary); border: 1px solid var(--grid); border-radius: 6px; padding: 8px 10px; font-size: 12px; box-shadow: 0 4px 14px rgba(0,0,0,.15); display: none; max-width: 280px; }
#tip b { display: block; margin-bottom: 2px; }
table { border-collapse: collapse; font-size: 12px; margin-top: 8px; }
td, th { padding: 3px 10px 3px 0; text-align: left; border-bottom: 1px solid var(--grid); }
td.n, th.n { text-align: right; }
details { margin-top: 24px; } summary { cursor: pointer; color: var(--text-secondary); }
</style></head>
<body><div class="viz-root">
<h1>Difficulty by chapter</h1>
<p class="sub">Score 0–100 per mission: fuel tightness ${WEIGHTS.fuel}, window tightness ${WEIGHTS.window} (the winning plan flown ${RUNS} times with an average player's timing and burn errors; the share that lose; not measured for World 1, whose plans are fixed timetables), steps in the winning plan ${WEIGHTS.steps}, goals ${WEIGHTS.goals}, constraints ${WEIGHTS.constraints}, unstable start ${WEIGHTS.unstable}. The line is each chapter's average; faint dots are its missions. Generated by <code>node tools/difficulty.js</code>.</p>
<div id="main"></div>
<h2>What the score is made of</h2>
<p class="sub">Chapter averages of each measure, in its own units.</p>
<div class="small" id="small"></div>
<details><summary>Table view</summary><div id="table"></div></details>
<div id="tip"></div>
</div>
<script>
const D = ${data};
const WN = ${JSON.stringify(WORLD_NAMES)};
const tip = document.getElementById('tip');
const show = (e, h) => { tip.innerHTML = h; tip.style.display = 'block'; const x = Math.min(e.clientX + 14, innerWidth - 300); tip.style.left = x + 'px'; tip.style.top = (e.clientY + 14) + 'px'; };
const hide = () => { tip.style.display = 'none'; };
const NS = 'http://www.w3.org/2000/svg';
const el = (t, a, p) => { const n = document.createElementNS(NS, t); for (const k in a) n.setAttribute(k, a[k]); if (p) p.appendChild(n); return n; };
function chart(host, { key, max, ticks, fmt, h, dots, title }) {
  const W = Math.max(300, host.clientWidth || 900), H = h, L = 40, R = 10, T = title ? 30 : 22, B = 26;
  const svg = el('svg', { width: W, height: H, viewBox: '0 0 ' + W + ' ' + H, role: 'img', 'aria-label': title || 'Difficulty score by chapter' }, host);
  const n = D.length, x = (i) => L + (i + 0.5) * (W - L - R) / n, y = (v) => T + (1 - v / max) * (H - T - B);
  // World bands, alternating.
  let start = 0;
  for (let i = 1; i <= n; i++) if (i === n || D[i].w !== D[start].w) {
    const x0 = L + start * (W - L - R) / n, x1 = L + i * (W - L - R) / n;
    if (D[start].w % 2) el('rect', { class: 'band', x: x0, y: T - (title ? 0 : 4), width: x1 - x0, height: H - T - B + (title ? 0 : 4) }, svg);
    if (!title) { const t = el('text', { x: (x0 + x1) / 2, y: 12, 'text-anchor': 'middle', class: 'ink' }, svg); t.textContent = D[start].w ? 'W' + D[start].w + ' ' + WN[D[start].w] : 'Training'; }
    start = i;
  }
  if (title) { const t = el('text', { x: L, y: 14, class: 'ink' }, svg); t.textContent = title; t.style.fontSize = '12px'; t.style.fontWeight = '600'; }
  const g = el('g', { class: 'grid' }, svg);
  for (const v of ticks) { el('line', { x1: L, x2: W - R, y1: y(v), y2: y(v) }, g); const t = el('text', { x: L - 6, y: y(v) + 4, 'text-anchor': 'end' }, svg); t.textContent = fmt(v); }
  D.forEach((c, i) => { const t = el('text', { x: x(i), y: H - 8, 'text-anchor': 'middle' }, svg); t.textContent = c.label; });
  if (dots) D.forEach((c, i) => c.ms.forEach((m, j) => {
    const d = el('circle', { class: 'dot', cx: x(i) + ((j % 3) - 1) * 5, cy: y(m.s), r: 3 }, svg);
    const hit = el('circle', { class: 'hit', cx: x(i) + ((j % 3) - 1) * 5, cy: y(m.s), r: 6 }, svg);
    hit.addEventListener('mousemove', (e) => show(e, '<b>' + m.n + '</b>Score ' + m.s + '<br>Tank ÷ par ' + m.slack + ' · steps ' + m.steps + ' · goals ' + m.goals + '<br>Average player loses ' + (m.win == null ? 'n/a' : m.win + '%') + '<br>Constraints: ' + m.cons + (m.u ? '<br>Unstable start' : '')));
    hit.addEventListener('mouseleave', hide);
  }));
  // One line per world: chapters connect within a world, not across worlds.
  let seg = [];
  const flush = () => { if (seg.length > 1) el('path', { class: 'line', d: seg.map((p, k) => (k ? 'L' : 'M') + p[0] + ',' + p[1]).join('') }, svg); seg = []; };
  D.forEach((c, i) => { if (i && c.w !== D[i - 1].w) flush(); if (c[key] == null) { flush(); return; } seg.push([x(i), y(c[key])]); });
  flush();
  D.forEach((c, i) => {
    if (c[key] == null) return;
    el('circle', { class: 'marker', cx: x(i), cy: y(c[key]), r: 4 }, svg);
    const hit = el('rect', { class: 'hit', x: x(i) - 9, y: y(c[key]) - 9, width: 18, height: 18 }, svg);
    hit.addEventListener('mousemove', (e) => show(e, '<b>' + (c.w ? 'World ' + c.w + ', chapter ' + c.label.split('·')[1] : 'Training') + '</b>' + (title ? title + ': ' + fmt(c[key]) : 'Average score ' + c.score) + '<br>Tank ÷ par ' + c.slack + ' · steps ' + c.steps + ' · goals ' + c.goals + '<br>Average player loses ' + (c.win == null ? 'n/a' : Math.round(c.win * 100) + '%') + '<br>Constraints ' + c.cons + ' · unstable ' + Math.round(c.unstable * 100) + '%'));
    hit.addEventListener('mouseleave', hide);
  });
}
chart(document.getElementById('main'), { key: 'score', max: 100, ticks: [0, 25, 50, 75, 100], fmt: (v) => String(Math.round(v)), h: 380, dots: true });
const small = document.getElementById('small');
for (const s of [
  { key: 'slack', title: 'Tank ÷ par (lower is tighter)', max: 2.5, ticks: [1, 1.5, 2, 2.5], fmt: (v) => v.toFixed(1) },
  { key: 'win', title: 'Window: share an average player loses', max: 1, ticks: [0, 0.5, 1], fmt: (v) => Math.round(v * 100) + '%' },
  { key: 'steps', title: 'Steps in the winning plan', max: 8, ticks: [0, 2, 4, 6, 8], fmt: (v) => v.toFixed(1) },
  { key: 'goals', title: 'Goals per mission', max: 4, ticks: [0, 1, 2, 3, 4], fmt: (v) => v.toFixed(1) },
  { key: 'cons', title: 'Constraints per mission', max: 4, ticks: [0, 1, 2, 3, 4], fmt: (v) => v.toFixed(1) },
  { key: 'unstable', title: 'Unstable starts (share)', max: 1, ticks: [0, 0.5, 1], fmt: (v) => Math.round(v * 100) + '%' },
]) { const d = document.createElement('div'); small.appendChild(d); chart(d, Object.assign(s, { h: 190 })); }
document.getElementById('table').innerHTML = '<table><tr><th>Chapter</th><th>Mission</th><th class="n">Score</th><th class="n">Tank ÷ par</th><th class="n">Avg player loses</th><th class="n">Steps</th><th class="n">Goals</th><th>Constraints</th><th>Unstable</th></tr>' +
  D.flatMap(c => c.ms.map(m => '<tr><td>' + c.label + '</td><td>' + m.n + '</td><td class="n">' + m.s + '</td><td class="n">' + m.slack + '</td><td class="n">' + (m.win == null ? '' : m.win + '%') + '</td><td class="n">' + m.steps + '</td><td class="n">' + m.goals + '</td><td>' + m.cons + '</td><td>' + (m.u ? 'yes' : '') + '</td></tr>')).join('') + '</table>';
</script></body></html>
`;
}

const chs = chapters();
if (process.argv[2] === 'missions') {
  for (const c of chs) for (const m of c.missions) {
    console.log(`${c.label.padEnd(4)} ${m.name.padEnd(24)} ${m.score.toFixed(0).padStart(3)}  tank/par ${m.slack.toFixed(2)}  loses ${m.windowT == null ? '-' : Math.round(m.windowT * 100) + '%'}  steps ${m.steps}  goals ${m.goals}  ${m.cons.join(', ') || '-'}${m.unstable ? '  unstable' : ''}`);
  }
} else {
  console.log('chap  score  tank/par  window  steps  goals  constraints  unstable');
  for (const c of chs) console.log(`${c.label.padEnd(5)} ${c.score.toFixed(1).padStart(5)}  ${c.slack.toFixed(2).padStart(8)}  ${c.windowT == null ? '     -' : ((c.windowT * 100).toFixed(0) + '%').padStart(6)}  ${c.steps.toFixed(1).padStart(5)}  ${c.goals.toFixed(1).padStart(5)}  ${c.cons.toFixed(1).padStart(11)}  ${(c.unstable * 100).toFixed(0).padStart(7)}%`);
  const out = path.join(__dirname, '..', 'docs', 'difficulty.html');
  fs.writeFileSync(out, html(chs));
  console.log('wrote ' + path.relative(process.cwd(), out));
}
