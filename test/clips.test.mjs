import test from 'node:test';
import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { readFileSync, rmSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';

const root = new URL('..', import.meta.url).pathname;
const out = new URL('./.clips.mjs', import.meta.url).pathname;
await build({ stdin: { contents: "export * from './src/crosspost.js'; export * from './src/clips.js'; export * from './src/db.js'; export { seal } from './src/auth.js'; export { rss, jsonFeed, clips as clipHtml } from './src/render.js';", resolveDir: root }, bundle: true, format: 'esm', platform: 'node', outfile: out, loader: { '.css': 'text', '.client.js': 'text' } });
const { compose, send, bskyRecord, facets, crosspost, sendWaiting, createPost, updatePost, postById, crosspostsFor, setSetting, seal, looksRight, rss, jsonFeed, clipHtml, feed } = await import(out);
rmSync(out);
const S = 'https://winnick.io';
const BOTH = ['bluesky', 'mastodon'];
const video = { type: 'video', src: '/uploads/2026/abcdefghijkl.mp4', poster: '/uploads/2026/p.jpg', w: 1080, h: 1920, seconds: 30, bytes: 25e6, alt: 'Waves' };
const audio = { type: 'audio', src: '/uploads/2026/abcdefghijkm.m4a', seconds: 42, bytes: 5e5, alt: 'A note' };
const pic = { src: '/uploads/a.jpg', small: '/uploads/a-s.jpg', alt: 'A', w: 4, h: 3 };
const post = (o) => ({ title: '', html: '', photos: [], clips: [], path: '/2026/12/25/hello.html', ...o });

test('a video goes out native on both, with the words', () => {
  for (const s of BOTH) { const c = compose(post({ html: '<p>Surf</p>', clips: [video] }), s, S); assert.deepEqual([c.posts.length, c.posts[0].text, c.posts[0].clip, c.note], [1, 'Surf', video, undefined]); }
});
test('video, photos and audio each get their own post', () => {
  const p = post({ html: '<p>All</p>', clips: [audio, video], photos: [pic, pic] });
  const m = compose(p, 'mastodon', S).posts;
  assert.deepEqual(m.map((o) => o.clip?.type || o.photos.length), ['video', 2, 'audio']);
  const b = compose(p, 'bluesky', S);
  assert.deepEqual(b.posts.map((o) => o.clip?.type || o.photos.length), ['video', 2]);
  assert.match(b.posts[0].text, /^All\n\nListen: winnick\.io\/2026/); assert.match(b.note, /audio/);
  const f = facets(b.posts[0].text, b.posts[0].links); assert.equal(f[0].features[0].uri, S + p.path);
});
test('audio on Bluesky is a card, with no address in the words', () => {
  const o = compose(post({ html: '<p>Listen up</p>', clips: [audio] }), 'bluesky', S).posts[0];
  assert.equal(o.text, 'Listen up'); assert.equal(o.card.url, S + '/2026/12/25/hello.html');
  const r = bskyRecord(o, [], '', null, { b: 1 }); assert.equal(r.embed.$type, 'app.bsky.embed.external'); assert.equal(r.embed.external.description, 'A note');
});
test('too long or too big links here instead, and says so', () => {
  const long = { ...video, seconds: 700, bytes: 2e8 }; const p = post({ html: '<p>Hi</p>', clips: [long] });
  assert.match(compose(p, 'bluesky', S).note, /10 minutes/); assert.ok(compose(p, 'bluesky', S).posts[0].card);
  const m = compose(p, 'mastodon', S); assert.match(m.note, /99 MB/); assert.equal(m.posts[0].text, `Hi\n\nWatch: ${S}/2026/12/25/hello.html`);
  assert.match(compose(post({ clips: [{ ...video, bytes: 31e7 }] }), 'bluesky', S).note, /300 MB/);
  assert.equal(compose(post({ clips: [long] }), 'mastodon', S).posts[0].text, `Watch: ${S}/2026/12/25/hello.html`);
});
test('an essay with audio has one link, not two', () => {
  const c = compose(post({ html: `<p>${'Many words here. '.repeat(500)}</p>`, clips: [audio] }), 'bluesky', S);
  assert.equal(c.whole, false); assert.equal(c.posts[0].text.match(/winnick\.io/g).length, 1);
});
test('files are what they claim to be', () => {
  const b = (s) => new TextEncoder().encode(s);
  assert.ok(looksRight(b('\0\0\0\x18ftypmp42'), 'mp4') && looksRight(b('ID3\x04'), 'mp3') && looksRight(new Uint8Array([0xff, 0xfb]), 'mp3'));
  assert.ok(!looksRight(b('<html><body>'), 'mp4') && !looksRight(b('\0\0\0\x18ftyp'), 'mp3'));
});

// A real database and stand-in networks.
function world() {
  const sql = new DatabaseSync(':memory:'); sql.exec(readFileSync(root + 'schema.sql', 'utf8'));
  const stmt = (q, a = []) => { const run = (f) => sql.prepare(q)[f](...a.map((x) => x ?? null)); return { bind: (...v) => stmt(q, v), first: async () => run('get') ?? null, all: async () => ({ results: run('all') }), run: async () => run('run') }; };
  const size = 25e6; const bytes = new Uint8Array(size).map((_, i) => i % 251);
  const MEDIA = {
    head: async () => ({ size }),
    get: async (k, o) => { const { offset = 0, length = size } = o?.range || {}; const b = bytes.subarray(offset, offset + length); return { size, httpMetadata: { contentType: k.endsWith('m4a') ? 'audio/mp4' : 'video/mp4' }, arrayBuffer: async () => b.slice().buffer, body: new Blob([b]).stream() }; },
  };
  const env = { LIVE: '1', SITE_URL: S, SECRET: 'x'.repeat(40), DB: { prepare: (q) => stmt(q), batch: async (l) => { for (const x of l) await x.run(); } }, MEDIA };
  const net = { starts: 0, parts: [], polls: 0, ready: 2, uploads: [], records: [], statuses: [], fail: null };
  const ok = (d, status = 200) => new Response(JSON.stringify(d), { status });
  globalThis.fetch = async (url, init = {}) => {
    const u = new URL(url); const p = u.pathname.split('/').pop();
    if (net.fail === p) { net.fail = null; throw new Error('dropped'); }
    if (p.endsWith('createSession')) return ok({ accessJwt: 's', did: 'did:plc:me', handle: 'winnick.io', didDoc: { service: [{ id: '#atproto_pds', serviceEndpoint: 'https://shy.host.bsky.network' }] } });
    if (p.endsWith('getServiceAuth')) { assert.equal(u.searchParams.get('aud'), 'did:web:shy.host.bsky.network'); return ok({ token: 't' }); }
    if (p === 'app.bsky.video.startUpload') { net.starts++; const b = JSON.parse(init.body); assert.equal(b.sizeBytes, size); return ok({ jobId: 'up' + net.starts, partSizeBytes: 8e6, partCount: 4 }); }
    if (p === 'app.bsky.video.uploadPart') { net.parts.push(init.body.byteLength); return ok({}); }
    if (p === 'app.bsky.video.finishUpload') return ok({ completedJobId: 'job1', jobStatus: {} });
    if (p === 'app.bsky.video.getJobStatus') { assert.equal(u.searchParams.get('jobId'), 'job1'); return ok({ jobStatus: ++net.polls >= net.ready ? { state: 'JOB_STATE_COMPLETED', blob: { $type: 'blob', n: 1 } } : { state: 'JOB_STATE_ENCODING' } }); }
    if (p.endsWith('uploadBlob')) return ok({ blob: { thumb: 1 } });
    if (p.endsWith('getRecord')) return ok({}, 400);
    if (p.endsWith('createRecord')) { const b = JSON.parse(init.body); net.records.push(b.record); return ok({ uri: 'at://x/' + b.rkey, cid: 'c' }); }
    if (u.pathname === '/api/v2/media') { const form = await new Response(init.body, { headers: { 'content-type': init.headers['content-type'] } }).formData(); const f = form.get('file'); net.uploads.push([f.size, f.type, f.name, form.get('description')]); return ok({ id: 'm' + net.uploads.length, url: null }, 202); }
    if (u.pathname.startsWith('/api/v1/media/')) return ok({}, ++net.polls >= net.ready ? 200 : 206);
    if (p === 'statuses') { const b = JSON.parse(init.body); net.statuses.push(b); return ok({ id: 's' + net.statuses.length, url: 'https://m.example/' + net.statuses.length }); }
    throw new Error('unexpected ' + url);
  };
  return { env, net, sql };
}
const connect = async (env) => { await setSetting(env.DB, 'account:bluesky', await seal(env, { handle: 'winnick.io', password: 'x', pds: 'https://bsky.social' })); await setSetting(env.DB, 'account:mastodon', await seal(env, { server: 'https://m.example', token: 'x', handle: 'z' })); };
const acct = { bluesky: { pds: 'https://bsky.social', handle: 'winnick.io', password: 'x' }, mastodon: { server: 'https://m.example', token: 'x' } };

test('Bluesky video: sent in exact parts, then embedded', async () => {
  const { env, net } = world(); const p = { id: 'abc', published_at: '2026-12-25T17:00:00.000Z', ...post({ html: '<p>Surf</p>', clips: [video] }) };
  await send.bluesky(env, acct.bluesky, p, compose(p, 'bluesky', S).posts, { again: false, step: async () => {}, deadline: Infinity, wait: 1 });
  assert.deepEqual(net.parts, [8e6, 8e6, 8e6, 1e6]);
  assert.deepEqual(net.records[0].embed, { $type: 'app.bsky.embed.video', video: { $type: 'blob', n: 1 }, alt: 'Waves', aspectRatio: { width: 1080, height: 1920 } });
});
test('Bluesky video still processing: the next run waits for the same one', async () => {
  const { env, net } = world(); net.ready = 99; let saved = []; const step = async (d) => { if (d) saved = structuredClone(d); };
  const p = { id: 'abc', published_at: '2026-12-25T17:00:00.000Z', ...post({ clips: [video] }) }; const list = compose(p, 'bluesky', S).posts;
  await assert.rejects(send.bluesky(env, acct.bluesky, p, list, { step, parts: [], deadline: 0, wait: 1 }), (e) => e.later);
  assert.deepEqual(saved, [{ src: video.src, job: 'job1' }]); net.ready = 0;
  await send.bluesky(env, acct.bluesky, p, list, { again: true, step, parts: saved, deadline: Infinity, wait: 1 });
  assert.equal(net.starts, 1); assert.equal(net.records.length, 1);
});
test('Mastodon: whole file streamed with its description, once, even across runs', async () => {
  const { env, net } = world(); net.ready = 99; let saved = []; const step = async (d) => { if (d) saved = structuredClone(d); };
  const p = { id: 'abc', published_at: '2026-12-25T17:00:00.000Z', ...post({ html: '<p>Hi</p>', clips: [video, audio] }) }; const list = compose(p, 'mastodon', S).posts;
  await assert.rejects(send.mastodon(env, acct.mastodon, p, list, { step, parts: [], deadline: 0, wait: 1 }), (e) => e.later);
  net.ready = 0;
  assert.equal(await send.mastodon(env, acct.mastodon, p, list, { step, parts: saved, deadline: Infinity, wait: 1 }), 'https://m.example/1');
  assert.deepEqual(net.uploads, [[25e6, 'video/mp4', 'abcdefghijkl.mp4', 'Waves'], [25e6, 'audio/mp4', 'abcdefghijkm.m4a', 'A note']]);
  assert.deepEqual(net.statuses.map((s) => [s.status, s.media_ids, s.in_reply_to_id]), [['Hi', ['m1'], undefined], ['', ['m2'], 's1']]);
});
test('publishing leaves video for the timer, sends the rest now, and recovers from a dropped line', async () => {
  const { env, net, sql } = world(); await connect(env); net.ready = 1;
  const { post: p } = await createPost(env.DB, { body: 'A note', clips: [audio], crosspost: BOTH });
  await crosspost(env, p);
  assert.deepEqual((await crosspostsFor(env.DB, p.id)).map((c) => [c.service, c.status]), [['bluesky', 'sent'], ['mastodon', 'waiting']]);
  assert.equal(net.records[0].embed.external.thumb.thumb, 1);
  net.fail = 'statuses'; await sendWaiting(env);
  assert.equal((await crosspostsFor(env.DB, p.id))[1].status, 'failed');
  await crosspost(env, p, ['mastodon']); assert.equal((await crosspostsFor(env.DB, p.id))[1].status, 'waiting');
  await sendWaiting(env); await sendWaiting(env);
  const m = (await crosspostsFor(env.DB, p.id))[1]; assert.deepEqual([m.status, m.attempts, net.uploads.length, net.statuses.length], ['sent', 2, 1, 1]);
  sql.prepare("UPDATE crossposts SET status='sending', updated_at='2026-01-01T00:00:00Z', parts='[]' WHERE service='bluesky'").run();
  await sendWaiting(env); assert.equal((await crosspostsFor(env.DB, p.id))[0].status, 'sent');
});
test('posts keep their clips, old apps can’t drop them, and pages and feeds carry them', async () => {
  const { env } = world();
  const { post: p } = await createPost(env.DB, { clips: [{ ...video, extra: 1 }], status: 'published' });
  assert.equal(p.kind, 'clip'); assert.match(p.path, /\/video\.html$/); assert.deepEqual(p.clips, [video]);
  const { post: q } = await updatePost(env.DB, p.id, { body: 'New words' }); assert.deepEqual(q.clips, [video]);
  const { post: a } = await createPost(env.DB, { body: 'Hm', clips: [audio] }); assert.equal(a.kind, 'sound'); assert.equal(a.clips[0].poster, undefined);
  await assert.rejects(createPost(env.DB, { clips: [{ src: '/uploads/2026/../x.mp4' }] })); await assert.rejects(createPost(env.DB, { clips: [{ src: 'https://e.example/x.mp4' }] }));
  assert.deepEqual((await feed(env.DB, 'videos', 9, 0)).items.map((x) => x.id), [p.id]); assert.deepEqual((await feed(env.DB, 'posts', 9, 0)).items.map((x) => x.id), [a.id]);
  const x = rss(env, [q, a]); assert.match(x, /<enclosure url="https:\/\/winnick\.io\/uploads\/2026\/abcdefghijkl\.mp4" length="25000000" type="video\/mp4"\/>/); assert.match(x, /type="audio\/mp4"/);
  assert.equal(jsonFeed(env, [a]).items[0].attachments[0].duration_in_seconds, 42);
  assert.ok(!clipHtml([{ ...audio, alt: '"><script>' }]).includes('<script>'));
});
