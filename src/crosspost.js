import { htmlToText, decode, HttpError } from './util.js';
import { getSetting, setSetting } from './db.js';
import { seal, unseal } from './auth.js';

export const LIMITS = { bluesky: 300, mastodon: 500 };
const URLS = /https?:\/\/[^\s<>"]+[^\s<>".,;:!?)\]}'’]/g;
const seg = new Intl.Segmenter('en', { granularity: 'grapheme' });
const graphemes = (s) => [...seg.segment(s)].map((x) => x.segment);
export const count = (service, s) => graphemes(service === 'mastodon' ? s.replace(URLS, 'x'.repeat(23)) : s).length;

function cut(s, max) {
  const g = graphemes(s);
  if (g.length <= max) return s;
  return g.slice(0, max - 1).join('').replace(/\s+\S*$/, '').replace(/[\s.,;:…]+$/, '') + '…';
}

const PHOTOS = { bluesky: 10, mastodon: 4 }; // Per post.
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
    } else end = from + graphemes(text.slice(from)).slice(0, max).join('').length; // One enormous word.
    parts.push([from, end]);
    from = end + text.slice(end).match(/^\s*/)[0].length;
  }
  return parts;
}

/**
 * What a post looks like on another network: { posts: [{ text, links, photos }], whole }.
 * It goes out as a native post, with no link back. Long writing and extra photos become a thread.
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
    ({ text } = relabel(text, links, (t, url) => (t.startsWith('@') || t.replace(/^https?:\/\/|\/$/g, '') === url.replace(/^https?:\/\/|\/$/g, '') ? url : `${t} (${url})`)));
    links = [];
  }
  const photos = [...post.photos, ...inline(post.html)];
  const groups = [];
  for (let i = 0; i < photos.length; i += PHOTOS[service]) groups.push(photos.slice(i, i + PHOTOS[service]));
  const parts = split(text, service);

  if (Math.max(parts.length, groups.length) > THREAD) {
    const url = siteUrl + post.path;
    const label = service === 'bluesky' ? cut(url.replace(/^https?:\/\//, ''), 60) : url;
    let room = LIMITS[service] - count(service, label) - 2;
    let short = cut(text, room);
    while (count(service, short) > room) short = cut(text, --room);
    const full = short ? `${short}\n\n${label}` : label;
    const kept = links.filter((l) => l.end < short.length);
    if (service === 'bluesky') kept.push({ start: full.length - label.length, end: full.length, url });
    return { whole: false, posts: [{ text: full, links: kept, photos: groups[0] || [] }] };
  }
  const out = parts.map(([a, b]) => {
    const t = text.slice(a, b).trimEnd();
    return { text: t, links: links.filter((l) => l.start < a + t.length && l.end > a).map((l) => ({ start: Math.max(l.start - a, 0), end: Math.min(l.end - a, t.length), url: l.url })) };
  });
  while (out.length < Math.max(groups.length, 1)) out.push({ text: '', links: [] });
  return { whole: true, posts: out.map((o, i) => ({ ...o, photos: groups[i] || [] })) };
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

async function call(url, init, name) {
  const res = await fetch(url, { ...init, signal: AbortSignal.timeout(25000) });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw Object.assign(new Error(`${name}: ${data.message || data.error_description || data.error || res.status}`), { status: res.status, code: data.error });
  return data;
}

const media = async (env, src) => {
  const o = await env.MEDIA.get(src.replace(/^\/uploads\//, ''));
  if (!o) throw new Error('A photo is missing from storage.');
  return { bytes: await o.arrayBuffer(), type: o.httpMetadata?.contentType || 'image/jpeg' };
};

const bskyLogin = (a) => call(`${a.pds}/xrpc/com.atproto.server.createSession`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ identifier: a.did || a.handle, password: a.password }) }, 'Bluesky');

/** The Bluesky record for one post of a thread. */
export function bskyRecord(o, images, createdAt, reply) {
  const record = { $type: 'app.bsky.feed.post', text: o.text, createdAt, langs: ['en'], facets: facets(o.text, o.links) };
  if (reply) record.reply = reply;
  const pics = images.map((image, i) => { const { alt, w, h } = o.photos[i]; return { image, alt: alt || '', ...(w && h ? { aspectRatio: { width: w, height: h } } : {}) }; });
  if (pics.length > 4) record.embed = { $type: 'app.bsky.embed.gallery', items: pics.map((p) => ({ $type: 'app.bsky.embed.gallery#image', aspectRatio: { width: 4, height: 3 }, ...p })) };
  else if (pics.length) record.embed = { $type: 'app.bsky.embed.images', images: pics };
  return record;
}

// Each returns the address of the first post. A retry picks up where the last try stopped:
// Bluesky by asking for the record it would have made, Mastodon from the saved list of parts.
export const send = {
  async bluesky(env, acct, post, list, { again, step }) {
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
        const record = bskyRecord(o, images, at, root && { root, parent });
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
  async mastodon(env, acct, post, list, { parts, step }) {
    const auth = { authorization: `Bearer ${acct.token}` };
    const done = [...parts];
    for (const [i, o] of list.entries()) {
      if (done[i]) continue;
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
      // Replies are "unlisted", as Mastodon asks of threads: followers see them, public timelines get only the first.
      const body = { status: o.text, media_ids: ids, visibility: i ? 'unlisted' : 'public', language: 'en', ...(i ? { in_reply_to_id: done[i - 1].id } : {}) };
      const r = await call(`${acct.server}/api/v1/statuses`, { method: 'POST', headers: { ...auth, 'content-type': 'application/json', 'idempotency-key': `${post.id}:${i}` }, body: JSON.stringify(body) }, 'Mastodon');
      done.push({ id: r.id, url: r.url });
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
    "INSERT INTO crossposts (post_id, service, status, attempts, updated_at) VALUES (?1,?2,'sending',1,?3) ON CONFLICT (post_id, service) DO UPDATE SET status='sending', attempts=attempts+1, updated_at=?3 WHERE status IN ('failed','held') OR (status='sending' AND updated_at < ?4) RETURNING attempts, parts",
  ).bind(id, service, now, stale).first();
  return r;
}

export async function crosspost(env, post, services = post.crosspost) {
  await Promise.all(services.map(async (service) => {
    if (env.LIVE !== '1') return note(env.DB, post.id, service, 'held', null, 'Test site: nothing is sent.', 0);
    const job = await claim(env.DB, post.id, service);
    if (!job) return;
    const { attempts } = job;
    // Saves progress and shows the job is alive, so the timer doesn't start a second copy.
    const step = (parts) => env.DB.prepare('UPDATE crossposts SET parts=COALESCE(?3, parts), updated_at=?4 WHERE post_id=?1 AND service=?2').bind(post.id, service, parts ? JSON.stringify(parts) : null, new Date().toISOString()).run();
    try {
      const acct = await account(env, service);
      if (!acct) throw new Error('Not connected. Connect it in Settings, then retry.');
      const url = await send[service](env, acct, post, compose(post, service, env.SITE_URL).posts, { again: attempts > 1, parts: JSON.parse(job.parts || '[]'), step });
      await note(env.DB, post.id, service, 'sent', url, null, attempts);
    } catch (e) {
      console.error('crosspost', service, post.id, e.message);
      await note(env.DB, post.id, service, 'failed', null, e.message.slice(0, 300), attempts);
    }
  }));
}

export const account = async (env, service) => unseal(env, await getSetting(env.DB, 'account:' + service));
export async function accounts(env) {
  const out = {};
  for (const s of ['bluesky', 'mastodon']) { const a = await account(env, s).catch(() => null); out[s] = a ? { connected: true, handle: a.handle } : { connected: false }; }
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
