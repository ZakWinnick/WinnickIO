import { json, HttpError, newTabs } from './util.js';
import { cookie, setCookie, sign, open, sameCode, passkeyRoute, signedIn } from './auth.js';
import { feed, posts, postByPath, crosspostsFor, CLIP } from './db.js';
import { mastodonFinish, xFinish, sendWaiting } from './crosspost.js';
import { syncAll, retryCrossposts } from './sync.js';
import { api } from './api.js';
import * as r from './render.js';
import { write, assets } from './write.js';

const PER_PAGE = 10;
const SECURITY = {
  'x-content-type-options': 'nosniff',
  'referrer-policy': 'strict-origin-when-cross-origin',
  'strict-transport-security': 'max-age=31536000',
  'content-security-policy': "default-src 'self'; img-src 'self' data: blob: https://i.ytimg.com; media-src 'self' blob:; style-src 'self' 'unsafe-inline'; frame-src https://www.youtube-nocookie.com; frame-ancestors 'none'; base-uri 'none'; form-action 'self'; object-src 'none'",
};
// Public pages may also load Tinylytics. /write stays closed to it, since that's where posts and accounts are managed.
const COUNTED = SECURITY['content-security-policy'] + "; script-src 'self' https://tinylytics.app; connect-src 'self' https://tinylytics.app";
const FAVICON = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><path fill="#141312" d="M0 0h64v64H0z"/><path fill="none" stroke="#F0763F" stroke-width="8" stroke-linejoin="bevel" d="M9 18l11 30 12-26 12 26 11-30"/></svg>';

const text = (body, type, cache, extra) => new Response(body, { headers: { 'content-type': type + '; charset=utf-8', 'cache-control': cache, ...extra } });
const html = (body, status = 200, cache = 'public, max-age=60') => new Response(newTabs(body), { status, headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': cache } });
const go = (to, status = 301) => new Response(null, { status, headers: { location: to } });

async function file(req, env, key) {
  if (key.includes('..')) return null;
  // Players ask for a stretch at a time. Safari won't play anything without it.
  const ranged = CLIP.test('/uploads/' + key);
  const part = ranged && /^bytes=(\d+-\d*|-\d+)$/.test(req.headers.get('range') || '');
  const o = await env.MEDIA.get(key, { onlyIf: req.headers, ...(part ? { range: req.headers } : {}) }).catch((e) => { if (part) throw new HttpError(416, 'That part of the file doesn’t exist.'); throw e; });
  if (!o) return null;
  const h = new Headers({ etag: o.httpEtag, 'cache-control': key.startsWith('static/img/') ? 'public, max-age=86400' : 'public, max-age=31536000, immutable' });
  o.writeHttpMetadata(h);
  if (key.endsWith('.woff2')) h.set('content-type', 'font/woff2');
  h.set('cache-control', key.startsWith('static/img/') ? 'public, max-age=86400' : 'public, max-age=31536000, immutable');
  if (ranged) h.set('accept-ranges', 'bytes');
  if (part && 'body' in o && o.body) {
    const offset = o.range.offset ?? (o.range.suffix ? Math.max(0, o.size - o.range.suffix) : 0);
    const length = Math.min(o.range.length ?? o.size, o.size - offset);
    h.set('content-range', `bytes ${offset}-${offset + length - 1}/${o.size}`);
    h.set('content-length', length);
    return new Response(o.body, { status: 206, headers: h });
  }
  return 'body' in o && o.body ? new Response(o.body, { headers: h }) : new Response(null, { status: 304, headers: h });
}

async function route(req, env, ctx) {
  const url = new URL(req.url);
  let path = url.pathname;
  try { path = decodeURIComponent(path); } catch { throw new HttpError(400, 'Bad address.'); }

  // zakwinnick.com, www and any other host on this Worker lead here, path and all.
  const main = new URL(env.SITE_URL).host;
  if (env.LIVE === '1' && (url.host !== main || url.protocol === 'http:') && url.hostname !== 'localhost') return go(env.SITE_URL + url.pathname + url.search);

  if (path.startsWith('/api/')) return api(req, env, ctx, path.slice(5).replace(/\/$/, ''));
  if (path.startsWith('/passkey/')) return passkeyRoute(req, env, path.slice(9));
  if (req.method !== 'GET' && req.method !== 'HEAD') throw new HttpError(405, 'Not allowed.');

  if (path === '/site.css') return text(r.css, 'text/css', 'public, max-age=31536000, immutable');
  if (path === '/site.js') return text(r.js, 'text/javascript', 'public, max-age=31536000, immutable');
  if (path === '/favicon.svg' || path === '/favicon.ico') return text(FAVICON, 'image/svg+xml', 'public, max-age=86400');
  if (path.startsWith('/static/') || path.startsWith('/uploads/')) {
    const f = await file(req, env, path.startsWith('/static/') ? path.slice(1) : path.slice(9));
    if (f) return f;
    // Old Micro.blog photos were .webp or .jpeg; the copies here are .jpg.
    const alt = path.startsWith('/uploads/') && await file(req, env, path.slice(9).replace(/\.\w+$/, '.jpg'));
    return alt || html(r.missing(env), 404);
  }
  if (path === '/robots.txt') return text(env.LIVE === '1' ? `User-agent: *\nDisallow: /write\nDisallow: /api/\n\nSitemap: ${env.SITE_URL}/sitemap.xml\n` : 'User-agent: *\nDisallow: /\n', 'text/plain', 'public, max-age=3600');

  if (path === '/write' || path.startsWith('/write/')) {
    if (path === '/write/mastodon') {
      const p = await open(env, 'mastodon', cookie(req, 'mastodon') || '');
      const back = (m) => new Response(null, { status: 302, headers: { location: '/write?tab=settings&message=' + encodeURIComponent(m), 'set-cookie': setCookie('mastodon', '', 0) } });
      if (!(await signedIn(req, env)) || !p || p.state !== url.searchParams.get('state')) return back('Mastodon didn’t connect. Try again.');
      if (!url.searchParams.get('code')) return back('Mastodon wasn’t connected.');
      try { await mastodonFinish(env, p.pending, url.searchParams.get('code')); return back('Mastodon is connected.'); } catch (e) { return back(e.message); }
    }
    if (path === '/write/x') {
      const p = await open(env, 'x', cookie(req, 'xlogin') || '');
      const back = (m) => new Response(null, { status: 302, headers: { location: '/write?tab=settings&message=' + encodeURIComponent(m), 'set-cookie': setCookie('xlogin', '', 0) } });
      if (!(await signedIn(req, env)) || !p || p.state !== url.searchParams.get('state')) return back('X didn’t connect. Try again.');
      if (!url.searchParams.get('code')) return back('X wasn’t connected.');
      try { return back(`X is connected as @${await xFinish(env, p.pending, url.searchParams.get('code'))}.`); } catch (e) { return back(e.message); }
    }
    if (assets[path]) return text(assets[path][0], assets[path][1], 'no-cache');
    if (path !== '/write') return go('/write', 302);
    return html(await write(req, env), 200, 'no-store');
  }

  // The test site stays private: the code in the link becomes a cookie.
  if (env.LIVE !== '1' && !(await open(env, 'preview', cookie(req, 'preview') || '')) && !(await signedIn(req, env))) {
    if (await sameCode(url.searchParams.get('preview'), env.SETUP_CODE)) return new Response(null, { status: 302, headers: { location: url.pathname, 'set-cookie': setCookie('preview', await sign(env, 'preview', 1, 90 * 86400), 90 * 86400) } });
    return html('<!doctype html><meta name="robots" content="noindex"><title>Private</title><body style="background:#141312;color:#F4EFE8;font:17px system-ui;padding:48px">This test site is private.', 403, 'no-store');
  }

  if (path !== '/' && path.endsWith('/')) return go(path.slice(0, -1) + url.search);
  const pageNo = Math.min(Math.max(parseInt(url.searchParams.get('page'), 10) || 1, 1), 500);

  switch (path) {
    case '/': {
      const show = r.FILTERS.some(([k]) => k === url.searchParams.get('show')) ? url.searchParams.get('show') : '';
      return html(r.home(env, await feed(env.DB, show, PER_PAGE, (pageNo - 1) * PER_PAGE), show, pageNo));
    }
    case '/photos': {
      const list = await posts(env.DB, { where: "photos <> '[]' AND label IS NOT NULL", limit: PER_PAGE + 1, offset: (pageNo - 1) * PER_PAGE });
      return html(r.photos(env, list.slice(0, PER_PAGE), list.length > PER_PAGE, pageNo));
    }
    case '/projects': return html(r.projects(env));
    case '/about': return html(r.about(env));
    case '/archive': return html(r.archive(env, await posts(env.DB, { limit: 5000 })));
    case '/feed.xml': return text(r.rss(env, await posts(env.DB, { limit: 25 })), 'application/rss+xml', 'public, max-age=300');
    case '/feed.json': return json(r.jsonFeed(env, await posts(env.DB, { limit: 25 })), 200, { 'content-type': 'application/feed+json; charset=utf-8', 'cache-control': 'public, max-age=300' });
    case '/sitemap.xml': {
      const all = await posts(env.DB, { limit: 5000 });
      return text(`<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">${['/', '/photos', '/projects', '/about', '/archive', ...all.map((p) => p.path)].map((p) => `<url><loc>${env.SITE_URL}${p}</loc></url>`).join('')}</urlset>`, 'application/xml', 'public, max-age=3600');
    }
    // Addresses the old sites used.
    case '/feeds': return go('/feed.xml');
    case '/bluesky': return go('https://bsky.app/profile/winnick.io', 302);
    case '/github': return go('https://github.com/zakwinnick', 302);
    case '/instagram': return go('https://instagram.com/currentheading', 302);
    case '/twitter': return go('https://x.com/zakwinnick', 302);
    case '/youtube': return go('https://youtube.com/@currentheading', 302);
  }
  if (path === '/categories/photos') return go('/photos');
  if (path.startsWith('/categories/') || path.startsWith('/page/')) return go('/');
  if (/^\/20\d\d\//.test(path)) {
    const p = await postByPath(env.DB, path);
    if (p) return html(r.single(env, p, await crosspostsFor(env.DB, p.id)));
  }
  return html(r.missing(env), 404);
}

export default {
  async fetch(req, env, ctx) {
    let res;
    try { res = await route(req, env, ctx); } catch (e) {
      if (!(e instanceof HttpError)) console.error(e.stack || e);
      const status = e.status && e instanceof HttpError ? e.status : 500;
      res = json({ error: status === 500 ? 'Something went wrong.' : e.message }, status);
    }
    const h = new Headers(res.headers);
    for (const [k, v] of Object.entries(SECURITY)) h.set(k, v);
    if (/^text\/html/.test(h.get('content-type') || '') && !/^\/write(\/|$)/.test(new URL(req.url).pathname)) h.set('content-security-policy', COUNTED);
    if (env.LIVE !== '1' && /html|xml|json/.test(h.get('content-type') || '')) h.set('cache-control', 'no-store');
    return new Response(res.body, { status: res.status, headers: h });
  },
  async scheduled(event, env, ctx) {
    // Every minute for video and recordings, every 15 for the rest.
    const jobs = [sendWaiting(env)];
    if (new Date(event.scheduledTime).getUTCMinutes() % 15 === 0) jobs.push(retryCrossposts(env), syncAll(env));
    ctx.waitUntil(Promise.allSettled(jobs).then((r) => r.forEach((x) => x.reason && console.error('timer', x.reason.message))));
  },
};
