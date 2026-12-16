/* Site admin — edits assets/js/works.js (works, projects, clients) and the images in the
   GitHub repo, through the GitHub API, straight from the browser. No server, no build.
   The token never leaves this browser: it is encrypted with a passphrase (PBKDF2 + AES-GCM)
   and the page's CSP only allows talking to api.github.com. */
(() => {
'use strict';

const $ = s => document.querySelector(s);
const enc = new TextEncoder(), dec = new TextDecoder();
const STORE_KEY = 'ydAdmin.v1';
const DATA_PATH = 'assets/js/works.js';
const HEADER = '// Generated data for the portfolio. Add a new piece by dropping NAME-sm.webp (≈720px) and NAME-lg.webp (≈1600px) into assets/img/work/ and adding a row here.\n';

/* ---------- tiny helpers ---------- */
const h = (tag, attrs = {}, ...kids) => {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (k === 'class') e.className = v;
    else if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
    else if (v === true) e.setAttribute(k, '');
    else if (v !== false && v != null) e.setAttribute(k, v);
  }
  for (const c of kids.flat()) if (c != null && c !== false) e.append(c);
  return e;
};
const clone = o => JSON.parse(JSON.stringify(o));
const plural = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;
const b64 = {
  enc(buf) { const b = new Uint8Array(buf); let s = ''; for (let i = 0; i < b.length; i += 0x8000) s += String.fromCharCode.apply(null, b.subarray(i, i + 0x8000)); return btoa(s); },
  dec(str) { return Uint8Array.from(atob(str), c => c.charCodeAt(0)); }
};
const store = {
  get() { try { return JSON.parse(localStorage.getItem(STORE_KEY)); } catch { return null; } },
  set(v) { try { localStorage.setItem(STORE_KEY, JSON.stringify(v)); return true; } catch { return false; } },
  del() { try { localStorage.removeItem(STORE_KEY); } catch { /* ignore */ } }
};
const slug = s => String(s).normalize('NFKD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40);
const uid = () => Date.now().toString(36).slice(-5);

/* ---------- passphrase encryption of the token ---------- */
async function deriveKey(pass, salt) {
  const km = await crypto.subtle.importKey('raw', enc.encode(pass), 'PBKDF2', false, ['deriveKey']);
  return crypto.subtle.deriveKey({ name: 'PBKDF2', salt, iterations: 250000, hash: 'SHA-256' }, km, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
}
async function seal(token, repo, pass) {
  const salt = crypto.getRandomValues(new Uint8Array(16)), iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, await deriveKey(pass, salt), enc.encode(token));
  return { v: 1, repo, salt: b64.enc(salt), iv: b64.enc(iv), ct: b64.enc(ct) };
}
async function unseal(rec, pass) {
  const pt = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: b64.dec(rec.iv) }, await deriveKey(pass, b64.dec(rec.salt)), b64.dec(rec.ct));
  return dec.decode(pt);
}

/* ---------- GitHub API ---------- */
const S = { token: '', repo: '', branch: 'main' };
async function gh(path, { method = 'GET', body, raw = false } = {}) {
  const res = await fetch('https://api.github.com' + path, {
    method, cache: 'no-store',
    headers: {
      Authorization: 'Bearer ' + S.token,
      Accept: raw ? 'application/vnd.github.raw+json' : 'application/vnd.github+json',
      'X-GitHub-Api-Version': '2022-11-28',
      ...(body ? { 'Content-Type': 'application/json' } : {})
    },
    body: body ? JSON.stringify(body) : undefined
  });
  if (!res.ok) {
    let msg = ''; try { msg = (await res.json()).message; } catch { /* ignore */ }
    const e = new Error(msg || 'HTTP ' + res.status); e.status = res.status; throw e;
  }
  if (res.status === 204) return null;
  return raw ? res.text() : res.json();
}
function explain(e) {
  if (e.status === 401) return 'GitHub rejected the token. It may have expired — use “Forget this browser” and paste a new one.';
  if (e.status === 403) return 'GitHub refused (' + e.message + '). Check the token has “Contents: Read and write”.';
  if (e.status === 404) return 'The token cannot see that repository. Select it when creating the token, and check the repository name.';
  if (e.status === 422 && /fast forward/i.test(e.message)) return 'The site changed on GitHub while you were editing. Reload this page and redo the change.';
  if (e instanceof TypeError) return 'Could not reach GitHub. Check your connection and try again.';
  return e.message || String(e);
}

/* ---------- reading works.js without eval (the CSP forbids it) ---------- */
function literalOf(text, name) {
  const at = text.indexOf('window.' + name);
  if (at < 0) throw new Error('works.js has no ' + name + ' list.');
  let i = text.indexOf('[', at), depth = 0; const start = i;
  for (; i < text.length; i++) {
    const c = text[i];
    if (c === '"') { i++; while (i < text.length && text[i] !== '"') { if (text[i] === '\\') i++; i++; } continue; }
    if (c === '[') depth++;
    else if (c === ']' && --depth === 0) return text.slice(start, i + 1);
  }
  throw new Error('Could not read ' + name + ' in works.js.');
}
function toJSON(src) { // JS literal → JSON: quote bare keys, drop trailing commas, leave strings alone
  let out = '', i = 0; const n = src.length;
  while (i < n) {
    const c = src[i];
    if (c === '"') { let j = i + 1; while (j < n && src[j] !== '"') { if (src[j] === '\\') j++; j++; } out += src.slice(i, j + 1); i = j + 1; continue; }
    if (c === ',') { let j = i + 1; while (j < n && /\s/.test(src[j])) j++; if (src[j] === ']' || src[j] === '}') { i++; continue; } out += c; i++; continue; }
    if (/[A-Za-z_$]/.test(c)) {
      let j = i; while (j < n && /[\w$]/.test(src[j])) j++;
      const word = src.slice(i, j); let k = j; while (k < n && /\s/.test(src[k])) k++;
      out += src[k] === ':' ? '"' + word + '"' : word; i = j; continue;
    }
    out += c; i++;
  }
  return out;
}
function parseData(text) {
  const get = name => JSON.parse(toJSON(literalOf(text, name)));
  return { works: get('WORKS'), projects: get('PROJECTS'), clients: get('CLIENTS') };
}
function serialize(d) {
  const W = d.works.map(w => { const o = { f: w.f, t: w.t, c: w.c, p: w.p, a: w.a, w: w.w, h: w.h }; if (w.e) o.e = w.e; return JSON.stringify(o); });
  const C = d.clients.map(c => `{ n: ${JSON.stringify(c.n)}, f: ${JSON.stringify(c.f)} }`);
  return HEADER +
    'window.WORKS = [' + (W.length ? W.join(',\n') + ',\n' : '') + '];\n' +
    'window.PROJECTS = ' + JSON.stringify(d.projects, null, 1) + ';\n' +
    'window.CLIENTS = [' + (C.length ? '\n ' + C.join(',\n ') + '\n' : '') + '];\n';
}

/* ---------- state ---------- */
let base = { text: '', sha: '', data: null };           // what is on GitHub now
let state = { works: [], projects: [], clients: [] };   // what is on screen
const pendingWork = new Map();   // f -> { sm: Blob, lg: Blob }
const pendingLogo = new Map();   // f -> Blob
const previews = new Map();      // path -> blob: URL (for things not live on the site yet)
const filter = { project: 'all', q: '' };

const workPaths = w => ['sm', 'lg'].map(s => `assets/img/work/${w.f}-${s}.${w.e || 'webp'}`);
const logoPath = c => 'assets/img/clients/' + c.f;
const workThumb = w => previews.get(workPaths(w)[0]) || '../' + workPaths(w)[0];
const logoThumb = c => previews.get(logoPath(c)) || '../' + logoPath(c);

function diffList(a, b, key) {
  const A = new Map(a.map(x => [x[key], JSON.stringify(x)])), B = new Map(b.map(x => [x[key], JSON.stringify(x)]));
  let added = 0, removed = 0, edited = 0;
  for (const [k, v] of B) { if (!A.has(k)) added++; else if (A.get(k) !== v) edited++; }
  for (const k of A.keys()) if (!B.has(k)) removed++;
  const common = [...A.keys()].filter(k => B.has(k)), cur = [...B.keys()].filter(k => A.has(k));
  return { added, removed, edited, moved: common.join('\u0001') !== cur.join('\u0001') ? 1 : 0 };
}
function changes() {
  if (!base.data) return { total: 0, parts: [] };
  const w = diffList(base.data.works, state.works, 'f'), p = diffList(base.data.projects, state.projects, 'id'), c = diffList(base.data.clients, state.clients, 'f');
  const baseJ = new Map(base.data.works.map(x => [x.f, JSON.stringify(x)]));
  for (const f of pendingWork.keys()) { // image replaced but the text fields are identical
    const cur = state.works.find(x => x.f === f);
    if (cur && baseJ.has(f) && baseJ.get(f) === JSON.stringify(cur)) w.edited++;
  }
  const parts = [];
  const add = (n, text) => { if (n) parts.push(text(n)); };
  add(w.added, n => plural(n, 'work') + ' added'); add(w.removed, n => plural(n, 'work') + ' removed'); add(w.edited, n => plural(n, 'work') + ' edited'); add(w.moved, () => 'works reordered');
  add(p.added, n => plural(n, 'project') + ' added'); add(p.removed, n => plural(n, 'project') + ' removed'); add(p.edited, n => plural(n, 'project') + ' edited'); add(p.moved, () => 'projects reordered');
  add(c.added, n => plural(n, 'client logo') + ' added'); add(c.removed, n => plural(n, 'client logo') + ' removed'); add(c.edited, n => plural(n, 'client logo') + ' edited'); add(c.moved, () => 'clients reordered');
  return { total: parts.length, parts };
}
const isDirty = () => changes().total > 0;

/* ---------- status line ---------- */
function say(kind, ...content) {
  const box = $('#status');
  box.className = 'status ' + kind; box.hidden = false; box.replaceChildren(...content);
  if (kind !== 'info') box.scrollIntoView({ block: 'nearest' });
}
const quiet = () => { $('#status').hidden = true; };

/* ---------- images ---------- */
let webpOk = null;
async function canWebp() {
  if (webpOk !== null) return webpOk;
  const c = document.createElement('canvas'); c.width = c.height = 2;
  webpOk = await new Promise(r => c.toBlob(b => r(!!b && b.type === 'image/webp'), 'image/webp', .8));
  return webpOk;
}
async function loadImage(file) {
  const url = URL.createObjectURL(file), img = new Image();
  img.src = url;
  try { await img.decode(); } catch { URL.revokeObjectURL(url); throw new Error('That file could not be read as an image.'); }
  URL.revokeObjectURL(url);
  return img;
}
const toBlob = (c, type, q) => new Promise(r => c.toBlob(r, type, q));
function paint(img, w, h, flatten) {
  const c = document.createElement('canvas'); c.width = w; c.height = h;
  const x = c.getContext('2d'); x.imageSmoothingQuality = 'high';
  if (flatten) { x.fillStyle = '#fff'; x.fillRect(0, 0, w, h); }
  x.drawImage(img, 0, 0, w, h); return c;
}
async function makeWorkImages(file) {
  const img = await loadImage(file), nw = img.naturalWidth || 800, nh = img.naturalHeight || 800;
  const ok = await canWebp(), type = ok ? 'image/webp' : 'image/jpeg', ext = ok ? 'webp' : 'jpg';
  const sizes = ['sm', 'lg'].map(s => { const w = Math.min(nw, s === 'sm' ? 720 : 1600); return { s, w, h: Math.round(nh * w / nw) }; });
  const out = {};
  for (const z of sizes) out[z.s] = await toBlob(paint(img, z.w, z.h, !ok), type, z.s === 'sm' ? .82 : .86);
  return { sm: out.sm, lg: out.lg, ext, w: sizes[0].w, h: sizes[0].h };
}
async function makeLogo(file) {
  const img = await loadImage(file), nw = img.naturalWidth || 300, nh = img.naturalHeight || 140;
  const hh = Math.min(nh, 140); let ww = Math.round(nw * hh / nh);
  if (ww > 700) ww = 700;
  const canvas = paint(img, ww, hh, false);
  let blob = await toBlob(canvas, 'image/webp', .9), ext = 'webp';
  if (!blob || blob.type !== 'image/webp') { blob = await toBlob(canvas, 'image/png'); ext = 'png'; }
  return { blob, ext };
}

/* ---------- loading from GitHub ---------- */
async function connect() {
  const info = await gh(`/repos/${S.repo}`);
  if (info.permissions && info.permissions.push === false) throw new Error('This token can read the repository but not write to it. Give it “Contents: Read and write”.');
  S.branch = info.default_branch || 'main';
  if (info.full_name) S.repo = info.full_name; // canonical name, so a renamed repo never relies on redirects for writes
}
async function load() {
  const ref = await gh(`/repos/${S.repo}/git/ref/heads/${S.branch}`);
  const text = await gh(`/repos/${S.repo}/contents/${DATA_PATH}?ref=${ref.object.sha}`, { raw: true });
  const data = parseData(text);
  base = { text, sha: ref.object.sha, data: clone(data) };
  state = clone(data);
  pendingWork.clear(); pendingLogo.clear();
}

/* ---------- rendering ---------- */
function refresh() { renderWorks(); renderProjects(); renderClients(); renderMeta(); }
function renderMeta() {
  $('#n-works').textContent = state.works.length;
  $('#n-projects').textContent = state.projects.length;
  $('#n-clients').textContent = state.clients.length;
  const ch = changes();
  $('#publish').disabled = ch.total === 0;
  $('#pending').textContent = ch.total ? plural(ch.total, 'change') : '';
  const sel = $('#f-project'), cur = filter.project;
  sel.replaceChildren(h('option', { value: 'all' }, 'All projects'), ...state.projects.map(p => h('option', { value: p.id }, p.name)));
  sel.value = state.projects.some(p => p.id === cur) ? cur : 'all'; filter.project = sel.value;
}
function visibleWorks() {
  const q = filter.q.trim().toLowerCase();
  return state.works.filter(w => (filter.project === 'all' || w.p === filter.project) && (!q || w.t.toLowerCase().includes(q)));
}
function renderWorks() {
  const list = visibleWorks(), baseF = new Set(base.data.works.map(w => w.f)), baseJ = new Map(base.data.works.map(w => [w.f, JSON.stringify(w)]));
  const proj = id => (state.projects.find(p => p.id === id) || { name: id }).name;
  const ul = $('#works');
  if (!list.length) { ul.replaceChildren(h('li', { class: 'note' }, 'Nothing here yet.')); return; }
  ul.replaceChildren(...list.map((w, i) => {
    const isNew = !baseF.has(w.f), edited = !isNew && (baseJ.get(w.f) !== JSON.stringify(w) || pendingWork.has(w.f));
    return h('li', { class: 'card' + (isNew ? ' is-new' : edited ? ' is-edited' : '') },
      h('div', { class: 'thumb' }, h('img', { src: workThumb(w), alt: w.a, loading: 'lazy' })),
      h('div', { class: 'card-body' }, h('b', {}, w.t), h('small', {}, proj(w.p) + ' · ' + w.c + (isNew ? ' · new' : edited ? ' · edited' : ''))),
      h('div', { class: 'card-actions' },
        h('button', { type: 'button', 'aria-label': 'Move earlier', disabled: i === 0, onclick: () => moveWork(w, list[i - 1]) }, '↑'),
        h('button', { type: 'button', 'aria-label': 'Move later', disabled: i === list.length - 1, onclick: () => moveWork(w, list[i + 1]) }, '↓'),
        h('button', { type: 'button', onclick: () => openWork(w) }, 'Edit'),
        h('button', { type: 'button', class: 'del', 'aria-label': 'Delete ' + w.t, onclick: () => delWork(w) }, '✕')));
  }));
}
function renderProjects() {
  const count = id => state.works.filter(w => w.p === id).length;
  $('#projects').replaceChildren(...state.projects.map((p, i) => h('li', { class: 'row' },
    h('div', { class: 'grow' }, h('b', {}, p.name), h('p', {}, p.kind + ' · ' + plural(count(p.id), 'work')), h('p', {}, p.blurb), h('div', { class: 'tags' }, (p.tags || []).map(t => h('span', {}, t)))),
    h('div', { class: 'row-actions' },
      h('button', { type: 'button', class: 'btn sm ghost', 'aria-label': 'Move earlier', disabled: i === 0, onclick: () => swap(state.projects, i, i - 1) }, '↑'),
      h('button', { type: 'button', class: 'btn sm ghost', 'aria-label': 'Move later', disabled: i === state.projects.length - 1, onclick: () => swap(state.projects, i, i + 1) }, '↓'),
      h('button', { type: 'button', class: 'btn sm', onclick: () => openProject(p) }, 'Edit'),
      h('button', { type: 'button', class: 'btn sm danger ghost', onclick: () => delProject(p) }, 'Delete')))));
}
function renderClients() {
  $('#clients').replaceChildren(...state.clients.map((c, i) => h('li', { class: 'logo' },
    h('div', { class: 'pic' }, h('img', { src: logoThumb(c), alt: '' })),
    h('b', {}, c.n),
    h('div', { class: 'card-actions' },
      h('button', { type: 'button', 'aria-label': 'Move earlier', disabled: i === 0, onclick: () => swap(state.clients, i, i - 1) }, '←'),
      h('button', { type: 'button', 'aria-label': 'Move later', disabled: i === state.clients.length - 1, onclick: () => swap(state.clients, i, i + 1) }, '→'),
      h('button', { type: 'button', onclick: () => openClient(c) }, 'Edit'),
      h('button', { type: 'button', class: 'del', 'aria-label': 'Delete ' + c.n, onclick: () => delClient(c) }, '✕')))));
}
function swap(arr, i, j) { [arr[i], arr[j]] = [arr[j], arr[i]]; refresh(); }
function moveWork(a, b) { const i = state.works.indexOf(a), j = state.works.indexOf(b); if (i > -1 && j > -1) swap(state.works, i, j); }

/* ---------- works ---------- */
const dlgWork = $('#dlg-work');
let draft = null;   // { orig, imgs, previewUrl }
function showDraftImage(url) { const im = $('#dz-img'); im.hidden = !url; if (url) im.src = url; $('#dz-hint').firstChild.textContent = url ? 'Replace image: drop a new one or ' : 'Drop an image here or '; }
function openWork(w) {
  draft = { orig: w || null, imgs: null, url: null };
  $('#dlg-work-title').textContent = w ? 'Edit work' : 'Add work';
  $('#w-t').value = w ? w.t : ''; $('#w-a').value = w ? w.a : '';
  const ps = $('#w-p'); ps.replaceChildren(...state.projects.map(p => h('option', { value: p.id }, p.name)));
  ps.value = w ? w.p : (filter.project !== 'all' ? filter.project : (state.projects[0] || {}).id);
  $('#w-c').value = w ? w.c : 'social'; $('#w-err').textContent = ''; $('#file').value = '';
  showDraftImage(w ? workThumb(w) : null);
  dlgWork.showModal();
}
async function takeWorkFile(file) {
  if (!file) return;
  $('#w-err').textContent = '';
  try {
    const imgs = await makeWorkImages(file);
    if (draft.url) URL.revokeObjectURL(draft.url);
    draft.imgs = imgs; draft.url = URL.createObjectURL(imgs.sm);
    showDraftImage(draft.url);
    const kb = Math.round((imgs.sm.size + imgs.lg.size) / 1024);
    $('#w-err').textContent = ''; $('#dz-hint').title = kb + ' KB after resizing';
  } catch (e) { $('#w-err').textContent = e.message; }
}
$('#file').addEventListener('change', e => takeWorkFile(e.target.files[0]));
function dropzone(el, take) {
  el.addEventListener('dragover', e => { e.preventDefault(); el.classList.add('over'); });
  el.addEventListener('dragleave', () => el.classList.remove('over'));
  el.addEventListener('drop', e => { e.preventDefault(); el.classList.remove('over'); take(e.dataTransfer.files[0]); });
}
dropzone($('#dz'), takeWorkFile);
$('#w-cancel').addEventListener('click', () => closeWork());
function closeWork() { if (draft && draft.url) URL.revokeObjectURL(draft.url); draft = null; dlgWork.close(); }
$('#form-work').addEventListener('submit', ev => {
  ev.preventDefault();
  const t = $('#w-t').value.trim(), a = $('#w-a').value.trim(), p = $('#w-p').value, c = $('#w-c').value, o = draft.orig;
  if (!o && !draft.imgs) { $('#w-err').textContent = 'Choose an image first.'; return; }
  if (!t || !a) { $('#w-err').textContent = 'Title and description are required.'; return; }
  const im = draft.imgs;
  if (o) {
    Object.assign(o, { t, a, p, c });
    if (im) {
      const oldPaths = workPaths(o); o.w = im.w; o.h = im.h; if (im.ext === 'webp') delete o.e; else o.e = im.ext;
      pendingWork.set(o.f, { sm: im.sm, lg: im.lg });
      workPaths(o).forEach((path, i) => previews.set(path, URL.createObjectURL(i ? im.lg : im.sm)));
      oldPaths.forEach(x => { if (!workPaths(o).includes(x)) previews.delete(x); });
    }
  } else {
    const used = new Set([...state.works.map(w => w.f), ...base.data.works.map(w => w.f)]);
    let f = (slug(p + '-' + t) || p + '-' + uid()); while (used.has(f)) f += '-' + uid();
    const w = { f, t, c, p, a, w: im.w, h: im.h }; if (im.ext !== 'webp') w.e = im.ext;
    const first = state.works.findIndex(x => x.p === p);
    state.works.splice(first < 0 ? state.works.length : first, 0, w);
    pendingWork.set(f, { sm: im.sm, lg: im.lg });
    workPaths(w).forEach((path, i) => previews.set(path, URL.createObjectURL(i ? im.lg : im.sm)));
  }
  closeWork(); refresh();
});
function delWork(w) {
  if (!confirm(`Delete “${w.t}” and its image files?\n\nThis only takes effect when you press Publish.`)) return;
  state.works.splice(state.works.indexOf(w), 1); pendingWork.delete(w.f); refresh();
}
$('#add-work').addEventListener('click', () => openWork(null));
$('#f-project').addEventListener('change', e => { filter.project = e.target.value; renderWorks(); });
$('#f-q').addEventListener('input', e => { filter.q = e.target.value; renderWorks(); });

/* ---------- projects ---------- */
const dlgProject = $('#dlg-project'); let editingProject = null;
function openProject(p) {
  editingProject = p || null;
  $('#dlg-project-title').textContent = p ? 'Edit project' : 'Add project';
  $('#p-name').value = p ? p.name : ''; $('#p-kind').value = p ? p.kind : ''; $('#p-tags').value = p ? (p.tags || []).join(', ') : ''; $('#p-blurb').value = p ? p.blurb : '';
  $('#p-err').textContent = ''; dlgProject.showModal();
}
$('#p-cancel').addEventListener('click', () => dlgProject.close());
$('#form-project').addEventListener('submit', ev => {
  ev.preventDefault();
  const v = { name: $('#p-name').value.trim(), kind: $('#p-kind').value.trim(), tags: $('#p-tags').value.split(',').map(s => s.trim()).filter(Boolean), blurb: $('#p-blurb').value.trim() };
  if (!v.name || !v.kind || !v.blurb) { $('#p-err').textContent = 'Name, kind and description are required.'; return; }
  if (editingProject) Object.assign(editingProject, v);
  else {
    let id = slug(v.name) || 'project-' + uid(); while (state.projects.some(p => p.id === id)) id += '-' + uid();
    state.projects.push({ id, name: v.name, kind: v.kind, tags: v.tags, blurb: v.blurb });
  }
  dlgProject.close(); refresh();
});
function delProject(p) {
  const n = state.works.filter(w => w.p === p.id).length;
  if (n) { alert(`“${p.name}” still has ${plural(n, 'work')}. Move or delete them first.`); return; }
  if (!confirm(`Delete the project “${p.name}”?`)) return;
  state.projects.splice(state.projects.indexOf(p), 1); refresh();
}
$('#add-project').addEventListener('click', () => openProject(null));

/* ---------- clients ---------- */
const dlgClient = $('#dlg-client'); let editingClient = null, logoDraft = null;
function showLogo(url) { const im = $('#cdz-img'); im.hidden = !url; if (url) im.src = url; }
function openClient(c) {
  editingClient = c || null; logoDraft = null;
  $('#c-name').value = c ? c.n : ''; $('#c-err').textContent = ''; $('#cfile').value = '';
  showLogo(c ? logoThumb(c) : null); dlgClient.showModal();
}
async function takeLogo(file) {
  if (!file) return; $('#c-err').textContent = '';
  try { const l = await makeLogo(file); if (logoDraft) URL.revokeObjectURL(logoDraft.url); logoDraft = { ...l, url: URL.createObjectURL(l.blob) }; showLogo(logoDraft.url); }
  catch (e) { $('#c-err').textContent = e.message; }
}
$('#cfile').addEventListener('change', e => takeLogo(e.target.files[0]));
dropzone($('#cdz'), takeLogo);
$('#c-cancel').addEventListener('click', () => dlgClient.close());
$('#form-client').addEventListener('submit', ev => {
  ev.preventDefault();
  const n = $('#c-name').value.trim();
  if (!n) { $('#c-err').textContent = 'Enter the client name.'; return; }
  if (!editingClient && !logoDraft) { $('#c-err').textContent = 'Choose a logo image.'; return; }
  let c = editingClient;
  if (!c) { c = { n, f: '' }; state.clients.push(c); }
  c.n = n;
  if (logoDraft) {
    const oldF = c.f, stem = oldF ? oldF.replace(/\.[^.]+$/, '') : (slug(n) || 'client-' + uid());
    let f = stem + '.' + logoDraft.ext;
    if (!oldF) { const used = new Set([...state.clients.map(x => x.f), ...base.data.clients.map(x => x.f)]); while (used.has(f)) f = stem + '-' + uid() + '.' + logoDraft.ext; }
    if (oldF && oldF !== f) { pendingLogo.delete(oldF); previews.delete('assets/img/clients/' + oldF); }
    c.f = f; pendingLogo.set(f, logoDraft.blob); previews.set(logoPath(c), URL.createObjectURL(logoDraft.blob));
  }
  dlgClient.close(); refresh();
});
function delClient(c) {
  if (!confirm(`Remove “${c.n}” from the client strip?`)) return;
  state.clients.splice(state.clients.indexOf(c), 1); pendingLogo.delete(c.f); refresh();
}
$('#add-client').addEventListener('click', () => openClient(null));

/* ---------- publish (one atomic commit) ---------- */
async function pool(items, n, fn) {
  const out = new Array(items.length); let next = 0;
  await Promise.all(Array.from({ length: Math.min(n, items.length) }, async () => { while (next < items.length) { const i = next++; out[i] = await fn(items[i], i); } }));
  return out;
}
async function publish() {
  const btn = $('#publish'); btn.disabled = true;
  const ch = changes(), message = 'Admin: ' + ch.parts.join(', ');
  try {
    say('info', 'Checking the site is unchanged…');
    const ref = await gh(`/repos/${S.repo}/git/ref/heads/${S.branch}`), head = ref.object.sha;
    if (head !== base.sha) {
      const latest = await gh(`/repos/${S.repo}/contents/${DATA_PATH}?ref=${head}`, { raw: true });
      if (latest !== base.text) throw new Error('The site data was changed somewhere else since you opened this page. Reload to get the latest, then redo your changes.');
    }
    const commit = await gh(`/repos/${S.repo}/git/commits/${head}`);
    const tree = await gh(`/repos/${S.repo}/git/trees/${commit.tree.sha}?recursive=1`);
    const existing = new Set(tree.tree.map(t => t.path));

    const text = serialize(state);
    const adds = [{ path: DATA_PATH, content: text, encoding: 'utf-8' }];
    const live = new Set();
    for (const w of state.works) workPaths(w).forEach(p => live.add(p));
    for (const c of state.clients) live.add(logoPath(c));
    for (const [f, im] of pendingWork) { const w = state.works.find(x => x.f === f); if (w) workPaths(w).forEach((p, i) => adds.push({ path: p, blob: i ? im.lg : im.sm })); }
    for (const [f, blob] of pendingLogo) { const c = state.clients.find(x => x.f === f); if (c) adds.push({ path: logoPath(c), blob }); }
    const was = new Set();
    for (const w of base.data.works) workPaths(w).forEach(p => was.add(p));
    for (const c of base.data.clients) was.add(logoPath(c));
    const removals = [...was].filter(p => !live.has(p) && existing.has(p));

    let done = 0; const total = adds.length;
    say('info', `Uploading ${plural(total, 'file')}…`);
    const shas = await pool(adds, 4, async a => {
      let body;
      if (a.blob) body = { content: b64.enc(await a.blob.arrayBuffer()), encoding: 'base64' }; else body = { content: a.content, encoding: a.encoding };
      const r = await gh(`/repos/${S.repo}/git/blobs`, { method: 'POST', body });
      say('info', `Uploading files… ${++done}/${total}`); return r.sha;
    });
    const entries = adds.map((a, i) => ({ path: a.path, mode: '100644', type: 'blob', sha: shas[i] }))
      .concat(removals.map(path => ({ path, mode: '100644', type: 'blob', sha: null })));
    say('info', 'Saving…');
    const newTree = await gh(`/repos/${S.repo}/git/trees`, { method: 'POST', body: { base_tree: commit.tree.sha, tree: entries } });
    const nc = await gh(`/repos/${S.repo}/git/commits`, { method: 'POST', body: { message, tree: newTree.sha, parents: [head] } });
    await gh(`/repos/${S.repo}/git/refs/heads/${S.branch}`, { method: 'PATCH', body: { sha: nc.sha, force: false } });

    base = { text, sha: nc.sha, data: clone(state) }; pendingWork.clear(); pendingLogo.clear();
    refresh();
    say('ok', h('b', {}, 'Published. '), 'The live site updates in about a minute. ',
      h('a', { href: `https://github.com/${S.repo}/actions`, target: '_blank', rel: 'noopener' }, 'Watch the deploy'), ' · ',
      h('a', { href: '../', target: '_blank', rel: 'noopener' }, 'Open the site'));
  } catch (e) {
    say('bad', explain(e)); renderMeta();
  }
}
$('#publish').addEventListener('click', publish);

/* ---------- tabs, lock, leaving ---------- */
document.querySelectorAll('.tabs button').forEach(b => b.addEventListener('click', () => {
  document.querySelectorAll('.tabs button').forEach(x => x.setAttribute('aria-selected', String(x === b)));
  for (const t of ['works', 'projects', 'clients']) $('#tab-' + t).hidden = t !== b.dataset.tab;
}));
$('#lock').addEventListener('click', () => { if (!isDirty() || confirm('You have unpublished changes. Lock anyway and lose them?')) { window.onbeforeunload = null; location.reload(); } });
window.addEventListener('beforeunload', e => { if (isDirty()) { e.preventDefault(); e.returnValue = ''; } });

/* ---------- sign-in ---------- */
async function enter() {
  $('#login').hidden = true; $('#app').hidden = false;
  say('info', 'Loading your site…');
  try { await load(); quiet(); refresh(); } catch (e) { say('bad', explain(e)); }
}
$('#setup').addEventListener('submit', async ev => {
  ev.preventDefault();
  const err = $('#setup-err'); err.textContent = '';
  const token = $('#tok').value.trim(), repo = $('#repo').value.trim().replace(/^https?:\/\/github\.com\//, '').replace(/\.git$/, '').replace(/\/$/, '');
  if (!/^[\w.-]+\/[\w.-]+$/.test(repo)) { err.textContent = 'Repository should look like owner/name.'; return; }
  const btn = ev.submitter; if (btn) btn.disabled = true;
  try {
    Object.assign(S, { token, repo }); await connect();
    const rec = await seal(token, S.repo, $('#pass1').value);
    if (!store.set(rec)) say('info', 'This browser would not save the encrypted token, so you will sign in again next visit.');
    await enter();
  } catch (e) { err.textContent = explain(e); } finally { if (btn) btn.disabled = false; }
});
$('#unlock').addEventListener('submit', async ev => {
  ev.preventDefault();
  const err = $('#unlock-err'); err.textContent = '';
  const rec = store.get(), btn = ev.submitter; if (btn) btn.disabled = true;
  try {
    let token;
    try { token = await unseal(rec, $('#pass2').value); } catch { err.textContent = 'Wrong passphrase.'; return; }
    Object.assign(S, { token, repo: rec.repo }); await connect(); await enter();
  } catch (e) { err.textContent = explain(e); } finally { if (btn) btn.disabled = false; }
});
$('#forget').addEventListener('click', () => { if (confirm('Remove the saved token from this browser? You will need to paste it again.')) { store.del(); location.reload(); } });

(function init() {
  if (!(window.crypto && crypto.subtle)) { document.body.textContent = 'This page needs a secure (https) browser context.'; return; }
  $('#login').hidden = false;
  if (store.get()) $('#unlock').hidden = false; else $('#setup').hidden = false;
})();
})();
