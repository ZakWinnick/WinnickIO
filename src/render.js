import css from './site.css';
import js from './site.client.js';
import { esc, longDate, excerpt } from './util.js';
import { LINKS, PROJECTS, BIO, EMAIL } from './site.js';

export { css, js };
let version;
const v = () => (version ??= [...css + js].reduce((h, c) => (h * 31 + c.charCodeAt(0)) >>> 0, 7).toString(36));

const NAV = [['/', 'Blog'], ['/photos', 'Photos'], ['/projects', 'Projects'], ['/about', 'About'], ['/feed.xml', 'RSS']];
export const FILTERS = [['', 'Everything'], ['posts', 'Posts'], ['photos', 'Photos'], ['videos', 'Videos'], ['podcast', 'Podcast']];
const KIND = { post: 'Post', note: 'Note', photo: 'Photo', video: 'Video', podcast: 'Podcast', clip: 'Video', sound: 'Audio' };
/** What to call a post that has no words. */
const nameless = (p) => (p.kind === 'clip' ? 'Video' : p.kind === 'sound' ? 'Audio' : 'Photo');

export function page(env, { title, path, description, image, video, type = 'website', body, noindex }) {
  const site = env.SITE_URL;
  const full = title ? `${title} | Zak Winnick` : 'Zak Winnick';
  const desc = description || 'Zak Winnick’s blog: photos, videos, posts, and projects from Napa, California.';
  const img = site + (image || '/static/img/zak.jpg');
  const here = NAV.find(([h]) => h === path)?.[0];
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(full)}</title>
<meta name="description" content="${esc(desc)}">
${noindex || env.LIVE !== '1' ? '<meta name="robots" content="noindex">' : `<link rel="canonical" href="${esc(site + path)}">`}
<meta property="og:type" content="${type}">
<meta property="og:site_name" content="Zak Winnick">
<meta property="og:title" content="${esc(title || 'Zak Winnick')}">
<meta property="og:description" content="${esc(desc)}">
<meta property="og:url" content="${esc(site + path)}">
<meta property="og:image" content="${esc(img)}">
${video ? `<meta property="og:video" content="${esc(site + video.src)}">\n<meta property="og:video:type" content="video/mp4">\n<meta property="og:video:width" content="${video.w}">\n<meta property="og:video:height" content="${video.h}">\n` : ''}<meta name="twitter:card" content="summary_large_image">
<meta name="theme-color" content="#141312">
<link rel="icon" href="/favicon.svg" type="image/svg+xml">
<link rel="alternate" type="application/rss+xml" title="Zak Winnick" href="/feed.xml">
<link rel="alternate" type="application/feed+json" title="Zak Winnick" href="/feed.json">
${LINKS.map(([, , u]) => `<link rel="me" href="${u}">`).join('\n')}
<link rel="preload" href="/static/fonts/archivo.woff2" as="font" type="font/woff2" crossorigin>
<link rel="stylesheet" href="/site.css?v=${v()}">
<script src="/site.js?v=${v()}" defer></script>
${env.LIVE === '1' ? '<script defer src="https://tinylytics.app/js/script.js" data-site="2qbxxYNdr25dd_d4xNAC"></script>' : ''}
</head>
<body>
<a class="skip" href="#main">Skip to Content</a>
<header class="top"><div class="wide">
<a class="brand" href="/" aria-label="winnick.io, Zak Winnick, Home"><b>winnick.io</b><span>Zak Winnick</span></a>
<nav aria-label="Main">${NAV.map(([h, l]) => `<a href="${h}"${h === here ? ' aria-current="page"' : ''}>${l}</a>`).join('')}</nav>
</div></header>
${body}
<footer><div class="wide">
<a class="brand" href="/" tabindex="-1" aria-hidden="true"><b>winnick.io</b><span>Zak Winnick</span></a>
<nav aria-label="Elsewhere">${LINKS.map(([l, , u]) => `<a href="${u}">${l}</a>`).join('')}<a href="/archive">Archive</a><a href="/feed.xml">RSS</a></nav>
</div></footer>
</body>
</html>`;
}

const meta = (kind, iso, href) => `<div class="meta"><span>${kind}</span><time datetime="${iso}">${href ? `<a href="${href}">${longDate(iso)}</a>` : longDate(iso)}</time></div>`;

const img = (p, sizes, lazy = true, cls = '') => `<a class="ph ${cls}" href="${esc(p.src)}" data-photo><img src="${esc(p.small)}" srcset="${esc(p.small)} 1000w, ${esc(p.src)} 2000w" sizes="${sizes}" alt="${esc(p.alt || 'Photo by Zak Winnick')}"${p.w ? ` width="${p.w}" height="${p.h}"` : ''}${lazy ? ' loading="lazy"' : ''}></a>`;

export function gallery(photos, lazy) {
  if (!photos.length) return '';
  const full = '(min-width: 850px) 802px, 100vw';
  if (photos.length === 1) { const p = photos[0]; return `<div class="gallery one${p.h > p.w ? ' tall' : ''}">${img(p, p.h > p.w ? '480px' : full, lazy)}</div>`; }
  const [first, ...rest] = photos;
  if (photos.length === 2 || first.h > first.w) return `<div class="gallery two">${photos.map((p) => img(p, '(min-width: 850px) 400px, 50vw', lazy)).join('')}</div>`;
  return `<div class="gallery" style="--n:${Math.min(rest.length, 4)}">${img(first, full, lazy, 'lead')}${rest.map((p) => img(p, '(min-width: 850px) 200px, 50vw')).join('')}</div>`;
}

const spoken = (s) => [Math.floor(s / 60) && `${Math.floor(s / 60)} minute${s >= 120 ? 's' : ''}`, s % 60 && `${s % 60} second${s % 60 === 1 ? '' : 's'}`].filter(Boolean).join(' ') || 'under a second';
/** Video and audio in a post. The browser's own controls work without the script, which adds the site's play button. */
export const clips = (list) => list.map((c) => (c.type === 'video'
  ? `<div class="clip${c.h > c.w ? ' tall' : ''}"${c.w && c.h ? ` style="aspect-ratio:${c.w}/${c.h}"` : ''} data-clip><video src="${esc(c.src)}" controls playsinline preload="${c.poster ? 'none' : 'metadata'}"${c.poster ? ` poster="${esc(c.poster)}"` : ''}${c.w ? ` width="${c.w}" height="${c.h}"` : ''} aria-label="${esc(c.alt || 'Video by Zak Winnick')}"></video></div>`
  : `<div class="sound" data-sound data-seconds="${c.seconds}"><audio src="${esc(c.src)}" controls preload="none" aria-label="${esc(c.alt || `Audio, ${spoken(c.seconds)}`)}"></audio>${c.alt ? `<p>${esc(c.alt)}</p>` : ''}</div>`)).join('');
const posterOf = (p) => p.clips?.find((c) => c.poster);

const mins = (s) => { const h = Math.floor(s / 3600), m = Math.round((s % 3600) / 60); return [h && `${h} Hour${h > 1 ? 's' : ''}`, m && `${m} Minute${m > 1 ? 's' : ''}`].filter(Boolean).join(' '); };
const PLAY = '<span class="play" aria-hidden="true"><svg width="22" height="26" viewBox="0 0 22 26"><path d="M1 1 21 13 1 25Z"/></svg></span>';

export function entry(i, first) {
  const lazy = !first;
  if (i.kind === 'video') {
    return `<article>${meta('Video', i.published_at)}
<h2><a href="${esc(i.url)}">${esc(i.title)}</a></h2>
<a class="video" href="${esc(i.url)}" data-video="${esc(i.id.slice(3))}" aria-label="Play ${esc(i.title)}"><img src="${esc(i.image)}" width="1280" height="720" alt=""${lazy ? ' loading="lazy"' : ''}>${PLAY}</a>
${i.summary ? `<p class="sum">${esc(i.summary)}</p>` : ''}</article>`;
  }
  if (i.kind === 'podcast') {
    return `<article>${meta('Podcast', i.published_at)}
<div class="pod"><img src="${esc(i.image)}" width="240" height="240" alt="Ground Loop cover art" loading="lazy"><div>
<h2><a href="${esc(i.url)}">${esc(i.title)}</a></h2>
<p class="sum">${esc(i.summary)}</p>
<a class="more" href="${esc(i.url)}">Listen${i.duration ? `, ${mins(i.duration)}` : ''}</a></div></div></article>`;
  }
  if (i.kind === 'post') {
    const inline = i.html.match(/<img[^>]*>/)?.[0];
    const still = posterOf(i);
    const pic = still && !i.photos[0] ? `<a class="ph" href="${i.path}" tabindex="-1"><img src="${esc(still.poster.replace(/\.jpg$/, '-s.jpg'))}" alt="${esc(still.alt || 'Video')}" width="${still.w}" height="${still.h}"${lazy ? ' loading="lazy"' : ''}></a>` : i.photos[0] ? img(i.photos[0], '380px', lazy).replace(' data-photo', '').replace(/href="[^"]*"/, `href="${i.path}" tabindex="-1"`) : inline ? `<a class="ph" href="${i.path}" tabindex="-1">${inline.replace(/sizes="[^"]*"/, 'sizes="380px"')}</a>` : '';
    return `<article class="h-entry">${meta('Post', i.published_at, i.path)}
<h2 class="p-name"><a class="u-url" href="${i.path}">${esc(i.title)}</a></h2>
<div class="lede${pic ? '' : ' plain'}">${pic}<div><p>${esc(excerpt(i.html.replace(/<figure[\s\S]*?<\/figure>/g, ''), 320))}</p><a class="more" href="${i.path}">Continue Reading</a></div></div></article>`;
  }
  return `<article class="h-entry">${meta(i.kind === 'photo' && i.photos.length > 1 ? 'Photos' : KIND[i.kind], i.published_at, i.path)}
${i.html ? `<div class="note e-content">${i.html}</div>` : ''}${clips(i.clips)}${gallery(i.photos, lazy)}</article>`;
}

export function home(env, { items, more }, show, pageNo) {
  const q = (n) => '/?' + new URLSearchParams({ ...(show ? { show } : {}), ...(n > 1 ? { page: n } : {}) });
  return page(env, {
    path: '/', noindex: !!show || pageNo > 1,
    body: `<main id="main" class="col">
<h1>The Blog</h1>
<nav class="filters" aria-label="Filter">${FILTERS.map(([k, l]) => `<a href="${k ? `/?show=${k}` : '/'}"${k === show ? ' aria-current="true"' : ''}>${l}</a>`).join('')}</nav>
<div class="feed h-feed" id="feed">${items.map((i, n) => entry(i, n === 0 && pageNo === 1)).join('\n') || '<p class="sum">Nothing here yet.</p>'}</div>
${more ? `<p class="older"><a class="btn big" id="older" href="${esc(q(pageNo + 1))}">Show Older</a></p>` : ''}
</main>`,
  });
}

const SERVICES = { bluesky: 'Bluesky', instagram: 'Instagram', mastodon: 'Mastodon', x: 'X' };
export function single(env, p, crossposts) {
  const sent = crossposts.filter((c) => c.status === 'sent' && /^https:/.test(c.url || ''));
  const text = excerpt(p.html, 200);
  return page(env, {
    title: p.title || (text ? excerpt(p.html, 60) : `${nameless(p)}, ${longDate(p.published_at)}`), path: p.path, description: text || undefined, type: 'article',
    video: p.clips.find((c) => c.type === 'video'),
    image: p.photos[0]?.src || posterOf(p)?.poster || p.html.match(/<img[^>]*src="(\/[^"]+)"/)?.[1],
    body: `<main id="main" class="${p.title ? 'read' : 'col'}"><article class="h-entry">${meta(p.photos.length > 1 && p.kind === 'photo' ? 'Photos' : KIND[p.kind], p.published_at)}
${p.title ? `<h1 class="p-name">${esc(p.title)}</h1>` : ''}
<div class="e-content ${p.title ? 'prose' : 'note'}">${p.html}</div>${clips(p.clips)}${gallery(p.photos, false)}
${sent.length ? `<p class="also"><span>Also Posted To</span>${sent.map((c) => `<a class="u-syndication" href="${esc(c.url)}">${SERVICES[c.service]}</a>`).join('')}</p>` : ''}
</article></main>`,
  });
}

export function photos(env, list, more, pageNo) {
  const groups = list.map((p) => ({ p, pics: p.photos.filter((x) => x.gallery !== false) })).filter((g) => g.pics.length);
  return page(env, {
    title: 'Photos', path: '/photos', description: 'Photos from Zak Winnick.', image: groups[0]?.pics[0].src, noindex: pageNo > 1,
    body: `<main id="main" class="wide page"><h1>Photos</h1><div id="feed" class="albums">
${groups.map(({ p, pics }) => `<section><div class="album"><h2><a href="${p.path}">${esc(p.label)}</a></h2><time datetime="${p.published_at}">${longDate(p.published_at)}</time></div>
<div class="grid n${Math.min(pics.length, 3)}">${pics.map((x) => img(x, pics.length === 1 ? '(min-width: 1192px) 1144px, 100vw' : '(min-width: 800px) 33vw, 100vw')).join('')}</div></section>`).join('\n')}
</div>${more ? `<p class="older"><a class="btn big" id="older" href="/photos?page=${pageNo + 1}">Show Older</a></p>` : ''}</main>`,
  });
}

export const projects = (env) => page(env, {
  title: 'Projects', path: '/projects', description: 'What Zak Winnick is working on: Current Mile, Westridge Private Aviation, Current Heading, and more.', image: '/static/img/r1t.jpg',
  body: `<main id="main" class="wide page"><div class="intro"><div><h1>Projects</h1><p>A charging network, a charter brokerage, videos, apps, and two EV clubs.</p></div>
<img src="/static/img/r1t.jpg" width="1800" height="1192" alt="Zak’s red Rivian R1T on a dirt road in the Tumey Hills"></div>
${PROJECTS.map(([name, list]) => `<section class="group"><h2>${name}</h2>${list.map(([t, k, d, l]) => `<div class="project"><div><h3>${t}</h3><p class="kind">${typeof k === 'function' ? k() : k}</p><p>${d}</p></div><div class="btns">${l.map(([a, u]) => `<a class="btn" href="${u}">${a}</a>`).join('')}</div></div>`).join('')}</section>`).join('\n')}</main>`,
});

export const about = (env) => page(env, {
  title: 'About', path: '/about', description: BIO.description, type: 'profile',
  body: `<main id="main" class="wide page"><div class="hello"><img src="/static/img/zak.jpg" width="960" height="720" alt="Zak Winnick beside a desert road, his red Rivian R1T parked behind him">
<div><h1>Hi, I’m Zak Winnick.</h1><p class="lead">${BIO.lead}</p>${BIO.rest.map((p) => `<p>${p}</p>`).join('')}</div></div>
<section class="split"><h2>Find Me Online</h2><div class="links">${LINKS.map(([n, h, u]) => `<a href="${u}" rel="me"><b>${n}</b><span>${h}</span></a>`).join('')}</div></section>
<section class="split"><h2>Get in Touch</h2><p class="mail"><a href="mailto:${EMAIL}">${EMAIL}</a></p></section></main>`,
});

export function archive(env, list) {
  const years = Map.groupBy(list, (p) => longDate(p.published_at).slice(-4));
  return page(env, {
    title: 'Archive', path: '/archive', description: 'Every post, by year.',
    body: `<main id="main" class="col archive"><h1>Archive</h1>${[...years].map(([y, ps]) => `<section><h2>${y}</h2><ul>${ps.map((p) => `<li><time datetime="${p.published_at}">${longDate(p.published_at).replace(/, \d{4}$/, '')}</time><a href="${p.path}">${esc(p.title || excerpt(p.html, 90) || p.label || nameless(p))}</a></li>`).join('')}</ul></section>`).join('')}</main>`,
  });
}

export const missing = (env) => page(env, { title: 'Page Not Found', path: '/404', noindex: true, body: '<main id="main" class="col"><h1>Page Not Found</h1><p class="sum">It may have moved. The <a href="/archive">archive</a> has every post.</p></main>' });

// Feeds

const abs = (html, site) => html.replace(/(src|href)="\//g, `$1="${site}/`).replace(/srcset="[^"]*"/g, '');
const feedHtml = (p, site) => abs(p.html + p.clips.map((c) => (c.type === 'video' ? `<p><video src="${esc(c.src)}" controls${c.poster ? ` poster="${site}${esc(c.poster)}"` : ''} width="${c.w}" height="${c.h}"></video></p>` : `<p><audio src="${esc(c.src)}" controls></audio></p>`)).join('') + p.photos.map((x) => `<p><img src="${esc(x.src)}" alt="${esc(x.alt)}"${x.w ? ` width="${x.w}" height="${x.h}"` : ''}></p>`).join(''), site);

const mime = (c) => (c.type === 'video' ? 'video/mp4' : c.src.endsWith('.mp3') ? 'audio/mpeg' : 'audio/mp4');

// The body goes out twice: IFTTT, which posts the feed to X, only finds photos in content:encoded.
export function rss(env, list) {
  const s = env.SITE_URL;
  const cdata = (t) => `<![CDATA[${t.replace(/]]>/g, ']]]]><![CDATA[>')}]]>`;
  return `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0" xmlns:atom="http://www.w3.org/2005/Atom" xmlns:content="http://purl.org/rss/1.0/modules/content/"><channel>
<title>Zak Winnick</title><link>${s}/</link><description>Posts and photos by Zak Winnick.</description><language>en</language>
<atom:link href="${s}/feed.xml" rel="self" type="application/rss+xml"/>
${list.map((p) => `<item>${p.title ? `<title>${esc(p.title)}</title>` : ''}<link>${s}${p.path}</link><guid isPermaLink="false">${esc(p.guid || s + p.path)}</guid><pubDate>${new Date(p.published_at).toUTCString()}</pubDate><description>${cdata(feedHtml(p, s))}</description><content:encoded>${cdata(feedHtml(p, s))}</content:encoded>${p.clips[0] ? `<enclosure url="${s}${esc(p.clips[0].src)}" length="${p.clips[0].bytes}" type="${mime(p.clips[0])}"/>` : ''}</item>`).join('\n')}
</channel></rss>`;
}
export const jsonFeed = (env, list) => ({
  version: 'https://jsonfeed.org/version/1.1', title: 'Zak Winnick', home_page_url: env.SITE_URL + '/', feed_url: env.SITE_URL + '/feed.json', icon: env.SITE_URL + '/static/img/zak.jpg', language: 'en', authors: [{ name: 'Zak Winnick', url: env.SITE_URL + '/' }],
  items: list.map((p) => ({ id: p.guid || env.SITE_URL + p.path, url: env.SITE_URL + p.path, ...(p.title ? { title: p.title } : {}), content_html: feedHtml(p, env.SITE_URL), ...(p.photos[0] || posterOf(p) ? { image: env.SITE_URL + (p.photos[0]?.src || posterOf(p).poster) } : {}), ...(p.clips.length ? { attachments: p.clips.map((c) => ({ url: env.SITE_URL + c.src, mime_type: mime(c), size_in_bytes: c.bytes, duration_in_seconds: c.seconds })) } : {}), date_published: p.published_at, tags: p.tags })),
});
