// Upstash's REST API in front of a throwaway local redis-server, just enough of
// it for tools/test-api.js --redis: POST / with one command, POST /pipeline
// with several.
'use strict';
const http = require('http'), net = require('net'), os = require('os'), path = require('path'), fs = require('fs');
const { spawn } = require('child_process');

// One reply of the Redis protocol from buf at i: [value, next], or null if it isn't all here.
function parse(buf, i) {
  const e = buf.indexOf('\r\n', i);
  if (e < 0) return null;
  const type = buf[i], line = buf.toString('utf8', i + 1, e), n = +line;
  if (type === 43) return [line, e + 2];
  if (type === 45) return [new Error(line), e + 2];
  if (type === 58) return [n, e + 2];
  if (n < 0) return [null, e + 2];
  if (type === 36) return buf.length < e + 4 + n ? null : [buf.toString('utf8', e + 2, e + 2 + n), e + 4 + n];
  const out = [];
  let at = e + 2;
  for (let k = 0; k < n; k++) { const r = parse(buf, at); if (!r) return null; out.push(r[0]); at = r[1]; }
  return [out, at];
}

async function start() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'redis-')), sock = path.join(dir, 's');
  const proc = spawn('redis-server', ['--port', '0', '--unixsocket', sock, '--save', '', '--appendonly', 'no', '--dir', dir], { stdio: 'ignore' });
  for (let k = 0; k < 100 && !fs.existsSync(sock); k++) await new Promise(r => setTimeout(r, 50));
  const conn = net.connect(sock), waiting = [];
  let buf = Buffer.alloc(0);
  conn.on('data', (d) => {
    buf = Buffer.concat([buf, d]);
    for (let r; buf.length && (r = parse(buf, 0));) { buf = buf.subarray(r[1]); waiting.shift()(r[0]); }
  });
  const run = (args) => new Promise((ok) => {
    waiting.push(v => ok(v instanceof Error ? { error: v.message } : { result: v }));
    conn.write('*' + args.length + '\r\n' + args.map(a => { const s = String(a); return '$' + Buffer.byteLength(s) + '\r\n' + s + '\r\n'; }).join(''));
  });
  const server = http.createServer(async (req, res) => {
    let body = '';
    for await (const c of req) body += c;
    const q = JSON.parse(body);
    const out = req.url === '/pipeline' ? await Promise.all(q.map(run)) : await run(q);
    res.writeHead(out.error ? 400 : 200, { 'Content-Type': 'application/json' }).end(JSON.stringify(out));
  });
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  return { url: 'http://127.0.0.1:' + server.address().port, stop: () => { server.close(); conn.destroy(); proc.kill(); fs.rmSync(dir, { recursive: true, force: true }); } };
}
module.exports = { start };
