import { json, HttpError, random, ymd } from './util.js';
import { CLIP } from './db.js';

// Video and audio arrive in parts, so a dropped connection costs one part and not the whole file.
const PART = 10 * 1024 * 1024;
const MAX = 2 * 1024 ** 3;
const TYPES = { mp4: 'video/mp4', m4a: 'audio/mp4', mp3: 'audio/mpeg' };

const keyOf = (k) => { const m = `/uploads/${k || ''}`.match(CLIP); if (!m) throw new HttpError(400, 'That isn’t an upload.'); return m[1]; };
const gone = () => new HttpError(410, 'That upload expired. Start it again.');

/** The first bytes have to match what the file says it is. */
export const looksRight = (b, ext) => (ext === 'mp3'
  ? (b[0] === 0x49 && b[1] === 0x44 && b[2] === 0x33) || (b[0] === 0xff && (b[1] & 0xe0) === 0xe0)
  : b[4] === 0x66 && b[5] === 0x74 && b[6] === 0x79 && b[7] === 0x70);

export async function clips(req, env, step, read) {
  const url = new URL(req.url);
  const m = req.method;
  if (!step && m === 'POST') {
    const { ext, bytes } = await read(req);
    if (!Object.hasOwn(TYPES, ext)) throw new HttpError(415, 'Use an MP4 video, or an M4A or MP3 recording.');
    if (!(Number.isInteger(bytes) && bytes > 0)) throw new HttpError(400, 'Say how many bytes are coming.');
    if (bytes > MAX) throw new HttpError(413, 'Files can be up to 2 GB.');
    const key = `${ymd(new Date().toISOString()).slice(0, 4)}/${random(9)}.${ext}`;
    const up = await env.MEDIA.createMultipartUpload(key, { httpMetadata: { contentType: TYPES[ext], cacheControl: 'public, max-age=31536000, immutable' } });
    return json({ key, upload: up.uploadId, part: PART }, 201);
  }
  if (step === 'part' && m === 'PUT') {
    const n = +url.searchParams.get('n');
    const size = +req.headers.get('content-length');
    if (!(Number.isInteger(n) && n > 0 && n <= 1000)) throw new HttpError(400, 'Bad part number.');
    if (!req.body || !(size > 0 && size <= PART)) throw new HttpError(400, 'Bad part size.');
    const up = env.MEDIA.resumeMultipartUpload(keyOf(url.searchParams.get('key')), url.searchParams.get('upload') || '');
    const p = await up.uploadPart(n, req.body).catch((e) => { if (/upload.*(exist|found)|10024/i.test(e.message)) throw gone(); throw e; });
    return json({ n, etag: p.etag });
  }
  if (step === 'finish' && m === 'POST') {
    const b = await read(req);
    const key = keyOf(b.key);
    const parts = (Array.isArray(b.parts) ? b.parts : []).map((p) => ({ partNumber: +p.n, etag: String(p.etag) })).sort((a, c) => a.partNumber - c.partNumber);
    // If an earlier finish got through and only its answer was lost, the file is already here.
    let o = await env.MEDIA.head(key);
    if (!o) {
      await env.MEDIA.resumeMultipartUpload(key, String(b.upload || '')).complete(parts).catch(async (e) => { if (!(await env.MEDIA.head(key))) { console.error('finish', key, e.message); throw gone(); } });
      o = await env.MEDIA.head(key);
    }
    const first = new Uint8Array(await (await env.MEDIA.get(key, { range: { offset: 0, length: 12 } })).arrayBuffer());
    if (!looksRight(first, key.split('.').pop())) { await env.MEDIA.delete(key); throw new HttpError(415, 'That file can’t be played on the web.'); }
    return json({ type: key.endsWith('.mp4') ? 'video' : 'audio', src: `/uploads/${key}`, bytes: o.size }, 201);
  }
  throw new HttpError(404, 'Not found.');
}
