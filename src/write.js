import css from './write.css';
import app from './write.client.js';
import login from './login.client.js';
import { css as base } from './render.js';
import { signedIn, sameCode } from './auth.js';
import { getSetting } from './db.js';
import { esc } from './util.js';

const shell = (title, body, script) => `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="robots" content="noindex"><meta name="theme-color" content="#141312"><title>${title}</title><link rel="icon" href="/favicon.svg" type="image/svg+xml"><link rel="stylesheet" href="/write/app.css"></head><body>${body}<script type="module" src="/write/${script}.js"></script></body></html>`;

const brand = '<a class="brand" href="/"><b>winnick.io</b><span>Zak Winnick</span></a>';

export const assets = { '/write/app.css': [base + css, 'text/css'], '/write/app.js': [app, 'text/javascript'], '/write/login.js': [login, 'text/javascript'] };

export async function write(req, env) {
  const url = new URL(req.url);
  // The app opens this page to connect: sign in here, approve, and it gets its own token.
  const app = (url.searchParams.get('app') || '').slice(0, 40);
  if (app && await signedIn(req, env)) return shell('Connect the App', `<main class="door">${brand}<h1>Connect ${esc(app)}?</h1><p>The app will be able to write, edit and delete posts. You can remove it in Settings any time.</p><button class="btn big hot" id="connect" data-app="${esc(app)}">Connect</button><p id="message" class="message" role="alert" hidden></p></main>`, 'login');
  if (await signedIn(req, env)) {
    return shell('Write', `<header class="top"><div class="col">${brand}<nav role="tablist" aria-label="Sections"><button role="tab" id="t-write" aria-controls="p-write">Write</button><button role="tab" id="t-posts" aria-controls="p-posts">Posts</button><button role="tab" id="t-settings" aria-controls="p-settings">Settings</button></nav></div></header>
<main class="col">
<p id="message" class="message" role="status" hidden></p>
<section id="p-write" role="tabpanel" aria-labelledby="t-write" hidden>
<form id="form">
<label class="sr" for="title">Title (Optional)</label><input id="title" maxlength="300" placeholder="Title (Optional)" autocomplete="off">
<label class="sr" for="body">Post</label><textarea id="body" rows="6" placeholder="What’s going on?"></textarea>
<div id="photos" class="photos"></div><div id="clips" class="photos"></div>
<div class="row"><label class="btn file">Add Photos, Video or Audio<input id="files" type="file" accept="image/*,video/mp4,video/quicktime,audio/mpeg,audio/mp4,audio/x-m4a,.mp4,.mov,.m4a,.mp3" multiple></label><span class="hint">Or drop or paste them here. Markdown works.</span></div>
<div id="album" class="field" hidden><label for="label">Photos Page Title (Optional)</label><input id="label" maxlength="80" placeholder="Bodega Bay"><p class="hint">Without a title, these photos stay in the blog only.</p></div>
<fieldset><legend>Also Post To</legend><label class="check"><input type="checkbox" id="bluesky"><span>Bluesky</span><small id="c-bluesky"></small></label><label class="check"><input type="checkbox" id="mastodon"><span>Mastodon</span><small id="c-mastodon"></small></label><label class="check"><input type="checkbox" id="x"><span>X</span><small id="c-x"></small></label><p class="hint" id="held" hidden>This is the test site. Nothing gets sent to other networks.</p></fieldset>
<details id="looks" hidden><summary>How It’ll Look</summary><div id="look"></div></details>
<div class="row end"><button class="btn big hot" id="publish">Publish</button><button class="btn big" type="button" id="draft">Save Draft</button><button class="btn big" type="button" id="cancel" hidden>Stop Editing</button><span class="hint" id="saved" role="status"></span></div>
</form></section>
<section id="p-posts" role="tabpanel" aria-labelledby="t-posts" hidden><div id="list"></div><button class="btn big" id="more" hidden>Show Older</button></section>
<section id="p-settings" role="tabpanel" aria-labelledby="t-settings" hidden>
<h2>Bluesky</h2><div id="s-bluesky"></div>
<h2>Mastodon</h2><div id="s-mastodon"></div>
<h2>X</h2><div id="s-x"></div>
<h2>Instagram</h2><p class="hint">New photos from @currentheading show up here within about an hour. Reels don’t.</p><label class="check"><input type="checkbox" id="igx"><span>Send Them to Bluesky and Mastodon Too</span></label>
<h2>App Tokens</h2><p class="hint">For the iPhone, iPad and Mac app. Connect from the app, and it shows up here.</p><div id="s-tokens"></div>
<h2>This Browser</h2><div class="row"><button class="btn" id="addkey">Add Another Passkey</button><button class="btn" id="signout">Sign Out</button></div>
</section></main>`, 'app');
  }
  const host = url.hostname;
  const canSetUp = !(await getSetting(env.DB, 'setup:' + host)) && (await sameCode(url.searchParams.get('setup'), env.SETUP_CODE));
  return shell(canSetUp ? 'Set Up' : 'Sign In', `<main class="door">${brand}<h1>${canSetUp ? 'Create Your Passkey' : 'Sign In'}</h1><p>${canSetUp ? 'This link works once. The passkey is how you’ll sign in from now on.' : 'Use your passkey for this site.'}</p><button class="btn big hot" id="go" data-setup="${canSetUp ? 1 : ''}">${canSetUp ? 'Create Passkey' : 'Sign In'}</button><p id="message" class="message" role="alert" hidden></p></main>`, 'login');
}
