import { json, HttpError, random, ymd } from './util.js';
import { requireOwner, createToken, sign, setCookie } from './auth.js';
import { createPost, updatePost, deletePost, postById, posts, crosspostsFor, dropSetting, getSetting, setSetting } from './db.js';
import { crosspost, accounts, connectBluesky, mastodonStart, xStart, compose, count, LIMITS } from './crosspost.js';
import { clips } from './clips.js';
import { marked } from 'marked';

const TYPES = [[[0xff, 0xd8, 0xff], 'image/jpeg', 'jpg'], [[0x89, 0x50, 0x4e, 0x47], 'image/png', 'png'], [[0x47, 0x49, 0x46, 0x38], 'image/gif', 'gif'], [[0x52, 0x49, 0x46, 0x46], 'image/webp', 'webp']];
const MAX = 15 * 1024 * 1024;

/** Drops EXIF, GPS and other metadata from a JPEG. The color profile stays. */
export function stripJpeg(b) {
  const keep = [b.subarray(0, 2)];
  let i = 2;
  while (i + 4 <= b.length && b[i] === 0xff) {
    const m = b[i + 1];
    if (m === 0xda) break;
    const len = 2 + (b[i + 2] << 8 | b[i + 3]);
    if (!(m === 0xe1 || m === 0xed || m === 0xfe)) keep.push(b.subarray(i, i + len));
    i += len;
  }
  keep.push(b.subarray(i));
  const out = new Uint8Array(keep.reduce((n, k) => n + k.length, 0));
  let o = 0; for (const k of keep) { out.set(k, o); o += k.length; }
  return out;
}

async function upload(req, env) {
  const f = await req.formData().catch(() => { throw new HttpError(400, 'Send the photo as multipart form data.'); });
  const full = f.get('full');
  if (!(full instanceof Blob)) throw new HttpError(400, 'Send the photo in a field named full.');
  const name = `${ymd(new Date().toISOString()).slice(0, 4)}/${random(9)}`;
  const put = async (blob, suffix) => {
    if (blob.size > MAX) throw new HttpError(413, 'Photos can be up to 15 MB.');
    let bytes = new Uint8Array(await blob.arrayBuffer());
    const t = TYPES.find(([sig]) => sig.every((x, i) => bytes[i] === x));
    if (!t) throw new HttpError(415, 'Use a JPEG, PNG, WebP or GIF.');
    if (t[2] === 'jpg') bytes = stripJpeg(bytes);
    const key = `${name}${suffix}.${t[2]}`;
    await env.MEDIA.put(key, bytes, { httpMetadata: { contentType: t[1], cacheControl: 'public, max-age=31536000, immutable' } });
    return '/uploads/' + key;
  };
  const src = await put(full, '');
  const small = f.get('small') instanceof Blob ? await put(f.get('small'), '-s') : src;
  return json({ src, small, w: +f.get('w') || 0, h: +f.get('h') || 0 }, 201);
}

const input = async (req) => {
  const b = await req.json().catch(() => null);
  if (!b || typeof b !== 'object' || Array.isArray(b)) throw new HttpError(400, 'Send JSON.');
  return b;
};

export async function api(req, env, ctx, path) {
  const via = await requireOwner(req, env);
  // The app has no switch for X yet. Its new posts go there whenever they go anywhere else, and the
  // list it gets back leaves X out, so it doesn't take that for a change. Drop this once it has one.
  const app = via === 'token';
  const show = async (env, p) => ({ ...p, crosspost: app ? p.crosspost.filter((s) => s !== 'x') : p.crosspost, html: undefined, guid: undefined, url: env.SITE_URL + p.path, crossposts: await crosspostsFor(env.DB, p.id) });
  const withX = async (b, prev) => {
    if (!app || !Array.isArray(b.crosspost) || b.crosspost.includes('x')) return b;
    const add = prev?.status === 'published' ? prev.crosspost.includes('x') : b.crosspost.length && (await accounts(env)).x.connected;
    return add ? { ...b, crosspost: [...b.crosspost, 'x'] } : b;
  };
  const [area, id, sub] = path.split('/');
  const m = req.method;
  const url = new URL(req.url);

  if (area === 'posts') {
    if (!id && m === 'GET') {
      const status = url.searchParams.get('status') === 'draft' ? 'draft' : 'published';
      const limit = Math.min(+url.searchParams.get('limit') || 25, 100);
      const list = await posts(env.DB, { status, limit, offset: Math.max(+url.searchParams.get('offset') || 0, 0) });
      return json({ posts: await Promise.all(list.map((p) => show(env, p))) });
    }
    if (!id && m === 'POST') {
      const { post, created } = await createPost(env.DB, await withX(await input(req)));
      if (created && post.status === 'published' && post.crosspost.length) ctx.waitUntil(crosspost(env, post));
      return json(await show(env, post), created ? 201 : 200);
    }
    if (id && !sub && m === 'GET') {
      const p = await postById(env.DB, id);
      if (!p) throw new HttpError(404, 'No such post.');
      return json(await show(env, p));
    }
    if (id && !sub && m === 'PATCH') {
      const { post, goesLive } = await updatePost(env.DB, id, await withX(await input(req), await postById(env.DB, id)));
      if (goesLive && post.crosspost.length) ctx.waitUntil(crosspost(env, post));
      return json(await show(env, post));
    }
    if (id && !sub && m === 'DELETE') {
      const p = await postById(env.DB, id);
      await deletePost(env.DB, id);
      // Video and audio go with the post, so they stop playing everywhere.
      if (p?.clips.length) ctx.waitUntil(env.MEDIA.delete(p.clips.map((c) => c.src.slice(9))));
      return json({ ok: true });
    }
    if (id && sub === 'crosspost' && m === 'POST') {
      const p = await postById(env.DB, id);
      if (!p || p.status !== 'published') throw new HttpError(404, 'No such post.');
      const services = ((await input(req)).services || []).filter((s) => LIMITS[s]);
      if (!services.length) throw new HttpError(400, 'Pick bluesky, mastodon or x.');
      await crosspost(env, p, services);
      return json(await show(env, p));
    }
  }
  if (area === 'preview' && m === 'POST') {
    const b = await input(req);
    const p = { title: String(b.title || '').trim(), html: marked.parse(String(b.body || ''), { gfm: true, breaks: true, async: false }).trim(), photos: Array.isArray(b.photos) ? b.photos : [], clips: (Array.isArray(b.clips) ? b.clips : []).map((c, i) => ({ type: c.type === 'audio' ? 'audio' : 'video', seconds: +c.seconds || 0, bytes: +c.bytes || 0, alt: '', src: '', i })), path: `/${ymd(new Date().toISOString()).replace(/-/g, '/')}/your-post.html` };
    return json(Object.fromEntries(Object.keys(LIMITS).map((s) => { const c = compose(p, s, env.SITE_URL); return [s, { posts: c.posts.map((o) => ({ text: o.text, count: count(s, o.text), photos: o.photos.length, ...(o.clip ? { clip: o.clip.i } : {}), ...(o.card ? { card: true } : {}) })), whole: c.whole, limit: LIMITS[s], ...(c.note ? { note: c.note } : {}) }]; })));
  }
  if (area === 'media' && id === 'clips') return clips(req, env, sub, input);
  if (area === 'media' && !id && m === 'POST') return upload(req, env);
  if (area === 'accounts' && !id && m === 'GET') return json({ ...(await accounts(env)), instagram: { crosspost: (await getSetting(env.DB, 'instagram:crosspost')) === '1' }, live: env.LIVE === '1' });

  // Account and token changes are only for the signed-in browser, so a lost app token can't widen its own reach.
  if (via !== 'browser') throw new HttpError(403, 'Do this from the website.');
  if (area === 'accounts' && id === 'bluesky' && m === 'PUT') { await connectBluesky(env, await input(req)); return json(await accounts(env)); }
  if (area === 'accounts' && id === 'mastodon' && m === 'PUT') {
    const { pending, authorize } = await mastodonStart(env, url.origin, (await input(req)).server);
    const state = random(18);
    return json({ url: authorize(state) }, 200, { 'set-cookie': setCookie('mastodon', await sign(env, 'mastodon', { state, pending }, 900), 900) });
  }
  if (area === 'accounts' && id === 'x' && m === 'PUT') {
    const { pending, authorize } = await xStart(env, url.origin, await input(req));
    const state = random(18);
    return json({ url: authorize(state) }, 200, { 'set-cookie': setCookie('xlogin', await sign(env, 'x', { state, pending }, 900), 900) });
  }
  if (area === 'accounts' && id === 'instagram' && m === 'PUT') { await setSetting(env.DB, 'instagram:crosspost', (await input(req)).crosspost === true ? '1' : '0'); return json({ ok: true }); }
  if (area === 'accounts' && LIMITS[id] && m === 'DELETE') { await dropSetting(env.DB, 'account:' + id); return json(await accounts(env)); }
  if (area === 'tokens') {
    if (m === 'GET') return json({ tokens: (await env.DB.prepare('SELECT id, name, created_at, last_used_at FROM tokens ORDER BY created_at DESC').all()).results });
    if (m === 'POST') return json(await createToken(env, (await input(req)).name), 201);
    if (m === 'DELETE' && id) { await env.DB.prepare('DELETE FROM tokens WHERE id = ?').bind(id).run(); return json({ ok: true }); }
  }
  throw new HttpError(404, 'Not found.');
}
