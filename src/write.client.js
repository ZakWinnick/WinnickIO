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
const NAMES = { bluesky: 'Bluesky', mastodon: 'Mastodon', x: 'X' };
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
let clips = []; // { type, src, poster, w, h, seconds, bytes, alt, preview, wait }
let connected = {};
let dirty = false;
let newId = crypto.randomUUID();
const KEY = 'write:unsaved';
const fields = { title: $('#title'), body: $('#body'), label: $('#label') };
const boxes = { bluesky: $('#bluesky'), mastodon: $('#mastodon'), x: $('#x') };

const data = (status) => ({
  title: fields.title.value.trim(), body: fields.body.value.trim(), label: photos.length ? fields.label.value.trim() : '', status,
  photos: photos.map(({ src, small, w, h, alt, gallery }) => ({ src, small, w, h, alt, ...(gallery === false ? { gallery } : {}) })),
  clips: clips.map(({ type, src, poster, w, h, seconds, bytes, alt }) => ({ type, src, poster, w, h, seconds, bytes, alt })),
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

const clock = (s) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;
function drawClips() {
  $('#clips').replaceChildren(...clips.map((c, i) => {
    const kind = c.type === 'video' ? 'Video' : 'Audio';
    const alt = el('textarea', { rows: 2, value: c.alt || '', placeholder: c.type === 'video' ? 'Describe this video' : 'What’s this recording?', ariaLabel: `Description for ${kind.toLowerCase()} ${i + 1}` });
    alt.oninput = () => { c.alt = alt.value; changed(); };
    const move = (d) => { clips.splice(i + d, 0, clips.splice(i, 1)[0]); drawClips(); changed(); };
    const label = c.wait ? `${c.part || 0}%` : clock(c.seconds || 0);
    c.tag = el('span', { className: 'tag', textContent: label });
    return el('div', { className: 'shot' + (c.wait ? ' wait' : '') },
      c.preview || c.poster ? el('img', { src: c.preview || c.poster, alt: '' }) : el('div', { className: 'wave', textContent: kind }), c.tag, alt, el('div', {},
        el('button', { type: 'button', textContent: 'Back', ariaLabel: `Move ${kind.toLowerCase()} ${i + 1} back`, disabled: i === 0, onclick: () => move(-1) }),
        el('button', { type: 'button', textContent: 'Next', ariaLabel: `Move ${kind.toLowerCase()} ${i + 1} forward`, disabled: i === clips.length - 1, onclick: () => move(1) }),
        el('button', { type: 'button', textContent: 'Remove', ariaLabel: `Remove ${kind.toLowerCase()} ${i + 1}`, onclick: () => { c.stop = true; clips.splice(i, 1); drawClips(); changed(); } })));
  }));
}

/** An MP4 without its location, device and other personal details, plus the video format inside. Sizes stay the same, so nothing else moves. */
export async function tidy(file) {
  const word = (b, i) => String.fromCharCode(b[i], b[i + 1], b[i + 2], b[i + 3]);
  const hide = (b, i) => b.set([0x66, 0x72, 0x65, 0x65], i); // "free": players skip it.
  const drop = ['udta', 'meta', 'uuid'];
  const scan = (b, from, to) => {
    const v = new DataView(b.buffer, b.byteOffset, b.byteLength);
    for (let i = from; i + 8 <= to;) {
      const n = v.getUint32(i); const t = word(b, i + 4);
      if (n < 8 || i + n > to) break;
      if (drop.includes(t)) hide(b, i + 4);
      if (t === 'trak') {
        const m = b.subarray(i, i + n); let kind = '';
        for (let k = 8; k + 16 < m.length; k++) if (word(m, k) === 'hdlr') { kind = word(m, k + 12); break; }
        if (kind === 'meta') hide(b, i + 4); else scan(b, i + 8, i + n);
      }
      i += n;
    }
  };
  const out = []; let codec = ''; let at = 0;
  while (at + 8 <= file.size) {
    const h = new Uint8Array(await file.slice(at, at + 16).arrayBuffer());
    const v = new DataView(h.buffer); const t = word(h, 4);
    let n = v.getUint32(0);
    if (n === 1 && h.length === 16) n = Number(v.getBigUint64(8));
    if (n === 0) n = file.size - at;
    if (n < 8 || at + n > file.size || (at === 0 && t !== 'ftyp')) throw new Error(`${file.name} can’t be read. Try an MP4.`);
    if (t === 'moov') {
      const b = new Uint8Array(await file.slice(at, at + n).arrayBuffer());
      for (let k = 0; k + 4 < b.length && !codec; k++) if (b[k] > 96 && ['avc1', 'avc3', 'hvc1', 'hev1', 'av01', 'vp09', 'apcn', 'apch', 'apcs'].includes(word(b, k))) codec = word(b, k);
      scan(b, 8, b.length); out.push(b);
    } else if (drop.includes(t)) { const b = h.slice(0, 8); hide(b, 4); out.push(b, new Uint8Array(n - 8)); } else out.push(file.slice(at, at + n));
    at += n;
  }
  return { file: new Blob(out), codec };
}

async function sendClip(c, blob, ext) {
  const up = await api('media/clips', { method: 'POST', json: { ext, bytes: blob.size } });
  const parts = []; const total = Math.ceil(blob.size / up.part);
  for (let n = 1; n <= total; n++) {
    for (let t = 1; ; t++) {
      if (c.stop) throw null;
      try { parts.push(await api(`media/clips/part?${new URLSearchParams({ key: up.key, upload: up.upload, n })}`, { method: 'PUT', body: blob.slice((n - 1) * up.part, n * up.part) })); break; } catch (e) { if (t === 5) throw e; await new Promise((ok) => setTimeout(ok, 1500 * t)); }
    }
    c.part = Math.round((n / total) * 100); if (c.tag) c.tag.textContent = `${c.part}%`;
  }
  return api('media/clips/finish', { method: 'POST', json: { key: up.key, upload: up.upload, parts } });
}
async function addClip(f) {
  const mp3 = /\.mp3$/i.test(f.name) || f.type === 'audio/mpeg';
  const type = mp3 || f.type.startsWith('audio/') || /\.m4a$/i.test(f.name) ? 'audio' : 'video';
  const c = { type, alt: '', wait: true, seconds: 0, bytes: f.size };
  clips.push(c); drawClips();
  try {
    const { file, codec } = mp3 ? { file: f } : await tidy(f);
    if (type === 'video' && !/^avc/.test(codec)) throw new Error(`${f.name} won’t play in every browser. Add it from the app, which converts it.`);
    const m = document.createElement(type); m.preload = 'auto'; m.muted = true; m.playsInline = true;
    m.src = URL.createObjectURL(f.type ? f : new Blob([f], { type: 'video/mp4' }));
    await new Promise((ok, no) => { m.onloadeddata = ok; m.onerror = () => no(new Error(`This browser can’t open ${f.name}.`)); });
    c.seconds = Math.round(m.duration) || 0;
    if (type === 'video') {
      c.w = m.videoWidth; c.h = m.videoHeight;
      await new Promise((ok) => { m.onseeked = ok; m.currentTime = Math.min(0.5, m.duration / 2); });
      const im = await createImageBitmap(m);
      const full = await shrink(im, 2000, 2000, 4e6), small = await shrink(im, 1000, 1400, 9e5);
      c.preview = URL.createObjectURL(small.b); drawClips();
      const form = new FormData(); form.append('full', full.b, 'full.jpg'); form.append('small', small.b, 'small.jpg'); form.append('w', full.w); form.append('h', full.h);
      c.poster = (await api('media', { method: 'POST', body: form })).src;
    }
    URL.revokeObjectURL(m.src);
    Object.assign(c, await sendClip(c, file, mp3 ? 'mp3' : type === 'video' ? 'mp4' : 'm4a'));
    c.wait = false;
  } catch (e) { clips = clips.filter((x) => x !== c); if (e) say(e.message); }
  drawClips(); changed();
}

async function shrink(bitmap, w, h, limit) {
  const k = Math.min(1, w / bitmap.width, h / bitmap.height);
  const c = el('canvas', { width: Math.round(bitmap.width * k), height: Math.round(bitmap.height * k) });
  const x = c.getContext('2d'); x.imageSmoothingQuality = 'high'; x.fillStyle = '#fff'; x.fillRect(0, 0, c.width, c.height); x.drawImage(bitmap, 0, 0, c.width, c.height);
  for (let q = 0.86; ; q -= 0.08) { const b = await new Promise((ok) => c.toBlob(ok, 'image/jpeg', q)); if (b.size <= limit || q < 0.4) return { b, w: c.width, h: c.height }; }
}
async function addFiles(files) {
  for (const f of files) if (/^(video|audio)\//.test(f.type) || /\.(mp4|mov|m4a|mp3)$/i.test(f.name)) addClip(f);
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
  const empty = !d.title && !d.body && !d.photos.length && !d.clips.length;
  $('#looks').hidden = empty;
  if (empty) { for (const s in NAMES) $('#c-' + s).textContent = connected[s]?.connected ? '@' + connected[s].handle : 'Not Connected'; return; }
  const r = await api('preview', { method: 'POST', json: d }).catch(() => null);
  if (!r || n !== seq) return;
  for (const s in NAMES) $('#c-' + s).textContent = connected[s]?.connected ? (!r[s].whole ? 'Opening and a Link' : r[s].posts.length > 1 ? `Thread of ${r[s].posts.length}` : `${r[s].posts[0].count} of ${r[s].limit}`) : 'Not Connected';
  const pics = (n) => (n ? el('small', { textContent: `With ${n} photo${n > 1 ? 's' : ''}` }) : null);
  $('#look').replaceChildren(...Object.entries(r).map(([s, v]) => el('div', {}, el('b', { textContent: NAMES[s] }),
    ...v.posts.map((o) => el('div', { className: 'one' }, o.text ? el('p', { textContent: o.text }) : null, pics(o.photos), o.clip != null ? el('small', { textContent: d.clips[o.clip]?.type === 'audio' ? 'With the recording' : 'With the video' }) : null, o.card ? el('small', { textContent: 'With a card that links here' }) : null)),
    v.note ? el('small', { textContent: v.note }) : null,
    v.whole ? null : el('small', { textContent: 'Too long for a thread, so it opens there and links here.' }))));
}
for (const f of Object.values(fields)) f.oninput = changed;
for (const [k, b] of Object.entries(boxes)) b.onchange = () => { try { localStorage.setItem('to:' + k, b.checked ? 1 : 0); } catch {} changed(); };

function load(p) {
  fields.title.value = p?.title || ''; fields.body.value = p?.body || ''; fields.label.value = p?.label || '';
  photos = (p?.photos || []).map((x) => ({ ...x }));
  clips = (p?.clips || []).filter((x) => x.src).map((x) => ({ ...x }));
  const live = editing?.status === 'published';
  for (const k in boxes) { let on = '1'; try { on = localStorage.getItem('to:' + k) ?? '1'; } catch {} boxes[k].checked = !!connected[k]?.connected && !live && (p && editing ? p.crosspost.includes(k) : on === '1'); boxes[k].disabled = !connected[k]?.connected || live; }
  $('#publish').textContent = live ? 'Update' : 'Publish'; $('#draft').hidden = live; $('#cancel').hidden = !editing; $('#saved').textContent = '';
  drawPhotos(); drawClips(); dirty = false; preview();
}
const clear = () => { editing = null; newId = crypto.randomUUID(); try { localStorage.removeItem(KEY); } catch {} load(null); };
$('#cancel').onclick = () => { if (!dirty || confirm('Leave without saving your changes?')) { clear(); say(); } };

async function save(status) {
  if (photos.some((p) => p.wait) || clips.some((c) => c.wait)) return say('Still uploading. Try again in a moment.');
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
const STATUS = { sent: 'Posted', failed: 'Failed', waiting: 'Processing', held: 'Held (Test Site)', sending: 'Sending' };
function item(p) {
  const plain = p.body.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
  const status = p.crossposts.map((c) => el('span', {}, `${ALL[c.service]}: `, c.url ? el('a', { href: c.url, target: '_blank', rel: 'noopener', textContent: STATUS[c.status] }) : STATUS[c.status], c.status === 'failed' ? ` (${c.error}) ` : ' '));
  const retry = p.crossposts.filter((c) => c.status === 'failed').map((c) => c.service);
  const n = el('div', { className: 'item' },
    el('h3', { textContent: p.title || plain.slice(0, 90) || p.label || ({ clip: 'Video', sound: 'Audio' }[p.kind] || 'Photo') }),
    el('p', { className: 'hint', textContent: `${p.status === 'draft' ? 'Draft' : new Date(p.published_at).toLocaleDateString('en-US', { dateStyle: 'long' })}${p.photos.length ? ` · ${p.photos.length} photo${p.photos.length > 1 ? 's' : ''}` : ''}` }),
    status.length ? el('p', { className: 'hint' }, ...status) : null,
    el('div', { className: 'row' },
      el('button', { className: 'btn', textContent: 'Edit', onclick: () => { if (dirty && (fields.body.value || photos.length || clips.length) && !confirm('Replace what you’re writing now?')) return; say(); editing = { id: p.id, status: p.status }; load(p); tab('write'); fields.body.focus(); } }),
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
const off = (s) => el('div', {}, el('p', { textContent: `Connected as @${connected[s].handle}.` }), el('div', { className: 'row' }, el('button', { className: 'btn', textContent: 'Disconnect', onclick: async () => { if (!confirm(`Stop posting to ${NAMES[s]}?`)) return; await api('accounts/' + s, { method: 'DELETE' }).catch((e) => say(e.message)); await getAccounts(); drawAccounts(); load(null); } })));
function drawAccounts() {
  drawX();
  const h = el('input', { placeholder: 'winnick.io', value: 'winnick.io', autocomplete: 'username', ariaLabel: 'Bluesky handle' });
  const pw = el('input', { type: 'password', placeholder: 'App password', autocomplete: 'off', ariaLabel: 'Bluesky app password' });
  const b = el('form', { onsubmit: async (e) => { e.preventDefault(); try { await api('accounts/bluesky', { method: 'PUT', json: { handle: h.value, password: pw.value } }); await getAccounts(); drawAccounts(); if (!editing && !dirty) load(null); say('Bluesky is connected.'); } catch (x) { say(x.message); } } },
    el('p', { className: 'hint' }, 'Make an app password in ', el('a', { href: 'https://bsky.app/settings/app-passwords', target: '_blank', rel: 'noopener', textContent: 'Bluesky’s Settings' }), ', then paste it here. It’s stored encrypted.'), h, pw, el('button', { className: 'btn', textContent: 'Connect' }));
  $('#s-bluesky').replaceChildren(connected.bluesky.connected ? off('bluesky') : b);
  const sv = el('input', { value: 'mastodon.social', ariaLabel: 'Mastodon server', autocomplete: 'off' });
  $('#s-mastodon').replaceChildren(connected.mastodon.connected ? off('mastodon') : el('form', { onsubmit: async (e) => { e.preventDefault(); try { location.href = (await api('accounts/mastodon', { method: 'PUT', json: { server: sv.value } })).url; } catch (x) { say(x.message); } } }, el('p', { className: 'hint', textContent: 'You’ll approve this on Mastodon, then come back here.' }), sv, el('button', { className: 'btn', textContent: 'Connect' })));
}
function drawX() {
  if (connected.x.connected) return $('#s-x').replaceChildren(off('x'));
  const f = { key: 'API Key', secret: 'API Key Secret', token: 'Access Token', tokenSecret: 'Access Token Secret' };
  const boxes = Object.fromEntries(Object.entries(f).map(([k, n]) => [k, el('input', { type: 'password', placeholder: n, ariaLabel: n, autocomplete: 'off' })]));
  $('#s-x').replaceChildren(el('form', { onsubmit: async (e) => { e.preventDefault(); try { await api('accounts/x', { method: 'PUT', json: Object.fromEntries(Object.entries(boxes).map(([k, b]) => [k, b.value])) }); await getAccounts(); drawAccounts(); if (!editing && !dirty) load(null); say('X is connected.'); } catch (x) { say(x.message); } } },
    el('p', { className: 'hint' }, 'In ', el('a', { href: 'https://console.x.com', target: '_blank', rel: 'noopener', textContent: 'X’s Developer Console' }), ', make an app, set it to Read and Write, then create its Access Token. X charges for each post, and more for one with a link. The keys are stored encrypted.'), ...Object.values(boxes), el('button', { className: 'btn', textContent: 'Connect' })));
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
