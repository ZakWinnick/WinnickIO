import test from 'node:test';
import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { rmSync } from 'node:fs';

const out = new URL('./.build.mjs', import.meta.url).pathname;
await build({ stdin: { contents: "export * from './src/crosspost.js'; export * from './src/util.js'; export * from './src/sync.js'; export { stripJpeg } from './src/api.js'; export { seal } from './src/auth.js';", resolveDir: new URL('..', import.meta.url).pathname }, bundle: true, format: 'esm', platform: 'node', outfile: out });
const { compose, send, bskyRecord, facets, count, recordKey, htmlToText, parseYouTube, stripJpeg, slugify, captionToMarkdown, syncInstagram, newTabs } = await import(out);
rmSync(out);
const S = 'https://winnick.io';
const post = (o) => ({ title: '', html: '', photos: [], path: '/2026/12/25/hello.html', ...o });
const pic = { src: '/uploads/a.jpg', small: '/uploads/a-s.jpg', alt: 'A', w: 4, h: 3 };

const one = (...a) => { const c = compose(...a); assert.equal(c.posts.length, 1); return c.posts[0]; };
const BOTH = ['bluesky', 'mastodon']; const MAX = { bluesky: 300, mastodon: 500 };
const linked = (o) => { const b = new TextEncoder().encode(o.text); return facets(o.text, o.links).map((f) => [new TextDecoder().decode(b.slice(f.index.byteStart, f.index.byteEnd)), f.features[0].uri]); };

test('short notes go out whole, with no link back', () => {
  for (const s of BOTH) assert.equal(one(post({ html: '<p>Hello &amp; good morning</p>' }), s, S).text, 'Hello & good morning');
});
test('titled posts are native: title, then the words, no link', () => {
  for (const s of BOTH) assert.equal(one(post({ title: 'Big News', html: '<p>Words</p>' }), s, S).text, 'Big News\n\nWords');
  assert.equal(one(post({ title: 'Big News' }), 'mastodon', S).text, 'Big News');
});
test('inline links survive on both networks, also after a title', () => {
  const p = post({ title: '🎉 Hi', html: '<p>With the <a href="https://a.example/x">Rivian Club</a> today 🎉</p>' });
  assert.deepEqual(linked(one(p, 'bluesky', S)), [['Rivian Club', 'https://a.example/x']]);
  assert.equal(one(p, 'mastodon', S).text, '🎉 Hi\n\nWith the Rivian Club (https://a.example/x) today 🎉');
});
test('bare addresses: short label on Bluesky, whole on Mastodon', () => {
  const u = 'https://www.example.com/' + 'long/'.repeat(80) + 'end';
  const p = post({ html: `<p>See <a href="${u}">${u}</a> now</p>` });
  const [[label, uri]] = linked(one(p, 'bluesky', S));
  assert.equal(uri, u); assert.ok(label.startsWith('example.com/long') && label.length === 40);
  assert.equal(one(p, 'mastodon', S).text, `See ${u} now`);
});
test('an Instagram name never tags someone on Mastodon', () => {
  const p = post({ html: '<p>Thanks <a href="https://www.instagram.com/bob/">@bob</a>!</p>' });
  assert.equal(one(p, 'mastodon', S).text, 'Thanks https://www.instagram.com/bob/!');
  assert.deepEqual(linked(one(p, 'bluesky', S)), [['@bob', 'https://www.instagram.com/bob/']]);
});
test('long writing becomes a thread with nothing lost', () => {
  const para = (n) => `<p>Paragraph ${n} has émoji 👩‍🚀 in it. ${'It keeps going for a while, one sentence at a time. '.repeat(4)}See <a href="https://a.example/${n}">page ${n}</a>.</p>`;
  const p = post({ title: 'A Long One', html: [1, 2, 3, 4].map(para).join('\n') });
  for (const s of BOTH) {
    const c = compose(p, s, S);
    assert.ok(c.whole && c.posts.length > 1);
    for (const o of c.posts) { assert.ok(count(s, o.text) <= MAX[s] && o.text === o.text.trim() && o.text); assert.match(o.text, /[.!?)]$/); }
    const all = c.posts.map((o) => o.text).join(' ').replace(/\s+/g, ' ');
    const want = compose(p, s, S).posts.length && htmlToText(p.html).text.replace(/\s+/g, ' ');
    assert.equal(all.replace(/ \(https[^)]*\)/g, ''), 'A Long One ' + want);
    assert.ok(!all.includes('winnick.io'));
    if (s === 'bluesky') assert.deepEqual(c.posts.flatMap(linked).map((x) => x[1]), [1, 2, 3, 4].map((n) => 'https://a.example/' + n));
  }
});
test('one enormous word still fits', () => {
  const c = compose(post({ html: `<p>${'x'.repeat(700)}</p>` }), 'bluesky', S);
  assert.deepEqual(c.posts.map((o) => o.text.length), [300, 300, 100]);
});
test('writing too long for a thread opens there and links here', () => {
  for (const s of BOTH) {
    const c = compose(post({ title: 'Essay', html: `<p>${'Many words here. '.repeat(500)}</p>`, photos: [pic] }), s, S);
    assert.ok(!c.whole && c.posts.length === 1 && c.posts[0].photos.length === 1);
    assert.ok(count(s, c.posts[0].text) <= MAX[s]); assert.ok(c.posts[0].text.endsWith('winnick.io/2026/12/25/hello.html'));
  }
});
test('photos: ten a post on Bluesky, four on Mastodon, the rest in replies', () => {
  const p = post({ html: '<p>Dump</p>', photos: Array(15).fill(pic) });
  const n = (s) => compose(p, s, S).posts.map((o) => o.photos.length);
  assert.deepEqual(n('bluesky'), [10, 5]); assert.deepEqual(n('mastodon'), [4, 4, 4, 3]);
  assert.equal(bskyRecord({ text: '', links: [], photos: Array(4).fill(pic) }, [1, 2, 3, 4], '').embed.$type, 'app.bsky.embed.images');
  assert.equal(bskyRecord({ text: '', links: [], photos: Array(5).fill(pic) }, [1, 2, 3, 4, 5], '').embed.items.length, 5);
});
test('photos inside the writing come along', () => {
  const o = one(post({ html: '<p>Hi</p><figure><img alt="A &amp; B" src="/uploads/x.jpg" srcset="/uploads/x-s.jpg 1000w, /uploads/x.jpg 2000w" width="4" height="3"></figure><img src="https://else.example/y.jpg">' }), 'bluesky', S);
  assert.deepEqual(o.photos, [{ src: '/uploads/x.jpg', small: '/uploads/x-s.jpg', alt: 'A & B', w: 4, h: 3 }]);
});
test('photo with no words still works', () => assert.equal(one(post({ photos: [pic] }), 'mastodon', S).text, ''));

// Stand-in servers: they remember what they were sent and can drop the connection after saving.
function network() {
  const bsky = new Map(); const masto = []; let drop = -1; let calls = 0;
  const ok = (d) => new Response(JSON.stringify(d), { headers: { 'content-type': 'application/json' } });
  globalThis.fetch = async (url, init = {}) => {
    const u = new URL(url); const body = typeof init.body === 'string' ? JSON.parse(init.body) : null;
    if (u.pathname.endsWith('createSession')) return ok({ accessJwt: 'x', did: 'did:plc:me', handle: 'winnick.io' });
    if (u.pathname.endsWith('uploadBlob')) return ok({ blob: { n: init.body.byteLength } });
    if (u.pathname.endsWith('getRecord')) { const r = bsky.get(u.searchParams.get('rkey')); return r ? ok(r) : new Response('{}', { status: 400 }); }
    if (u.pathname.endsWith('/media')) return ok({ id: 'm', url: 'x' });
    const cut = ++calls === drop;
    if (u.pathname.endsWith('createRecord')) {
      if (bsky.has(body.rkey)) return new Response('{"message":"exists"}', { status: 400 });
      const r = { uri: `at://did:plc:me/app.bsky.feed.post/${body.rkey}`, cid: 'cid' + bsky.size, value: body.record }; bsky.set(body.rkey, r);
      if (cut) { bsky.get(body.rkey); throw new Error('dropped'); }
      return ok(r);
    }
    if (u.pathname.endsWith('/statuses')) { if (cut) throw new Error('dropped'); const r = { id: String(masto.length + 1), url: `https://m.example/${masto.length + 1}`, body }; masto.push(r); return ok(r); }
    throw new Error('unexpected ' + url);
  };
  return { bsky, masto, dropAt: (n) => { drop = calls + n; } };
}
const env = { MEDIA: { get: async () => ({ arrayBuffer: async () => new ArrayBuffer(8), httpMetadata: {} }) } };
const long = { id: 'abc', published_at: '2026-12-25T17:00:00.000Z', ...post({ title: 'T', html: `<p>${'A sentence of words. '.repeat(55)}</p>`, photos: Array(6).fill(pic) }) };

test('Bluesky thread: replies chain, and a retry finishes it without doubles', async () => {
  const net = network(); const list = compose(long, 'bluesky', S).posts; const acct = { pds: 'https://pds.example', handle: 'winnick.io', password: 'x' };
  const step = async () => {};
  const real = globalThis.fetch; let n = 0;
  globalThis.fetch = async (u, i) => { if (String(u).endsWith('createRecord') && ++n === 3) throw new Error('down'); if (n === 3 && String(u).includes('getRecord')) return new Response('{}', { status: 400 }); return real(u, i); };
  await assert.rejects(send.bluesky(env, acct, long, list, { again: false, step }));
  assert.equal(net.bsky.size, 2);
  globalThis.fetch = real;
  const url = await send.bluesky(env, acct, long, list, { again: true, step });
  const made = [...net.bsky.entries()];
  assert.equal(made.length, list.length); assert.ok(list.length > 3);
  assert.equal(url, 'https://bsky.app/profile/winnick.io/post/' + made[0][0]);
  assert.equal(made[0][1].value.reply, undefined);
  made.slice(1).forEach(([k, r], i) => { assert.equal(r.value.reply.root.uri, made[0][1].uri); assert.equal(r.value.reply.parent.uri, made[i][1].uri); assert.ok(k > made[i][0]); });
  assert.deepEqual(made.map(([, r]) => r.value.text), list.map((o) => o.text));
});
test('Mastodon thread: replies chain, and a retry finishes it without doubles', async () => {
  const net = network(); const list = compose(long, 'mastodon', S).posts; const acct = { server: 'https://m.example', token: 'x' };
  let saved = []; const step = async (d) => { saved = structuredClone(d); };
  net.dropAt(2);
  await assert.rejects(send.mastodon(env, acct, long, list, { parts: [], step }));
  assert.equal(saved.length, 1);
  assert.equal(await send.mastodon(env, acct, long, list, { parts: saved, step }), 'https://m.example/1');
  assert.deepEqual(net.masto.map((r) => r.body.status), list.map((o) => o.text));
  assert.deepEqual(net.masto.map((r) => r.body.in_reply_to_id), [undefined, ...net.masto.slice(0, -1).map((r) => r.id)]);
  assert.deepEqual(net.masto.map((r) => r.body.visibility), ['public', ...list.slice(1).map(() => 'unlisted')]);
  assert.deepEqual(net.masto.map((r) => r.body.media_ids.length), [4, 2, ...list.slice(2).map(() => 0)]);
});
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
