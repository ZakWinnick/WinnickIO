import test from 'node:test';
import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { build } from 'esbuild';
import { rmSync } from 'node:fs';
const root = new URL('..', import.meta.url).pathname; const out = new URL('./.x.mjs', import.meta.url).pathname;
await build({ stdin: { contents: "export * from './src/crosspost.js';", resolveDir: root }, bundle: true, format: 'esm', platform: 'node', outfile: out });
const { compose, count, send, xSign } = await import(out); rmSync(out);
const S = 'https://winnick.io';
const a = { key: 'k', secret: 's&1', token: 't', tokenSecret: 'u/2', handle: 'ZakWinnick' };
const pic = { src: '/uploads/a.jpg', small: '/uploads/a-s.jpg', alt: 'A', w: 4, h: 3 };
const video = { type: 'video', src: '/uploads/2026/abcdefghijkl.mp4', w: 9, h: 16, seconds: 30, bytes: 9e6, alt: '' };
const post = (o) => ({ id: 'p', published_at: '2026-12-25T17:00:00.000Z', title: '', html: '', photos: [], clips: [], path: '/2026/12/25/hello.html', ...o });

test('X counts addresses as 23 and emoji as 2', () => {
  assert.equal(count('x', 'hi https://example.com/a/very/long/address/that/keeps/going'), 26);
  assert.equal(count('x', 'winnick.io'), 23); assert.equal(count('x', '👩‍🚀🇺🇸'), 4); assert.equal(count('x', '“Hi” é…'), 8); assert.equal(count('x', '日本'), 4);
});
test('native on X: no link back, names lose their @, long writing threads', () => {
  assert.equal(compose(post({ html: '<p>Hi <a href="https://www.instagram.com/bob/">@bob</a></p>', photos: [pic] }), 'x', S).posts[0].text, 'Hi bob');
  const c = compose(post({ title: 'T', html: `<p>${'A sentence of words 🎉. '.repeat(40)}</p>`, photos: Array(5).fill(pic) }), 'x', S);
  assert.ok(c.whole && c.posts.length > 2); for (const o of c.posts) assert.ok(count('x', o.text) <= 280); assert.deepEqual(c.posts.slice(0, 2).map((o) => o.photos.length), [4, 1]);
  assert.ok(compose(post({ html: `<p>${'日'.repeat(300)}</p>` }), 'x', S).posts.every((o) => count('x', o.text) <= 280));
  assert.match(compose(post({ clips: [{ type: 'audio', src: '/uploads/2026/abcdefghijkm.m4a', seconds: 5, bytes: 9 }] }), 'x', S).posts[0].text, /^Listen: https/);
});
test('requests are signed the way X checks them', async () => {
  const url = 'https://api.x.com/2/media/upload?command=STATUS&media_id=1'; const h = await xSign(a, 'GET', url, { nonce: 'n', time: 5 });
  const base = 'GET&https%3A%2F%2Fapi.x.com%2F2%2Fmedia%2Fupload&' + encodeURIComponent('command=STATUS&media_id=1&oauth_consumer_key=k&oauth_nonce=n&oauth_signature_method=HMAC-SHA1&oauth_timestamp=5&oauth_token=t&oauth_version=1.0');
  assert.ok(h.includes(`oauth_signature="${encodeURIComponent(createHmac('sha1', 's%261&u%2F2').update(base).digest('base64'))}"`));
});
function x() {
  const net = { segs: [], inits: [], alts: [], posts: [], polls: 0, drop: 0 };
  const size = 9e6; const ok = (d, status = 200) => new Response(JSON.stringify(d), { status });
  globalThis.fetch = async (url, init) => {
    const u = new URL(url); assert.match(init.headers.authorization, /^OAuth /);
    if (u.pathname.endsWith('/initialize')) { const b = JSON.parse(init.body); net.inits.push(b.media_category); return ok({ data: { id: String(100 + net.inits.length) } }); }
    if (u.pathname.endsWith('/append')) { net.segs.push([init.body.get('segment_index'), init.body.get('media').size]); return ok({ data: {} }); }
    if (u.pathname.endsWith('/finalize')) return ok({ data: {} });
    if (u.pathname.endsWith('/media/upload')) return ok({ data: { processing_info: { state: ++net.polls < 3 ? 'in_progress' : 'succeeded' } } });
    if (u.pathname.endsWith('/metadata')) { net.alts.push(JSON.parse(init.body)); return ok({ data: {} }); }
    if (u.pathname.endsWith('/tweets')) {
      const b = JSON.parse(init.body);
      if (net.posts.some((p) => p.text === b.text && p.text)) return ok({ detail: 'You are not allowed to create a Post with duplicate content.' }, 403);
      net.posts.push(b); if (net.drop === net.posts.length) { net.drop = 0; throw new Error('dropped'); }
      return ok({ data: { id: String(net.posts.length) } }, 201);
    }
    throw new Error('unexpected ' + url);
  };
  const env = { MEDIA: { head: async () => ({ size, httpMetadata: {} }), get: async (k, o) => ({ arrayBuffer: async () => new ArrayBuffer(o.range.length) }) } };
  return { net, env };
}
test('photos and threads on X, with nothing sent or paid for twice', async () => {
  const { net, env } = x(); const p = post({ html: `<p>${'A sentence of words. '.repeat(20)}</p>`, photos: [pic] }); const list = compose(p, 'x', S).posts;
  let saved = []; const step = async (d) => { if (d) saved = structuredClone(d); }; net.drop = 2;
  await assert.rejects(send.x(env, a, p, list, { parts: [], step, deadline: Infinity, wait: 0 }));
  assert.equal(await send.x(env, a, p, list, { again: true, parts: saved, step, deadline: Infinity, wait: 0 }), 'https://x.com/ZakWinnick/status/1');
  assert.equal(net.posts.length, 2); assert.equal(net.inits.length, 1); assert.equal(net.posts[1].reply.in_reply_to_tweet_id, '1'); assert.deepEqual(net.posts[0].media.media_ids, ['101']); assert.equal(net.alts[0].metadata.alt_text.text, 'A');
});
test('video on X goes in pieces and waits for processing', async () => {
  const { net, env } = x(); const p = post({ html: '<p>Surf</p>', clips: [video] });
  await send.x(env, a, p, compose(p, 'x', S).posts, { parts: [], step: async () => {}, deadline: Infinity, wait: 0 });
  assert.deepEqual(net.segs, [['0', 4194304], ['1', 4194304], ['2', 611392]]); assert.equal(net.polls, 3); assert.deepEqual(net.inits, ['tweet_video']); assert.equal(net.posts.length, 1);
});
