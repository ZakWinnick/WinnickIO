# Posting API

Base address: `https://winnick.io/api`. Send `Authorization: Bearer wio_…` with every request. To get a token, open `https://winnick.io/write?app=<device name>&state=<random>` in an `ASWebAuthenticationSession` with callback scheme `winnickio`. After sign-in and approval it returns `winnickio://connect?token=wio_…&state=…`. Check that `state` matches. JSON in, JSON out. Errors are `{ "error": "A sentence you can show." }`.

## Posts

| Request | Does |
|---|---|
| `GET /posts?status=published&limit=25&offset=0` | List. `status=draft` for drafts |
| `POST /posts` | Create |
| `GET /posts/:id` | Read, with cross-post status |
| `PATCH /posts/:id` | Change only the fields sent. Setting a draft's `status` to `published` publishes it |
| `DELETE /posts/:id` | Delete here. Copies on other networks stay |
| `POST /posts/:id/crosspost` | Send or retry: `{ "services": ["bluesky"] }` |
| `POST /preview` | How a post will look on each network, without saving it: `{ "bluesky": { "posts": [{ "text", "count", "photos" }], "whole": true, "limit": 300 }, … }` |

```json
{
  "id": "a UUID you make",
  "title": "",
  "body": "Markdown",
  "label": "Bodega Bay",
  "photos": [{ "src": "/uploads/2026/x.jpg", "small": "/uploads/2026/x-s.jpg", "w": 2000, "h": 1500, "alt": "Surf" }],
  "crosspost": ["bluesky", "mastodon"],
  "status": "published"
}
```

- **`id`**: make it on the device and reuse it when retrying. A repeat returns the first post with status 200 and never posts twice.
- **`title`**: with one, it's a full post on the blog. Other networks get it as the first line.
- **Other networks get native posts**, with no link back. Writing that runs long becomes a thread, and so do extra photos (over 10 on Bluesky, over 4 on Mastodon). Anything that would take more than 10 posts opens there and links here; `/preview` marks those `"whole": false`.
- **`label`**: puts the photos on the Photos page under that name.
- **Cross-posting** runs after the response. Poll `GET /posts/:id` and read `crossposts[]`: `sending`, `sent` (with `url`), `failed` (with `error`), or `held` on the test site. Failures retry by themselves up to five times.
- Editing a post doesn't change copies already sent.

## Photos

`POST /media`, multipart form:

- `full`: up to 2000 px on the long side
- `small`: fits in 1000 × 1400 and stays under 900 KB. This is the copy Bluesky gets
- `w`, `h`: size of `full`

Send JPEG, PNG, WebP, or GIF, up to 15 MB. Convert HEIC and apply rotation on the device first, because metadata, including location, is stripped from JPEGs. The response goes straight into `photos`; add `alt`.

## Accounts

`GET /accounts` returns `{ "bluesky": { "connected": true, "handle": "winnick.io" }, "mastodon": {…}, "live": true }`. Connecting accounts and managing tokens only works in the browser at `/write`, so a lost device can post but can't change accounts. Remove its token to shut it out.
