import test from 'node:test';
import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { rmSync } from 'node:fs';

const out = new URL('./.build-feed.mjs', import.meta.url).pathname;
await build({ entryPoints: [new URL('../src/render.js', import.meta.url).pathname], bundle: true, format: 'esm', platform: 'node', loader: { '.css': 'text', '.client.js': 'text' }, outfile: out });
const { rss } = await import(out);
rmSync(out);

test('photos are in content:encoded, with whole addresses', () => {
  const xml = rss({ SITE_URL: 'https://winnick.io' }, [{ title: '', html: '<p>Hi</p>', clips: [], photos: [{ src: '/uploads/a.jpg', alt: 'A', w: 4, h: 3 }], path: '/2026/12/25/hi.html', published_at: '2026-12-25T21:49:26Z' }]);
  assert.match(xml, /xmlns:content="http:\/\/purl\.org\/rss\/1\.0\/modules\/content\/"/);
  assert.match(xml, /<content:encoded><!\[CDATA\[<p>Hi<\/p><p><img src="https:\/\/winnick\.io\/uploads\/a\.jpg"[^>]*><\/p>\]\]><\/content:encoded>/);
});
