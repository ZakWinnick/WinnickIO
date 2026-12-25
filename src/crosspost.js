import { htmlToText, excerpt, HttpError } from './util.js';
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

/**
 * What a post looks like on another network.
 * Titled posts go out as title plus link. Notes and photos go out whole when they fit,
 * and are trimmed with a link back when they don't.
 */
export function compose(post, service, siteUrl) {
  const url = siteUrl + post.path;
  const max = LIMITS[service];
  if (post.title) {
    if (service === 'bluesky') return { text: cut(post.title, max), links: [], card: { url, title: post.title, description: excerpt(post.html, 200) }, photos: [] };
    return { text: `${cut(post.title, max - 25)}\n\n${url}`, links: [], photos: [] };
  }
  let { text, links } = htmlToText(post.html, siteUrl);
  if (service === 'mastodon') {
    // Mastodon has no inline links, so the address follows the words.
    for (const l of [...links].reverse()) if (text.slice(l.start, l.end) !== l.url) text = `${text.slice(0, l.end)} (${l.url})${text.slice(l.end)}`;
    links = [];
  }
  const photos = post.photos.slice(0, 4);
  if (count(service, text) <= max && post.photos.length <= 4) return { text, links, photos };
  const label = service === 'bluesky' ? url.replace(/^https?:\/\//, '') : url;
  let room = max - count(service, label) - 2;
  let short = cut(text, room);
  while (count(service, short) > room) short = cut(text, --room);
  const full = short ? `${short}\n\n${label}` : label;
  const at = full.length - label.length;
  links = links.filter((l) => l.end <= short.length - 1 || short === text);
  if (service === 'bluesky') links.push({ start: at, end: full.length, url });
  return { text: full, links, photos };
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

const send = {
  async bluesky(env, acct, post, out) {
    const s = await bskyLogin(acct);
    const auth = { authorization: `Bearer ${s.accessJwt}` };
    const blob = async (src) => {
      const m = await media(env, src);
      return (await call(`${acct.pds}/xrpc/com.atproto.repo.uploadBlob`, { method: 'POST', headers: { ...auth, 'content-type': m.type }, body: m.bytes }, 'Bluesky')).blob;
    };
    const record = { $type: 'app.bsky.feed.post', text: out.text, createdAt: post.published_at, langs: ['en'], facets: facets(out.text, out.links) };
    if (out.photos.length) {
      const images = [];
      for (const p of out.photos) images.push({ image: await blob(p.small), alt: p.alt, ...(p.w && p.h ? { aspectRatio: { width: p.w, height: p.h } } : {}) });
      record.embed = { $type: 'app.bsky.embed.images', images };
    } else if (out.card) {
      const pic = post.photos[0]?.small || post.html.match(/srcset="(\/uploads\/[^\s"]+)/)?.[1];
      record.embed = { $type: 'app.bsky.embed.external', external: { uri: out.card.url, title: out.card.title, description: out.card.description, ...(pic ? { thumb: await blob(pic) } : {}) } };
    }
    const rkey = recordKey(post.id, post.published_at);
    try {
      await call(`${acct.pds}/xrpc/com.atproto.repo.createRecord`, { method: 'POST', headers: { ...auth, 'content-type': 'application/json' }, body: JSON.stringify({ repo: s.did, collection: 'app.bsky.feed.post', rkey, record }) }, 'Bluesky');
    } catch (e) {
      // If an earlier try did land, the record is already there.
      const there = await fetch(`${acct.pds}/xrpc/com.atproto.repo.getRecord?repo=${s.did}&collection=app.bsky.feed.post&rkey=${rkey}`);
      if (!there.ok) throw e;
    }
    return `https://bsky.app/profile/${s.handle || acct.handle}/post/${rkey}`;
  },
  async mastodon(env, acct, post, out) {
    const auth = { authorization: `Bearer ${acct.token}` };
    const ids = [];
    for (const p of out.photos) {
      const m = await media(env, p.src);
      const f = new FormData();
      f.append('file', new Blob([m.bytes], { type: m.type }), 'photo.jpg');
      if (p.alt) f.append('description', p.alt.slice(0, 1500));
      const r = await call(`${acct.server}/api/v2/media`, { method: 'POST', headers: auth, body: f }, 'Mastodon');
      for (let i = 0; !r.url && i < 10; i++) {
        await new Promise((ok) => setTimeout(ok, 1500));
        if ((await fetch(`${acct.server}/api/v1/media/${r.id}`, { headers: auth })).status === 200) break;
      }
      ids.push(r.id);
    }
    const r = await call(`${acct.server}/api/v1/statuses`, { method: 'POST', headers: { ...auth, 'content-type': 'application/json', 'idempotency-key': post.id }, body: JSON.stringify({ status: out.text, media_ids: ids, visibility: 'public', language: 'en' }) }, 'Mastodon');
    return r.url;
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
    "INSERT INTO crossposts (post_id, service, status, attempts, updated_at) VALUES (?1,?2,'sending',1,?3) ON CONFLICT (post_id, service) DO UPDATE SET status='sending', attempts=attempts+1, updated_at=?3 WHERE status IN ('failed','held') OR (status='sending' AND updated_at < ?4) RETURNING attempts",
  ).bind(id, service, now, stale).first();
  return r?.attempts;
}

export async function crosspost(env, post, services = post.crosspost) {
  await Promise.all(services.map(async (service) => {
    if (env.LIVE !== '1') return note(env.DB, post.id, service, 'held', null, 'Test site: nothing is sent.', 0);
    const attempts = await claim(env.DB, post.id, service);
    if (!attempts) return;
    try {
      const acct = await account(env, service);
      if (!acct) throw new Error('Not connected. Connect it in Settings, then retry.');
      await note(env.DB, post.id, service, 'sent', await send[service](env, acct, post, compose(post, service, env.SITE_URL)), null, attempts);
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
