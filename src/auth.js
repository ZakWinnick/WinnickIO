import { b64u, unb64u, random, sha256, HttpError, json } from './util.js';
import { getSetting, setSetting } from './db.js';

const te = new TextEncoder();
const hmacKey = (secret) => crypto.subtle.importKey('raw', te.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign', 'verify']);
const aesKey = async (secret) => crypto.subtle.importKey('raw', await sha256('accounts:' + secret), 'AES-GCM', false, ['encrypt', 'decrypt']);

export async function seal(env, data) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, await aesKey(env.SECRET), te.encode(JSON.stringify(data)));
  return b64u(iv) + '.' + b64u(ct);
}
export async function unseal(env, s) {
  if (!s) return null;
  const [iv, ct] = s.split('.').map(unb64u);
  return JSON.parse(new TextDecoder().decode(await crypto.subtle.decrypt({ name: 'AES-GCM', iv }, await aesKey(env.SECRET), ct)));
}

/** Signed, expiring value. `use` keeps one kind of value from standing in for another. */
export async function sign(env, use, data, seconds) {
  const body = b64u(te.encode(JSON.stringify({ use, data, exp: Date.now() + seconds * 1000 })));
  return body + '.' + b64u(await crypto.subtle.sign('HMAC', await hmacKey(env.SECRET), te.encode(body)));
}
export async function open(env, use, value) {
  try {
    const [body, sig] = value.split('.');
    if (!(await crypto.subtle.verify('HMAC', await hmacKey(env.SECRET), unb64u(sig), te.encode(body)))) return null;
    const v = JSON.parse(new TextDecoder().decode(unb64u(body)));
    return v.use === use && v.exp > Date.now() ? v.data : null;
  } catch { return null; }
}

export const cookie = (req, name) => (req.headers.get('cookie') || '').split(/;\s*/).find((c) => c.startsWith(name + '='))?.slice(name.length + 1);
export const setCookie = (name, value, seconds) => `${name}=${value}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${seconds}`;

export async function sameCode(a, b) {
  if (!a || !b) return false;
  const [x, y] = await Promise.all([sha256(a), sha256(b)]);
  return crypto.subtle.timingSafeEqual ? crypto.subtle.timingSafeEqual(x, y) : b64u(x) === b64u(y);
}

export const signedIn = async (req, env) => !!(await open(env, 'session', cookie(req, 'session') || ''));

/** Who may call the API: an app token, or a signed-in browser on this site. */
export async function requireOwner(req, env) {
  const bearer = (req.headers.get('authorization') || '').match(/^Bearer (\S+)$/i)?.[1];
  if (bearer) {
    const hash = b64u(await sha256(bearer));
    const t = await env.DB.prepare('SELECT id, last_used_at FROM tokens WHERE hash = ?').bind(hash).first();
    if (!t) throw new HttpError(401, 'That app token isn’t valid.');
    const now = new Date().toISOString();
    if (!t.last_used_at || Date.parse(now) - Date.parse(t.last_used_at) > 3600000) await env.DB.prepare('UPDATE tokens SET last_used_at = ? WHERE id = ?').bind(now, t.id).run();
    return 'token';
  }
  if (!(await signedIn(req, env))) throw new HttpError(401, 'Sign in first.');
  if (req.method !== 'GET' && req.headers.get('origin') !== new URL(req.url).origin) throw new HttpError(403, 'Wrong origin.');
  return 'browser';
}

export async function createToken(env, name) {
  const token = 'wio_' + random(32);
  const id = random(9);
  await env.DB.prepare('INSERT INTO tokens (id, hash, name, created_at) VALUES (?,?,?,?)').bind(id, b64u(await sha256(token)), String(name || 'App').slice(0, 80), new Date().toISOString()).run();
  return { id, token };
}

// Passkeys (WebAuthn, ES256)

const DAYS = 86400;
const sessionHeaders = async (env) => ({ 'set-cookie': setCookie('session', await sign(env, 'session', 1, 60 * DAYS), 60 * DAYS) });

function derToRaw(der) {
  let o = 2 + (der[1] & 0x80 ? der[1] & 0x7f : 0);
  const int = () => {
    if (der[o++] !== 2) throw new Error('bad signature');
    const len = der[o++]; const v = der.slice(o, o + len); o += len;
    const t = v.slice(Math.max(0, v.length - 32)); const out = new Uint8Array(32); out.set(t, 32 - t.length); return out;
  };
  const raw = new Uint8Array(64); raw.set(int()); raw.set(int(), 32); return raw;
}

async function checkClient(req, env, clientData, type) {
  const c = JSON.parse(new TextDecoder().decode(clientData));
  const ch = await open(env, 'challenge', cookie(req, 'challenge') || '');
  if (!ch || c.challenge !== ch) throw new HttpError(400, 'That took too long. Try again.');
  if (c.type !== type || c.origin !== new URL(req.url).origin) throw new HttpError(400, 'Wrong origin.');
}
async function checkAuthData(req, data) {
  const host = await sha256(new URL(req.url).hostname);
  if (data.length < 37 || !host.every((b, i) => b === data[i])) throw new HttpError(400, 'Wrong site.');
  if ((data[32] & 5) !== 5) throw new HttpError(400, 'Your device didn’t confirm it was you.');
}

export async function passkeyRoute(req, env, action) {
  const url = new URL(req.url);
  const host = url.hostname;
  if (req.method !== 'POST' || req.headers.get('origin') !== url.origin) throw new HttpError(403, 'Wrong origin.');
  const body = await req.json().catch(() => ({}));
  if (action === 'challenge') {
    const challenge = random(32);
    const { results } = await env.DB.prepare('SELECT id FROM passkeys WHERE host = ?').bind(host).all();
    return json({ challenge, host, ids: results.map((r) => r.id) }, 200, { 'set-cookie': setCookie('challenge', await sign(env, 'challenge', challenge, 300), 300) });
  }
  if (action === 'register') {
    // The first passkey for a host needs the setup code, once. After that, only a signed-in owner can add more.
    const usedKey = 'setup:' + host;
    const owner = await signedIn(req, env);
    if (!owner && ((await getSetting(env.DB, usedKey)) || !(await sameCode(body.code, env.SETUP_CODE)))) throw new HttpError(403, 'That setup link has been used or isn’t right.');
    const clientData = unb64u(body.clientDataJSON);
    await checkClient(req, env, clientData, 'webauthn.create');
    await checkAuthData(req, unb64u(body.authenticatorData));
    if (body.alg !== -7) throw new HttpError(400, 'That kind of passkey isn’t supported.');
    await crypto.subtle.importKey('spki', unb64u(body.publicKey), { name: 'ECDSA', namedCurve: 'P-256' }, false, ['verify']);
    await env.DB.prepare('INSERT INTO passkeys (id, public_key, host, name, created_at) VALUES (?,?,?,?,?)').bind(body.id, body.publicKey, host, String(body.name || 'Passkey').slice(0, 80), new Date().toISOString()).run();
    await setSetting(env.DB, usedKey, 'used');
    return json({ ok: true }, 200, await sessionHeaders(env));
  }
  if (action === 'login') {
    const key = await env.DB.prepare('SELECT * FROM passkeys WHERE id = ? AND host = ?').bind(String(body.id), host).first();
    if (!key) throw new HttpError(401, 'That passkey isn’t set up here.');
    const clientData = unb64u(body.clientDataJSON);
    await checkClient(req, env, clientData, 'webauthn.get');
    const authData = unb64u(body.authenticatorData);
    await checkAuthData(req, authData);
    const signed = new Uint8Array(authData.length + 32); signed.set(authData); signed.set(await sha256(clientData), authData.length);
    const pk = await crypto.subtle.importKey('spki', unb64u(key.public_key), { name: 'ECDSA', namedCurve: 'P-256' }, false, ['verify']);
    if (!(await crypto.subtle.verify({ name: 'ECDSA', hash: 'SHA-256' }, pk, derToRaw(unb64u(body.signature)), signed))) throw new HttpError(401, 'That passkey didn’t check out.');
    return json({ ok: true }, 200, await sessionHeaders(env));
  }
  if (action === 'logout') return json({ ok: true }, 200, { 'set-cookie': setCookie('session', '', 0) });
  throw new HttpError(404, 'Not found.');
}
