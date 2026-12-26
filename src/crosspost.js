import { htmlToText, decode, HttpError } from './util.js';
import { getSetting, setSetting, row } from './db.js';
import { seal, unseal } from './auth.js';

export const LIMITS = { bluesky: 300, mastodon: 500, x: 280 };
const URLS = /https?:\/\/[^\s<>"]+[^\s<>".,;:!?)\]}'’]/g;
const seg = new Intl.Segmenter('en', { granularity: 'grapheme' });
const graphemes = (s) => [...seg.segment(s)].map((x) => x.segment);
// X counts every address as 23, bare ones like winnick.io too, and emoji and most non-Latin letters as 2.
const X_URLS = /https?:\/\/[^\s<>"]+[^\s<>".,;:!?)\]}'’]|\b(?:[a-z0-9-]+\.)+(?:com|org|net|io|co|app|dev|gov|edu|me|us|tv|fm|energy|link|social)\b(?:\/[^\s<>"]*[^\s<>".,;:!?)\]}'’])?/gi;
const light = (c) => c <= 0x10ff || (c >= 0x2000 && c <= 0x200d) || (c >= 0x2010 && c <= 0x201f) || (c >= 0x2032 && c <= 0x2037);
const weigh = (s) => graphemes(s.replace(X_URLS, 'x'.repeat(23))).reduce((n, g) => n + (/\p{Extended_Pictographic}|\p{Regional_Indicator}/u.test(g) ? 2 : [...g].reduce((m, c) => m + (light(c.codePointAt(0)) ? 1 : 2), 0)), 0);
export const count = (service, s) => (service === 'x' ? weigh(s) : graphemes(service === 'mastodon' ? s.replace(URLS, 'x'.repeat(23)) : s).length);

function cut(s, max) {
  const g = graphemes(s);
  if (g.length <= max) return s;
  return g.slice(0, max - 1).join('').replace(/\s+\S*$/, '').replace(/[\s.,;:…]+$/, '') + '…';
}

const PHOTOS = { bluesky: 10, mastodon: 4, x: 4 }; // Per post.

/** Why a video or recording can't go to a network as itself. Null when it can. */
function refusal(service, c) {
  if (service === 'bluesky') {
    if (c.type === 'audio') return 'Bluesky doesn’t take audio, so this links to winnick.io.';
    if (c.seconds > 600) return 'Bluesky stops at 10 minutes, so this links to winnick.io.';
    if (c.bytes > 300e6) return 'Bluesky stops at 300 MB, so this links to winnick.io.';
  } else if (service === 'x') {
    if (c.type === 'audio') return 'X doesn’t take audio, so this links to winnick.io.';
    if (c.seconds > 1200) return 'X stops at 20 minutes, so this links to winnick.io.';
  } else if (c.bytes > 99 * 1024 * 1024) return 'Mastodon stops at 99 MB, so this links to winnick.io.';
  return null;
}
const THREAD = 10; // Past this many posts, the first one links to the rest instead.

/** Photos inside the writing, in order. */
const inline = (html) => [...html.matchAll(/<img\b[^>]*>/gi)].map(([t]) => {
  const at = (n) => decode(t.match(new RegExp(`\\s${n}="([^"]*)"`, 'i'))?.[1] || '');
  return { src: at('src'), small: at('srcset').match(/^\/uploads\/\S+/)?.[0] || at('src'), alt: at('alt'), w: +at('width') || undefined, h: +at('height') || undefined };
}).filter((p) => p.src.startsWith('/uploads/'));

/** Swaps the words of some links, keeping every other link in place. */
function relabel(text, links, label) {
  let out = ''; let at = 0; const moved = [];
  for (const l of [...links].sort((a, b) => a.start - b.start)) {
    out += text.slice(at, l.start);
    const t = label(text.slice(l.start, l.end), l.url);
    moved.push({ start: out.length, end: out.length + t.length, url: l.url });
    out += t; at = l.end;
  }
  return { text: out + text.slice(at), links: moved };
}

/** Splits at paragraphs, then sentences, then words, so each part fits. Returns [start, end] pairs. */
function split(text, service) {
  const max = LIMITS[service];
  const parts = [];
  let from = 0;
  while (from < text.length) {
    const fits = (to) => count(service, text.slice(from, to).trimEnd()) <= max;
    if (fits(text.length)) { parts.push([from, text.length]); break; }
    const gaps = [...text.slice(from).matchAll(/\s+/g)].map((m) => ({ at: from + m.index, gap: m[0] })).filter((g) => g.at > from);
    let lo = 0; let hi = gaps.length;
    while (lo < hi) { const mid = (lo + hi) >> 1; if (fits(gaps[mid].at)) lo = mid + 1; else hi = mid; }
    const ok = gaps.slice(0, lo);
    let end;
    if (ok.length) {
      const far = ok.at(-1).at; const half = from + (far - from) * 0.4;
      const late = ok.filter((g) => g.at >= half);
      end = (late.findLast((g) => /\n\s*\n/.test(g.gap)) || late.findLast((g) => /[.!?…]["”’)]*$/.test(text.slice(from, g.at)) || g.gap.includes('\n')) || ok.at(-1)).at;
    } else { // One enormous word.
      const g = graphemes(text.slice(from)); let n = Math.min(g.length, max);
      while (n > 1 && !fits(from + g.slice(0, n).join('').length)) n--;
      end = from + g.slice(0, n).join('').length;
    }
    parts.push([from, end]);
    from = end + text.slice(end).match(/^\s*/)[0].length;
  }
  return parts;
}

/**
 * What a post looks like on another network: { posts: [{ text, links, photos, clip, card }], whole, note }.
 * It goes out as a native post, with no link back. Long writing, extra photos and each video become a thread.
 * A video or recording the network won't take becomes a link here, and note says why.
 * Only writing too long for a sensible thread (whole: false) opens there and links here for the rest.
 */
export function compose(post, service, siteUrl) {
  let { text, links } = htmlToText(post.html, siteUrl);
  if (post.title) {
    const head = post.title + (text ? '\n\n' : '');
    text = head + text;
    links = links.map((l) => ({ ...l, start: l.start + head.length, end: l.end + head.length }));
  }
  // Bare addresses count as links too, so they get a short label on Bluesky.
  for (const m of text.matchAll(URLS)) if (!links.some((l) => m.index < l.end && m.index + m[0].length > l.start)) links.push({ start: m.index, end: m.index + m[0].length, url: m[0] });
  if (service === 'bluesky') {
    ({ text, links } = relabel(text, links, (t) => { if (!/^https?:\/\//.test(t)) return t; const b = t.replace(/^https?:\/\/(www\.)?/, '').replace(/\/$/, ''); return b.length > 40 ? b.slice(0, 39) + '…' : b; }));
  } else {
    // Mastodon has no inline links, so the address follows the words. A name from another
    // network becomes just the address: "@name" there would tag whoever has it on Mastodon.
    // X charges far more for a post with a link, so there a name just loses its @.
    ({ text } = relabel(text, links, (t, url) => (service === 'x' && t.startsWith('@') ? t.slice(1) : t.startsWith('@') || t.replace(/^https?:\/\/|\/$/g, '') === url.replace(/^https?:\/\/|\/$/g, '') ? url : `${t} (${url})`)));
    links = [];
  }
  const photos = [...post.photos, ...inline(post.html)];
  const clips = post.clips || [];
  const left = clips.filter((c) => refusal(service, c));
  const native = (type) => clips.filter((c) => c.type === type && !left.includes(c)).map((clip) => ({ photos: [], clip }));
  const groups = native('video');
  for (let i = 0; i < photos.length; i += PHOTOS[service]) groups.push({ photos: photos.slice(i, i + PHOTOS[service]) });
  groups.push(...native('audio'));
  const note = left.length ? refusal(service, left[0]) : undefined;
  const own = siteUrl + post.path;
  const ask = left[0]?.type === 'audio' ? 'Listen' : 'Watch';
  const before = text;
  // With nothing else to show, Bluesky gets a card. Otherwise the address closes the writing.
  const card = left.length && service === 'bluesky' && !groups.length
    ? { url: own, title: post.title || `${ask} on winnick.io`, description: cut(left[0].alt || '', 280), thumb: left[0].poster ? left[0].poster.replace(/\.jpg$/, '-s.jpg') : '/static/img/zak.jpg' } : undefined;
  if (left.length && !card) {
    const t = service === 'bluesky' ? cut(own.replace(/^https?:\/\//, ''), 60) : own;
    text += `${text ? '\n\n' : ''}${ask}: ${t}`;
    if (service === 'bluesky') links = [...links, { start: text.length - t.length, end: text.length, url: own }];
  }
  const parts = split(text, service);

  if (Math.max(parts.length, groups.length) > THREAD) {
    text = before;
    const url = own;
    const label = service === 'bluesky' ? cut(url.replace(/^https?:\/\//, ''), 60) : url;
    let room = LIMITS[service] - count(service, label) - 2;
    let short = cut(text, room);
    while (count(service, short) > room) short = cut(text, --room);
    const full = short ? `${short}\n\n${label}` : label;
    const kept = links.filter((l) => l.end < short.length);
    if (service === 'bluesky') kept.push({ start: full.length - label.length, end: full.length, url });
    return { whole: false, note, posts: [{ text: full, links: kept, photos: [], ...groups[0] }] };
  }
  const out = parts.map(([a, b]) => {
    const t = text.slice(a, b).trimEnd();
    return { text: t, links: links.filter((l) => l.start < a + t.length && l.end > a).map((l) => ({ start: Math.max(l.start - a, 0), end: Math.min(l.end - a, t.length), url: l.url })) };
  });
  while (out.length < Math.max(groups.length, 1)) out.push({ text: '', links: [] });
  return { whole: true, note, posts: out.map((o, i) => ({ ...o, photos: [], ...groups[i], ...(card && !i ? { card } : {}) })) };
}

export function facets(text, links) {
  const te = new TextEncoder();
  const pos = (i) => te.encode(text.slice(0, i)).length;
  const out = links.map((l) => ({ ...l, f: { $type: 'app.bsky.richtext.facet#link', uri: l.url } }));
  const taken = (s, e) => out.some((o) => s < o.end && e > o.start);
  for (const m of text.matchAll(URLS)) if (!taken(m.index, m.index + m[0].length)) out.push({ start: m.index, end: m.index + m[0].length, f: { $type: 'app.bsky.richtext.facet#link', uri: m[0] } });
  for (const m of text.matchAll(/(^|\s)(#[\p{L}\p{N}_]*\p{L}[\p{L}\p{N}_]*)/gu)) {
    const s = m.index + m[1].length;
    if (!taken(s, s + m[2].length)) out.push({ start: s, end: s + m[2].length, f: { $type: 'app.bsky.richtext.facet#tag', tag: m[2].slice(1) } });
  }
  return out.sort((a, b) => a.start - b.start).map((o) => ({ index: { byteStart: pos(o.start), byteEnd: pos(o.end) }, features: [o.f] }));
}

/** A Bluesky record key made from the post's own id and time, so a retry can't post twice. */
export function recordKey(id, iso) {
  let h = 0;
  for (const c of id) h = (h * 31 + c.charCodeAt(0)) >>> 0;
  let n = (BigInt(Date.parse(iso)) * 1000n + BigInt(h % 1000)) * 1024n + BigInt((h >>> 10) & 1023);
  let s = '';
  for (let i = 0; i < 13; i++) { s = '234567abcdefghijklmnopqrstuvwxyz'[Number(n & 31n)] + s; n >>= 5n; }
  return s;
}

async function call(url, init, name, ms = 25000) {
  const res = await fetch(url, { ...init, signal: AbortSignal.timeout(ms) });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw Object.assign(new Error(`${name}: ${data.message || data.error_description || data.error || res.status}`), { status: res.status, code: data.error });
  return data;
}

const media = async (env, src) => {
  const o = await env.MEDIA.get(src.replace(/^\/(uploads\/)?/, ''));
  if (!o) throw new Error('A photo is missing from storage.');
  return { bytes: await o.arrayBuffer(), type: o.httpMetadata?.contentType || 'image/jpeg' };
};

const bskyLogin = (a) => call(`${a.pds}/xrpc/com.atproto.server.createSession`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ identifier: a.did || a.handle, password: a.password }) }, 'Bluesky');

const pause = (ms) => new Promise((ok) => setTimeout(ok, ms));
/** Still being processed when this run has to end. The next one picks it up. */
class Later extends Error { constructor() { super('Still being processed.'); this.later = true; } }

/**
 * Sends a video to Bluesky's video service in parts, then waits for it to be processed.
 * The job is saved, so another run waits for the same one instead of sending it again.
 */
async function bskyVideo(env, acct, s, clip, { jobs, step, deadline, wait = 4000 }) {
  const V = 'https://video.bsky.app/xrpc/app.bsky.video.';
  let job = jobs.find((j) => j.src === clip.src)?.job;
  if (!job) {
    const key = clip.src.slice(9);
    const { size } = (await env.MEDIA.head(key)) || {};
    if (!size) throw new Error('A video is missing from storage.');
    const pds = s.didDoc?.service?.find((x) => x.id.endsWith('#atproto_pds'))?.serviceEndpoint || acct.pds;
    const q = new URLSearchParams({ aud: `did:web:${new URL(pds).hostname}`, lxm: 'com.atproto.repo.uploadBlob', exp: Math.floor(Date.now() / 1000) + 1800 });
    const { token } = await call(`${acct.pds}/xrpc/com.atproto.server.getServiceAuth?${q}`, { headers: { authorization: `Bearer ${s.accessJwt}` } }, 'Bluesky');
    const auth = { authorization: `Bearer ${token}` };
    const asJson = { ...auth, 'content-type': 'application/json' };
    const up = await call(`${V}startUpload`, { method: 'POST', headers: asJson, body: JSON.stringify({ sizeBytes: size, mimeType: 'video/mp4', name: key.split('/').pop() }) }, 'Bluesky');
    for (let n = 1; n <= up.partCount; n++) {
      const offset = (n - 1) * up.partSizeBytes;
      const bytes = await (await env.MEDIA.get(key, { range: { offset, length: Math.min(up.partSizeBytes, size - offset) } })).arrayBuffer();
      for (let t = 1; ; t++) {
        try { await call(`${V}uploadPart?${new URLSearchParams({ jobId: up.jobId, partNumber: n })}`, { method: 'POST', headers: { ...auth, 'content-type': 'application/octet-stream' }, body: bytes }, 'Bluesky', 120000); break; } catch (e) { if (t === 3 || (e.status >= 400 && e.status < 500 && e.status !== 429)) throw e; await pause(wait * t); }
      }
      await step();
    }
    job = (await call(`${V}finishUpload`, { method: 'POST', headers: asJson, body: JSON.stringify({ jobId: up.jobId }) }, 'Bluesky', 120000)).completedJobId;
    jobs.push({ src: clip.src, job });
    await step(jobs);
  }
  for (;;) {
    const { jobStatus: j } = await call(`${V}getJobStatus?${new URLSearchParams({ jobId: job })}`, {}, 'Bluesky');
    if (j.blob) return j.blob;
    if (j.state === 'JOB_STATE_FAILED') {
      jobs.splice(jobs.findIndex((x) => x.job === job), 1);
      await step(jobs);
      throw new Error(`Bluesky: ${j.message || j.error || 'The video couldn’t be processed.'}`);
    }
    if (Date.now() > deadline) throw new Later();
    await step();
    await pause(wait);
  }
}

/** Streams one big file to Mastodon as a form, without holding it in memory. */
async function mastodonClip(env, acct, clip) {
  const o = await env.MEDIA.get(clip.src.slice(9));
  if (!o) throw new Error('A video or recording is missing from storage.');
  const te = new TextEncoder();
  const edge = `wio-${crypto.randomUUID()}`;
  const head = te.encode(`--${edge}\r\ncontent-disposition: form-data; name="file"; filename="${clip.src.split('/').pop()}"\r\ncontent-type: ${o.httpMetadata?.contentType || 'video/mp4'}\r\n\r\n`);
  const tail = te.encode(`\r\n${clip.alt ? `--${edge}\r\ncontent-disposition: form-data; name="description"\r\n\r\n${clip.alt}\r\n` : ''}--${edge}--\r\n`);
  const { readable, writable } = globalThis.FixedLengthStream ? new FixedLengthStream(head.length + o.size + tail.length) : new TransformStream();
  const sent = (async () => {
    const say = async (b) => { const w = writable.getWriter(); await w.write(b); w.releaseLock(); };
    await say(head);
    await o.body.pipeTo(writable, { preventClose: true });
    await say(tail);
    await writable.close();
  })();
  sent.catch(() => {}); // The request reports the problem.
  return call(`${acct.server}/api/v2/media`, { method: 'POST', headers: { authorization: `Bearer ${acct.token}`, 'content-type': `multipart/form-data; boundary=${edge}` }, body: readable, duplex: 'half' }, 'Mastodon', 300000);
}

/** The Bluesky record for one post of a thread. */
export function bskyRecord(o, images, createdAt, reply, blob) {
  const record = { $type: 'app.bsky.feed.post', text: o.text, createdAt, langs: ['en'], facets: facets(o.text, o.links) };
  if (reply) record.reply = reply;
  const pics = images.map((image, i) => { const { alt, w, h } = o.photos[i]; return { image, alt: alt || '', ...(w && h ? { aspectRatio: { width: w, height: h } } : {}) }; });
  if (pics.length > 4) record.embed = { $type: 'app.bsky.embed.gallery', items: pics.map((p) => ({ $type: 'app.bsky.embed.gallery#image', aspectRatio: { width: 4, height: 3 }, ...p })) };
  else if (pics.length) record.embed = { $type: 'app.bsky.embed.images', images: pics };
  if (o.clip) { const { w, h, alt } = o.clip; record.embed = { $type: 'app.bsky.embed.video', video: blob, ...(alt ? { alt } : {}), ...(w && h ? { aspectRatio: { width: w, height: h } } : {}) }; }
  if (o.card) { const { url: uri, title, description } = o.card; record.embed = { $type: 'app.bsky.embed.external', external: { uri, title, description, ...(blob ? { thumb: blob } : {}) } }; }
  return record;
}

// X signs each request with four keys that belong to the account and don't expire (OAuth 1.0a).
const pct = (s) => encodeURIComponent(s).replace(/[!'()*]/g, (c) => '%' + c.charCodeAt(0).toString(16).toUpperCase());
export async function xSign(a, method, url, { nonce = crypto.randomUUID().replace(/-/g, ''), time = Math.floor(Date.now() / 1000) } = {}) {
  const u = new URL(url);
  const o = { oauth_consumer_key: a.key, oauth_nonce: nonce, oauth_signature_method: 'HMAC-SHA1', oauth_timestamp: String(time), oauth_token: a.token, oauth_version: '1.0' };
  const all = [...Object.entries(o), ...u.searchParams].map(([k, v]) => [pct(k), pct(v)]).sort((p, q) => (p[0] < q[0] ? -1 : p[0] > q[0] ? 1 : p[1] < q[1] ? -1 : 1)).map((p) => p.join('=')).join('&');
  const te = new TextEncoder();
  const k = await crypto.subtle.importKey('raw', te.encode(`${pct(a.secret)}&${pct(a.tokenSecret)}`), { name: 'HMAC', hash: 'SHA-1' }, false, ['sign']);
  o.oauth_signature = btoa(String.fromCharCode(...new Uint8Array(await crypto.subtle.sign('HMAC', k, te.encode([method, pct(u.origin + u.pathname), pct(all)].join('&'))))));
  return 'OAuth ' + Object.entries(o).map(([n, v]) => `${pct(n)}="${pct(v)}"`).join(', ');
}
async function xCall(a, method, path, body, ms = 60000) {
  const url = 'https://api.x.com/2/' + path;
  const form = body instanceof FormData;
  const res = await fetch(url, { method, headers: { authorization: await xSign(a, method, url), ...(body && !form ? { 'content-type': 'application/json' } : {}) }, ...(body ? { body: form ? body : JSON.stringify(body) } : {}), signal: AbortSignal.timeout(ms) });
  const d = await res.json().catch(() => ({}));
  if (!res.ok) {
    const why = d.detail || d.errors?.[0]?.message || d.title || res.status;
    const say = res.status === 402 || /credit/i.test(why) ? 'Out of credits. Add some at console.x.com, then retry.' : res.status === 401 ? 'The keys were turned down. Connect X again in Settings.' : why;
    throw Object.assign(new Error(`X: ${say}`), { status: res.status, copy: /duplicate/i.test(why) });
  }
  return Object.assign(d, { access: res.headers.get('x-access-level') });
}
/** Uploads a photo or video in 4 MB pieces and returns its id. */
async function xMedia(env, a, src, category, step) {
  const key = src.replace(/^\/uploads\//, '');
  const o = await env.MEDIA.head(key);
  if (!o) throw new Error('A photo or video is missing from storage.');
  const type = o.httpMetadata?.contentType || (category === 'tweet_video' ? 'video/mp4' : 'image/jpeg');
  const { data: { id } } = await xCall(a, 'POST', 'media/upload/initialize', { media_type: type, total_bytes: o.size, media_category: type === 'image/gif' ? 'tweet_gif' : category });
  const size = 4 * 1024 * 1024;
  for (let i = 0; i * size < o.size; i++) {
    const bytes = await (await env.MEDIA.get(key, { range: { offset: i * size, length: Math.min(size, o.size - i * size) } })).arrayBuffer();
    for (let t = 1; ; t++) {
      const f = new FormData(); f.append('segment_index', String(i)); f.append('media', new Blob([bytes], { type: 'application/octet-stream' }), 'part');
      try { await xCall(a, 'POST', `media/upload/${id}/append`, f, 120000); break; } catch (e) { if (t === 3 || (e.status >= 400 && e.status < 500 && e.status !== 429)) throw e; await pause(1500 * t); }
    }
    await step();
  }
  await xCall(a, 'POST', `media/upload/${id}/finalize`);
  return id;
}

// Each returns the address of the first post. A retry picks up where the last try stopped:
// Bluesky by asking for the record it would have made, Mastodon from the saved list of parts.
export const send = {
  async bluesky(env, acct, post, list, { again, step, parts = [], deadline, wait }) {
    const s = await bskyLogin(acct);
    const auth = { authorization: `Bearer ${s.accessJwt}` };
    const api = `${acct.pds}/xrpc/com.atproto.repo.`;
    const blob = async (src) => {
      const m = await media(env, src);
      return (await call(api + 'uploadBlob', { method: 'POST', headers: { ...auth, 'content-type': m.type }, body: m.bytes }, 'Bluesky')).blob;
    };
    let root; let parent; let first;
    for (const [i, o] of list.entries()) {
      const at = new Date(Date.parse(post.published_at) + i).toISOString();
      const rkey = recordKey(post.id, at);
      const find = async () => { const r = await fetch(`${api}getRecord?repo=${s.did}&collection=app.bsky.feed.post&rkey=${rkey}`, { headers: auth, signal: AbortSignal.timeout(25000) }); return r.ok ? r.json() : null; };
      let made = again ? await find() : null;
      if (!made) {
        const images = [];
        for (const p of o.photos) images.push(await blob(p.small));
        const extra = o.clip ? await bskyVideo(env, acct, s, o.clip, { jobs: parts, step, deadline, wait }) : o.card ? await blob(o.card.thumb).catch(() => undefined) : undefined;
        const record = bskyRecord(o, images, at, root && { root, parent }, extra);
        try {
          made = await call(api + 'createRecord', { method: 'POST', headers: { ...auth, 'content-type': 'application/json' }, body: JSON.stringify({ repo: s.did, collection: 'app.bsky.feed.post', rkey, record }) }, 'Bluesky');
        } catch (e) {
          made = await find(); // An earlier try may have landed.
          if (!made) throw e;
        }
      }
      parent = { uri: made.uri, cid: made.cid };
      root ||= parent;
      first ||= `https://bsky.app/profile/${s.handle || acct.handle}/post/${rkey}`;
      await step();
    }
    return first;
  },
  async mastodon(env, acct, post, list, { parts, step, deadline, wait = 5000 }) {
    const auth = { authorization: `Bearer ${acct.token}` };
    const done = [...parts];
    for (const [i, o] of list.entries()) {
      if (done[i]?.id) continue;
      const ids = [];
      for (const p of o.photos) {
        const m = await media(env, p.src);
        const f = new FormData();
        f.append('file', new Blob([m.bytes], { type: m.type }), 'photo.jpg');
        if (p.alt) f.append('description', p.alt.slice(0, 1500));
        const r = await call(`${acct.server}/api/v2/media`, { method: 'POST', headers: auth, body: f }, 'Mastodon');
        for (let n = 0; !r.url && n < 10; n++) {
          await new Promise((ok) => setTimeout(ok, 1500));
          if ((await fetch(`${acct.server}/api/v1/media/${r.id}`, { headers: auth })).status === 200) break;
        }
        ids.push(r.id);
      }
      if (o.clip) {
        // The upload is saved, so another run waits for the same one instead of sending it again.
        let media = done[i]?.media;
        if (!media) { media = (await mastodonClip(env, acct, o.clip)).id; done[i] = { media }; await step(done); }
        for (;;) {
          const r = await fetch(`${acct.server}/api/v1/media/${media}`, { headers: auth, signal: AbortSignal.timeout(25000) });
          if (r.status === 200) break;
          if (r.status === 404 || r.status === 422) { done.length = i; await step(done); throw new Error('Mastodon: The file couldn’t be processed.'); }
          if (Date.now() > deadline) throw new Later();
          await step();
          await pause(wait);
        }
        ids.push(media);
      }
      // Replies are "unlisted", as Mastodon asks of threads: followers see them, public timelines get only the first.
      const body = { status: o.text, media_ids: ids, visibility: i ? 'unlisted' : 'public', language: 'en', ...(i ? { in_reply_to_id: done[i - 1].id } : {}) };
      const r = await call(`${acct.server}/api/v1/statuses`, { method: 'POST', headers: { ...auth, 'content-type': 'application/json', 'idempotency-key': `${post.id}:${i}` }, body: JSON.stringify(body) }, 'Mastodon');
      done[i] = { id: r.id, url: r.url };
      await step(done);
    }
    return done[0].url;
  },
  async x(env, acct, post, list, { again, parts, step, deadline, wait = 5000 }) {
    const done = [...parts];
    for (const [i, o] of list.entries()) {
      if (done[i]?.id) continue;
      // What's uploaded is saved, so another run doesn't pay for it or wait for it twice.
      const media = (done[i] ||= { media: [] }).media;
      const all = [...o.photos, ...(o.clip ? [o.clip] : [])];
      for (const [n, p] of all.entries()) {
        if (media[n]) continue;
        media[n] = await xMedia(env, acct, p.src, p === o.clip ? 'tweet_video' : 'tweet_image', step);
        await step(done);
        if (p.alt && p !== o.clip) await xCall(acct, 'POST', 'media/metadata', { id: media[n], metadata: { alt_text: { text: p.alt.slice(0, 1000) } } }).catch((e) => console.error('x alt text', e.message));
      }
      for (const id of o.clip || o.photos.some((p) => p.src.endsWith('.gif')) ? media : []) {
        for (;;) {
          const s = (await xCall(acct, 'GET', `media/upload?command=STATUS&media_id=${id}`)).data?.processing_info;
          if (!s || s.state === 'succeeded') break;
          if (s.state === 'failed') { done.length = i; await step(done); throw new Error(`X: ${s.error?.message || 'The video couldn’t be processed.'}`); }
          if (Date.now() > deadline) throw new Later();
          await step();
          await pause(Math.max(wait, Math.min(s.check_after_secs || 0, 30) * (wait ? 1000 : 0)));
        }
      }
      try {
        const { data } = await xCall(acct, 'POST', 'tweets', { text: o.text, ...(media.length ? { media: { media_ids: media } } : {}), ...(i ? { reply: { in_reply_to_tweet_id: done[i - 1].id } } : {}) });
        done[i] = { id: data.id, url: `https://x.com/${acct.handle}/status/${data.id}` };
      } catch (e) {
        // An earlier try got through and only its answer was lost. X won't say which post it was.
        if (!(e.copy && again && i === list.length - 1)) throw e;
        done[i] = { id: 'sent', url: `https://x.com/${acct.handle}` };
      }
      await step(done);
    }
    return done[0].url;
  },
};

const note = (db, id, service, status, url, error, attempts) => db.prepare(
  'INSERT INTO crossposts (post_id, service, status, url, error, attempts, updated_at) VALUES (?1,?2,?3,?4,?5,?6,?7) ON CONFLICT (post_id, service) DO UPDATE SET status=?3, url=?4, error=?5, attempts=?6, updated_at=?7',
).bind(id, service, status, url, error, attempts, new Date().toISOString()).run();

/** Claims the job in one statement, so the publish step and the timer never send the same copy. */
async function claim(db, id, service) {
  const stale = new Date(Date.now() - 5 * 60000).toISOString();
  const now = new Date().toISOString();
  const r = await db.prepare(
    "INSERT INTO crossposts (post_id, service, status, attempts, updated_at) VALUES (?1,?2,'sending',1,?3) ON CONFLICT (post_id, service) DO UPDATE SET status='sending', attempts=attempts+1, updated_at=?3 WHERE status IN ('failed','held','waiting') OR (status='sending' AND updated_at < ?4) RETURNING attempts, parts",
  ).bind(id, service, now, stale).first();
  return r;
}

const MINUTE = 60000;
/** Video and recordings take longer than a page request may run, so those wait for the timer, which has 15 minutes. */
const hold = (db, id, service) => db.prepare(
  "INSERT INTO crossposts (post_id, service, status, attempts, updated_at) VALUES (?1,?2,'waiting',0,?3) ON CONFLICT (post_id, service) DO UPDATE SET status='waiting', error=NULL, updated_at=?3 WHERE status IN ('failed','held')",
).bind(id, service, new Date().toISOString()).run();

/** Runs each minute: sends what's waiting, and picks up anything that was cut off. */
export async function sendWaiting(env) {
  if (env.LIVE !== '1') return;
  const stale = new Date(Date.now() - 5 * MINUTE).toISOString();
  const { results } = await env.DB.prepare("SELECT post_id, service FROM crossposts WHERE status = 'waiting' OR (status = 'sending' AND updated_at < ? AND attempts < 8) ORDER BY updated_at LIMIT 4").bind(stale).all();
  await Promise.all(results.map(async ({ post_id: id, service }) => {
    const p = row(await env.DB.prepare("SELECT * FROM posts WHERE id = ? AND status = 'published'").bind(id).first());
    if (p) await crosspost(env, p, [service], true);
  }));
}

export async function crosspost(env, post, services = post.crosspost, patient = false) {
  await Promise.all(services.map(async (service) => {
    if (env.LIVE !== '1') return note(env.DB, post.id, service, 'held', null, 'Test site: nothing is sent.', 0);
    const list = compose(post, service, env.SITE_URL).posts;
    if (!patient && list.some((o) => o.clip)) return hold(env.DB, post.id, service);
    const job = await claim(env.DB, post.id, service);
    if (!job) return;
    const { attempts } = job;
    // Saves progress and shows the job is alive, so the timer doesn't start a second copy.
    const step = (parts) => env.DB.prepare('UPDATE crossposts SET parts=COALESCE(?3, parts), updated_at=?4 WHERE post_id=?1 AND service=?2').bind(post.id, service, parts ? JSON.stringify(parts) : null, new Date().toISOString()).run();
    try {
      const acct = await account(env, service);
      if (!acct) throw new Error('Not connected. Connect it in Settings, then retry.');
      const url = await send[service](env, acct, post, list, { again: attempts > 1, parts: JSON.parse(job.parts || '[]'), step, deadline: Date.now() + 11 * MINUTE });
      await note(env.DB, post.id, service, 'sent', url, null, attempts);
    } catch (e) {
      if (e.later && attempts < 8) { await note(env.DB, post.id, service, 'waiting', null, null, attempts); return; }
      console.error('crosspost', service, post.id, e.message);
      await note(env.DB, post.id, service, 'failed', null, e.message.slice(0, 300), attempts);
    }
  }));
}

export const account = async (env, service) => unseal(env, await getSetting(env.DB, 'account:' + service));
export async function accounts(env) {
  const out = {};
  for (const s of Object.keys(LIMITS)) { const a = await account(env, s).catch(() => null); out[s] = a ? { connected: true, handle: a.handle } : { connected: false }; }
  return out;
}

export async function connectBluesky(env, { handle, password }) {
  handle = String(handle || '').trim().replace(/^@/, '');
  password = String(password || '').trim();
  if (!handle || !password) throw new HttpError(400, 'Enter your handle and an app password.');
  if (!/^[a-z0-9]{4}(-[a-z0-9]{4}){3}$/i.test(password)) throw new HttpError(400, 'Use an app password, not your main one. It looks like xxxx-xxxx-xxxx-xxxx.');
  const acct = { handle, password, pds: 'https://bsky.social' };
  const s = await bskyLogin(acct).catch((e) => { throw new HttpError(400, e.message); });
  await setSetting(env.DB, 'account:bluesky', await seal(env, { ...acct, did: s.did, handle: s.handle }));
}

export async function connectX(env, input) {
  const a = {};
  for (const k of ['key', 'secret', 'token', 'tokenSecret']) { a[k] = String(input[k] || '').trim(); if (!/^[\w-]{15,200}$/.test(a[k])) throw new HttpError(400, 'Paste all four keys from X.'); }
  const me = await xCall(a, 'GET', 'users/me').catch((e) => { throw new HttpError(400, e.status === 401 ? 'X turned those keys down. Copy all four again.' : e.message); });
  if (me.access === 'read') throw new HttpError(400, 'Those keys can only read. In X’s console, set the app to Read and Write, regenerate the Access Token, and paste the new pair.');
  await setSetting(env.DB, 'account:x', await seal(env, { ...a, handle: me.data.username }));
}

const SCOPES = 'read:accounts write:media write:statuses';
export async function mastodonStart(env, origin, server) {
  const host = String(server || 'mastodon.social').trim().toLowerCase().replace(/^https?:\/\//, '').replace(/\/.*$/, '');
  if (!/^[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(host)) throw new HttpError(400, 'That server name doesn’t look right.');
  const redirect = `${origin}/write/mastodon`;
  const app = await call(`https://${host}/api/v1/apps`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ client_name: 'winnick.io', redirect_uris: redirect, scopes: SCOPES, website: env.SITE_URL }) }, 'Mastodon').catch((e) => { throw new HttpError(400, e.message); });
  const pending = await seal(env, { server: `https://${host}`, id: app.client_id, secret: app.client_secret, redirect });
  return { pending, authorize: (state) => `https://${host}/oauth/authorize?${new URLSearchParams({ response_type: 'code', client_id: app.client_id, redirect_uri: redirect, scope: SCOPES, state })}` };
}
export async function mastodonFinish(env, pending, code) {
  const p = await unseal(env, pending);
  const t = await call(`${p.server}/oauth/token`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ grant_type: 'authorization_code', code, client_id: p.id, client_secret: p.secret, redirect_uri: p.redirect, scope: SCOPES }) }, 'Mastodon');
  const me = await call(`${p.server}/api/v1/accounts/verify_credentials`, { headers: { authorization: `Bearer ${t.access_token}` } }, 'Mastodon');
  await setSetting(env.DB, 'account:mastodon', await seal(env, { server: p.server, token: t.access_token, handle: `${me.acct}@${new URL(p.server).host}` }));
}
