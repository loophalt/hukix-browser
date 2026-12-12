'use strict';
// Shared helpers for Hukix internal pages (hukix://…)
(function () {
  const params = new URLSearchParams(location.search);
  if (params.get('private') === '1') document.body.classList.add('dark');
  else if (window.hukix) {
    window.hukix.getSettings().then((s) => document.body.classList.toggle('dark', s.theme === 'dark')).catch(() => {});
    window.hukix.on('settings:updated', (s) => document.body.classList.toggle('dark', s.theme === 'dark'));
  }
  window.fmtDate = (ts) => new Date(ts).toLocaleString();
  window.fmtBytes = (n) => {
    if (!n && n !== 0) return '';
    const u = ['B', 'KB', 'MB', 'GB']; let i = 0;
    while (n >= 1024 && i < 3) { n /= 1024; i++; }
    return n.toFixed(i ? 1 : 0) + ' ' + u[i];
  };
  window.esc = (s) => String(s || '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
})();
