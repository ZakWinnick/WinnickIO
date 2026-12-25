import { decode, htmlToText } from './util.js';
import { posts, crosspostsFor } from './db.js';
import { crosspost } from './crosspost.js';

const YOUTUBE = 'https://www.youtube.com/feeds/videos.xml?channel_id=UCa70U73N_p-9KoR12tr1vQg';
const PODCAST = 'https://feeds.transistor.fm/currentheading';
const pick = (s, re) => decode((s.match(re)?.[1] || '').replace(/^\s*<!\[CDATA\[([\s\S]*?)\]\]>\s*$/, '$1')).trim();
const firstPara = (s) => s.split(/\n\s*\n/)[0].replace(/\s+/g, ' ').trim().slice(0, 400);

export function parseYouTube(xml) {
  return xml.split('<entry>').slice(1).map((e) => {
    const id = pick(e, /<yt:videoId>(.*?)</);
    const title = pick(e, /<title>(.*?)</);
    const link = e.match(/rel="alternate" href="([^"]+)"/)?.[1] || '';
    return {
      id: 'yt:' + id, kind: 'video', title, url: `https://youtube.com/watch?v=${id}`, image: `https://i.ytimg.com/vi/${id}/maxresdefault.jpg`,
      summary: firstPara(pick(e, /<media:description>([\s\S]*?)<\/media:description>/)), duration: null,
      published_at: new Date(pick(e, /<published>(.*?)</)).toISOString(),
      // Shorts, live streams and podcast episodes stay off the blog.
      hidden: /\/shorts\//.test(link) || /live ?stream/i.test(title) || /^episode \d+/i.test(title) ? 1 : 0,
    };
  }).filter((v) => v.id !== 'yt:');
}

export function parsePodcast(xml) {
  return xml.split('<item>').slice(1).map((e) => {
    const link = pick(e, /<link>(.*?)</);
    const d = pick(e, /<itunes:duration>(.*?)</).split(':').reduce((a, b) => a * 60 + +b, 0);
    const desc = e.match(/<description>\s*(?:<!\[CDATA\[)?([\s\S]*?)(?:\]\]>)?\s*<\/description>/)?.[1] || '';
    return {
      id: 'pod:' + pick(e, /<guid[^>]*>(.*?)</), kind: 'podcast', title: 'Ground Loop, ' + pick(e, /<title>(.*?)</), url: link, image: '/static/img/ground-loop.jpg',
      summary: firstPara(htmlToText(desc).text), duration: d || null, published_at: new Date(pick(e, /<pubDate>(.*?)</)).toISOString(), hidden: 0,
    };
  }).filter((p) => p.url);
}

export async function syncMedia(env) {
  const results = await Promise.allSettled([[YOUTUBE, parseYouTube], [PODCAST, parsePodcast]].map(async ([url, parse]) => {
    const res = await fetch(url, { signal: AbortSignal.timeout(20000) });
    if (!res.ok) throw new Error(`${new URL(url).host} ${res.status}`);
    const items = parse(await res.text());
    if (items.length) await env.DB.batch(items.map((i) => env.DB.prepare(
      'INSERT INTO external (id, kind, title, url, image, summary, duration, published_at, hidden) VALUES (?1,?2,?3,?4,?5,?6,?7,?8,?9) ON CONFLICT (id) DO UPDATE SET title=?3, url=?4, image=?5, summary=?6, duration=?7',
    ).bind(i.id, i.kind, i.title, i.url, i.image, i.summary, i.duration, i.published_at, i.hidden)));
    return items.length;
  }));
  for (const r of results) if (r.status === 'rejected') console.error('sync', r.reason?.message);
  return results.map((r) => r.value ?? r.reason?.message);
}

/** Tries failed cross-posts again, up to five times, for posts from the last two days. */
export async function retryCrossposts(env) {
  if (env.LIVE !== '1') return;
  const since = new Date(Date.now() - 2 * 86400000).toISOString();
  for (const p of await posts(env.DB, { limit: 20, where: `published_at > '${since}' AND crosspost <> '[]'` })) {
    const done = await crosspostsFor(env.DB, p.id);
    const todo = p.crosspost.filter((s) => { const d = done.find((x) => x.service === s); return !d || (d.status !== 'sent' && d.status !== 'held' && d.attempts < 5); });
    if (todo.length) await crosspost(env, p, todo);
  }
}
