// Videos and audio play in place, photos open full screen, and older entries load without leaving the page.
const ICON = { play: '<path d="M1 1 21 13 1 25Z"/>', pause: '<path d="M2 1h6v24H2zM14 1h6v24h-6z"/>' };
const icon = (k) => `<svg width="22" height="26" viewBox="0 0 22 26" aria-hidden="true">${ICON[k]}</svg>`;
const clock = (s) => { const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), x = String(Math.floor(s % 60)).padStart(2, '0'); return h ? `${h}:${String(m).padStart(2, '0')}:${x}` : `${m}:${x}`; };
const alone = (m) => { for (const o of document.querySelectorAll('video,audio')) if (o !== m) o.pause(); };

function dress(root) {
  for (const d of root.querySelectorAll('[data-clip]:not([data-on])')) {
    d.dataset.on = 1;
    const v = d.querySelector('video');
    const b = document.createElement('button');
    b.type = 'button';
    b.setAttribute('aria-label', `Play ${v.getAttribute('aria-label')}`);
    b.innerHTML = `<span class="play">${icon('play')}</span>`;
    v.controls = false;
    const start = () => { b.remove(); v.controls = true; };
    b.onclick = () => { start(); v.play().catch(() => {}); v.focus(); };
    v.addEventListener('play', () => { start(); alone(v); });
    d.append(b);
  }
  for (const d of root.querySelectorAll('[data-sound]:not([data-on])')) {
    d.dataset.on = 1;
    const a = d.querySelector('audio');
    const name = a.getAttribute('aria-label');
    const bar = document.createElement('div');
    bar.className = 'bar';
    bar.innerHTML = `<button type="button">${icon('play')}</button><input type="range" min="0" step="1" value="0"><span></span>`;
    const [b, r, t] = bar.children;
    let held = false;
    const long = () => (Number.isFinite(a.duration) && a.duration) || +d.dataset.seconds || 0;
    const draw = () => {
      r.max = Math.max(1, Math.round(long()));
      if (!held) r.value = a.currentTime;
      r.style.setProperty('--at', `${(r.value / r.max) * 100}%`);
      r.setAttribute('aria-valuetext', `${clock(+r.value)} of ${clock(long())}`);
      t.textContent = clock(a.currentTime || held ? +r.value : long());
    };
    r.setAttribute('aria-label', 'Position');
    const state = () => { b.innerHTML = icon(a.paused ? 'play' : 'pause'); b.setAttribute('aria-label', `${a.paused ? 'Play' : 'Pause'} ${name}`); };
    b.onclick = () => (a.paused ? a.play().catch(() => {}) : a.pause());
    r.oninput = () => { held = true; draw(); };
    r.onchange = () => { a.currentTime = +r.value; held = false; draw(); };
    a.onplay = () => { alone(a); state(); };
    a.onpause = a.onended = state;
    a.ontimeupdate = a.onloadedmetadata = draw;
    a.hidden = true;
    a.controls = false;
    d.prepend(bar);
    state(); draw();
  }
}
dress(document);

document.addEventListener('click', (e) => {
  if (e.metaKey || e.ctrlKey || e.shiftKey || e.button) return;
  const v = e.target.closest('[data-video]');
  if (v) {
    e.preventDefault();
    const f = document.createElement('iframe');
    f.src = `https://www.youtube-nocookie.com/embed/${encodeURIComponent(v.dataset.video)}?autoplay=1&rel=0`;
    f.allow = 'autoplay; encrypted-media; picture-in-picture; fullscreen';
    f.allowFullscreen = true;
    f.referrerPolicy = 'strict-origin-when-cross-origin';
    f.title = (v.getAttribute('aria-label') || '').replace(/^Play /, '');
    const d = document.createElement('div');
    d.className = 'video';
    d.append(f);
    v.replaceWith(d);
    f.focus();
    return;
  }
  const p = e.target.closest('[data-photo]');
  if (p && window.HTMLDialogElement) { e.preventDefault(); openBox(p); return; }
  const o = e.target.closest('#older');
  if (o) { e.preventDefault(); older(o); }
});

let box;
function openBox(link) {
  const set = [...link.closest('.gallery, .grid').querySelectorAll('[data-photo]')];
  let at = set.indexOf(link);
  if (!box) {
    box = document.createElement('dialog');
    box.className = 'box';
    box.innerHTML = '<img alt=""><button class="p" type="button">Previous</button><button class="n" type="button">Next</button><button class="x" type="button">Close</button>';
    document.body.append(box);
  }
  const [img, prev, next, close] = box.children;
  const show = (i) => {
    if (i < 0 || i >= set.length) return;
    at = i;
    img.src = set[i].href;
    img.alt = set[i].querySelector('img').alt;
    prev.hidden = i === 0;
    next.hidden = i === set.length - 1;
  };
  prev.onclick = () => show(at - 1);
  next.onclick = () => show(at + 1);
  close.onclick = () => box.close();
  img.onclick = () => box.close();
  box.onkeydown = (e) => { if (e.key === 'ArrowLeft') show(at - 1); if (e.key === 'ArrowRight') show(at + 1); };
  let x = null;
  box.ontouchstart = (e) => { x = e.touches.length === 1 ? e.touches[0].clientX : null; };
  box.ontouchend = (e) => { if (x === null) return; const d = e.changedTouches[0].clientX - x; if (Math.abs(d) > 50) show(at + (d < 0 ? 1 : -1)); };
  box.onclose = () => { img.removeAttribute('src'); link.focus(); };
  show(at);
  box.showModal();
  close.focus();
}

async function older(link) {
  if (link.dataset.busy) return;
  link.dataset.busy = '1';
  link.textContent = 'Loading…';
  try {
    const res = await fetch(link.href);
    if (!res.ok) throw 0;
    const doc = new DOMParser().parseFromString(await res.text(), 'text/html');
    const items = [...doc.querySelectorAll('#feed > *')];
    document.querySelector('#feed').append(...items);
    dress(document);
    items[0]?.querySelector('a')?.focus({ preventScroll: true });
    const more = doc.querySelector('#older');
    if (more) { link.href = more.getAttribute('href'); link.textContent = 'Show Older'; delete link.dataset.busy; } else link.closest('.older').remove();
  } catch { location.href = link.href; }
}
