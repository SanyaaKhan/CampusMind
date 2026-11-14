'use strict';
// CampusMind local server. No dependencies: needs Node 18 or newer.
const http = require('http'), fs = require('fs'), path = require('path');
const { AGENTS, helpers } = require('./agents');
const sample = require('./sample');
const ROOT = __dirname, PUB = path.join(ROOT, 'public'), DATA = path.join(ROOT, 'data'), DBF = path.join(DATA, 'db.json');

// The key is read from .env on this computer and never sent to the browser.
try { for (const l of fs.readFileSync(path.join(ROOT, '.env'), 'utf8').split(/\r?\n/)) { const m = l.match(/^\s*([A-Z_]+)\s*=\s*(.*?)\s*$/); if (m && !process.env[m[1]]) process.env[m[1]] = m[2].replace(/^["']|["']$/g, ''); } } catch { }
const KEY = process.env.OPENAI_API_KEY || '', MODEL = process.env.OPENAI_MODEL || 'gpt-4o-mini', PORT = +process.env.PORT || 3000;
const BASE = (process.env.OPENAI_BASE_URL || 'https://api.openai.com/v1').replace(/\/$/, '');

const fresh = () => ({ files: [], chunks: [], sample: false, state: null, doubts: [] });
let db = fresh();
try { db = { ...fresh(), ...JSON.parse(fs.readFileSync(DBF, 'utf8')) }; } catch { }
const save = () => { try { fs.mkdirSync(DATA, { recursive: true }); fs.writeFileSync(DBF, JSON.stringify(db)); } catch (e) { console.error('Could not save:', e.message); } };

/* ---------- material ---------- */
function addFiles(files) {
  for (const f of files) {
    const name = String(f.name || 'file').slice(0, 120), kind = ['notes', 'pyq', 'syllabus', 'tips'].includes(f.kind) ? f.kind : 'notes'; let chars = 0, n = 0;
    for (const p of f.pages || []) {
      const text = String(p.text || '').replace(/\r/g, '').replace(/[ \t]+/g, ' ').trim(); if (!text) continue;
      const paras = text.split(/\n{2,}|\n(?=[A-Z0-9#])/); let buf = '';
      const push = () => { if (buf.trim()) { db.chunks.push({ id: 'S' + (db.chunks.length + 1), source: name, loc: String(p.loc || ''), kind, text: buf.trim() }); chars += buf.length; n++; } buf = ''; };
      for (let para of paras) { while (para.length > 1500) { if (buf) push(); buf = para.slice(0, 1500); para = para.slice(1500); push(); } if ((buf + '\n' + para).length > 1500) push(); buf += (buf ? '\n' : '') + para; }
      push();
    }
    if (n) db.files.push({ name, kind, chunks: n, chars });
  }
}
function retrieve(query, k, kinds) {
  const q = [...new Set(helpers.words(query))]; if (!q.length) return [];
  return db.chunks.filter(c => !kinds || kinds.includes(c.kind)).map(c => { const low = c.text.toLowerCase(); let s = 0; for (const w of q) { const m = low.split(w).length - 1; if (m) s += 1 + Math.min(3, m) * 0.5; } if (c.kind === 'notes') s *= 1.2; return [s, c]; })
    .filter(x => x[0] > 1.5).sort((a, b) => b[0] - a[0]).slice(0, k).map(x => x[1]);
}

/* ---------- AI ---------- */
async function openai(system, user) {
  const ctl = new AbortController(), timer = setTimeout(() => ctl.abort(), 90000);
  try {
    const r = await fetch(BASE + '/chat/completions', { method: 'POST', signal: ctl.signal, headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + KEY },
      body: JSON.stringify({ model: MODEL, response_format: { type: 'json_object' }, messages: [{ role: 'system', content: system }, { role: 'user', content: user }] }) });
    const j = await r.json(); if (!r.ok) throw new Error(j.error?.message || 'OpenAI error ' + r.status);
    return JSON.parse(j.choices[0].message.content);
  } finally { clearTimeout(timer); }
}
async function runTask(task, input) {
  const a = AGENTS[task]; if (!a) throw new Error('Unknown task ' + task);
  const graph = input.graph || { topics: [], requires: [], questions: [] };
  const ctx = { chunks: db.chunks, inventory: db.files, sample: db.sample, retrieve, graph, course: db.sample ? 'Databases (sample course)' : (input.course || 'Your course') };
  let out, mode, note;
  if (KEY) { try { out = await openai(a.system, a.user(input, ctx)); mode = 'live'; if (a.post) out = a.post(out, input, ctx); } catch (e) { note = e.message; out = null; console.error(`[${task}] live model failed, using offline backup:`, e.message); } }
  if (!out) { out = a.mock(input, ctx); if (a.post) out = a.post(out, input, ctx); mode = KEY ? 'backup' : 'offline'; }
  const cites = {}; for (const m of JSON.stringify(out).matchAll(/\[(S\d+)\]/g)) { const c = db.chunks.find(c => c.id === m[1]); if (c) cites[c.id] = { source: c.source, loc: c.loc }; }
  return { out, mode, note, cites };
}

/* ---------- http ---------- */
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.json': 'application/json' };
const send = (res, code, obj) => { res.writeHead(code, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }); res.end(JSON.stringify(obj)); };
const body = req => new Promise((ok, bad) => { let b = '', n = 0; req.on('data', d => { n += d.length; if (n > 40e6) { bad(new Error('Too large')); req.destroy(); } else b += d; }); req.on('end', () => { try { ok(b ? JSON.parse(b) : {}); } catch (e) { bad(e); } }); req.on('error', bad); });

http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://x'), p = url.pathname, M = req.method;
  try {
    if (p === '/api/status') return send(res, 200, { live: !!KEY, model: KEY ? MODEL : null, files: db.files, sample: db.sample });
    if (p === '/api/state' && M === 'GET') return send(res, 200, { state: db.state });
    if (p === '/api/state' && M === 'PUT') { db.state = (await body(req)).state; save(); return send(res, 200, { ok: true }); }
    if (p === '/api/material' && M === 'POST') { const b = await body(req); if (db.sample) { db.files = []; db.chunks = []; db.sample = false; } addFiles(b.files || []); save(); return send(res, 200, { files: db.files }); }
    if (p === '/api/material' && M === 'DELETE') { db.files = []; db.chunks = []; db.sample = false; save(); return send(res, 200, { files: [] }); }
    if (p === '/api/sample' && M === 'POST') { db.files = []; db.chunks = []; addFiles(sample.files); db.sample = true; save(); return send(res, 200, { files: db.files }); }
    if (p === '/api/ai' && M === 'POST') { const b = await body(req); try { return send(res, 200, await runTask(b.task, b.input || {})); } catch (e) { return send(res, 200, { error: e.message }); } }
    if (p === '/api/doubts' && M === 'GET') return send(res, 200, { doubts: db.doubts });
    if (p === '/api/doubts' && M === 'POST') { const b = await body(req); db.doubts.push({ id: Date.now() + '-' + db.doubts.length, text: String(b.text || '').slice(0, 500), topic_id: b.topic_id || null, attended: !!b.attended, at: new Date().toISOString(), resolved: false, demo: false }); save(); return send(res, 200, { doubts: db.doubts }); }
    if (p === '/api/doubts/resolve' && M === 'POST') { const b = await body(req); db.doubts.forEach(d => { if (d.topic_id === b.topic_id) d.resolved = true; }); save(); return send(res, 200, { doubts: db.doubts }); }
    if (p === '/api/doubts/demo' && M === 'POST') {
      const g = (await body(req)).graph, ts = [...g.topics].sort((a, b) => helpers.imp(g, b.id) - helpers.imp(g, a.id)); db.doubts = db.doubts.filter(d => !d.demo);
      const add = (t, attended, text) => db.doubts.push({ id: 'demo-' + db.doubts.length, text, topic_id: t.id, attended, at: new Date().toISOString(), resolved: false, demo: true });
      if (ts[0]) { ['I was in the lecture but I still do not see why we need {t}.', 'Can someone explain {t} with a real example? The slides lost me.', 'I understand the definition of {t} but not how to apply it in an exercise.', 'How do I recognise when to use {t} in the exam?', 'The lecture went too fast on {t}. What is the main idea?', 'I mix up the two cases in {t}. How do I tell them apart?'].forEach(x => add(ts[0], true, x.replace('{t}', ts[0].name))); add(ts[0], false, `I missed the lecture on ${ts[0].name}. What is it?`); add(ts[0], false, `What is ${ts[0].name} about?`); }
      if (ts[1]) ['I attended but the example for {t} confused me.', 'Why does {t} work this way?', 'Is {t} always asked in the exam?'].forEach(x => add(ts[1], true, x.replace('{t}', ts[1].name)));
      save(); return send(res, 200, { doubts: db.doubts });
    }
    if (p === '/api/reset' && M === 'POST') { db = fresh(); save(); return send(res, 200, { ok: true }); }
    if (p.startsWith('/api/')) return send(res, 404, { error: 'Not found' });
    const file = path.normalize(path.join(PUB, p === '/' ? 'index.html' : p));
    if (!file.startsWith(PUB) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) { res.writeHead(404); return res.end('Not found'); }
    res.writeHead(200, { 'Content-Type': TYPES[path.extname(file)] || 'application/octet-stream', 'Cache-Control': 'no-store' }); fs.createReadStream(file).pipe(res);
  } catch (e) { send(res, 500, { error: e.message }); }
}).listen(PORT, () => {
  console.log(`\n  CampusMind is running:  http://localhost:${PORT}\n  Mode: ${KEY ? 'live model (' + MODEL + '), offline backup ready' : 'offline (no OPENAI_API_KEY in .env)'}\n`);
});
