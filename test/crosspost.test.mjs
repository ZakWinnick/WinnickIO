import test from 'node:test';
import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { rmSync } from 'node:fs';

const out = new URL('./.build.mjs', import.meta.url).pathname;
await build({ stdin: { contents: "export * from './src/crosspost.js'; export * from './src/util.js'; export * from './src/sync.js'; export { stripJpeg } from './src/api.js';", resolveDir: new URL('..', import.meta.url).pathname }, bundle: true, format: 'esm', platform: 'node', outfile: out });
const { compose, facets, count, recordKey, htmlToText, parseYouTube, stripJpeg, slugify, captionToMarkdown, syncInstagram, newTabs } = await import(out);
rmSync(out);
const S = 'https://winnick.io';
const post = (o) => ({ title: '', html: '', photos: [], path: '/2026/12/25/hello.html', ...o });
const pic = { src: '/uploads/a.jpg', small: '/uploads/a-s.jpg', alt: 'A', w: 4, h: 3 };

test('short notes go out whole, with no link back', () => {
  for (const s of ['bluesky', 'mastodon']) assert.equal(compose(post({ html: '<p>Hello &amp; good morning</p>' }), s, S).text, 'Hello & good morning');
});
test('titled posts become title plus link', () => {
  const b = compose(post({ title: 'Big News', html: '<p>Words</p>' }), 'bluesky', S);
  assert.equal(b.text, 'Big News'); assert.equal(b.card.url, S + '/2026/12/25/hello.html');
  assert.equal(compose(post({ title: 'Big News' }), 'mastodon', S).text, `Big News\n\n${S}/2026/12/25/hello.html`);
});
test('inline links survive on both networks', () => {
  const p = post({ html: '<p>With the <a href="https://a.example/x">Rivian Club</a> today 🎉</p>' });
  const b = compose(p, 'bluesky', S);
  const [f] = facets(b.text, b.links);
  const bytes = new TextEncoder().encode(b.text);
  assert.equal(new TextDecoder().decode(bytes.slice(f.index.byteStart, f.index.byteEnd)), 'Rivian Club');
  assert.equal(f.features[0].uri, 'https://a.example/x');
  assert.equal(compose(p, 'mastodon', S).text, 'With the Rivian Club (https://a.example/x) today 🎉');
});
test('long notes are trimmed under the limit and link back', () => {
  const p = post({ html: `<p>${'émoji 👩‍🚀 words '.repeat(80)}</p>` });
  for (const [s, max] of [['bluesky', 300], ['mastodon', 500]]) {
    const o = compose(p, s, S);
    assert.ok(count(s, o.text) <= max, `${s} ${count(s, o.text)}`); assert.ok(o.text.endsWith('winnick.io/2026/12/25/hello.html'));
  }
  const b = compose(p, 'bluesky', S);
  assert.equal(facets(b.text, b.links).at(-1).features[0].uri, S + p.path);
});
test('more than four photos: first four plus a link', () => {
  const o = compose(post({ html: '<p>Dump</p>', photos: Array(6).fill(pic) }), 'bluesky', S);
  assert.equal(o.photos.length, 4); assert.match(o.text, /winnick\.io/);
});
test('photo with no words still works', () => assert.equal(compose(post({ photos: [pic] }), 'mastodon', S).text, ''));
test('hashtags and bare links are found after emoji', () => {
  const t = '🚀 see https://x.example/a. #EV #2026';
  const f = facets(t, []); const b = new TextEncoder().encode(t);
  assert.deepEqual(f.map((x) => new TextDecoder().decode(b.slice(x.index.byteStart, x.index.byteEnd))), ['https://x.example/a', '#EV']);
});
test('record keys are valid, stable and ordered', () => {
  const a = recordKey('abc', '2026-12-25T00:00:00Z');
  assert.match(a, /^[234567abcdefghij][234567a-z]{12}$/); assert.equal(a, recordKey('abc', '2026-12-25T00:00:00Z'));
  assert.ok(a < recordKey('abc', '2026-12-25T00:00:01Z'));
});
test('text keeps line breaks and lists', () => assert.equal(htmlToText('<p>One<br>two</p>\n<ul>\n<li>a</li>\n<li>b</li>\n</ul>').text, 'One\ntwo\n\n• a\n• b'));
test('shorts and streams are hidden', () => {
  const e = (id, t, l) => `<entry><yt:videoId>${id}</yt:videoId><title>${t}</title><link rel="alternate" href="${l}"/><published>2026-01-01T00:00:00+00:00</published><media:description>One\n\nTwo</media:description></entry>`;
  const v = parseYouTube('<feed>' + e('a', 'A &amp; B', 'https://www.youtube.com/watch?v=a') + e('b', 'B', 'https://www.youtube.com/shorts/b'));
  assert.deepEqual(v.map((x) => x.hidden), [0, 1]); assert.equal(v[0].title, 'A & B'); assert.equal(v[0].summary, 'One');
});
test('EXIF is removed and the image data kept', () => {
  const b = new Uint8Array([0xff, 0xd8, 0xff, 0xe1, 0, 4, 9, 9, 0xff, 0xe2, 0, 3, 7, 0xff, 0xda, 1, 2, 3]);
  assert.deepEqual([...stripJpeg(b)], [0xff, 0xd8, 0xff, 0xe2, 0, 3, 7, 0xff, 0xda, 1, 2, 3]);
});
test('slugs', () => assert.equal(slugify('Rico’s “Bark” Mitzvah, Café!'), 'ricos-bark-mitzvah-cafe'));
test('captions stay literal and names become links', () => {
  assert.equal(captionToMarkdown('Thanks @nexautous! 5*5 _ok_\n# not a heading zak@winnick.io'), 'Thanks [@nexautous](https://www.instagram.com/nexautous/)! 5\\*5 \\_ok\\_\n\\# not a heading zak@winnick.io');
  assert.equal(captionToMarkdown('@a_b.c.'), '[@a\\_b.c](https://www.instagram.com/a_b.c/).');
});
test('only links that leave the site open in a new tab', () => {
  for (const h of ['/about', '#main', 'mailto:a@b.co', 'https://winnick.io/feed.xml', 'https://www.zakwinnick.com/x']) assert.equal(newTabs(`<a href="${h}">x</a>`), `<a href="${h}">x</a>`);
  assert.equal(newTabs('<a class="btn" href="https://a.co/?u=winnick.io">x</a>'), '<a target="_blank" rel="noopener" class="btn" href="https://a.co/?u=winnick.io">x</a>');
  assert.equal(newTabs('<a href="https://a.co" rel="me" target="_self">x</a>'), '<a target="_blank" rel="me noopener" href="https://a.co">x</a>');
  assert.equal(newTabs('<article><a href="https://winnick.io.evil.co">x</a>'), '<article><a target="_blank" rel="noopener" href="https://winnick.io.evil.co">x</a>');
});
