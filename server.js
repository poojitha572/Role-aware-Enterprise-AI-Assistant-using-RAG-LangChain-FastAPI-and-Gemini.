import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { createInterface } from 'node:readline';
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';

const __dir = path.dirname(fileURLToPath(import.meta.url));
// ---- tiny .env loader (no dependencies) ----
try { for (const l of fs.readFileSync(path.join(__dir, '.env'), 'utf8').split('\n')) { const m = l.match(/^\s*([A-Z_]+)\s*=\s*(.*)\s*$/); if (m && !(m[1] in process.env)) process.env[m[1]] = m[2]; } } catch {}
const PORT = +process.env.PORT || 3001;
const ENV_KEY = process.env.GEMINI_API_KEY || ''; // Optional environment-based Gemini key
const MODEL = process.env.GEMINI_MODEL || 'gemini-3.5-flash-lite';
const SECURE = process.env.SECURE_COOKIES === 'true';
const HOST = process.env.HOST || '127.0.0.1';
const DATA = path.resolve(process.env.DATA_DIR || path.join(__dir, 'data'));
fs.mkdirSync(DATA, { recursive: true });
const SETTINGS_FILE = path.join(DATA, 'settings.json');
function readLocalSettings() {
  try { const x = JSON.parse(fs.readFileSync(SETTINGS_FILE, 'utf8')); return { geminiApiKey: typeof x.geminiApiKey === 'string' ? x.geminiApiKey : '' }; }
  catch { return { geminiApiKey: '' }; }
}
function currentApiKey() { return readLocalSettings().geminiApiKey || ENV_KEY; }
function writeLocalSettings(key) {
  const tmp = SETTINGS_FILE + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify({ geminiApiKey: key }, null, 2), { mode: 0o600 });
  try { fs.chmodSync(tmp, 0o600); } catch {}
  fs.renameSync(tmp, SETTINGS_FILE);
  try { fs.chmodSync(SETTINGS_FILE, 0o600); } catch {}
}
function isLocalRequest(req) {
  const ip = req.socket.remoteAddress || '';
  let host = '';
  try { host = new URL('http://' + (req.headers.host || '')).hostname.toLowerCase(); } catch {}
  const loopbackIp = ip === '127.0.0.1' || ip === '::1' || ip === '::ffff:127.0.0.1';
  const loopbackHost = host === 'localhost' || host === '127.0.0.1' || host === '[::1]' || host === '::1';
  return loopbackIp && loopbackHost;
}

const db = new DatabaseSync(path.join(DATA, 'app.db'));
db.exec(`
PRAGMA journal_mode=WAL; PRAGMA foreign_keys=ON;
CREATE TABLE IF NOT EXISTS users(id TEXT PRIMARY KEY,email TEXT UNIQUE NOT NULL,name TEXT NOT NULL,pass TEXT NOT NULL,created INTEGER);
CREATE TABLE IF NOT EXISTS sessions(token TEXT PRIMARY KEY,user_id TEXT NOT NULL,expires INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS orgs(id TEXT PRIMARY KEY,name TEXT NOT NULL,industry TEXT,depts TEXT NOT NULL,demo_mode INTEGER DEFAULT 1,created INTEGER);
CREATE TABLE IF NOT EXISTS members(id TEXT PRIMARY KEY,org_id TEXT NOT NULL,user_id TEXT,name TEXT NOT NULL,email TEXT,role TEXT NOT NULL,dept TEXT NOT NULL,title TEXT,status TEXT DEFAULT 'invited',code TEXT UNIQUE);
CREATE TABLE IF NOT EXISTS docs(id TEXT PRIMARY KEY,org_id TEXT NOT NULL,title TEXT NOT NULL,dept TEXT NOT NULL,access TEXT NOT NULL,allowed TEXT DEFAULT '[]',content TEXT NOT NULL,version TEXT,date TEXT,by_member TEXT);
CREATE TABLE IF NOT EXISTS chats(id TEXT PRIMARY KEY,org_id TEXT NOT NULL,user_id TEXT NOT NULL,as_member TEXT,q TEXT NOT NULL,a TEXT NOT NULL,src TEXT,ts INTEGER);
CREATE TABLE IF NOT EXISTS audit(id TEXT PRIMARY KEY,org_id TEXT NOT NULL,name TEXT,role TEXT,preview INTEGER DEFAULT 0,action TEXT,detail TEXT,ts INTEGER);
CREATE INDEX IF NOT EXISTS i_mem ON members(org_id,user_id);CREATE INDEX IF NOT EXISTS i_doc ON docs(org_id);CREATE INDEX IF NOT EXISTS i_chat ON chats(org_id,user_id);CREATE INDEX IF NOT EXISTS i_aud ON audit(org_id,ts);
`);
const q = (sql, ...p) => db.prepare(sql);
const get = (sql, ...p) => db.prepare(sql).get(...p);
const all = (sql, ...p) => db.prepare(sql).all(...p);
const run = (sql, ...p) => db.prepare(sql).run(...p);
const id = () => crypto.randomUUID();
const now = () => Date.now();

const LV = { Employee: 1, Manager: 2, Executive: 3, Admin: 4 };
const ROLES = Object.keys(LV);
const ACCESS = ['COMPANY', 'DEPARTMENT', 'EXECUTIVE', 'CUSTOM'];
class HttpError extends Error { constructor(c, m) { super(m); this.code = c; } }
const fail = (c, m) => { throw new HttpError(c, m); };

// ---- auth ----
function hashPw(pw, salt = crypto.randomBytes(16).toString('hex')) { return salt + ':' + crypto.scryptSync(pw, salt, 64).toString('hex'); }
function checkPw(pw, stored) { const [s, h] = stored.split(':'); const x = Buffer.from(crypto.scryptSync(pw, s, 64).toString('hex')), y = Buffer.from(h); return x.length === y.length && crypto.timingSafeEqual(x, y); }
const sha = t => crypto.createHash('sha256').update(t).digest('hex');
function cookies(req) { const o = {}; for (const p of (req.headers.cookie || '').split(';')) { const i = p.indexOf('='); if (i > 0) o[p.slice(0, i).trim()] = decodeURIComponent(p.slice(i + 1).trim()); } return o; }
function startSession(res, userId) {
  const t = crypto.randomBytes(32).toString('hex'), exp = now() + 14 * 864e5;
  run('INSERT INTO sessions VALUES(?,?,?)', sha(t), userId, exp);
  res.setHeader('Set-Cookie', `sid=${t}; HttpOnly; SameSite=Lax; Path=/; Max-Age=${14 * 86400}${SECURE ? '; Secure' : ''}`);
}
function authUser(req) {
  const t = cookies(req).sid; if (!t) return null;
  const s = get('SELECT * FROM sessions WHERE token=?', sha(t));
  if (!s || s.expires < now()) return null;
  return get('SELECT id,email,name FROM users WHERE id=?', s.user_id);
}
const tries = new Map();
function limit(key) { const t = tries.get(key) || { n: 0, until: 0 }; if (t.until > now()) fail(429, 'Too many attempts. Try again in a few minutes.'); return t; }
function bad(key, t) { t.n++; if (t.n >= 8) { t.until = now() + 10 * 6e4; t.n = 0; } tries.set(key, t); }

// ---- domain helpers ----
const parseJ = (s, d) => { try { return JSON.parse(s); } catch { return d; } };
function canSee(m, d) {
  if (m.status === 'suspended') return false;
  if (LV[m.role] >= 3) return true;
  if (d.access === 'COMPANY') return true;
  if (d.access === 'DEPARTMENT') return d.dept === m.dept;
  if (d.access === 'CUSTOM') return parseJ(d.allowed, []).includes(m.id);
  return false;
}
const orgOf = oid => { const o = get('SELECT * FROM orgs WHERE id=?', oid); if (!o) fail(404, 'Workspace not found'); return o; };
function ctx(req, oid, write = false) {
  const u = authUser(req); if (!u) fail(401, 'Please sign in');
  const org = orgOf(oid);
  const real = get('SELECT * FROM members WHERE org_id=? AND user_id=?', oid, u.id);
  if (!real) fail(403, 'You are not a member of this workspace');
  if (real.status === 'suspended') fail(403, 'Your access has been suspended');
  let m = real, preview = false;
  const va = req.headers['x-view-as'];
  if (va && real.role === 'Admin' && org.demo_mode) { const t = get('SELECT * FROM members WHERE id=? AND org_id=?', va, oid); if (t && t.id !== real.id) { m = t; preview = true; } }
  if (preview && write) fail(403, 'Exit the test persona to make changes');
  return { u, org, real, m, preview };
}
const need = (c, lvl, msg) => { if (LV[c.m.role] < lvl) fail(403, msg || 'You do not have permission'); };
const audit = (c, action, detail = '') => run('INSERT INTO audit VALUES(?,?,?,?,?,?,?,?)', id(), c.org.id, c.m.name, c.m.role, c.preview ? 1 : 0, action, String(detail).slice(0, 200), now());
const clean = (s, n) => String(s ?? '').trim().slice(0, n);
const today = () => new Date().toISOString().slice(0, 10);
const code = () => Array.from(crypto.randomBytes(8), b => 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'[b % 32]).join('');
const admins = oid => all("SELECT id FROM members WHERE org_id=? AND role='Admin' AND status!='suspended'", oid).length;

// ---- retrieval + AI ----
// Only send the documents already authorized by the workspace route.
const token = crypto.randomBytes(32).toString('hex');
const localPython = path.join(__dir, '.venv', process.platform === 'win32' ? 'Scripts/python.exe' : 'bin/python');
const installed = process.platform === 'win32' && process.env.LOCALAPPDATA
  ? path.join(process.env.LOCALAPPDATA, 'CompanyAI/vector-env/Scripts/python.exe') : '';
const python = process.env.PYTHON_BIN || [localPython, installed].find(p => p && fs.existsSync(p)) || 'python';
const { GEMINI_API_KEY: _legacyKey, ...workerEnv } = process.env;
const worker = spawn(python, [path.join(__dir, 'assistant.py')], {
  stdio: ['pipe', 'pipe', 'inherit'],
  env: { ...workerEnv, DATA_DIR: DATA, ASSISTANT_TOKEN: token, GEMINI_MODEL: MODEL }
});
worker.on('error', err => { console.error('Cannot start Python:', err.message); process.exit(1); });
worker.on('exit', () => { console.error('Python assistant stopped'); process.exit(1); });
process.on('exit', () => worker.kill());
const [line] = await once(createInterface({ input: worker.stdout }), 'line');
const aiPort = Number(line);
if (!Number.isInteger(aiPort) || aiPort < 1 || aiPort > 65535) throw new Error('Invalid FastAPI port');

async function answer(org, docs, q) {
  try {
    const response = await fetch(`http://127.0.0.1:${aiPort}/answer`, {
      method: 'POST', signal: AbortSignal.timeout(75000),
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token, 'X-Gemini-Key': currentApiKey() },
      body: JSON.stringify({ organization: org.name, workspace: org.id, q,
        live_ids: docs.map(doc => doc.id),
        docs: docs.map(({ id, title, dept, version, date, content }) => ({ id, title, dept, version, date, content })) })
    });
    if (!response.ok) throw new Error('FastAPI status ' + response.status);
    return await response.json();
  } catch (err) {
    console.error(err.message);
    fail(502, 'The AI service is unavailable. Please try again.');
  }
}

// ---- samples ----
function seedSamples(oid, memberId) {
  const dir = path.join(__dir, 'sample-docs'); let man = {};
  try { man = JSON.parse(fs.readFileSync(path.join(dir, 'manifest.json'), 'utf8')); } catch {}
  for (const f of fs.readdirSync(dir).filter(f => f.endsWith('.md'))) {
    const t = f.replace(/\.md$/, ''), k = man[t] || ['HR', 'COMPANY'];
    run('INSERT INTO docs VALUES(?,?,?,?,?,?,?,?,?,?)', id(), oid, t, k[0], k[1] === 'CUSTOM' ? 'EXECUTIVE' : k[1], '[]', fs.readFileSync(path.join(dir, f), 'utf8'), '1', '2026-03-01', memberId);
  }
}

// ---- API ----
const routes = [];
const route = (method, re, fn) => routes.push([method, new RegExp('^' + re + '$'), fn]);
const pubMember = m => ({ id: m.id, name: m.name, email: m.email, role: m.role, dept: m.dept, title: m.title, status: m.status, joined: !!m.user_id, code: m.user_id ? null : m.code });
const emailOk = e => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e);

route('POST', '/api/auth/register', (req, res, b) => {
  const name = clean(b.name, 80), email = clean(b.email, 120).toLowerCase(), pw = String(b.password || '');
  if (!name || !emailOk(email)) fail(400, 'Enter your name and a valid email');
  if (pw.length < 8) fail(400, 'Password must be at least 8 characters');
  if (get('SELECT 1 FROM users WHERE email=?', email)) fail(409, 'An account with this email already exists');
  const uid = id(); run('INSERT INTO users VALUES(?,?,?,?,?)', uid, email, name, hashPw(pw), now()); startSession(res, uid);
  return { ok: true };
});
route('POST', '/api/auth/login', (req, res, b) => {
  const email = clean(b.email, 120).toLowerCase(), key = req.socket.remoteAddress + email, t = limit(key);
  const u = get('SELECT * FROM users WHERE email=?', email);
  if (!u || !checkPw(String(b.password || ''), u.pass)) { bad(key, t); fail(401, 'Incorrect email or password'); }
  tries.delete(key); startSession(res, u.id); return { ok: true };
});
route('POST', '/api/auth/logout', (req, res) => { const t = cookies(req).sid; if (t) run('DELETE FROM sessions WHERE token=?', sha(t)); res.setHeader('Set-Cookie', 'sid=; Max-Age=0; Path=/'); return { ok: true }; });
route('GET', '/api/me', req => {
  const u = authUser(req); if (!u) return { user: null };
  const ws = all('SELECT m.id memberId,m.role,m.status,o.id orgId,o.name,o.industry FROM members m JOIN orgs o ON o.id=m.org_id WHERE m.user_id=?', u.id);
  const pend = all("SELECT m.code,m.role,o.name orgName FROM members m JOIN orgs o ON o.id=m.org_id WHERE m.user_id IS NULL AND lower(m.email)=? AND m.status='invited'", u.email);
  return { user: u, workspaces: ws, pending: pend };
});
route('POST', '/api/orgs', (req, res, b) => {
  const u = authUser(req); if (!u) fail(401, 'Please sign in');
  const name = clean(b.name, 80); if (!name) fail(400, 'Organisation name is required');
  const depts = [...new Set(String(b.depts || 'Engineering, HR, Finance, Security').split(',').map(x => clean(x, 40)).filter(Boolean))].slice(0, 30);
  const oid = id(), mid = id();
  run('INSERT INTO orgs VALUES(?,?,?,?,?,?)', oid, name, clean(b.industry, 60), JSON.stringify(depts), 1, now());
  run('INSERT INTO members VALUES(?,?,?,?,?,?,?,?,?,?)', mid, oid, u.id, clean(b.userName, 80) || u.name, u.email, 'Admin', depts[0] || 'General', 'Organization Administrator', 'active', null);
  if (b.sample) seedSamples(oid, mid);
  return { orgId: oid };
});
route('POST', '/api/join', (req, res, b) => {
  const u = authUser(req); if (!u) fail(401, 'Please sign in');
  const key = 'join' + u.id, t = limit(key);
  const m = get('SELECT * FROM members WHERE code=?', clean(b.code, 20).toUpperCase());
  if (!m) { bad(key, t); fail(404, 'Invalid invite code'); }
  if (m.user_id) fail(409, 'This invite was already used');
  if (m.status === 'suspended') fail(403, 'This invite is suspended');
  if (m.email && m.email.toLowerCase() !== u.email) fail(403, 'This invite was issued to a different email address');
  if (get('SELECT 1 FROM members WHERE org_id=? AND user_id=?', m.org_id, u.id)) fail(409, 'You already belong to this workspace');
  run("UPDATE members SET user_id=?,status='active',code=NULL WHERE id=?", u.id, m.id);
  return { orgId: m.org_id };
});
route('GET', '/api/o/([\\w-]+)', (req, res, b, [oid]) => {
  const c = ctx(req, oid), org = c.org, m = c.m;
  const docs = all("SELECT * FROM docs WHERE org_id=? ORDER BY date DESC", oid).filter(d => canSee(m, d)).map(d => ({ id: d.id, title: d.title, dept: d.dept, access: d.access, version: d.version, date: d.date }));
  const members = LV[c.real.role] >= 4 ? all('SELECT * FROM members WHERE org_id=?', oid).map(pubMember) : [];
  const total = get('SELECT count(*) n FROM docs WHERE org_id=?', oid).n;
  return { org: { id: org.id, name: org.name, industry: org.industry, depts: parseJ(org.depts, []), demoMode: !!org.demo_mode }, me: { id: m.id, name: m.name, role: m.role, dept: m.dept, title: m.title }, real: { id: c.real.id, role: c.real.role, name: c.real.name }, preview: c.preview, docs, totalDocs: total, members, memberCount: get('SELECT count(*) n FROM members WHERE org_id=?', oid).n };
});
route('PATCH', '/api/o/([\\w-]+)', (req, res, b, [oid]) => {
  const c = ctx(req, oid, true); need(c, 4);
  if ('demoMode' in b) run('UPDATE orgs SET demo_mode=? WHERE id=?', b.demoMode ? 1 : 0, oid);
  audit(c, 'SETTINGS', 'demoMode=' + !!b.demoMode); return { ok: true };
});
route('POST', '/api/o/([\\w-]+)/docs', (req, res, b, [oid]) => {
  const c = ctx(req, oid, true); need(c, 2, 'Only Managers and above can upload documents');
  const title = clean(b.title, 200), content = clean(b.content, 50000), dept = clean(b.dept, 40), access = ACCESS.includes(b.access) ? b.access : 'COMPANY';
  if (!title || !content || !dept) fail(400, 'Title, department and content are required');
  const ids = new Set(all('SELECT id FROM members WHERE org_id=?', oid).map(x => x.id));
  const allowed = (Array.isArray(b.allowed) ? b.allowed : []).filter(x => ids.has(x));
  if (access === 'CUSTOM' && !allowed.length) fail(400, 'Choose at least one person for "Specific people"');
  if (get('SELECT 1 FROM docs WHERE org_id=? AND lower(title)=lower(?)', oid, title)) fail(409, 'A document with this title already exists');
  const did = id(); run('INSERT INTO docs VALUES(?,?,?,?,?,?,?,?,?,?)', did, oid, title, dept, access, JSON.stringify(allowed), content, '1', today(), c.m.id);
  const od = parseJ(get('SELECT depts FROM orgs WHERE id=?', oid).depts, []); if (!od.includes(dept) && LV[c.m.role] >= 4) run('UPDATE orgs SET depts=? WHERE id=?', JSON.stringify([...od, dept]), oid);
  audit(c, 'UPLOAD', title); return { id: did };
});
route('DELETE', '/api/o/([\\w-]+)/docs/([\\w-]+)', (req, res, b, [oid, did]) => {
  const c = ctx(req, oid, true); need(c, 4);
  const d = get('SELECT title FROM docs WHERE id=? AND org_id=?', did, oid); if (!d) fail(404, 'Not found');
  run('DELETE FROM docs WHERE id=?', did); audit(c, 'DELETE_DOC', d.title); return { ok: true };
});
function addMember(c, oid, r) {
  const name = clean(r.name, 80), email = clean(r.email, 120).toLowerCase(), role = ROLES.includes(r.role) ? r.role : 'Employee', dept = clean(r.dept, 40);
  if (!name || !emailOk(email)) fail(400, 'Name and a valid email are required');
  if (get('SELECT 1 FROM members WHERE org_id=? AND lower(email)=?', oid, email)) fail(409, 'Already invited: ' + email);
  const mid = id(), cd = code();
  run('INSERT INTO members VALUES(?,?,?,?,?,?,?,?,?,?)', mid, oid, null, name, email, role, dept || parseJ(c.org.depts, [])[0] || 'General', clean(r.title, 80), 'invited', cd);
  audit(c, 'INVITE', name + ' ' + role); return pubMember(get('SELECT * FROM members WHERE id=?', mid));
}
route('POST', '/api/o/([\\w-]+)/members', (req, res, b, [oid]) => { const c = ctx(req, oid, true); need(c, 4); return addMember(c, oid, b); });
route('POST', '/api/o/([\\w-]+)/members/bulk', (req, res, b, [oid]) => {
  const c = ctx(req, oid, true); need(c, 4); const ok = [], skipped = [];
  for (const r of (Array.isArray(b.rows) ? b.rows : []).slice(0, 500)) { try { ok.push(addMember(c, oid, r)); } catch (e) { skipped.push((r.email || r.name || '?') + ' (' + e.message + ')'); } }
  return { added: ok.length, skipped };
});
route('PATCH', '/api/o/([\\w-]+)/members/([\\w-]+)', (req, res, b, [oid, mid]) => {
  const c = ctx(req, oid, true); need(c, 4);
  const t = get('SELECT * FROM members WHERE id=? AND org_id=?', mid, oid); if (!t) fail(404, 'Not found');
  const role = b.role ?? t.role, dept = b.dept ?? t.dept, status = b.status ?? t.status;
  if (!ROLES.includes(role)) fail(400, 'Invalid role');
  if (t.role === 'Admin' && admins(oid) < 2 && (role !== 'Admin' || status === 'suspended')) fail(400, 'Keep at least one Admin');
  run('UPDATE members SET role=?,dept=?,status=?,title=? WHERE id=?', role, clean(dept, 40), status, b.title ?? t.title, mid);
  audit(c, 'ACCESS_CHANGE', `${t.name}: ${role}/${dept}/${status}`); return { ok: true };
});
route('DELETE', '/api/o/([\\w-]+)/members/([\\w-]+)', (req, res, b, [oid, mid]) => {
  const c = ctx(req, oid, true); need(c, 4);
  const t = get('SELECT * FROM members WHERE id=? AND org_id=?', mid, oid); if (!t) fail(404, 'Not found');
  if (t.id === c.real.id) fail(400, 'You cannot remove yourself');
  if (t.role === 'Admin' && admins(oid) < 2) fail(400, 'Keep at least one Admin');
  run('DELETE FROM members WHERE id=?', mid); audit(c, 'REMOVE_MEMBER', t.name); return { ok: true };
});
route('POST', '/api/o/([\\w-]+)/ask', async (req, res, b, [oid]) => {
  const c = ctx(req, oid); const qs = clean(b.q, 1000); if (!qs) fail(400, 'Ask a question');
  const docs = all('SELECT * FROM docs WHERE org_id=?', oid).filter(d => canSee(c.m, d));
  const a = await answer(c.org, docs, qs);
  run('INSERT INTO chats VALUES(?,?,?,?,?,?,?,?)', id(), oid, c.u.id, c.preview ? c.m.id : null, qs, a.text, JSON.stringify(a.src), now());
  audit(c, 'ASK'); return { answer: a.text, sources: a.src };
});
route('GET', '/api/o/([\\w-]+)/chats', (req, res, b, [oid]) => {
  const c = ctx(req, oid);
  const rows = c.preview ? all('SELECT * FROM chats WHERE org_id=? AND user_id=? AND as_member=? ORDER BY ts DESC LIMIT 200', oid, c.u.id, c.m.id) : all('SELECT * FROM chats WHERE org_id=? AND user_id=? AND as_member IS NULL ORDER BY ts DESC LIMIT 200', oid, c.u.id);
  return rows.map(r => ({ q: r.q, a: r.a, src: parseJ(r.src, []), ts: r.ts }));
});
route('GET', '/api/o/([\\w-]+)/audit', (req, res, b, [oid]) => {
  const c = ctx(req, oid); need(c, 3, 'Audit logs are visible to Executives and Admins only');
  return all('SELECT * FROM audit WHERE org_id=? ORDER BY ts DESC LIMIT 300', oid);
});
// AI key setup is restricted to an authenticated local user and loopback requests.
// The secret is never returned to the browser; only configured/status metadata is exposed.
route('GET', '/api/ai-settings', req => {
  if (!isLocalRequest(req)) fail(403, 'AI settings can only be managed from this computer');
  if (!authUser(req)) fail(401, 'Please sign in');
  return { configured: !!currentApiKey(), source: readLocalSettings().geminiApiKey ? 'local' : (ENV_KEY ? 'environment' : 'none'), model: MODEL };
});
route('POST', '/api/ai-settings', (req, res, b) => {
  if (!isLocalRequest(req)) fail(403, 'AI settings can only be managed from this computer');
  if (!authUser(req)) fail(401, 'Please sign in');
  const key = String(b.apiKey || '').trim();
  if (!key || key.length > 300 || !/^(?:AIza|AQ)\S{18,}$/.test(key)) fail(400, 'Enter a valid Google Gemini API key (Google may issue keys beginning with AIza or AQ).');
  writeLocalSettings(key);
  return { ok: true, configured: true };
});
route('DELETE', '/api/ai-settings', req => {
  if (!isLocalRequest(req)) fail(403, 'AI settings can only be managed from this computer');
  if (!authUser(req)) fail(401, 'Please sign in');
  try { fs.unlinkSync(SETTINGS_FILE); } catch {}
  return { ok: true, configured: !!ENV_KEY, source: ENV_KEY ? 'environment' : 'none' };
});
route('GET', '/healthz', () => ({ ok: true }));

// ---- server ----
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon' };
const SEC = { 'X-Content-Type-Options': 'nosniff', 'X-Frame-Options': 'DENY', 'Referrer-Policy': 'same-origin', 'Content-Security-Policy': "default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; frame-ancestors 'none'" };
function readBody(req) { return new Promise((ok, no) => { let n = 0; const ch = []; req.on('data', c => { n += c.length; if (n > 3e6) { no(new HttpError(413, 'Too large')); req.destroy(); } else ch.push(c); }); req.on('end', () => { try { ok(ch.length ? JSON.parse(Buffer.concat(ch).toString()) : {}); } catch { no(new HttpError(400, 'Bad JSON')); } }); }); }
const server = http.createServer(async (req, res) => {
  for (const [k, v] of Object.entries(SEC)) res.setHeader(k, v);
  const url = new URL(req.url, 'http://x'); const p = url.pathname;
  try {
    if (p.startsWith('/api/') || p === '/healthz') {
      if (req.method !== 'GET' && !(req.headers['content-type'] || '').includes('application/json')) fail(415, 'JSON required');
      const body = req.method === 'GET' ? {} : await readBody(req);
      for (const [m, re, fn] of routes) { if (m !== req.method) continue; const x = re.exec(p); if (x) { const out = await fn(req, res, body, x.slice(1)); res.setHeader('Content-Type', 'application/json'); res.setHeader('Cache-Control', 'no-store'); return res.end(JSON.stringify(out)); } }
      fail(404, 'Not found');
    }
    let f = path.normalize(path.join(__dir, 'public', p === '/' ? 'index.html' : p));
    if (!f.startsWith(path.join(__dir, 'public')) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) f = path.join(__dir, 'public', 'index.html');
    res.setHeader('Content-Type', MIME[path.extname(f)] || 'application/octet-stream'); res.end(fs.readFileSync(f));
  } catch (e) {
    const code = e instanceof HttpError ? e.code : 500; if (code === 500) console.error('Request failed:', e.name);
    res.statusCode = code; res.setHeader('Content-Type', 'application/json'); res.end(JSON.stringify({ error: code === 500 ? 'Something went wrong' : e.message }));
  }
});
setInterval(() => run('DELETE FROM sessions WHERE expires<?', now()), 36e5);
server.listen(PORT, HOST, () => console.log(`Company AI Assistant running on http://${HOST}:${PORT}  (FastAPI + LangChain; Gemini key configured: ${!!currentApiKey()})`));


