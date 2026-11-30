// SkillEcho server: zero dependencies, no API keys. Serves the app and stores guides in a JSON file.
const http = require('http');
const fs = require('fs');
const path = require('path');

const PORT = parseInt(process.env.PORT || '3000', 10);
const ROOT = path.join(__dirname, 'public');
const DATA_DIR = process.env.DATA_DIR || path.join(__dirname, 'data');
const DB_FILE = path.join(DATA_DIR, 'db.json');
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon', '.webmanifest': 'application/manifest+json' };

function save(db) {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  fs.writeFileSync(DB_FILE + '.tmp', JSON.stringify(db, null, 2));
  fs.renameSync(DB_FILE + '.tmp', DB_FILE);
}
function load() {
  try { return JSON.parse(fs.readFileSync(DB_FILE, 'utf8')); } catch (e) {
    const guides = JSON.parse(fs.readFileSync(path.join(__dirname, 'seed', 'guides.json'), 'utf8'));
    const db = { guides, wanted: [] };
    save(db);
    return db;
  }
}
let db = load();

const str = (v, max) => String(v == null ? '' : v).slice(0, max || 500);
function cleanGuide(g) {
  if (!g || typeof g !== 'object' || !Array.isArray(g.steps) || !g.steps.length) return null;
  const item = (x) => ({ text: str(x && x.text, 600), en: x && x.en ? str(x.en, 600) : undefined, risky: !!(x && x.risky) });
  return {
    id: 'g_' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6),
    title: str(g.title, 120) || 'Untitled skill',
    lang: str(g.lang, 10) || 'hi-IN',
    guru: { name: str(g.guru && g.guru.name, 60) || 'Guru', city: str(g.guru && g.guru.city, 60), trade: str(g.guru && g.guru.trade, 60) },
    signs: str(g.signs, 800), cause: str(g.cause, 800),
    tools: (Array.isArray(g.tools) ? g.tools : []).slice(0, 20).map((x) => str(x, 100)),
    steps: g.steps.slice(0, 30).map(item),
    warnings: (Array.isArray(g.warnings) ? g.warnings : []).slice(0, 20).map(item),
    tags: (Array.isArray(g.tags) ? g.tags : []).slice(0, 60).map((x) => str(x, 30)),
    createdAt: new Date().toISOString(),
    fixed: 0, notFixed: 0, thanks: 0, sample: false, needsReview: !!g.needsReview,
  };
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let size = 0; const chunks = [];
    req.on('data', (c) => { size += c.length; if (size > 1e6) { reject(new Error('too large')); req.destroy(); } else chunks.push(c); });
    req.on('end', () => { try { resolve(chunks.length ? JSON.parse(Buffer.concat(chunks).toString('utf8')) : {}); } catch (e) { reject(e); } });
    req.on('error', reject);
  });
}
const send = (res, code, obj) => { res.writeHead(code, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }); res.end(JSON.stringify(obj)); };

async function api(req, res, url) {
  const m = req.method, p = url.pathname;
  if (m === 'GET' && p === '/api/guides') return send(res, 200, db.guides);
  if (m === 'GET' && p === '/api/wanted') return send(res, 200, db.wanted);
  if (m === 'GET' && p === '/api/stats') {
    const fixed = db.guides.reduce((a, g) => a + (g.fixed || 0), 0);
    const notFixed = db.guides.reduce((a, g) => a + (g.notFixed || 0), 0);
    return send(res, 200, { guides: db.guides.length, fixed, notFixed, solvedRate: fixed + notFixed ? Math.round((100 * fixed) / (fixed + notFixed)) : null });
  }
  if (m === 'POST' && p === '/api/guides') {
    const g = cleanGuide(await readBody(req));
    if (!g) return send(res, 400, { error: 'guide needs a title and at least one step' });
    db.guides.push(g); save(db);
    return send(res, 201, g);
  }
  if (m === 'POST' && p === '/api/wanted') {
    const body = await readBody(req);
    const q = str(body.question, 300).trim();
    if (!q) return send(res, 400, { error: 'question required' });
    const existing = db.wanted.find((w) => w.question.toLowerCase() === q.toLowerCase());
    if (existing) existing.count++; else { db.wanted.push({ question: q, count: 1, at: new Date().toISOString() }); if (db.wanted.length > 200) db.wanted.shift(); }
    save(db);
    return send(res, 201, db.wanted);
  }
  const fb = p.match(/^\/api\/guides\/([\w-]+)\/(feedback|thanks)$/);
  if (m === 'POST' && fb) {
    const g = db.guides.find((x) => x.id === fb[1]);
    if (!g) return send(res, 404, { error: 'not found' });
    if (fb[2] === 'thanks') g.thanks = (g.thanks || 0) + 1;
    else { const body = await readBody(req); if (body.fixed) g.fixed = (g.fixed || 0) + 1; else g.notFixed = (g.notFixed || 0) + 1; }
    save(db);
    return send(res, 200, g);
  }
  return send(res, 404, { error: 'not found' });
}

http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://localhost');
  try {
    if (url.pathname === '/healthz') return send(res, 200, { ok: true });
    if (url.pathname.startsWith('/api/')) return await api(req, res, url);
    let rel = decodeURIComponent(url.pathname);
    if (rel === '/') rel = '/index.html';
    const file = path.normalize(path.join(ROOT, rel));
    if (!file.startsWith(ROOT + path.sep)) { res.writeHead(403); return res.end('Forbidden'); }
    fs.readFile(file, (err, data) => {
      if (err) { res.writeHead(404); return res.end('Not found'); }
      res.writeHead(200, { 'Content-Type': MIME[path.extname(file)] || 'application/octet-stream', 'Cache-Control': 'no-cache', 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer', 'Permissions-Policy': 'microphone=(self)' });
      res.end(data);
    });
  } catch (e) {
    send(res, 400, { error: 'bad request' });
  }
}).listen(PORT, () => console.log('SkillEcho running on http://localhost:' + PORT));
