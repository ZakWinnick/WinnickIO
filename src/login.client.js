export const b64u = (b) => btoa(String.fromCharCode(...new Uint8Array(b))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const un = (s) => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));
async function post(action, body = {}) {
  const r = await fetch('/passkey/' + action, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  const d = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(d.error || 'That didn’t work. Try again.');
  return d;
}
export async function register(code) {
  const { challenge, host, ids } = await post('challenge');
  const c = await navigator.credentials.create({ publicKey: {
    challenge: un(challenge), rp: { id: host, name: 'winnick.io' },
    user: { id: new TextEncoder().encode('zak'), name: 'zak', displayName: 'Zak Winnick' },
    pubKeyCredParams: [{ type: 'public-key', alg: -7 }], attestation: 'none',
    authenticatorSelection: { residentKey: 'required', userVerification: 'required' },
    excludeCredentials: ids.map((id) => ({ type: 'public-key', id: un(id) })),
  } });
  const r = c.response;
  await post('register', { code, id: c.id, alg: r.getPublicKeyAlgorithm(), publicKey: b64u(r.getPublicKey()), authenticatorData: b64u(r.getAuthenticatorData()), clientDataJSON: b64u(r.clientDataJSON), name: /iPhone|iPad|Mac|Windows|Android/.exec(navigator.userAgent)?.[0] || 'Passkey' });
}
export async function login() {
  const { challenge, host, ids } = await post('challenge');
  const c = await navigator.credentials.get({ publicKey: { challenge: un(challenge), rpId: host, userVerification: 'required', allowCredentials: ids.map((id) => ({ type: 'public-key', id: un(id) })) } });
  const r = c.response;
  await post('login', { id: c.id, authenticatorData: b64u(r.authenticatorData), clientDataJSON: b64u(r.clientDataJSON), signature: b64u(r.signature) });
}
const go = document.querySelector('#go');
if (go) go.onclick = async () => {
  const m = document.querySelector('#message');
  m.hidden = true; go.disabled = true;
  try {
    if (!window.PublicKeyCredential) throw new Error('This browser doesn’t support passkeys.');
    if (go.dataset.setup) await register(new URLSearchParams(location.search).get('setup')); else await login();
    const q = new URLSearchParams(location.search);
    location.replace('/write' + (go.dataset.setup ? '?tab=settings' : q.get('app') ? '?' + new URLSearchParams({ app: q.get('app'), state: q.get('state') || '' }) : ''));
  } catch (e) { m.textContent = e.name === 'NotAllowedError' ? 'Cancelled. Try again when you’re ready.' : e.message; m.hidden = false; go.disabled = false; }
};

const connect = document.querySelector('#connect');
if (connect) connect.onclick = async () => {
  const m = document.querySelector('#message');
  m.hidden = true; connect.disabled = true;
  try {
    const r = await fetch('/api/tokens', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ name: connect.dataset.app }) });
    const d = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(d.error || 'That didn’t work. Try again.');
    location.href = 'winnickio://connect?' + new URLSearchParams({ token: d.token, state: new URLSearchParams(location.search).get('state') || '' });
  } catch (e) { m.textContent = e.message; m.hidden = false; connect.disabled = false; }
};
