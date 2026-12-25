// Videos play in place, photos open full screen, and older entries load without leaving the page.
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
    items[0]?.querySelector('a')?.focus({ preventScroll: true });
    const more = doc.querySelector('#older');
    if (more) { link.href = more.getAttribute('href'); link.textContent = 'Show Older'; delete link.dataset.busy; } else link.closest('.older').remove();
  } catch { location.href = link.href; }
}
