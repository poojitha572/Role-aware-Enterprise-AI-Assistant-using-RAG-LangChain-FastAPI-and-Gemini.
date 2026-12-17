'use strict';
const $ = s => document.querySelector(s);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const fmt = s => esc(s).replace(/\*\*(.+?)\*\*/g, '<b>$1</b>');
const LV = { Employee: 1, Manager: 2, Executive: 3, Admin: 4 }, ROLES = Object.keys(LV);
const ACC = { COMPANY: 'Company-wide', DEPARTMENT: 'Department only', EXECUTIVE: 'Executive only', CUSTOM: 'Specific people' };
const KNOWN = { 'Employee Handbook': ['HR', 'COMPANY'], 'Remote Work and Equipment Policy': ['HR', 'COMPANY'], 'Onboarding Checklist': ['HR', 'COMPANY'], 'Performance Review and Promotion Guide': ['HR', 'COMPANY'], 'Travel and Expense Policy': ['Finance', 'COMPANY'], 'Vendor Procurement Policy': ['Finance', 'COMPANY'], 'Security Incident Response Standard': ['Security', 'COMPANY'], 'Information Security Policy': ['Security', 'COMPANY'], 'Data Retention Policy': ['Security', 'COMPANY'], 'Engineering Cloud Infrastructure and Migration Playbook': ['Engineering', 'DEPARTMENT'], 'Engineering On-Call and Release Process': ['Engineering', 'DEPARTMENT'], 'Executive Compensation Bands': ['Finance', 'EXECUTIVE'], 'Q4 Budget and Headcount Plan': ['Finance', 'CUSTOM', ['Aditya Rao', 'Kavita Menon']] };
const S = { user: null, ws: [], pend: [], oid: localStorage.getItem('oid'), D: null, view: 'dash', viewAs: null, chats: [], audit: [], queue: [], menu: false, pm: false, lastAns: '', busy: false, tq: '', mode: 'login', aiConfigured: false, aiSource: 'none', inv: new URLSearchParams(location.search).get('invite') };
const opts = (a, v) => a.map(x => `<option ${x === v ? 'selected' : ''}>${esc(x)}</option>`).join('');
const accOpts = (v, custom) => Object.entries(ACC).filter(([k]) => custom || k !== 'CUSTOM').map(([k, n]) => `<option value="${k}" ${k === v ? 'selected' : ''}>${n}</option>`).join('');
const lvl = () => LV[S.D.me.role], adm = () => S.D.me.role === 'Admin';

async function api(method, path, body) {
  const h = { 'Content-Type': 'application/json' };
  if (S.viewAs && path.startsWith('/api/o/')) h['X-View-As'] = S.viewAs;
  const r = await fetch(path, { method, headers: h, body: body ? JSON.stringify(body) : undefined, credentials: 'same-origin' });
  let j = {}; try { j = await r.json(); } catch {}
  if (!r.ok) { const e = new Error(j.error || 'Request failed'); e.status = r.status; throw e; }
  return j;
}
const toast = m => { const t = $('#tst'); t.textContent = m; t.classList.remove('hid'); clearTimeout(toast.t); toast.t = setTimeout(() => t.classList.add('hid'), 5000); };
const confirmBox = (m, ok) => new Promise(r => { const d = $('#mdl'); d.innerHTML = `<div class="mb"><p style="margin-top:0">${esc(m)}</p><div class="row" style="justify-content:flex-end"><button class="s" id="mn_">Cancel</button><button class="p" id="my_">${ok || 'Confirm'}</button></div></div>`; d.classList.remove('hid'); $('#mn_').onclick = () => { d.classList.add('hid'); r(false); }; $('#my_').onclick = () => { d.classList.add('hid'); r(true); }; });
const showText = t => { const d = $('#mdl'); d.innerHTML = `<div class="mb"><p style="margin-top:0">Select all and copy:</p><textarea rows="7" readonly id="tx_">${esc(t)}</textarea><div class="row" style="justify-content:flex-end"><button class="p" id="tc_">Close</button></div></div>`; d.classList.remove('hid'); $('#tx_').select(); $('#tc_').onclick = () => d.classList.add('hid'); };
const guard = fn => async (...a) => { try { await fn(...a); } catch (e) { if (e.status === 401) return boot(); toast(e.message); } };

/* ---------- boot ---------- */
async function boot() {
  const m = await api('GET', '/api/me');
  if (!m.user) { S.user = null; return authScreen(); }
  const previousUserId = S.user?.id;

S.user = m.user;
S.ws = m.workspaces;
S.pend = m.pending;

if (previousUserId && previousUserId !== m.user.id) {
  S.chats = [];
  S.audit = [];
  S.lastAns = '';
  S.viewAs = null;
  S.view = 'dash';
}
  const ai = await api('GET', '/api/ai-settings');
  S.aiConfigured = !!ai.configured; S.aiSource = ai.source || 'none';
  if (!S.aiConfigured) return aiSetupScreen();
  if (S.inv) { const c = S.inv; S.inv = null; history.replaceState(null, '', '/'); try { const r = await api('POST', '/api/join', { code: c }); S.oid = r.orgId; localStorage.setItem('oid', r.orgId); const m2 = await api('GET', '/api/me'); S.ws = m2.workspaces; S.pend = m2.pending; toast('You joined the workspace.'); } catch (e) { toast(e.message); } }
  if (!S.ws.some(w => w.orgId === S.oid)) S.oid = S.ws[0] ? S.ws[0].orgId : null;
  if (!S.oid) return onboard();
  localStorage.setItem('oid', S.oid); await loadOrg();
}
async function loadOrg() {
  try { S.D = await api('GET', '/api/o/' + S.oid); } catch (e) { if (e.status === 403 || e.status === 404) { S.oid = null; localStorage.removeItem('oid'); toast(e.message); return boot(); } throw e; }
  if (!S.D.preview) S.viewAs = null;
  if (S.view === 'team' && !adm()) S.view = 'dash';
  await render();
}
function authScreen() {
  const reg = S.mode === 'register';
  $('#root').innerHTML = `<div class="auth" style="width:100%"><div class="card"><div class="logo" style="margin-bottom:12px">CA</div><h1 style="font-size:22px">Company AI Assistant</h1><div class="mu" style="margin-bottom:14px">${S.inv ? 'You have been invited. Sign in or create an account to join your workspace.' : 'Sign in to your company knowledge base.'}</div>
<div class="tabs"><button class="s ${reg ? '' : 'on'}" data-a="mode" data-m="login">Sign in</button><button class="s ${reg ? 'on' : ''}" data-a="mode" data-m="register">Create account</button></div>
${reg ? '<input id="an" placeholder="Your name" autocomplete="name">' : ''}<input id="ae" type="email" placeholder="Work email" autocomplete="email"><input id="ap" type="password" placeholder="Password${reg ? ' (min 8 characters)' : ''}" autocomplete="${reg ? 'new-password' : 'current-password'}"><div class="err" id="aerr"></div>
<button class="p" data-a="auth" style="width:100%">${reg ? 'Create account' : 'Sign in'}</button></div></div>`;
}
function onboard(msg, back) {
  const p = S.pend;
  $('#root').innerHTML = `<main style="width:100%"><div style="max-width:600px;margin:0 auto">${back ? '<button class="s" data-a="back">← Back</button><br><br>' : ''}<div class="row" style="justify-content:space-between"><h1>${back ? 'Create or join a workspace' : 'Welcome' + (S.user ? ', ' + esc(S.user.name) : '')}</h1><button class="s" data-a="logout">Sign out</button></div><div class="mu" style="margin-bottom:16px">Create your organisation, or join one you were invited to.${msg ? `<br><b style="color:var(--wa)">${esc(msg)}</b>` : ''}</div>
${p.length ? `<div class="card"><h2>Invitations for ${esc(S.user.email)}</h2>${p.map(i => `<div class="item row" style="justify-content:space-between"><span><b>${esc(i.orgName)}</b> <span class="mu">as ${esc(i.role)}</span></span><button class="p" data-a="join" data-code="${esc(i.code)}">Accept</button></div>`).join('')}</div>` : ''}
<div class="card"><h2>Create a new workspace</h2><input id="on" placeholder="Organisation name (e.g. Acme Corporation)"><input id="oi" placeholder="Industry (e.g. IT Software)"><input id="ou" placeholder="Your name" value="${esc(S.user ? S.user.name : '')}"><input id="od" value="Engineering, HR, Finance, Security" placeholder="Departments, comma separated"><label><input type="checkbox" id="os" checked style="width:auto;margin-right:6px">Load 13 sample documents</label><br><br><button class="p" data-a="mkorg">Create workspace (you become Admin)</button></div>
<div class="card"><h2>Join with invite code</h2><div class="row"><input id="jc" placeholder="Invite code" style="text-transform:uppercase"><button class="p" data-a="join">Join</button></div></div></div></main>`;
}

/* ---------- Gemini API key setup ---------- */
function aiSetupScreen() {
  $('#root').innerHTML = `<div class="auth" style="width:100%"><div class="card" style="width:min(520px,100%);padding:28px">
    <div class="logo" style="margin-bottom:14px">CA</div><div class="tag">One-time setup</div>
    <h1 style="font-size:24px;margin:10px 0">Connect Google Gemini</h1>
    <p class="mu">Add your Google Gemini API key to enable AI answers grounded in your company's authorized documents.</p>
    <label for="geminiKey"><b>Gemini API key</b></label>
    <input id="geminiKey" type="password" autocomplete="new-password" placeholder="Paste your Gemini API key (AIza… or AQ…)" style="margin-top:8px">
    <div class="mu" style="font-size:12px;margin-bottom:12px">Your key is saved only on this computer in the ignored local data folder. It is never sent to the browser after saving.</div>
    <div class="err" id="aiErr" role="alert"></div><button class="p" id="saveGeminiKey" data-a="savekey" style="width:100%">Save and Continue</button>
    <p class="mu" style="font-size:12px;margin-top:14px">Get a key free (subject to usage limits) from <a href="https://aistudio.google.com/apikey" target="_blank" rel="noopener">Google AI Studio</a>.</p>
  </div></div>`;
}
function aiSettings() {
  return `<h1>AI Settings</h1><div class="mu" style="margin-bottom:14px">Manage the Gemini connection used by this local installation.</div>
  <div class="card"><h2>Google Gemini connection</h2><p><b>Status:</b> <span class="bd">${S.aiConfigured ? 'Configured' : 'Not configured'}</span></p>
  <p class="mu">The API key is stored on this computer under the local data directory. The browser receives only the connection status, never the key.</p>
  <label for="replaceGeminiKey"><b>${S.aiConfigured ? 'Replace API key' : 'Add API key'}</b></label>
  <input id="replaceGeminiKey" type="password" autocomplete="new-password" placeholder="Paste your Google Gemini API key">
  <div class="err" id="aiSettingsErr" role="alert"></div><div class="row"><button class="p" data-a="savekey">Save API key</button>${S.aiSource === 'local' ? '<button class="s" data-a="removekey">Remove local key</button>' : ''}</div>
  <div class="mu" style="font-size:12px;margin-top:12px">Model: Gemini configured by this installation. Environment-based .env configuration remains supported.</div></div>`;
}
/* ---------- shell ---------- */
const pages = () => [['dash', 'Dashboard'], ['ask', 'AI Assistant'], ['kb', 'Knowledge Base'], ['hist', 'Chat History'], ...(adm() ? [['team', 'Team & Members']] : []), ['perm', 'Access & Permissions'], ['ai', 'AI Settings'], ...(lvl() >= 3 ? [['aud', 'Audit Logs']] : [])];
const ini = n => String(n).split(/\s+/).map(w => w[0]).slice(0, 2).join('').toUpperCase();
function shell() {
  const D = S.D, canSwitch = D.real.role === 'Admin' && D.org.demoMode;
  return `<aside><div class="brand"><div class="logo">CA</div><div>Company AI Assistant<small>Enterprise Knowledge</small></div></div>
<div class="ws"><button class="wsb" data-a="wsmenu"><span><b>${esc(D.org.name)}</b><small>${esc(D.org.industry || 'Workspace')}</small></span><span>▾</span></button>
<div class="wsm ${S.menu ? '' : 'hid'}"><h6>SELECT WORKSPACE</h6>${S.ws.map(w => `<div class="wi ${w.orgId === S.oid ? 'on' : ''}" data-a="sw" data-id="${w.orgId}"><span>${esc(w.name)}</span>${w.orgId === S.oid ? '<em>Active</em>' : ''}</div>`).join('')}<div class="wi" style="border-top:1px solid var(--bd);margin-top:4px;color:var(--pr)" data-a="newws">+ Create Workspace</div><div class="wi" style="color:var(--pr)" data-a="newws">+ Join with code</div></div></div>
<nav>${pages().map(([k, n]) => `<button class="${S.view === k ? 'on' : ''}" data-a="nav" data-k="${k}">${n}</button>`).join('')}</nav>
<div class="me"><button class="wsb" ${canSwitch ? 'data-a="pm"' : ''}><span style="display:flex;gap:10px;align-items:center;min-width:0"><span class="logo" style="width:34px;height:34px;border-radius:50%;background:#2f45d8;color:#fff;font-size:13px">${esc(ini(D.me.name))}</span><span><b>${esc(D.me.name)}</b><small>${esc(D.me.title || D.me.role)}</small></span></span>${canSwitch ? '<span>⌄</span>' : ''}</button>
${canSwitch && S.pm ? `<div class="wsm up"><h6>SWITCH TEST PERSONA (RBAC)</h6>${D.members.map(x => `<div class="wi ${x.id === D.me.id ? 'on' : ''}" style="display:block" data-a="persona" data-id="${x.id}"><div>${esc(x.name)}${x.id === D.real.id ? ' (you)' : ''}</div><div class="mu" style="font-size:12px;font-weight:400">${x.title ? esc(x.title) + ' · ' : ''}${x.role} · ${esc(x.dept)}</div></div>`).join('')}</div>` : ''}
<button class="s" data-a="logout">Sign out</button></div></aside><main id="main"></main>`;
}
async function render() {
  if (!S.D) return;
  $('#root').innerHTML = shell();
  const m = $('#main');
  try {
    if (S.view === 'hist') S.chats = await api('GET', '/api/o/' + S.oid + '/chats');
    if (S.view === 'aud') S.audit = await api('GET', '/api/o/' + S.oid + '/audit');
  } catch (e) { S.view = 'dash'; toast(e.message); }
  m.innerHTML = (S.D.preview ? `<div class="card" style="border-color:var(--wa)"><b>Test persona:</b> viewing as ${esc(S.D.me.name)} (${S.D.me.role}, ${esc(S.D.me.dept)}). Everything follows this person's access, enforced by the server. <button class="s" data-a="persona" data-id="${S.D.real.id}">Exit preview</button></div>` : '') + ({ dash, ask, kb, hist, team, perm, aud, ai: aiSettings }[S.view] || dash)();
  if (S.view === 'kb') drawQ();
}
const stale = d => (Date.now() - new Date(d.date)) > 365 * 864e5;
const docRow = d => `<div class="item"><b>${esc(d.title)}</b> ${stale(d) ? '<span class="tag" style="color:var(--wa)">stale</span>' : ''}<div class="mu">${esc(d.dept)} · v${esc(d.version)} · ${esc(d.date)} · <span class="tag">${ACC[d.access]}</span></div></div>`;
const sugg = ['What is our home office equipment stipend?', 'What is the required response SLA for Severity 1 incidents?', 'What is the scheduled date for the cloud database cutover?', 'What are the executive base salary bands for Grade E1 and E2?'];

function dash() {
  const D = S.D;
  return `<div class="row" style="justify-content:space-between"><div><h1>Welcome back, ${esc(D.me.name)} <span class="tag">${D.me.role}</span></h1><div class="mu">Knowledge repository for <b>${esc(D.org.name)}</b> · answers grounded in records you are authorized to see.</div></div><div class="row"><button class="p" data-a="nav" data-k="ask">Ask AI Assistant</button><button class="s" data-a="nav" data-k="kb">Upload Document</button></div></div><br>
<div class="card"><h2>✨ Ask anything about company policies, architecture, or procedures</h2><div class="row"><input id="q0" placeholder="e.g., What are our core hours?"><button class="p" data-a="askq">Ask AI →</button></div><div style="margin-top:10px" class="row">${sugg.map(s => `<button class="chip" data-a="chip">${esc(s)}</button>`).join('')}</div></div>
<div class="grid"><div class="card"><span class="mu">Accessible Documents</span><div class="big">${D.docs.length}</div><span class="mu">of ${D.totalDocs} in workspace</span></div><div class="card"><span class="mu">Team Members</span><div class="big">${D.memberCount}</div><span class="mu">in this workspace</span></div><div class="card"><span class="mu">Knowledge Freshness</span><div class="big">${D.docs.filter(stale).length} Stale</div><span class="mu">older than 12 months</span></div><div class="card"><span class="mu">Security & RBAC</span><div class="big" style="color:var(--ok)">Enforced</div><span class="mu">server-side, per request</span></div></div>
<div class="card"><h2>Documents accessible to you (${D.docs.length})</h2>${D.docs.map(docRow).join('') || '<div class="mu">No documents yet.</div>'}</div>`;
}
const ask = () => `<h1>AI Assistant</h1><div class="mu" style="margin-bottom:14px">Answers use only the ${S.D.docs.length} documents your role can access.</div><div class="card"><div class="row"><input id="aq" placeholder="Ask a question…"><button class="p" id="ab" data-a="ask">Ask AI →</button></div><div id="ares">${S.lastAns}</div></div>`;
async function doAsk(q) {
  if (!q || S.busy) return; S.busy = true;
  if (S.view !== 'ask') { S.view = 'ask'; await render(); }
  $('#aq').value = q; $('#ab').disabled = true; $('#ares').innerHTML = '<div class="msg mu">Searching authorized documents…</div>';
  try { const r = await api('POST', '/api/o/' + S.oid + '/ask', { q }); S.lastAns = `<div class="msg"><b>${esc(q)}</b></div><div class="msg">${fmt(r.answer)}</div>`; }
  catch (e) { S.lastAns = `<div class="msg">${esc(e.message)}</div>`; }
  S.busy = false; if ($('#ares')) { $('#ares').innerHTML = S.lastAns; $('#ab').disabled = false; }
}
function kb() {
  const D = S.D, can = lvl() >= 2, custom = D.members.length > 0;
  return `<h1>Knowledge Base</h1><div class="mu" style="margin-bottom:14px">${can ? 'Upload documents and choose exactly who can see each one.' : 'Only Managers and above can upload documents.'}</div>
${can ? `<div class="card"><h2>Bulk upload (select many files at once)</h2><div class="mu" style="margin-bottom:8px">Select several .md/.txt files (Ctrl/Cmd+A in the folder). Known Acme documents get their department and access level automatically. Review, then save all.</div><input type="file" id="bf" multiple accept=".md,.txt,.csv,.json"><div id="bq" style="overflow-x:auto"></div></div>
<div class="card"><h2>Upload a single document</h2><input id="dt" placeholder="Title"><div class="row"><select class="f" id="dd" style="flex:1">${opts(D.org.depts)}</select><select class="f" id="da" style="flex:1" data-c="acc">${accOpts('COMPANY', custom)}</select></div><div id="cu" class="hid card">${D.members.map(x => `<label style="display:block"><input type="checkbox" style="width:auto;margin:0 6px 0 0" value="${x.id}">${esc(x.name)} <span class="mu">(${x.role}, ${esc(x.dept)})</span></label>`).join('')}</div><textarea id="dc" rows="5" placeholder="Paste text, or load a .txt/.md file below"></textarea><input type="file" id="df" accept=".txt,.md,.csv,.json"><button class="p" data-a="adddoc">Save to knowledge base</button></div>` : ''}
<div class="card"><h2>Documents you can access (${D.docs.length})</h2>${D.docs.map(d => docRow(d) + (adm() ? `<button class="s" data-a="deldoc" data-id="${d.id}">Delete</button>` : '')).join('') || '<div class="mu">Nothing yet.</div>'}</div>`;
}
function drawQ() {
  const b = $('#bq'); if (!b) return; const dl = [...new Set([...S.D.org.depts, ...S.queue.map(r => r.dept)])], custom = S.D.members.length > 0;
  b.innerHTML = S.queue.length ? `<table><tr><th>Title</th><th>Department</th><th>Access</th><th></th></tr>${S.queue.map((r, i) => `<tr><td>${esc(r.title)}${r.access === 'CUSTOM' && r.names.length ? `<div class="mu">shared with ${esc(r.names.join(', '))}</div>` : ''}</td><td><select class="f" style="margin:0" data-c="qd" data-i="${i}">${opts(dl, r.dept)}</select></td><td><select class="f" style="margin:0" data-c="qa" data-i="${i}">${accOpts(r.access, custom)}</select></td><td><button class="s" data-a="qrm" data-i="${i}">✕</button></td></tr>`).join('')}</table><br><button class="p" data-a="saveq">Save all ${S.queue.length} documents</button> <span id="bs" class="mu"></span>` : '';
}
const hist = () => `<h1>Chat History</h1><div class="mu" style="margin-bottom:12px">🔒 Private: only you can see your own questions and answers. Admins cannot read them.${S.D.preview ? ' (Test mode: showing only questions asked while previewing this person.)' : ''}</div><div class="card">${S.chats.map(c => `<div class="item"><b>${esc(c.q)}</b><div class="msg">${fmt(c.a)}</div><div class="src">${new Date(c.ts).toLocaleString()}${c.src.length ? ' · ' + esc(c.src.join(', ')) : ''}</div></div>`).join('') || '<div class="mu">No questions asked yet.</div>'}</div>`;
const st = x => x.status === 'suspended' ? 'Suspended' : x.joined ? 'Active' : 'Invited';
function tbl() {
  const q = S.tq.toLowerCase(), D = S.D;
  return `<table><tr><th>Member</th><th>Role</th><th>Department</th><th>Status</th><th></th></tr>${D.members.filter(x => !q || (x.name + ' ' + (x.email || '')).toLowerCase().includes(q)).map(x => { const self = x.id === D.real.id; return `<tr><td><b>${esc(x.name)}</b>${self ? ' (you)' : ''}<div class="mu">${x.title ? esc(x.title) + ' · ' : ''}${esc(x.email || 'no email')}</div></td><td><select class="f" style="margin:0" ${self ? 'disabled' : ''} data-c="role" data-id="${x.id}">${opts(ROLES, x.role)}</select></td><td><select class="f" style="margin:0" data-c="dept" data-id="${x.id}">${opts(D.org.depts, x.dept)}</select></td><td><span class="bd">${st(x)}</span></td><td style="white-space:nowrap">${self ? '' : `${x.joined ? '' : `<button class="s" data-a="cpinv" data-id="${x.id}">Copy invite</button> <button class="s" data-a="mailinv" data-id="${x.id}">Email</button> `}<button class="s" data-a="susp" data-id="${x.id}">${x.status === 'suspended' ? 'Reactivate' : 'Suspend'}</button> <button class="s" data-a="rmmem" data-id="${x.id}">Remove</button>`}</td></tr>`; }).join('')}</table>`;
}
const team = () => `<h1>Team & Members</h1><div class="mu" style="margin-bottom:14px">Invite people by work email. They create an account with that same email and join with their invite link or code, and get exactly the role you set.</div>
<div class="card"><h2>Invite a teammate</h2><div class="row"><input id="mn" placeholder="Full name"><input id="mm" type="email" placeholder="Work email"><input id="mt" placeholder="Job title (optional)"><select class="f" id="mr" style="width:140px;margin:0">${opts(ROLES, 'Employee')}</select><select class="f" id="md" style="width:160px;margin:0">${opts(S.D.org.depts)}</select><button class="p" data-a="addmem">Create invite</button></div></div>
<div class="card"><h2>Bulk import</h2><textarea id="bk" rows="4" placeholder="One per line: name, email, role, department, job title (optional)&#10;Priya Rao, priya@acme.com, Manager, Engineering, Engineering Manager"></textarea><button class="s" data-a="bulkmem">Import all</button></div>
<div class="card" style="overflow-x:auto"><div class="row" style="justify-content:space-between"><h2 style="margin:0">Members (${S.D.members.length})</h2><input style="max-width:260px;margin:0" placeholder="Search name or email" value="${esc(S.tq)}" data-c="search"></div><div id="tb">${tbl()}</div></div>`;
const perm = () => `<h1>Access & Permissions</h1><div class="card"><h2>Your access</h2><p>Organisation: <b>${esc(S.D.org.name)}</b> · Role: <b>${S.D.me.role}</b> · Department: <b>${esc(S.D.me.dept)}</b></p><p class="mu">You can open ${S.D.docs.length} of ${S.D.totalDocs} documents. Documents you cannot access are never sent to your browser or to the AI.</p></div>
<div class="card"><h2>Your data privacy</h2><ul><li>Your chat history is visible only to you. Admins cannot read it.</li><li>Audit logs record actions (who asked, uploads, access changes) but not the text of questions.</li><li>Only Admins can use the test persona switcher; employees never can.</li></ul></div>
${S.D.real.role === 'Admin' && !S.D.preview ? `<div class="card"><h2>Demo / test mode</h2><p class="mu">Lets Admins preview the app as another member to test access rules. While previewing, nothing is changed under that person's name.</p><label><input type="checkbox" id="dm" style="width:auto;margin-right:6px" ${S.D.org.demoMode ? 'checked' : ''}>Enable test personas for Admins</label><br><br><button class="p" data-a="savedemo">Save</button></div>` : ''}
<div class="card"><h2>Permission guard invariants</h2><ul><li>Tenant isolation: every request is checked against your membership in this workspace.</li><li>Roles (Employee, Manager, Executive, Admin) are set by the Admin, never self-chosen.</li><li>Employees see company-wide, own-department and specifically shared documents.</li><li>Executive-only documents are visible to Executive and Admin only.</li><li>All checks run on the server, so they cannot be bypassed from the browser.</li></ul></div>`;
const aud = () => `<h1>Audit Logs</h1><div class="card" style="overflow-x:auto"><table><tr><th>Time</th><th>Who</th><th>Role</th><th>Action</th><th>Detail</th></tr>${S.audit.map(x => `<tr><td>${new Date(x.ts).toLocaleString()}</td><td>${esc(x.name || '')}${x.preview ? ' <span class="bd">test persona</span>' : ''}</td><td>${esc(x.role)}</td><td>${esc(x.action)}</td><td>${esc(x.detail)}</td></tr>`).join('')}</table></div>`;

/* ---------- invites ---------- */
const msg = x => `Hi ${x.name}, you've been invited to join ${S.D.org.name} on Company AI Assistant as ${x.role} (${x.dept}).\n\nOpen ${location.origin}/?invite=${x.code}\nCreate an account with ${x.email} (or sign in) and you will be added automatically.\nInvite code: ${x.code}`;
const mem = id => S.D.members.find(m => m.id === id);

/* ---------- actions ---------- */
const A = {
  mode: t => { S.mode = t.dataset.m; authScreen(); },
  auth: guard(async () => { const reg = S.mode === 'register'; try { await api('POST', '/api/auth/' + (reg ? 'register' : 'login'), { name: reg ? $('#an').value : undefined, email: $('#ae').value, password: $('#ap').value }); } catch (e) { return $('#aerr').textContent = e.message; } await boot(); }),
  logout: guard(async () => {
  await api('POST', '/api/auth/logout');

  S.D = null;
  S.user = null;
  S.viewAs = null;
  S.chats = [];
  S.audit = [];
  S.lastAns = '';
  S.busy = false;
  S.view = 'dash';
  S.mode = 'login';

  await boot();
}),
  savekey: guard(async () => { const el = $('#geminiKey') || $('#replaceGeminiKey'); const key = el ? el.value.trim() : ''; if (!key) { const e = $('#aiErr') || $('#aiSettingsErr'); if (e) e.textContent = 'Please paste your Google Gemini API key.'; return; } try { await api('POST', '/api/ai-settings', { apiKey: key }); S.aiConfigured = true; S.aiSource = 'local'; toast('Gemini API key saved securely on this computer.'); await boot(); } catch (e) { const err = $('#aiErr') || $('#aiSettingsErr'); if (err) err.textContent = e.message; } }),
  removekey: guard(async () => { if (!await confirmBox('Remove the locally saved Gemini API key?', 'Remove key')) return; const r = await api('DELETE', '/api/ai-settings'); S.aiConfigured = !!r.configured; S.aiSource = r.source || 'none'; if (!S.aiConfigured) return aiSetupScreen(); toast('Local Gemini API key removed.'); await render(); }),
  wsmenu: () => { S.menu = !S.menu; render(); }, pm: () => { S.pm = !S.pm; render(); },
  sw: guard(async t => { S.menu = false; S.oid = t.dataset.id; S.view = 'dash'; S.viewAs = null; S.lastAns = ''; localStorage.setItem('oid', S.oid); await loadOrg(); }),
  newws: () => { S.menu = false; onboard('', true); }, back: () => render(),
  persona: guard(async t => { S.pm = false; S.viewAs = t.dataset.id === S.D.real.id ? null : t.dataset.id; S.view = 'dash'; S.lastAns = ''; await loadOrg(); }),
  nav: guard(async t => { S.view = t.dataset.k; S.menu = false; await render(); }),
  mkorg: guard(async () => { const name = $('#on').value.trim(); if (!name) return toast('Organisation name is required'); const r = await api('POST', '/api/orgs', { name, industry: $('#oi').value, userName: $('#ou').value, depts: $('#od').value, sample: $('#os').checked }); S.oid = r.orgId; localStorage.setItem('oid', r.orgId); S.view = 'dash'; await boot(); }),
  join: guard(async t => { const c = t.dataset.code || $('#jc').value; if (!c) return; const r = await api('POST', '/api/join', { code: c }); S.oid = r.orgId; localStorage.setItem('oid', r.orgId); S.view = 'dash'; await boot(); }),
  chip: t => doAsk(t.textContent), askq: () => doAsk($('#q0').value.trim()), ask: () => doAsk($('#aq').value.trim()),
  adddoc: guard(async () => { const allowed = [...document.querySelectorAll('#cu input:checked')].map(x => x.value); await api('POST', '/api/o/' + S.oid + '/docs', { title: $('#dt').value, content: $('#dc').value, dept: $('#dd').value, access: $('#da').value, allowed }); toast('Saved.'); await loadOrg(); }),
  deldoc: guard(async t => { if (!await confirmBox('Delete this document?', 'Delete')) return; await api('DELETE', '/api/o/' + S.oid + '/docs/' + t.dataset.id); toast('Document deleted.'); await loadOrg(); }),
  qrm: t => { S.queue.splice(+t.dataset.i, 1); drawQ(); },
  saveq: guard(async () => { let ok = 0; const bad = [], bs = $('#bs'); for (const r of S.queue) { let access = r.access, allowed = []; if (access === 'CUSTOM') { allowed = S.D.members.filter(x => r.names.includes(x.name)).map(x => x.id); if (!allowed.length) access = 'EXECUTIVE'; } try { await api('POST', '/api/o/' + S.oid + '/docs', { title: r.title, content: r.content, dept: r.dept, access, allowed }); ok++; bs.textContent = ok + ' saved…'; } catch (e) { bad.push(r.title + ' (' + e.message + ')'); } } S.queue = []; toast(ok + ' saved' + (bad.length ? '; skipped: ' + bad.join('; ') : '')); await loadOrg(); }),
  addmem: guard(async () => { const x = await api('POST', '/api/o/' + S.oid + '/members', { name: $('#mn').value, email: $('#mm').value, title: $('#mt').value, role: $('#mr').value, dept: $('#md').value }); showText(msg({ ...x, dept: x.dept })); await loadOrg(); }),
  bulkmem: guard(async () => { const rows = $('#bk').value.split('\n').map(l => l.split(',').map(x => x.trim())).filter(r => r[0] && r[1]).map(([name, email, role, dept, title]) => ({ name, email, role: ROLES.find(x => x.toLowerCase() === (role || '').toLowerCase()), dept, title })); const r = await api('POST', '/api/o/' + S.oid + '/members/bulk', { rows }); toast(r.added + ' invited' + (r.skipped.length ? '; skipped: ' + r.skipped.join(', ') : '')); await loadOrg(); }),
  cpinv: async t => { const x = mem(t.dataset.id); try { await navigator.clipboard.writeText(msg(x)); toast('Invite message copied.'); } catch { showText(msg(x)); } },
  mailinv: t => { const x = mem(t.dataset.id); location.href = 'mailto:' + encodeURIComponent(x.email) + '?subject=' + encodeURIComponent('Invitation to ' + S.D.org.name) + '&body=' + encodeURIComponent(msg(x)); },
  susp: guard(async t => { const x = mem(t.dataset.id); await api('PATCH', '/api/o/' + S.oid + '/members/' + x.id, { status: x.status === 'suspended' ? (x.joined ? 'active' : 'invited') : 'suspended' }); await loadOrg(); }),
  rmmem: guard(async t => { const x = mem(t.dataset.id); if (!await confirmBox('Remove ' + x.name + ' and revoke all access?', 'Remove')) return; await api('DELETE', '/api/o/' + S.oid + '/members/' + x.id); toast(x.name + ' was removed.'); await loadOrg(); }),
  savedemo: guard(async () => { await api('PATCH', '/api/o/' + S.oid, { demoMode: $('#dm').checked }); toast('Saved.'); await loadOrg(); }),
};
document.addEventListener('click', e => { const t = e.target.closest('[data-a]'); if (t && A[t.dataset.a]) A[t.dataset.a](t, e); else if (S.menu && !e.target.closest('.ws')) { S.menu = false; if (S.D) render(); } });
document.addEventListener('keydown', e => { if (e.key !== 'Enter') return; const id = e.target.id; if (id === 'aq') A.ask(); if (id === 'q0') A.askq(); if (id === 'ap') A.auth(); if (id === 'jc') A.join({ dataset: {} }); });
document.addEventListener('change', guard(async e => {
  const t = e.target, c = t.dataset.c;
  if (t.id === 'bf') return loadFiles([...t.files]);
  if (t.id === 'df') { const f = t.files[0]; if (f) { $('#dc').value = await f.text(); if (!$('#dt').value) $('#dt').value = f.name.replace(/\.\w+$/, ''); } return; }
  if (c === 'acc') $('#cu').classList.toggle('hid', t.value !== 'CUSTOM');
  if (c === 'qd') S.queue[+t.dataset.i].dept = t.value; if (c === 'qa') S.queue[+t.dataset.i].access = t.value;
  if (c === 'role' || c === 'dept') { try { await api('PATCH', '/api/o/' + S.oid + '/members/' + t.dataset.id, { [c]: t.value }); } catch (er) { toast(er.message); } await loadOrg(); }
}));
document.addEventListener('input', e => { if (e.target.dataset.c === 'search') { S.tq = e.target.value; $('#tb').innerHTML = tbl(); } });
async function loadFiles(files) {
  for (const f of files) { const title = f.name.replace(/\.\w+$/, ''); if (/^00 README/i.test(title)) continue; const c = await f.text(); if (!c.trim()) continue; const k = KNOWN[title] || [S.D.org.depts[0], 'COMPANY']; S.queue.push({ title, content: c.slice(0, 50000), dept: k[0], access: k[1], names: k[2] || [] }); }
  drawQ();
}
boot().catch(e => { $('#root').innerHTML = '<main><div class="card">Could not load the app: ' + esc(e.message) + '</div></main>'; });
