# winnick.io

Zak Winnick's site: blog, photos, projects, and a private posting page. It runs on one Cloudflare Worker, with posts in D1 and photos in R2.

## Layout

| Path | What It Does |
|---|---|
| `src/site.js` | Words and links on Projects, About, and the footer |
| `src/render.js`, `src/site.css` | Public pages and feeds |
| `src/write.js`, `src/write.client.js` | The posting page at `/write` |
| `src/api.js` | The posting API. See [docs/API.md](docs/API.md) |
| `src/crosspost.js` | Bluesky, Mastodon and X |
| `src/sync.js` | Every hour: YouTube videos, Ground Loop episodes, and Instagram photos (through Behold) |
| `src/auth.js` | Passkeys, sessions, app tokens, encryption |
| `schema.sql` | Database tables |
| `static/` | Fonts and fixed photos. These live in R2 under `static/` |

## Work on It

```sh
npm install
printf 'LIVE="0"\nSECRET="dev"\nSETUP_CODE="dev"\n' > .dev.vars
npx wrangler d1 execute winnick-io --local --file schema.sql
npm run dev        # then open http://localhost:8787/?preview=dev
npm test
npm run deploy
```

After changing a file in `static/`, upload it: `npx wrangler r2 object put winnick-io-media/static/img/zak.jpg --file static/img/zak.jpg --remote`

## Settings

- `LIVE`: `"0"` is the test site. It needs the preview code, stays out of search, and never sends to other networks. `"1"` is public.
- `SITE_URL`: the public address. When live, any other host sent to the Worker redirects here with its path.
- `SECRET` (secret): signs sessions and encrypts account tokens. Changing it signs everyone out and disconnects Bluesky, Mastodon and X.
- `SETUP_CODE` (secret): opens the test site, and creates the first passkey on each address, once.

## Addresses

`winnick.io` is the site. `www.winnick.io`, `zakwinnick.com`, and `www.zakwinnick.com` are routes on the same Worker and redirect to it, path and all. Their A, AAAA, and CNAME records still name the old hosts (omg.lol and Micro.blog), but they are proxied, so the Worker answers first. The MX, SPF, DKIM, and `_atproto` records run email and the Bluesky handle, so leave them alone.

To get back in without a passkey: set a new `SETUP_CODE`, delete the `setup:winnick.io` row from `settings`, and open `https://winnick.io/write?setup=CODE`.
