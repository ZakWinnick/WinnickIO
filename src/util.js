export const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

const TZ = 'America/Los_Angeles';
export const longDate = (iso) => new Date(iso).toLocaleDateString('en-US', { timeZone: TZ, year: 'numeric', month: 'long', day: 'numeric' });
export const ymd = (iso) => new Date(iso).toLocaleDateString('en-CA', { timeZone: TZ });

const ENT = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', hellip: '…', mdash: '—', ndash: '–', rsquo: '’', lsquo: '‘', ldquo: '“', rdquo: '”' };
export const decode = (s) => s.replace(/&(#x?[0-9a-f]+|\w+);/gi, (m, e) => {
  if (e[0] !== '#') return ENT[e.toLowerCase()] ?? m;
  const n = /^#x/i.test(e) ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
  return n > 0 && n <= 0x10ffff ? String.fromCodePoint(n) : m;
});

/** HTML to plain text, keeping where each link sits: { text, links: [{ start, end, url }] }. */
export function htmlToText(html, base = 'https://winnick.io') {
  let text = '';
  const links = [];
  let open = null;
  let pre = false;
  const nl = (n) => { text = text.replace(/[ \n]+$/, (m) => (m.includes('\n') ? m.replace(/ /g, '') : '')); if (text) while (!text.endsWith('\n'.repeat(n))) text += '\n'; };
  for (const [tok] of html.matchAll(/<!--[\s\S]*?-->|<[^>]+>|[^<]+/g)) {
    if (tok[0] !== '<') {
      let t = decode(pre ? tok : tok.replace(/\s+/g, ' '));
      if (!pre && (text === '' || /\s$/.test(text))) t = t.replace(/^\s+/, '');
      text += t;
      continue;
    }
    const m = tok.match(/^<(\/?)([a-z0-9]+)/i);
    if (!m) continue;
    const [, close, name] = [m[0], m[1], m[2].toLowerCase()];
    if (name === 'pre') pre = !close;
    if (name === 'br') text += '\n';
    else if (/^(p|h[1-6]|ul|ol|blockquote|pre|figure|hr|div)$/.test(name)) nl(2);
    else if (name === 'li') { if (!close) { nl(1); text += '• '; } }
    else if (name === 'a') {
      if (!close) {
        const href = tok.match(/href=("([^"]*)"|'([^']*)'|([^\s>]+))/i);
        if (href) { try { open = { start: text.length, url: new URL(decode(href[2] ?? href[3] ?? href[4]), base).href }; } catch { open = null; } }
      } else if (open) {
        if (text.length > open.start && /^https?:/.test(open.url)) links.push({ start: open.start, end: text.length, url: open.url });
        open = null;
      }
    }
  }
  const trimmed = text.trimEnd();
  return { text: trimmed, links: links.filter((l) => l.start < trimmed.length).map((l) => ({ ...l, end: Math.min(l.end, trimmed.length) })) };
}

export const excerpt = (html, n = 240) => {
  const t = htmlToText(html).text.replace(/\s+/g, ' ');
  return t.length <= n ? t : t.slice(0, n).replace(/\s+\S*$/, '') + '…';
};

export function slugify(s) {
  return (s || '').normalize('NFKD').replace(/[\u0300-\u036f'’]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').split('-').slice(0, 7).join('-');
}

export const b64u = (buf) => btoa(String.fromCharCode(...new Uint8Array(buf))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
export const unb64u = (s) => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));
export const random = (n = 24) => b64u(crypto.getRandomValues(new Uint8Array(n)));
export const sha256 = async (d) => new Uint8Array(await crypto.subtle.digest('SHA-256', typeof d === 'string' ? new TextEncoder().encode(d) : d));

export const json = (data, status = 200, headers = {}) => new Response(JSON.stringify(data), { status, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', ...headers } });
export class HttpError extends Error { constructor(status, message) { super(message); this.status = status; } }

// Links that leave the site open in a new tab. Applied to every page on its way out, so links in posts are covered too.
const OWN = /^(www\.)?(winnick\.io|zakwinnick\.com)$/i;
export const newTabs = (html) => html.replace(/<a\s[^>]*>/gi, (tag) => {
  const href = tag.match(/\shref=["']((?:https?:)?\/\/[^"']+)["']/i);
  let host = '';
  try { host = href && new URL(href[1], 'https://winnick.io').hostname; } catch { /* a broken address stays as it is */ }
  if (!host || OWN.test(host)) return tag;
  const rel = (tag.match(/\srel=["']([^"']*)["']/i)?.[1] || '').split(/\s+/).filter((r) => r && r !== 'noopener');
  return '<a target="_blank" rel="' + [...rel, 'noopener'].join(' ') + '"' + tag.replace(/\s(target|rel)=["'][^"']*["']/gi, '').slice(2);
});
