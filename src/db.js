import { marked } from 'marked';
import { HttpError, random, slugify, ymd, htmlToText } from './util.js';

const now = () => new Date().toISOString();
const kindOf = (p) => (p.title ? 'post' : p.clips.some((c) => c.type === 'video') ? 'clip' : p.photos.length ? 'photo' : p.clips.length ? 'sound' : 'note');

export const row = (r) => {
  if (!r) return null;
  const p = { ...r, photos: JSON.parse(r.photos), clips: JSON.parse(r.clips || '[]'), tags: JSON.parse(r.tags), crosspost: JSON.parse(r.crosspost) };
  return { ...p, kind: kindOf(p) };
};

const WHERE = {
  posts: `(photos = '[]' AND clips NOT LIKE '%"type":"video"%') OR title <> ''`,
  photos: "photos <> '[]'",
  videos: `clips LIKE '%"type":"video"%'`,
};

/** The merged home feed: posts, notes, photos, videos and podcast episodes, newest first. */
export async function feed(db, show, limit, offset) {
  const parts = [];
  if (!show || WHERE[show]) parts.push(`SELECT 'post' src, id, published_at FROM posts WHERE status = 'published' ${show ? `AND (${WHERE[show]})` : ''}`);
  if (!show || show === 'videos' || show === 'podcast') parts.push(`SELECT 'external' src, id, published_at FROM external WHERE hidden = 0 ${show ? `AND kind = '${show === 'videos' ? 'video' : 'podcast'}'` : ''}`);
  const { results } = await db.prepare(`${parts.join(' UNION ALL ')} ORDER BY published_at DESC, id LIMIT ? OFFSET ?`).bind(limit + 1, offset).all();
  const more = results.length > limit;
  const keys = results.slice(0, limit);
  const load = async (src) => {
    const ids = keys.filter((k) => k.src === src).map((k) => k.id);
    if (!ids.length) return [];
    const t = src === 'post' ? 'posts' : 'external';
    return (await db.prepare(`SELECT * FROM ${t} WHERE id IN (${ids.map(() => '?').join()})`).bind(...ids).all()).results;
  };
  const [ps, es] = await Promise.all([load('post'), load('external')]);
  const by = new Map([...ps.map((p) => ['post' + p.id, row(p)]), ...es.map((e) => ['external' + e.id, e])]);
  return { items: keys.map((k) => by.get(k.src + k.id)), more };
}

export const posts = async (db, { status = 'published', limit = 30, offset = 0, where = '1' } = {}) =>
  (await db.prepare(`SELECT * FROM posts WHERE status = ? AND (${where}) ORDER BY published_at DESC LIMIT ? OFFSET ?`).bind(status, limit, offset).all()).results.map(row);
export const postByPath = async (db, path) => row(await db.prepare("SELECT * FROM posts WHERE path = ? AND status = 'published'").bind(path).first());
export const postById = async (db, id) => row(await db.prepare('SELECT * FROM posts WHERE id = ?').bind(id).first());
export const crosspostsFor = async (db, id) => (await db.prepare('SELECT service, status, url, error, attempts FROM crossposts WHERE post_id = ? ORDER BY service').bind(id).all()).results;

const SRC = /^\/uploads\/[\w./-]+$/;
export const CLIP = /^\/uploads\/(20\d\d\/[\w-]{12}\.(mp4|m4a|mp3))$/;
function clean(input, prev = {}) {
  const str = (k, max) => {
    const v = input[k] === undefined ? prev[k] ?? '' : input[k] ?? '';
    if (typeof v !== 'string') throw new HttpError(400, `${k} must be text.`);
    if (v.length > max) throw new HttpError(400, `${k} is too long.`);
    return v;
  };
  const list = (k) => {
    const v = input[k] === undefined ? prev[k] ?? [] : input[k];
    if (!Array.isArray(v)) throw new HttpError(400, `${k} must be a list.`);
    return v;
  };
  const photos = list('photos').map((p) => {
    if (!SRC.test(p?.src || '') || p.src.includes('..')) throw new HttpError(400, 'Each photo needs a src from /api/media.');
    const small = SRC.test(p.small || '') && !p.small.includes('..') ? p.small : p.src;
    return { src: p.src, small, w: p.w | 0, h: p.h | 0, alt: String(p.alt || '').slice(0, 1500), ...(p.gallery === false ? { gallery: false } : {}) };
  });
  const clips = list('clips').map((c) => {
    if (!CLIP.test(c?.src || '')) throw new HttpError(400, 'Each clip needs a src from /api/media/clips.');
    const type = c.src.endsWith('.mp4') ? 'video' : 'audio';
    const poster = SRC.test(c.poster || '') && !c.poster.includes('..') ? c.poster : undefined;
    return { type, src: c.src, ...(type === 'video' ? { poster, w: c.w | 0, h: c.h | 0 } : {}), seconds: Math.max(0, Math.round(+c.seconds || 0)), bytes: Math.max(0, Math.round(+c.bytes || 0)), alt: String(c.alt || '').slice(0, 1500) };
  });
  if (clips.length > 10) throw new HttpError(400, 'A post can have up to 10 videos and recordings.');
  const status = input.status ?? prev.status ?? 'published';
  if (!['published', 'draft'].includes(status)) throw new HttpError(400, 'status must be published or draft.');
  const out = {
    title: str('title', 300).trim(), label: str('label', 80).trim() || null, body: str('body', 200000).trim(), photos, clips, status,
    tags: list('tags').map((t) => String(t).slice(0, 60)),
    crosspost: [...new Set(list('crosspost'))].filter((s) => ['bluesky', 'mastodon', 'x'].includes(s)),
  };
  if (!out.title && !out.body && !photos.length && !clips.length) throw new HttpError(400, 'Nothing to post yet.');
  return out;
}

const render = (md) => marked.parse(md, { gfm: true, breaks: true, async: false }).trim();

async function freePath(db, p, when, id) {
  const [y, m, d] = ymd(when).split('-');
  const base = slugify(p.title || htmlToText(render(p.body)).text) || slugify(p.label) || (p.photos.length || !p.clips.length ? 'photo' : p.clips[0].type);
  for (let n = 1; ; n++) {
    const path = `/${y}/${m}/${d}/${base}${n > 1 ? '-' + n : ''}.html`;
    const hit = await db.prepare('SELECT id FROM posts WHERE path = ?').bind(path).first();
    if (!hit || hit.id === id) return path;
  }
}

export async function createPost(db, input) {
  const p = clean(input);
  let when = now();
  if (input.published_at) {
    const t = new Date(input.published_at);
    if (isNaN(t) || t > Date.now() + 60000) throw new HttpError(400, 'published_at must be a past date.');
    when = t.toISOString();
  }
  // The app sends its own id, so a retry after a dropped connection can't post twice.
  const id = /^[\w-]{8,64}$/.test(input.id || '') ? input.id : random(12);
  const existing = await postById(db, id);
  if (existing) return { post: existing, created: false };
  const path = await freePath(db, p, when, id);
  await db.prepare('INSERT INTO posts (id, path, title, label, body, html, photos, clips, tags, status, crosspost, published_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)')
    .bind(id, path, p.title, p.label, p.body, render(p.body), JSON.stringify(p.photos), JSON.stringify(p.clips), JSON.stringify(p.tags), p.status, JSON.stringify(p.crosspost), when, now()).run();
  return { post: await postById(db, id), created: true };
}

export async function updatePost(db, id, input) {
  const prev = await postById(db, id);
  if (!prev) throw new HttpError(404, 'No such post.');
  const p = clean(input, prev);
  const goesLive = prev.status === 'draft' && p.status === 'published';
  if (prev.status === 'published' && p.status === 'draft') throw new HttpError(400, 'A published post can’t go back to draft. Delete it instead.');
  const when = goesLive ? now() : prev.published_at;
  const path = prev.status === 'draft' ? await freePath(db, p, when, id) : prev.path;
  await db.prepare('UPDATE posts SET path=?, title=?, label=?, body=?, html=?, photos=?, clips=?, tags=?, status=?, crosspost=?, published_at=?, updated_at=? WHERE id=?')
    .bind(path, p.title, p.label, p.body, render(p.body), JSON.stringify(p.photos), JSON.stringify(p.clips), JSON.stringify(p.tags), p.status, JSON.stringify(p.crosspost), when, now(), id).run();
  return { post: await postById(db, id), goesLive };
}

export async function deletePost(db, id) {
  // Remember deleted Instagram imports, so the next check doesn't bring them back.
  if (id.startsWith('ig-')) await setSetting(db, 'skip:' + id, '1');
  await db.batch([db.prepare('DELETE FROM crossposts WHERE post_id = ?').bind(id), db.prepare('DELETE FROM posts WHERE id = ?').bind(id)]);
}

export const getSetting = async (db, key) => (await db.prepare('SELECT value FROM settings WHERE key = ?').bind(key).first())?.value;
export const setSetting = (db, key, value) => db.prepare('INSERT INTO settings (key, value) VALUES (?1, ?2) ON CONFLICT (key) DO UPDATE SET value = ?2').bind(key, value).run();
export const dropSetting = (db, key) => db.prepare('DELETE FROM settings WHERE key = ?').bind(key).run();
