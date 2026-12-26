import { decode, htmlToText } from './util.js';
import { posts, crosspostsFor, createPost, postById, getSetting, setSetting } from './db.js';
import { crosspost, accounts } from './crosspost.js';

const YOUTUBE = 'https://www.youtube.com/feeds/videos.xml?channel_id=UCa70U73N_p-9KoR12tr1vQg';
const PODCAST = 'https://feeds.transistor.fm/currentheading';
// The same Behold feed currentheading.com shows.
const INSTAGRAM = 'https://feeds.behold.so/PWZ69quGyVD6cUiNdLWF';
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

/** Instagram captions are plain text: keep them literal, and link @names to their profiles. */
export const captionToMarkdown = (s) => (s || '').trim().split(/(@[A-Za-z0-9_](?:[A-Za-z0-9_.]*[A-Za-z0-9_])?)/).map((t, i, all) => {
  const plain = (x) => x.replace(/([\\`*_[\]<>~])/g, '\\$1').replace(/^(\s*)(#+\s|[-+]\s|\d+[.)]\s)/gm, '$1\\$2');
  return i % 2 && !/[\w.]$/.test(all[i - 1]) ? `[${plain(t)}](https://www.instagram.com/${t.slice(1)}/)` : plain(t);
}).join('');

async function savePhoto(env, m, year) {
  let res;
  for (const u of [m.mediaUrl, m.sizes?.full?.mediaUrl]) {
    if (!u) continue;
    res = await fetch(u, { signal: AbortSignal.timeout(25000) });
    if (res.ok && (res.headers.get('content-type') || '').startsWith('image/')) break;
    res = null;
  }
  if (!res) throw new Error('Instagram photo unavailable');
  const bytes = await res.arrayBuffer();
  const stream = () => new Blob([bytes]).stream();
  const name = `${year}/ig-${m.id}`;
  const put = async (size, quality, suffix) => {
    const out = await env.IMAGES.input(stream()).transform({ ...size, fit: 'scale-down' }).output({ format: 'image/jpeg', quality });
    const jpg = await out.response().arrayBuffer();
    await env.MEDIA.put(`${name}${suffix}.jpg`, jpg, { httpMetadata: { contentType: 'image/jpeg', cacheControl: 'public, max-age=31536000, immutable' } });
    return jpg;
  };
  const full = await put({ width: 2000, height: 2000 }, 84, '');
  await put({ width: 1000, height: 1400 }, 80, '-s');
  const { width, height } = await env.IMAGES.info(new Blob([full]).stream());
  return { src: `/uploads/${name}.jpg`, small: `/uploads/${name}-s.jpg`, w: width, h: height, alt: '' };
}

/** New Instagram photos become posts here, with their own copies of the images. Reels are left out. */
export async function syncInstagram(env) {
  const res = await fetch(INSTAGRAM, { signal: AbortSignal.timeout(20000) });
  if (!res.ok) throw new Error(`Behold ${res.status}`);
  const { posts: list = [] } = await res.json();
  let added = 0;
  for (const p of list.slice(0, 20).reverse()) {
    const id = 'ig-' + p.id;
    const shots = (p.children?.length ? p.children : [p]).filter((m) => m.mediaType === 'IMAGE');
    if (!/^ig-\d{5,40}$/.test(id) || !shots.length || p.mediaType === 'VIDEO') continue;
    if ((await postById(env.DB, id)) || (await getSetting(env.DB, 'skip:' + id))) continue;
    const when = new Date(p.timestamp.replace(/([+-]\d\d)(\d\d)$/, '$1:$2')).toISOString();
    const photos = [];
    for (const m of shots) photos.push(await savePhoto(env, m, when.slice(0, 4)));
    const fresh = Date.now() - Date.parse(when) < 2 * 86400000;
    let send = [];
    if (fresh && (await getSetting(env.DB, 'instagram:crosspost')) === '1') { const a = await accounts(env); send = Object.keys(a).filter((s) => a[s].connected && s !== 'x'); } // IFTTT sends Instagram to X.
    const { post, created } = await createPost(env.DB, { id, body: captionToMarkdown(p.caption), photos, tags: ['Instagram'], published_at: when, crosspost: send });
    if (/^https:\/\/www\.instagram\.com\//.test(p.permalink || '')) await env.DB.prepare("INSERT OR IGNORE INTO crossposts (post_id, service, status, url, updated_at) VALUES (?, 'instagram', 'sent', ?, ?)").bind(id, p.permalink, when).run();
    if (created && send.length) await crosspost(env, post);
    if (++added >= 3) break; // The rest wait for the next run.
  }
  return added;
}

/** Runs the checks when an hour has passed since the last ones. */
export async function syncAll(env) {
  const last = +(await getSetting(env.DB, 'synced')) || 0;
  if (Date.now() - last < 55 * 60000) return;
  await setSetting(env.DB, 'synced', String(Date.now()));
  const [media, ig] = await Promise.allSettled([syncMedia(env), syncInstagram(env)]);
  if (ig.status === 'rejected') console.error('sync instagram', ig.reason?.message);
  if (ig.value >= 3) await setSetting(env.DB, 'synced', '0');
  console.log('synced', JSON.stringify(media.value), 'instagram', ig.value ?? 'failed');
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
