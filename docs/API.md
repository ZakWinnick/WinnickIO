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
| `POST /preview` | How a post will look on each network, without saving it: `{ "bluesky": { "posts": [{ "text", "count", "photos", "clip", "card" }], "whole": true, "limit": 300, "note" }, … }` |

```json
{
  "id": "a UUID you make",
  "title": "",
  "body": "Markdown",
  "label": "Bodega Bay",
  "photos": [{ "src": "/uploads/2026/x.jpg", "small": "/uploads/2026/x-s.jpg", "w": 2000, "h": 1500, "alt": "Surf" }],
  "clips": [{ "type": "video", "src": "/uploads/2026/x.mp4", "poster": "/uploads/2026/y.jpg", "w": 1920, "h": 1080, "seconds": 34, "bytes": 24000000, "alt": "Sunset" }],
  "crosspost": ["bluesky", "mastodon", "x"],
  "status": "published"
}
```

- **`id`**: make it on the device and reuse it when retrying. A repeat returns the first post with status 200 and never posts twice.
- **`title`**: with one, it's a full post on the blog. Other networks get it as the first line.
- **Other networks get native posts**, with no link back. Writing that runs long becomes a thread, and so do extra photos (over 10 on Bluesky, over 4 on Mastodon and X). Anything that would take more than 10 posts opens there and links here; `/preview` marks those `"whole": false`.
- **`label`**: puts the photos on the Photos page under that name.
- **X** takes 280 of its own characters a post, 4 photos, or a video up to 20 minutes and 512 MB. X charges for each post, and more for one with a link. Until the app has a switch for it, an app token's new posts go to X whenever X is connected and they go to another network, and `crosspost` comes back without `x`.
- **Cross-posting** runs after the response. Poll `GET /posts/:id` and read `crossposts[]`: `waiting` (video and audio, picked up within a minute), `sending`, `sent` (with `url`), `failed` (with `error`), or `held` on the test site. Failures retry by themselves up to five times.
- Editing a post doesn't change copies already sent.

## Photos

`POST /media`, multipart form:

- `full`: up to 2000 px on the long side
- `small`: fits in 1000 × 1400 and stays under 900 KB. This is the copy Bluesky gets
- `w`, `h`: size of `full`

Send JPEG, PNG, WebP, or GIF, up to 15 MB. Convert HEIC and apply rotation on the device first, because metadata, including location, is stripped from JPEGs. The response goes straight into `photos`; add `alt`.

## Video and Audio

Send MP4 (H.264 plays everywhere), M4A or MP3, up to 2 GB, in parts:

1. `POST /media/clips` with `{ "ext": "mp4", "bytes": 24000000 }` returns `{ "key", "upload", "part" }`. `part` is the size of each part in bytes.
2. `PUT /media/clips/part?key=…&upload=…&n=1` with that part as the body returns `{ "n", "etag" }`. Number from 1. Every part is `part` bytes except the last. Sending one again replaces it.
3. `POST /media/clips/finish` with `{ "key", "upload", "parts": [{ "n", "etag" }] }` returns `{ "type", "src", "bytes" }`. Safe to repeat.

A 410 means the upload expired: start over. Put the result in `clips` and add `w`, `h`, `seconds`, `alt`, and for video a `poster`, which is the `src` of a still sent to `POST /media`. The API doesn't strip details from these files, so remove location before sending. The app and `/write` both do.

Each video or recording gets its own post in the thread. Mastodon takes video and audio up to 99 MB. Bluesky takes video up to 10 minutes and 300 MB, and no audio. Anything else becomes a link here, and `/preview` says why in `note`. Deleting a post deletes its video and audio.

## Accounts

`GET /accounts` returns `{ "bluesky": { "connected": true, "handle": "winnick.io" }, "mastodon": {…}, "x": {…}, "live": true }`. Connecting accounts and managing tokens only works in the browser at `/write`, so a lost device can post but can't change accounts. Remove its token to shut it out.
