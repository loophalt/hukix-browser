'use strict';
const $ = (id) => document.getElementById(id);
const params = new URLSearchParams(location.search);
const isPrivate = params.get('private') === '1';
if (isPrivate) { document.body.classList.add('dark'); $('private-badge').classList.remove('hidden'); }

let nav = { url: '', title: '', loading: false, bookmarked: false };

function renderTabs(state) {
  const wrap = $('tabs');
  wrap.innerHTML = '';
  for (const t of state.tabs) {
    const el = document.createElement('div');
    el.className = 'tab' + (t.id === state.activeId ? ' active' : '') + (t.loading ? ' loading' : '');
    const img = document.createElement('img');
    img.src = t.favicon || '../../assets/logo.png';
    img.onerror = () => { img.src = '../../assets/logo.png'; };
    const title = document.createElement('span');
    title.className = 't-title'; title.textContent = t.title || 'New Tab'; title.title = t.url;
    const close = document.createElement('button');
    close.className = 't-close'; close.textContent = '×';
    close.onclick = (e) => { e.stopPropagation(); window.hukix.closeTab(t.id); };
    el.append(img, title, close);
    el.onclick = () => window.hukix.switchTab(t.id);
    el.onauxclick = (e) => { if (e.button === 1) window.hukix.closeTab(t.id); };
    wrap.appendChild(el);
  }
}
function renderNav(n) {
  nav = n;
  if (document.activeElement !== $('omnibox')) {
    $('omnibox').value = n.url && n.url.startsWith('hukix://') ? '' : (n.url || '');
  }
  $('back').disabled = !n.canGoBack;
  $('forward').disabled = !n.canGoForward;
  $('reload').innerHTML = n.loading ? '×' : '&#8635;';
  $('star').innerHTML = n.bookmarked ? '&#9733;' : '&#9734;';
  $('star').classList.toggle('bookmarked', !!n.bookmarked);
  $('lock').textContent = n.url && n.url.startsWith('https://') ? '\u{1F512}' : '\u{1F310}';
  document.title = (n.title ? n.title + ' — ' : '') + 'Hukix Browser';
}
function renderBookmarks(list) {
  const bar = $('bookmarks-bar');
  bar.innerHTML = '';
  if (!list.length) {
    const s = document.createElement('span');
    s.className = 'bm-empty'; s.textContent = 'Bookmarks yahan ayenge — Ctrl+D dabayen';
    bar.appendChild(s); return;
  }
  for (const b of list.slice(0, 20)) {
    const btn = document.createElement('button');
    btn.textContent = b.title; btn.title = b.url;
    btn.onclick = () => window.hukix.navigate(b.url);
    bar.appendChild(btn);
  }
}
function applySettings(s) {
  if (!isPrivate) document.body.classList.toggle('dark', s.theme === 'dark');
  document.body.classList.toggle('show-bookmarks', !!s.showBookmarksBar);
}

$('new-tab').onclick = () => window.hukix.newTab();
$('back').onclick = () => window.hukix.back();
$('forward').onclick = () => window.hukix.forward();
$('reload').onclick = () => (nav.loading ? window.hukix.stop() : window.hukix.reload());
$('home').onclick = () => window.hukix.home();
$('star').onclick = () => window.hukix.bookmarkCurrent();
$('ai-btn').onclick = () => window.hukix.toggleAiPanel();
$('autofill').onclick = async () => {
  const matches = await window.hukix.vaultForCurrent();
  if (!matches.length) { window.hukix.openInternal('passwords'); return; }
  const res = await window.hukix.vaultAutofill(matches[0].id);
  if (!res.ok) window.hukix.openInternal('passwords');
};
$('omnibox').addEventListener('keydown', (e) => {
  if (e.key === 'Enter') { window.hukix.navigate($('omnibox').value); $('omnibox').blur(); }
  if (e.key === 'Escape') { $('omnibox').value = nav.url || ''; $('omnibox').blur(); }
});
$('omnibox').addEventListener('focus', () => $('omnibox').select());

const menu = $('menu');
$('menu-btn').onclick = (e) => { e.stopPropagation(); menu.classList.toggle('hidden'); };
document.addEventListener('click', () => menu.classList.add('hidden'));
menu.querySelectorAll('[data-page]').forEach((b) => { b.onclick = () => window.hukix.openInternal(b.dataset.page); });
$('menu-private').onclick = () => window.hukix.newPrivateWindow();
$('menu-zoom-in').onclick = () => window.hukix.zoom(1);
$('menu-zoom-out').onclick = () => window.hukix.zoom(-1);
$('menu-devtools').onclick = () => window.hukix.devtools();
$('menu-find').onclick = () => { $('findbar').classList.remove('hidden'); $('find-input').focus(); };
$('find-input').addEventListener('input', () => window.hukix.findInPage($('find-input').value));
$('find-close').onclick = () => { $('findbar').classList.add('hidden'); window.hukix.stopFind(); };

document.addEventListener('keydown', (e) => {
  const mod = e.ctrlKey || e.metaKey;
  const k = e.key.toLowerCase();
  if (mod && k === 't') { e.preventDefault(); window.hukix.newTab(); }
  else if (mod && k === 'l') { e.preventDefault(); $('omnibox').focus(); $('omnibox').select(); }
  else if (mod && k === 'f') { e.preventDefault(); $('findbar').classList.remove('hidden'); $('find-input').focus(); }
  else if (mod && e.shiftKey && k === 'n') { e.preventDefault(); window.hukix.newPrivateWindow(); }
});

window.hukix.on('tabs:updated', renderTabs);
window.hukix.on('nav:updated', renderNav);
window.hukix.on('bookmarks:updated', renderBookmarks);
window.hukix.on('settings:updated', applySettings);
window.hukix.on('find:result', (r) => { $('find-count').textContent = r.matches ? `${r.activeMatchOrdinal}/${r.matches}` : '0/0'; });

window.hukix.getState().then((s) => {
  renderTabs(s.tabs); renderBookmarks(s.bookmarks); applySettings(s.settings);
});
