import test from 'node:test';
import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { readFileSync, rmSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';

const root = new URL('..', import.meta.url).pathname;
const out = new URL('./.x.mjs', import.meta.url).pathname;
await build({ stdin: { contents: "export * from './src/crosspost.js'; export * from './src/db.js'; export { seal, unseal, createToken } from './src/auth.js'; export { api } from './src/api.js'; export { default as worker } from './src/index.js';", resolveDir: root }, bundle: true, format: 'esm', platform: 'node', outfile: out, loader: { '.css': 'text', '.client.js': 'text' } });
const { compose, count, send, crosspost, createPost, postById, crosspostsFor, setSetting, getSetting, seal, unseal, createToken, api, xStart, xFinish } = await import(out);
rmSync(out);
const S = 'https://winnick.io';
const pic = { src: '/uploads/a.jpg', small: '/uploads/a-s.jpg', alt: 'A', w: 4, h: 3 };
const video = { type: 'video', src: '/uploads/2026/abcdefghijkl.mp4', w: 1080, h: 1920, seconds: 30, bytes: 12e6, alt: 'Waves' };
const post = (o) => ({ id: 'abcdefgh', published_at: '2026-12-25T17:00:00.000Z', title: '', html: '', photos: [], clips: [], path: '/2026/12/25/hello.html', ...o });

function world({ expires = Date.now() + 7e6 } = {}) {
  const sql = new DatabaseSync(':memory:'); sql.exec(readFileSync(root + 'schema.sql', 'utf8'));
  const stmt = (q, a = []) => { const run = (f) => { const s = sql.prepare(q); return s[f](...a.map((x) => x ?? null)); }; return { bind: (...v) => stmt(q.replace(/\?(\d)/g, '?$1'), v), first: async () => run('get') ?? null, all: async () => ({ results: run('all') }), run: async () => run('run') }; };
  const size = 12e6; const bytes = new Uint8Array(size);
  const big = new Set();
  const MEDIA = { head: async () => ({ size }), get: async (k, o) => { const n = o?.range ? o.range.length : big.has(k) ? 6e6 : 8; return { httpMetadata: { contentType: 'image/jpeg' }, arrayBuffer: async () => bytes.slice(0, n).buffer }; } };
  const env = { LIVE: '1', SITE_URL: S, SECRET: 'x'.repeat(40), DB: { prepare: (q) => stmt(q), batch: async (l) => { for (const x of l) await x.run(); } }, MEDIA };
  const net = { posts: [], uploads: [], alts: [], parts: [], grants: [], ready: 2, polls: 0, refresh: 'r1', drop: 0, status: 0, big };
  const ok = (d, s = 200) => new Response(JSON.stringify(d), { status: s });
  globalThis.fetch = async (url, init = {}) => {
    const u = new URL(url); const p = u.pathname; assert.equal(u.host, 'api.x.com');
    if (p === '/2/oauth2/token') {
      const f = new URLSearchParams(init.body); net.grants.push(Object.fromEntries(f)); assert.equal(init.headers.authorization, 'Basic ' + btoa('client:secret'));
      if (f.get('grant_type') === 'refresh_token') { if (f.get('refresh_token') !== net.refresh) return ok({ error: 'invalid_request', error_description: 'Value passed for the token was invalid.' }, 400); net.refresh = 'r' + (net.grants.length + 1); }
      return ok({ access_token: 'a' + net.grants.length, refresh_token: net.refresh, expires_in: 7200 });
    }
    assert.match(init.headers.authorization, /^Bearer a/);
    if (p === '/2/users/me') return ok({ data: { id: '7', username: 'ZakWinnick' } });
    if (p === '/2/media/upload' && init.method === 'POST') { net.uploads.push([init.body.get('media').size, init.body.get('media_category')]); return ok({ data: { id: 'm' + net.uploads.length } }); }
    if (p === '/2/media/metadata') { net.alts.push(JSON.parse(init.body)); return ok({ detail: 'no' }, 500); }
    if (p === '/2/media/upload/initialize') { assert.deepEqual(JSON.parse(init.body), { media_type: 'video/mp4', total_bytes: size, media_category: 'tweet_video' }); return ok({ data: { id: 'v1' } }); }
    if (p === '/2/media/upload/v1/append') { net.parts.push([init.body.get('segment_index'), init.body.get('media').size]); return ok({}); }
    if (p === '/2/media/upload/v1/finalize') return ok({ data: { id: 'v1', processing_info: { state: 'pending' } } });
    if (p === '/2/media/upload') { assert.equal(u.search, '?command=STATUS&media_id=v1'); return ok({ data: { processing_info: { state: ++net.polls >= net.ready ? 'succeeded' : 'in_progress' } } }); }
    if (p === '/2/users/7/tweets') { assert.match(u.searchParams.get('start_time'), /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ$/); return ok({ data: net.posts.map((t) => ({ id: t.id, text: (t.text || '').replace(/&/g, '&amp;').replace(/https?:\S+/g, 'https://t.co/abc') + (t.media ? ' https://t.co/pic' : '') })).reverse() }); }
    if (p === '/2/tweets') {
      if (net.status) return ok({ title: 'No', detail: 'You are not permitted.' }, net.status);
      const b = JSON.parse(init.body); const id = String(100 + net.posts.length); net.posts.push({ id, ...b });
      if (net.posts.length === net.drop) throw new Error('dropped');
      return ok({ data: { id, text: b.text } }, 201);
    }
    throw new Error('unexpected ' + url);
  };
  const acct = { id: 'client', secret: 'secret', access: 'a0', refresh: 'r1', expires, user: '7', handle: 'ZakWinnick' };
  return { env, net, sql, acct, connect: async () => setSetting(env.DB, 'account:x', await seal(env, acct)) };
}

test('counting follows X', () => {
  assert.equal(count('x', 'Hello, world! 👋'), 16); assert.equal(count('x', '日本'), 4); assert.equal(count('x', 'cafe\u0301'), 4); assert.equal(count('x', '👩‍🚀🇺🇸'), 4);
  assert.equal(count('x', 'https://example.com/' + 'a'.repeat(90)), 23); assert.equal(count('x', 'See x.io now'), 4 + 23 + 4); assert.equal(count('x', 'It’s “fine”'), 11);
});
test('a post with two photos goes out whole, with no link back', () => {
  const c = compose(post({ html: '<p>Breaking out the big guns…</p>', photos: [pic, pic] }), 'x', S);
  assert.deepEqual([c.posts.length, c.posts[0].text, c.posts[0].photos.length], [1, 'Breaking out the big guns…', 2]);
});
test('long writing and extra photos become threads that fit, in any script', () => {
  for (const words of ['A sentence of words here. '.repeat(40), '日本語の文章です。 '.repeat(60), '字'.repeat(500), '👋'.repeat(300)]) {
    const c = compose(post({ html: `<p>${words}</p>`, photos: Array(9).fill(pic) }), 'x', S);
    assert.ok(c.posts.length > 1 && c.posts.every((o) => count('x', o.text) <= 280));
    assert.deepEqual(c.posts.slice(0, 3).map((o) => o.photos.length), [4, 4, 1]);
    assert.equal(c.posts.map((o) => o.text).join('').replace(/\s/g, ''), words.replace(/\s/g, ''));
  }
  for (const w of ['Many words here. ', '日本語の文章です。 ']) { const c = compose(post({ html: `<p>${w.repeat(900)}</p>` }), 'x', S); assert.ok(!c.whole && count('x', c.posts[0].text) <= 280); assert.ok(c.posts[0].text.length > 60 && c.posts[0].text.endsWith(S + '/2026/12/25/hello.html')); }
});
test('video goes along, audio links here', () => {
  assert.equal(compose(post({ clips: [video] }), 'x', S).posts[0].clip, video);
  const a = compose(post({ html: '<p>Hi</p>', clips: [{ type: 'audio', src: '/uploads/2026/abcdefghijkm.m4a', seconds: 4, bytes: 9 }] }), 'x', S);
  assert.match(a.note, /X doesn’t take audio/); assert.equal(a.posts[0].text, `Hi\n\nListen: ${S}/2026/12/25/hello.html`);
});
const long = post({ html: `<p>${'A sentence of words & more. '.repeat(25)}</p>`, photos: [pic, pic] });
test('threads reply in order, and a dropped answer never makes a double', async () => {
  const { env, net, acct } = world(); const list = compose(long, 'x', S).posts; let saved = []; const step = async (d) => { if (d) saved = structuredClone(d); };
  net.drop = 2;
  await assert.rejects(send.x(env, acct, long, list, { parts: [], step }), /dropped/);
  assert.ok(saved[0].id && saved[1].tried && !saved[1].id);
  assert.equal(await send.x(env, acct, long, list, { parts: saved, step }), 'https://x.com/ZakWinnick/status/100');
  assert.deepEqual(net.posts.map((p) => p.text), list.map((o) => o.text)); assert.ok(list.length >= 3);
  assert.deepEqual(net.posts.map((p) => p.reply?.in_reply_to_tweet_id), [undefined, ...net.posts.slice(0, -1).map((p) => p.id)]);
  assert.deepEqual(net.posts[0].media, { media_ids: ['m1', 'm2'] }); assert.equal(net.posts[1].media, undefined);
  assert.deepEqual(net.alts[0], { id: 'm1', metadata: { alt_text: { text: 'A' } } });
});
test('a clear refusal is reported and can simply be tried again', async () => {
  const { env, net, connect } = world(); await connect(); const { post: p } = await createPost(env.DB, { body: 'Hi', crosspost: ['x'] });
  net.status = 402; await crosspost(env, p); let [c] = await crosspostsFor(env.DB, p.id); assert.equal(c.status, 'failed'); assert.match(c.error, /out of credits/);
  net.status = 403; await crosspost(env, p); [c] = await crosspostsFor(env.DB, p.id); assert.match(c.error, /not permitted/);
  net.status = 0; await crosspost(env, p); [c] = await crosspostsFor(env.DB, p.id); assert.deepEqual([c.status, c.url, net.posts.length], ['sent', 'https://x.com/ZakWinnick/status/100', 1]);
});
test('a photo over 5 MB goes as its smaller copy', async () => {
  const { env, net, acct } = world(); net.big.add('a.jpg'); const p = post({ photos: [pic] });
  await send.x(env, acct, p, compose(p, 'x', S).posts, { step: async () => {} });
  assert.deepEqual(net.uploads, [[8, 'tweet_image']]); assert.equal('text' in net.posts[0], false);
});
test('video is sent once, even across runs', async () => {
  const { env, net, acct } = world(); net.ready = 99; let saved = []; const step = async (d) => { if (d) saved = structuredClone(d); }; const p = post({ html: '<p>Surf</p>', clips: [video] }); const list = compose(p, 'x', S).posts;
  await assert.rejects(send.x(env, acct, p, list, { parts: [], step, deadline: 0, wait: 1 }), (e) => e.later);
  net.ready = 0; await send.x(env, acct, p, list, { parts: saved, step, deadline: Infinity, wait: 1 });
  assert.deepEqual(net.parts, [['0', 5e6], ['1', 5e6], ['2', 2e6]]); assert.deepEqual(net.posts.map((t) => [t.text, t.media.media_ids]), [['Surf', ['v1']]]);
});
test('an old sign-in is renewed once and saved, also when two posts need it together', async () => {
  const { env, net, sql, connect } = world({ expires: 1 }); await connect();
  const a = (await createPost(env.DB, { body: 'One', crosspost: ['x'] })).post; const b = (await createPost(env.DB, { body: 'Two', crosspost: ['x'] })).post;
  await Promise.all([crosspost(env, a), crosspost(env, b)]);
  assert.deepEqual([(await crosspostsFor(env.DB, a.id))[0].status, (await crosspostsFor(env.DB, b.id))[0].status], ['sent', 'sent']);
  assert.equal((await unseal(env, await getSetting(env.DB, 'account:x'))).refresh, net.refresh);
  net.refresh = 'gone'; await setSetting(env.DB, 'account:x', await seal(env, { ...(await unseal(env, await getSetting(env.DB, 'account:x'))), expires: 1 }));
  const c = (await createPost(env.DB, { body: 'Three', crosspost: ['x'] })).post; await crosspost(env, c); assert.match((await crosspostsFor(env.DB, c.id))[0].error, /Connect it again/); void sql;
});
test('connecting: right address, right scopes, keys kept', async () => {
  const { env, net } = world();
  await assert.rejects(xStart(env, S, { id: 'short', secret: 'x' }));
  const { pending, authorize } = await xStart(env, S, { id: 'client1234567890', secret: 's'.repeat(40) }); const u = new URL(authorize('st'));
  assert.equal(u.origin + u.pathname, 'https://x.com/i/oauth2/authorize'); assert.equal(u.searchParams.get('redirect_uri'), S + '/write/x'); assert.equal(u.searchParams.get('scope'), 'tweet.read tweet.write users.read media.write offline.access'); assert.ok(!u.search.includes('+'));
  const p = await unseal(env, pending); assert.equal(await xFinish(env, await seal(env, { ...p, id: 'client', secret: 'secret' }), 'code'), 'ZakWinnick');
  assert.equal(net.grants[0].code_verifier, p.verifier); assert.equal((await unseal(env, await getSetting(env.DB, 'account:x'))).user, '7');
});
test('posts from the app go to X too, without the app noticing', async () => {
  const { env, net, connect } = world(); const { token } = await createToken(env, 'iPhone'); const jobs = []; const ctx = { waitUntil: (p) => jobs.push(p) };
  const ask = async (method, path, body) => { const r = await api(new Request(`${S}/api/${path}`, { method, headers: { authorization: 'Bearer ' + token }, body: body && JSON.stringify(body) }), env, ctx, path); await Promise.all(jobs); return r.json(); };
  let p = await ask('POST', 'posts', { body: 'Before', crosspost: ['bluesky'] }); assert.deepEqual((await postById(env.DB, p.id)).crosspost, ['bluesky']);
  await connect();
  await ask('PATCH', 'posts/' + p.id, { body: 'Before, fixed', crosspost: ['bluesky'] }); assert.deepEqual((await postById(env.DB, p.id)).crosspost, ['bluesky']);
  p = await ask('POST', 'posts', { body: 'Only here', crosspost: [] }); assert.deepEqual((await postById(env.DB, p.id)).crosspost, []);
  p = await ask('POST', 'posts', { body: 'Draft', status: 'draft', crosspost: ['bluesky'] }); assert.equal(net.posts.length, 0); assert.deepEqual(p.crosspost, ['bluesky']);
  p = await ask('PATCH', 'posts/' + p.id, { status: 'published', crosspost: ['bluesky'] }); assert.deepEqual(p.crosspost, ['bluesky']); assert.deepEqual(net.posts.map((t) => t.text), ['Draft']);
  await ask('PATCH', 'posts/' + p.id, { body: 'Edited', crosspost: ['bluesky'] }); assert.deepEqual((await postById(env.DB, p.id)).crosspost, ['bluesky', 'x']); assert.equal(net.posts.length, 1);
});
