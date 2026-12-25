// Turns the migrated Micro.blog posts (seed/posts.json) into SQL.
import { readFileSync, writeFileSync } from 'node:fs';
const q = (v) => (v == null ? 'NULL' : `'${String(v).replace(/'/g, "''")}'`);
const posts = JSON.parse(readFileSync(process.argv[2], 'utf8'));
writeFileSync(process.argv[3], posts.map((p) => {
  const id = 'mb' + p.path.replace(/\W+/g, '-').replace(/-html$/, '').slice(0, 60);
  const t = new Date(p.date).toISOString();
  return `INSERT OR REPLACE INTO posts (id, path, title, label, body, html, photos, tags, guid, published_at, updated_at) VALUES (${[id, p.path, p.title, p.label, p.body, p.body, JSON.stringify(p.photos), JSON.stringify(p.tags), p.guid, t, t].map(q).join(', ')});`;
}).join('\n'));
