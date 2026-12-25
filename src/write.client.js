import { register } from '/write/login.js';
const $ = (s) => document.querySelector(s);
const el = (tag, props = {}, ...kids) => { const n = Object.assign(document.createElement(tag), props); n.append(...kids.filter((k) => k != null)); return n; };
async function api(path, opt = {}) {
  const r = await fetch('/api/' + path, { ...opt, ...(opt.json ? { body: JSON.stringify(opt.json), headers: { 'content-type': 'application/json' } } : {}) });
  const d = await r.json().catch(() => ({}));
  if (r.status === 401) { location.reload(); throw new Error('Signed out.'); }
  if (!r.ok) throw new Error(d.error || 'That didn’t work. Try again.');
  return d;
}
const say = (t) => { const m = $('#message'); m.textContent = t || ''; m.hidden = !t; if (t) m.scrollIntoView({ block: 'nearest' }); };
const NAMES = { bluesky: 'Bluesky', mastodon: 'Mastodon' };
const ALL = { ...NAMES, instagram: 'Instagram' };

// Tabs
const TABS = ['write', 'posts', 'settings'];
function tab(name) {
  for (const t of TABS) { $('#p-' + t).hidden = t !== name; $('#t-' + t).setAttribute('aria-selected', t === name); $('#t-' + t).tabIndex = t === name ? 0 : -1; }
  history.replaceState(null, '', name === 'write' ? '/write' : '/write?tab=' + name);
  if (name === 'posts') loadPosts(true);
  if (name === 'settings') loadSettings();
}
TABS.forEach((t, i) => {
  $('#t-' + t).onclick = () => { say(); tab(t); };
  $('#t-' + t).onkeydown = (e) => { const d = { ArrowRight: 1, ArrowLeft: -1 }[e.key]; if (d) { const n = TABS[(i + d + 3) % 3]; tab(n); $('#t-' + n).focus(); } };
});

// Composer
let editing = null; // { id, status }
let photos = []; // { src, small, w, h, alt, preview, wait }
let connected = {};
let dirty = false;
let newId = crypto.randomUUID();
const KEY = 'write:unsaved';
const fields = { title: $('#title'), body: $('#body'), label: $('#label') };
const boxes = { bluesky: $('#bluesky'), mastodon: $('#mastodon') };

const data = (status) => ({
  title: fields.title.value.trim(), body: fields.body.value.trim(), label: photos.length ? fields.label.value.trim() : '', status,
  photos: photos.map(({ src, small, w, h, alt, gallery }) => ({ src, small, w, h, alt, ...(gallery === false ? { gallery } : {}) })),
  crosspost: Object.keys(boxes).filter((k) => boxes[k].checked),
});

function drawPhotos() {
  $('#photos').replaceChildren(...photos.map((p, i) => {
    const alt = el('textarea', { rows: 2, value: p.alt || '', placeholder: 'Describe this photo', ariaLabel: `Description for photo ${i + 1}` });
    alt.oninput = () => { p.alt = alt.value; changed(); };
    const move = (d) => { photos.splice(i + d, 0, photos.splice(i, 1)[0]); drawPhotos(); changed(); };
    return el('div', { className: 'shot' + (p.wait ? ' wait' : '') }, el('img', { src: p.preview || p.small, alt: '' }), alt, el('div', {},
      el('button', { type: 'button', textContent: 'Back', ariaLabel: `Move photo ${i + 1} back`, disabled: i === 0, onclick: () => move(-1) }),
      el('button', { type: 'button', textContent: 'Next', ariaLabel: `Move photo ${i + 1} forward`, disabled: i === photos.length - 1, onclick: () => move(1) }),
      el('button', { type: 'button', textContent: 'Remove', ariaLabel: `Remove photo ${i + 1}`, onclick: () => { photos.splice(i, 1); drawPhotos(); changed(); } })));
  }));
  $('#album').hidden = !photos.length;
}

async function shrink(bitmap, w, h, limit) {
  const k = Math.min(1, w / bitmap.width, h / bitmap.height);
  const c = el('canvas', { width: Math.round(bitmap.width * k), height: Math.round(bitmap.height * k) });
  const x = c.getContext('2d'); x.imageSmoothingQuality = 'high'; x.fillStyle = '#fff'; x.fillRect(0, 0, c.width, c.height); x.drawImage(bitmap, 0, 0, c.width, c.height);
  for (let q = 0.86; ; q -= 0.08) { const b = await new Promise((ok) => c.toBlob(ok, 'image/jpeg', q)); if (b.size <= limit || q < 0.4) return { b, w: c.width, h: c.height }; }
}
async function addFiles(files) {
  const list = [...files].filter((f) => f.type.startsWith('image/') || /\.hei[cf]$/i.test(f.name));
  await Promise.all(list.map(async (f) => {
    const p = { alt: '', preview: URL.createObjectURL(f), wait: true };
    photos.push(p); drawPhotos();
    try {
      const im = await createImageBitmap(f).catch(() => { throw new Error(`This browser can’t open ${f.name}. Try a JPEG.`); });
      const full = await shrink(im, 2000, 2000, 4e6), small = await shrink(im, 1000, 1400, 9e5);
      const form = new FormData(); form.append('full', full.b, 'full.jpg'); form.append('small', small.b, 'small.jpg'); form.append('w', full.w); form.append('h', full.h);
      Object.assign(p, await api('media', { method: 'POST', body: form }));
      p.wait = false;
    } catch (e) { photos = photos.filter((x) => x !== p); say(e.message); }
    drawPhotos(); changed();
  }));
}
$('#files').onchange = (e) => { addFiles(e.target.files); e.target.value = ''; };
document.addEventListener('paste', (e) => { if (!$('#p-write').hidden && e.clipboardData.files.length) { e.preventDefault(); addFiles(e.clipboardData.files); } });
document.addEventListener('dragover', (e) => { if (e.dataTransfer.types.includes('Files')) e.preventDefault(); });
document.addEventListener('drop', (e) => { if (e.dataTransfer.files.length) { e.preventDefault(); tab('write'); addFiles(e.dataTransfer.files); } });

let timer, seq = 0;
function changed() {
  dirty = true;
  if (!editing) try { localStorage.setItem(KEY, JSON.stringify({ ...data('draft'), id: newId })); } catch {}
  clearTimeout(timer); timer = setTimeout(preview, 350);
}
async function preview() {
  const n = ++seq; const d = data('draft');
  const empty = !d.title && !d.body && !d.photos.length;
  $('#looks').hidden = empty;
  if (empty) { for (const s in NAMES) $('#c-' + s).textContent = connected[s]?.connected ? '@' + connected[s].handle : 'Not Connected'; return; }
  const r = await api('preview', { method: 'POST', json: d }).catch(() => null);
  if (!r || n !== seq) return;
  for (const s in NAMES) $('#c-' + s).textContent = connected[s]?.connected ? (!r[s].whole ? 'Opening and a Link' : r[s].posts.length > 1 ? `Thread of ${r[s].posts.length}` : `${r[s].posts[0].count} of ${r[s].limit}`) : 'Not Connected';
  const pics = (n) => (n ? el('small', { textContent: `With ${n} photo${n > 1 ? 's' : ''}` }) : null);
  $('#look').replaceChildren(...Object.entries(r).map(([s, v]) => el('div', {}, el('b', { textContent: NAMES[s] }),
    ...v.posts.map((o) => el('div', { className: 'one' }, o.text ? el('p', { textContent: o.text }) : null, pics(o.photos))),
    v.whole ? null : el('small', { textContent: 'Too long for a thread, so it opens there and links here.' }))));
}
for (const f of Object.values(fields)) f.oninput = changed;
for (const [k, b] of Object.entries(boxes)) b.onchange = () => { try { localStorage.setItem('to:' + k, b.checked ? 1 : 0); } catch {} changed(); };

function load(p) {
  fields.title.value = p?.title || ''; fields.body.value = p?.body || ''; fields.label.value = p?.label || '';
  photos = (p?.photos || []).map((x) => ({ ...x }));
  const live = editing?.status === 'published';
  for (const k in boxes) { let on = '1'; try { on = localStorage.getItem('to:' + k) ?? '1'; } catch {} boxes[k].checked = !!connected[k]?.connected && !live && (p && editing ? p.crosspost.includes(k) : on === '1'); boxes[k].disabled = !connected[k]?.connected || live; }
  $('#publish').textContent = live ? 'Update' : 'Publish'; $('#draft').hidden = live; $('#cancel').hidden = !editing; $('#saved').textContent = '';
  drawPhotos(); dirty = false; preview();
}
const clear = () => { editing = null; newId = crypto.randomUUID(); try { localStorage.removeItem(KEY); } catch {} load(null); };
$('#cancel').onclick = () => { if (!dirty || confirm('Leave without saving your changes?')) { clear(); say(); } };

async function save(status) {
  if (photos.some((p) => p.wait)) return say('Photos are still uploading.');
  const buttons = [$('#publish'), $('#draft')];
  buttons.forEach((b) => { b.disabled = true; });
  try {
    const d = data(status);
    const p = editing ? await api('posts/' + editing.id, { method: 'PATCH', json: editing.status === 'published' ? { ...d, crosspost: undefined, status: undefined } : d }) : await api('posts', { method: 'POST', json: { ...d, id: newId } });
    if (status === 'draft') { editing = { id: p.id, status: 'draft' }; try { localStorage.removeItem(KEY); } catch {} dirty = false; $('#cancel').hidden = false; $('#saved').textContent = 'Draft saved.'; say(); } else {
      const was = editing?.status === 'published';
      clear(); const m = $('#message'); m.replaceChildren(was ? 'Updated. ' : 'Published. ', el('a', { href: p.path, textContent: 'View It' })); m.hidden = false; m.scrollIntoView({ block: 'nearest' });
    }
  } catch (e) { say(e.message); }
  buttons.forEach((b) => { b.disabled = false; });
}
$('#form').onsubmit = (e) => { e.preventDefault(); save('published'); };
$('#draft').onclick = () => save('draft');
document.addEventListener('keydown', (e) => { if ((e.metaKey || e.ctrlKey) && e.key === 'Enter' && !$('#p-write').hidden) { e.preventDefault(); save('published'); } });
addEventListener('beforeunload', (e) => { if (dirty && editing) e.preventDefault(); });

// Posts
let offset = 0;
const STATUS = { sent: 'Posted', failed: 'Failed', held: 'Held (Test Site)', sending: 'Sending' };
function item(p) {
  const plain = p.body.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
  const status = p.crossposts.map((c) => el('span', {}, `${ALL[c.service]}: `, c.url ? el('a', { href: c.url, target: '_blank', rel: 'noopener', textContent: STATUS[c.status] }) : STATUS[c.status], c.status === 'failed' ? ` (${c.error}) ` : ' '));
  const retry = p.crossposts.filter((c) => c.status === 'failed').map((c) => c.service);
  const n = el('div', { className: 'item' },
    el('h3', { textContent: p.title || plain.slice(0, 90) || p.label || 'Photo' }),
    el('p', { className: 'hint', textContent: `${p.status === 'draft' ? 'Draft' : new Date(p.published_at).toLocaleDateString('en-US', { dateStyle: 'long' })}${p.photos.length ? ` · ${p.photos.length} photo${p.photos.length > 1 ? 's' : ''}` : ''}` }),
    status.length ? el('p', { className: 'hint' }, ...status) : null,
    el('div', { className: 'row' },
      el('button', { className: 'btn', textContent: 'Edit', onclick: () => { if (dirty && (fields.body.value || photos.length) && !confirm('Replace what you’re writing now?')) return; say(); editing = { id: p.id, status: p.status }; load(p); tab('write'); fields.body.focus(); } }),
      p.status === 'published' ? el('a', { className: 'btn', href: p.path, textContent: 'View' }) : null,
      retry.length ? el('button', { className: 'btn', textContent: 'Retry', onclick: async (e) => { e.target.disabled = true; try { n.replaceWith(item(await api(`posts/${p.id}/crosspost`, { method: 'POST', json: { services: retry } }))); } catch (x) { say(x.message); } } }) : null,
      el('button', { className: 'btn', textContent: 'Delete', onclick: async () => { if (!confirm('Delete this post from winnick.io? Copies on other networks stay up.')) return; try { await api('posts/' + p.id, { method: 'DELETE' }); if (editing?.id === p.id) clear(); n.remove(); } catch (x) { say(x.message); } } })));
  return n;
}
async function loadPosts(fresh) {
  try {
    if (fresh) { offset = 0; const [d, p] = await Promise.all([api('posts?status=draft&limit=50'), api('posts?limit=25')]); $('#list').replaceChildren(...[...d.posts, ...p.posts].map(item)); offset = p.posts.length; $('#more').hidden = p.posts.length < 25; } else { const p = await api(`posts?limit=25&offset=${offset}`); $('#list').append(...p.posts.map(item)); offset += p.posts.length; $('#more').hidden = p.posts.length < 25; }
  } catch (e) { say(e.message); }
}
$('#more').onclick = () => loadPosts(false);

// Settings
async function getAccounts() { connected = await api('accounts'); $('#held').hidden = connected.live; $('#igx').checked = !!connected.instagram?.crosspost; }
$('#igx').onchange = async (e) => { try { await api('accounts/instagram', { method: 'PUT', json: { crosspost: e.target.checked } }); } catch (x) { e.target.checked = !e.target.checked; say(x.message); } };
function drawAccounts() {
  const off = (s) => el('div', {}, el('p', { textContent: `Connected as @${connected[s].handle}.` }), el('div', { className: 'row' }, el('button', { className: 'btn', textContent: 'Disconnect', onclick: async () => { if (!confirm(`Stop posting to ${NAMES[s]}?`)) return; await api('accounts/' + s, { method: 'DELETE' }).catch((e) => say(e.message)); await getAccounts(); drawAccounts(); load(null); } })));
  const h = el('input', { placeholder: 'winnick.io', value: 'winnick.io', autocomplete: 'username', ariaLabel: 'Bluesky handle' });
  const pw = el('input', { type: 'password', placeholder: 'App password', autocomplete: 'off', ariaLabel: 'Bluesky app password' });
  const b = el('form', { onsubmit: async (e) => { e.preventDefault(); try { await api('accounts/bluesky', { method: 'PUT', json: { handle: h.value, password: pw.value } }); await getAccounts(); drawAccounts(); if (!editing && !dirty) load(null); say('Bluesky is connected.'); } catch (x) { say(x.message); } } },
    el('p', { className: 'hint' }, 'Make an app password in ', el('a', { href: 'https://bsky.app/settings/app-passwords', target: '_blank', rel: 'noopener', textContent: 'Bluesky’s Settings' }), ', then paste it here. It’s stored encrypted.'), h, pw, el('button', { className: 'btn', textContent: 'Connect' }));
  $('#s-bluesky').replaceChildren(connected.bluesky.connected ? off('bluesky') : b);
  const sv = el('input', { value: 'mastodon.social', ariaLabel: 'Mastodon server', autocomplete: 'off' });
  $('#s-mastodon').replaceChildren(connected.mastodon.connected ? off('mastodon') : el('form', { onsubmit: async (e) => { e.preventDefault(); try { location.href = (await api('accounts/mastodon', { method: 'PUT', json: { server: sv.value } })).url; } catch (x) { say(x.message); } } }, el('p', { className: 'hint', textContent: 'You’ll approve this on Mastodon, then come back here.' }), sv, el('button', { className: 'btn', textContent: 'Connect' })));
}
async function drawTokens(fresh) {
  const { tokens } = await api('tokens');
  const name = el('input', { placeholder: 'iPhone', ariaLabel: 'Device name', maxLength: 80, required: true });
  $('#s-tokens').replaceChildren(
    ...(fresh ? [el('p', { textContent: 'Copy this now. It won’t be shown again.' }), el('code', { className: 'token', textContent: fresh }), el('button', { className: 'btn', textContent: 'Copy', onclick: (e) => navigator.clipboard.writeText(fresh).then(() => { e.target.textContent = 'Copied'; }) })] : []),
    ...tokens.map((t) => el('div', { className: 'item' }, el('h3', { textContent: t.name }), el('p', { className: 'hint', textContent: t.last_used_at ? 'Last used ' + new Date(t.last_used_at).toLocaleDateString() : 'Never used' }), el('div', { className: 'row' }, el('button', { className: 'btn', textContent: 'Remove', onclick: async () => { if (confirm(`Remove ${t.name}? It won’t be able to post.`)) { await api('tokens/' + t.id, { method: 'DELETE' }); drawTokens(); } } })))),
    el('form', { onsubmit: async (e) => { e.preventDefault(); try { drawTokens((await api('tokens', { method: 'POST', json: { name: name.value } })).token); } catch (x) { say(x.message); } } }, name, el('button', { className: 'btn', textContent: 'Create Token' })));
}
const loadSettings = async () => { try { await getAccounts(); drawAccounts(); await drawTokens(); } catch (e) { say(e.message); } };
$('#addkey').onclick = () => register().then(() => say('Passkey added.'), (e) => say(e.name === 'NotAllowedError' ? 'Cancelled.' : e.name === 'InvalidStateError' ? 'This device already has a passkey here.' : e.message));
$('#signout').onclick = async () => { await fetch('/passkey/logout', { method: 'POST' }); location.href = '/write'; };

// Start
const q = new URLSearchParams(location.search);
await getAccounts().catch((e) => say(e.message));
let kept = null; try { kept = JSON.parse(localStorage.getItem(KEY)); } catch {}
load(kept);
if (kept?.id) { newId = kept.id; dirty = true; }
tab(TABS.includes(q.get('tab')) ? q.get('tab') : 'write');
if (q.get('message')) say(q.get('message'));
