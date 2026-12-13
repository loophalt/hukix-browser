'use strict';
const { app, BrowserWindow, WebContentsView, ipcMain, session, shell, clipboard, Menu, dialog, safeStorage } = require('electron');
const path = require('path');
const fs = require('fs');
const { Store } = require('./store');
const { Vault } = require('./vault');
const { GoogleAuth } = require('./auth');

const TOOLBAR_H = 104; // tabbar + toolbar + bookmarks bar (renderer reports exact via resize; kept in sync by CSS)
const AI_PANEL_W = 420;
const AI_PANEL_MIN_W = 320;
const AI_PANEL_MAX_W = 720;
const AI_HEADER_H = 44;
const HUKIX_CHAT_URL = 'https://hukix.dev/';

let store, vault, auth;
const windows = new Set();

const SEARCH_ENGINES = {
  hukix: (q) => 'https://hukix.dev/search?q=' + encodeURIComponent(q),
  google: (q) => 'https://www.google.com/search?q=' + encodeURIComponent(q),
  bing: (q) => 'https://www.bing.com/search?q=' + encodeURIComponent(q),
  duckduckgo: (q) => 'https://duckduckgo.com/?q=' + encodeURIComponent(q),
};
const INTERNAL_PAGES = ['newtab', 'history', 'bookmarks', 'downloads', 'settings', 'passwords', 'ai'];

function resolveInput(input) {
  const raw = String(input || '').trim();
  if (!raw) return 'hukix://newtab';
  if (raw.startsWith('hukix://')) return raw;
  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(raw)) return raw;
  // domain-like?
  if (/^[^\s]+\.[a-z]{2,}([/?#].*)?$/i.test(raw) && !raw.includes(' ')) return 'https://' + raw;
  if (/^localhost(:\d+)?([/?#].*)?$/.test(raw)) return 'http://' + raw;
  const engine = SEARCH_ENGINES[store.getSettings().searchEngine] || SEARCH_ENGINES.hukix;
  return engine(raw);
}
function internalFile(page) {
  const safe = INTERNAL_PAGES.includes(page) ? page : 'newtab';
  return path.join(__dirname, 'pages', safe + '.html');
}

class HukixWindow {
  constructor(privateMode = false) {
    this.privateMode = privateMode;
    this.tabs = new Map(); // id -> {view, title, url, favicon, loading}
    this.activeId = null;
    this.seq = 0;
    this.aiOpen = false;
    this.aiView = null;
    this.aiHeaderView = null;
    this.aiWidth = Math.min(AI_PANEL_MAX_W, Math.max(AI_PANEL_MIN_W, store.getSettings().aiPanelWidth || AI_PANEL_W));
    this.partition = privateMode ? 'hukix-private-' + Date.now() : 'persist:hukix';
    // Chat panel has its own persistent partition so the Hukix login
    // survives restarts; private windows get an ephemeral one.
    this.panelPartition = privateMode ? 'hukix-panel-private-' + Date.now() : 'persist:hukix-panel';
    this.ses = session.fromPartition(this.partition);
    this.setupSession();

    this.win = new BrowserWindow({
      width: 1320, height: 860, minWidth: 900, minHeight: 600,
      title: privateMode ? 'Hukix Browser — Private' : 'Hukix Browser',
      icon: path.join(__dirname, '..', 'assets', 'icon.png'),
      backgroundColor: privateMode ? '#1c1c22' : '#ffffff',
      autoHideMenuBar: true,
      webPreferences: {
        preload: path.join(__dirname, 'preload.js'),
        contextIsolation: true, nodeIntegration: false, sandbox: true,
      },
    });
    windows.add(this);
    this.win.loadFile(path.join(__dirname, 'renderer', 'index.html'), {
      query: { private: privateMode ? '1' : '0' },
    });
    this.win.on('resize', () => this.layout());
    this.win.on('closed', () => { windows.delete(this); });
    this.buildMenu();
    this.win.webContents.once('did-finish-load', () => {
      this.newTab(privateMode ? 'hukix://newtab' : (store.getSettings().homepage || 'hukix://newtab'));
      this.pushState();
    });
  }

  setupSession() {
    this.ses.setPermissionRequestHandler((_wc, _perm, cb) => cb(false));
    this.ses.on('will-download', (_e, item) => {
      const settings = store.getSettings();
      const dir = settings.downloadDir || app.getPath('downloads');
      let savePath = path.join(dir, item.getFilename());
      // avoid overwrite
      let n = 1;
      while (fs.existsSync(savePath)) {
        const ext = path.extname(item.getFilename());
        const base = path.basename(item.getFilename(), ext);
        savePath = path.join(dir, `${base} (${n++})${ext}`);
      }
      item.setSavePath(savePath);
      const id = 'd' + Date.now().toString(36);
      const rec = {
        id, filename: path.basename(savePath), path: savePath, url: item.getURL(),
        total: item.getTotalBytes(), received: 0, state: 'progressing', startedAt: Date.now(),
      };
      if (!this.privateMode) store.upsertDownload(rec);
      this.send('downloads:updated', this.privateMode ? [rec] : store.data.downloads);
      item.on('updated', (_ev, state) => {
        rec.received = item.getReceivedBytes(); rec.total = item.getTotalBytes();
        rec.state = state === 'interrupted' ? 'interrupted' : 'progressing';
        if (!this.privateMode) store.upsertDownload(rec);
        this.send('downloads:updated', this.privateMode ? [rec] : store.data.downloads);
      });
      item.once('done', (_ev, state) => {
        rec.received = item.getReceivedBytes(); rec.state = state; rec.finishedAt = Date.now();
        if (!this.privateMode) store.upsertDownload(rec);
        this.send('downloads:updated', this.privateMode ? [rec] : store.data.downloads);
      });
    });
  }

  send(channel, data) {
    if (!this.win.isDestroyed()) this.win.webContents.send(channel, data);
  }
  pushState() {
    this.send('tabs:updated', this.tabsSnapshot());
    this.send('bookmarks:updated', store.data.bookmarks);
    this.send('settings:updated', store.getSettings());
    if (auth) this.send('auth:updated', auth.status());
    const t = this.tabs.get(this.activeId);
    if (t) this.send('nav:updated', this.navSnapshot(t));
  }
  tabsSnapshot() {
    return {
      activeId: this.activeId, privateMode: this.privateMode, aiOpen: this.aiOpen,
      tabs: [...this.tabs.entries()].map(([id, t]) => ({
        id, title: t.title || 'New Tab', url: t.url, favicon: t.favicon || '', loading: !!t.loading,
      })),
    };
  }
  navSnapshot(t) {
    const wc = t.view.webContents;
    return {
      url: t.url, title: t.title, loading: !!t.loading,
      canGoBack: wc.navigationHistory.canGoBack(), canGoForward: wc.navigationHistory.canGoForward(),
      bookmarked: store.isBookmarked(t.url),
    };
  }

  layout() {
    if (this.win.isDestroyed()) return;
    const [w, h] = this.win.getContentSize();
    const settings = store.getSettings();
    const top = settings.showBookmarksBar ? TOOLBAR_H : TOOLBAR_H - 30;
    const aiW = this.aiOpen ? Math.min(this.aiWidth, Math.max(AI_PANEL_MIN_W, w - 320)) : 0;
    for (const [id, t] of this.tabs) {
      const visible = id === this.activeId;
      t.view.setVisible(visible);
      if (visible) t.view.setBounds({ x: 0, y: top, width: Math.max(0, w - aiW), height: Math.max(0, h - top) });
    }
    if (this.aiHeaderView) {
      this.aiHeaderView.setVisible(this.aiOpen);
      if (this.aiOpen) this.aiHeaderView.setBounds({ x: w - aiW, y: top, width: aiW, height: AI_HEADER_H });
    }
    if (this.aiView) {
      this.aiView.setVisible(this.aiOpen);
      if (this.aiOpen) this.aiView.setBounds({ x: w - aiW, y: top + AI_HEADER_H, width: aiW, height: Math.max(0, h - top - AI_HEADER_H) });
    }
  }

  newTab(url = 'hukix://newtab') {
    const id = 't' + (++this.seq);
    const view = new WebContentsView({
      webPreferences: {
        preload: path.join(__dirname, 'preload.js'),
        contextIsolation: true, nodeIntegration: false, sandbox: true,
        partition: this.partition,
      },
    });
    const tab = { view, title: 'New Tab', url: '', favicon: '', loading: false };
    this.tabs.set(id, tab);
    this.win.contentView.addChildView(view);
    this.wireTab(id, tab);
    this.activeId = id;
    this.loadUrl(tab, resolveInput(url));
    this.layout(); this.pushState();
    return id;
  }
  wireTab(id, tab) {
    const wc = tab.view.webContents;
    const sync = () => {
      tab.url = wc.getURL();
      tab.title = wc.getTitle() || tab.title;
      if (id === this.activeId) { this.send('nav:updated', this.navSnapshot(tab)); }
      this.send('tabs:updated', this.tabsSnapshot());
    };
    wc.on('did-start-loading', () => { tab.loading = true; sync(); });
    wc.on('did-stop-loading', () => {
      tab.loading = false; sync();
      if (!this.privateMode) store.addHistory(tab.title, tab.url);
    });
    wc.on('page-title-updated', (_e, title) => { tab.title = title; sync(); });
    wc.on('page-favicon-updated', (_e, favicons) => { tab.favicon = favicons && favicons[0] ? favicons[0] : ''; sync(); });
    wc.on('did-navigate', sync);
    wc.on('did-navigate-in-page', sync);
    wc.on('found-in-page', (_e, result) => this.send('find:result', result));
    wc.setWindowOpenHandler(({ url }) => { this.newTab(url); return { action: 'deny' }; });
    wc.on('context-menu', (_e, params) => {
      const items = [];
      if (params.linkURL) {
        items.push({ label: 'Link nayi tab me kholen', click: () => this.newTab(params.linkURL) });
        items.push({ label: 'Link copy karen', click: () => clipboard.writeText(params.linkURL) });
        items.push({ type: 'separator' });
      }
      if (params.selectionText) items.push({ label: 'Copy', role: 'copy' });
      items.push({ label: 'Ask Hukix about this page', click: () => this.askAboutPage(params.selectionText || '') });
      items.push({ label: 'Back', enabled: wc.navigationHistory.canGoBack(), click: () => wc.navigationHistory.goBack() });
      items.push({ label: 'Forward', enabled: wc.navigationHistory.canGoForward(), click: () => wc.navigationHistory.goForward() });
      items.push({ label: 'Reload', click: () => wc.reload() });
      items.push({ type: 'separator' });
      items.push({ label: 'Inspect (DevTools)', click: () => wc.openDevTools({ mode: 'detach' }) });
      Menu.buildFromTemplate(items).popup({ window: this.win });
    });
    // keyboard shortcuts inside pages
    wc.on('before-input-event', (event, input) => {
      if (input.type !== 'keyDown') return;
      const mod = input.control || input.meta;
      const k = (input.key || '').toLowerCase();
      if (mod && k === 't') { event.preventDefault(); this.newTab(); }
      else if (mod && k === 'w') { event.preventDefault(); this.closeTab(id); }
      else if (mod && k === 'r') { event.preventDefault(); wc.reload(); }
      else if (mod && input.shift && k === 'n') { event.preventDefault(); new HukixWindow(true); }
      else if (mod && input.shift && k === 'h') { event.preventDefault(); this.toggleAi(); }
      else if (mod && k === 'd') { event.preventDefault(); this.bookmarkCurrent(); }
      else if (input.key === 'F12') { event.preventDefault(); wc.openDevTools({ mode: 'detach' }); }
    });
  }
  loadUrl(tab, url) {
    if (url.startsWith('hukix://')) {
      const page = url.replace('hukix://', '').split(/[/?#]/)[0] || 'newtab';
      tab.url = 'hukix://' + page;
      tab.title = { newtab: 'New Tab', history: 'History', bookmarks: 'Bookmarks', downloads: 'Downloads', settings: 'Settings', passwords: 'Passwords', ai: 'Hukix AI' }[page] || 'Hukix';
      tab.favicon = '';
      tab.view.webContents.loadFile(internalFile(page), { query: { private: this.privateMode ? '1' : '0' } });
    } else {
      tab.view.webContents.loadURL(url);
    }
  }
  activeTab() { return this.tabs.get(this.activeId); }
  closeTab(id) {
    const tab = this.tabs.get(id);
    if (!tab) return;
    this.win.contentView.removeChildView(tab.view);
    tab.view.webContents.close();
    this.tabs.delete(id);
    if (this.activeId === id) {
      const ids = [...this.tabs.keys()];
      this.activeId = ids[ids.length - 1] || null;
      if (!this.activeId) { this.newTab(); return; }
    }
    this.layout(); this.pushState();
  }
  switchTab(id) {
    if (!this.tabs.has(id)) return;
    this.activeId = id; this.layout(); this.pushState();
  }
  bookmarkCurrent() {
    const t = this.activeTab();
    if (!t || t.url.startsWith('hukix://')) return store.data.bookmarks;
    const list = store.addBookmark(t.title, t.url);
    this.pushState(); return list;
  }
  ensureAiViews() {
    if (!this.aiHeaderView) {
      this.aiHeaderView = new WebContentsView({
        webPreferences: {
          preload: path.join(__dirname, 'preload.js'),
          contextIsolation: true, nodeIntegration: false, sandbox: true,
        },
      });
      this.win.contentView.addChildView(this.aiHeaderView);
      this.aiHeaderView.webContents.loadFile(path.join(__dirname, 'pages', 'panel.html'));
    }
    if (!this.aiView) {
      // Real Hukix chat from hukix.dev. No preload on the remote page —
      // it runs as a plain website in its own persistent partition.
      this.aiView = new WebContentsView({
        webPreferences: {
          contextIsolation: true, nodeIntegration: false, sandbox: true,
          partition: this.panelPartition,
        },
      });
      this.win.contentView.addChildView(this.aiView);
      const wc = this.aiView.webContents;
      wc.setWindowOpenHandler(({ url }) => {
        // OAuth popups (GitHub/Google login) stay in a child window on the
        // panel partition; everything else opens as a normal browser tab.
        if (/^https:\/\/(hukix\.dev|github\.com|accounts\.google\.com)\//.test(url)) {
          return { action: 'allow', overrideBrowserWindowOptions: { width: 520, height: 720, autoHideMenuBar: true, webPreferences: { partition: this.panelPartition, contextIsolation: true, nodeIntegration: false, sandbox: true } } };
        }
        this.newTab(url);
        return { action: 'deny' };
      });
      wc.on('before-input-event', (event, input) => {
        if (input.type === 'keyDown' && (input.control || input.meta) && input.shift && (input.key || '').toLowerCase() === 'h') {
          event.preventDefault(); this.toggleAi();
        }
      });
      wc.loadURL(HUKIX_CHAT_URL);
    }
  }
  toggleAi(force) {
    this.aiOpen = typeof force === 'boolean' ? force : !this.aiOpen;
    if (this.aiOpen) this.ensureAiViews();
    this.layout(); this.pushState();
    return this.aiOpen;
  }
  resizeAi(delta) {
    this.aiWidth = Math.min(AI_PANEL_MAX_W, Math.max(AI_PANEL_MIN_W, this.aiWidth + (Number(delta) || 0)));
    if (!this.privateMode) store.setSettings({ aiPanelWidth: this.aiWidth });
    this.layout();
    return this.aiWidth;
  }
  async askAboutPage(selectionText = '') {
    const t = this.activeTab();
    const title = t ? (t.title || '') : '';
    const url = t ? (t.url || '') : '';
    let text = 'Is page ke baare mein batao aur aham points samjhao:\nTitle: ' + title + '\nURL: ' + url;
    if (selectionText) text += '\n\nSelected text:\n' + String(selectionText).slice(0, 2000);
    clipboard.writeText(text); // fallback: user can paste if injection fails
    this.toggleAi(true);
    const wc = this.aiView.webContents;
    const inject = async () => {
      try {
        return await wc.executeJavaScript(`(() => {
          const box = document.querySelector('#composer textarea, #input, textarea');
          if (!box) return false;
          const setter = Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, 'value').set;
          setter.call(box, ${JSON.stringify(text)});
          box.dispatchEvent(new Event('input', { bubbles: true }));
          box.focus();
          return true;
        })()`, true);
      } catch (_) { return false; }
    };
    let ok = await inject();
    if (!ok) {
      // Chat may still be loading — wait for load, then retry once.
      ok = await new Promise((resolve) => {
        const timer = setTimeout(() => resolve(false), 8000);
        wc.once('did-finish-load', async () => { clearTimeout(timer); resolve(await inject()); });
      });
    }
    return { ok, copied: true };
  }
  buildMenu() {
    const template = [
      { label: 'File', submenu: [
        { label: 'New Tab', accelerator: 'CmdOrCtrl+T', click: () => this.newTab() },
        { label: 'New Private Window', accelerator: 'CmdOrCtrl+Shift+N', click: () => new HukixWindow(true) },
        { label: 'Close Tab', accelerator: 'CmdOrCtrl+W', click: () => this.closeTab(this.activeId) },
        { type: 'separator' }, { role: 'quit' },
      ]},
      { label: 'Edit', submenu: [{ role: 'undo' }, { role: 'redo' }, { type: 'separator' }, { role: 'cut' }, { role: 'copy' }, { role: 'paste' }, { role: 'selectAll' }] },
      { label: 'View', submenu: [
        { label: 'Reload', accelerator: 'CmdOrCtrl+R', click: () => this.activeTab() && this.activeTab().view.webContents.reload() },
        { label: 'Zoom In', accelerator: 'CmdOrCtrl+=', click: () => this.zoom(1) },
        { label: 'Zoom Out', accelerator: 'CmdOrCtrl+-', click: () => this.zoom(-1) },
        { label: 'Actual Size', accelerator: 'CmdOrCtrl+0', click: () => this.zoom(0) },
        { type: 'separator' },
        { label: 'Hukix Chat Panel', accelerator: 'CmdOrCtrl+Shift+H', click: () => this.toggleAi() },
        { label: 'Ask Hukix about this page', click: () => this.askAboutPage() },
        { label: 'Developer Tools', accelerator: 'F12', click: () => this.activeTab() && this.activeTab().view.webContents.openDevTools({ mode: 'detach' }) },
      ]},
      { label: 'Bookmarks', submenu: [
        { label: 'Bookmark this page', accelerator: 'CmdOrCtrl+D', click: () => this.bookmarkCurrent() },
        { label: 'Bookmarks Manager', click: () => this.newTab('hukix://bookmarks') },
      ]},
      { label: 'Hukix', submenu: [
        { label: 'Login by Google', click: async () => {
          const res = await auth.login().catch((e) => ({ ok: false, error: String(e.message || e) }));
          for (const w of windows) w.send('auth:updated', auth.status());
          if (!res.ok) dialog.showMessageBox(this.win, { type: 'warning', title: 'Hukix Browser', message: res.error || 'Sign-in nahi ho saka' });
        } },
        { label: 'Sign Out', click: async () => { await auth.logout(); for (const w of windows) w.send('auth:updated', auth.status()); } },
        { type: 'separator' },
        { label: 'History', click: () => this.newTab('hukix://history') },
        { label: 'Downloads', click: () => this.newTab('hukix://downloads') },
        { label: 'Passwords', click: () => this.newTab('hukix://passwords') },
        { label: 'Settings', click: () => this.newTab('hukix://settings') },
        { type: 'separator' },
        { label: 'About Hukix', click: () => this.newTab('https://hukix.dev') },
      ]},
    ];
    Menu.setApplicationMenu(Menu.buildFromTemplate(template));
  }
  zoom(dir) {
    const t = this.activeTab(); if (!t) return;
    const wc = t.view.webContents;
    if (dir === 0) wc.setZoomFactor(1);
    else wc.setZoomFactor(Math.min(3, Math.max(0.25, wc.getZoomFactor() + dir * 0.1)));
  }
}

function windowFromEvent(e) {
  for (const w of windows) {
    if (w.win.webContents === e.sender) return w;
    for (const t of w.tabs.values()) if (t.view.webContents === e.sender) return w;
    if (w.aiView && w.aiView.webContents === e.sender) return w;
    if (w.aiHeaderView && w.aiHeaderView.webContents === e.sender) return w;
  }
  return [...windows][0];
}

function registerIpc() {
  ipcMain.handle('tab:new', (e, url) => windowFromEvent(e).newTab(url || 'hukix://newtab'));
  ipcMain.handle('tab:close', (e, id) => windowFromEvent(e).closeTab(id));
  ipcMain.handle('tab:switch', (e, id) => windowFromEvent(e).switchTab(id));
  ipcMain.handle('nav:go', (e, input) => {
    const w = windowFromEvent(e); const t = w.activeTab(); if (!t) return;
    // internal pages navigate in a tab; from a page, open in current tab unless sender is internal page wanting new tab handled by caller
    w.loadUrl(t, resolveInput(input)); w.pushState();
  });
  ipcMain.handle('nav:back', (e) => { const t = windowFromEvent(e).activeTab(); if (t && t.view.webContents.navigationHistory.canGoBack()) t.view.webContents.navigationHistory.goBack(); });
  ipcMain.handle('nav:forward', (e) => { const t = windowFromEvent(e).activeTab(); if (t && t.view.webContents.navigationHistory.canGoForward()) t.view.webContents.navigationHistory.goForward(); });
  ipcMain.handle('nav:reload', (e) => { const t = windowFromEvent(e).activeTab(); if (t) t.view.webContents.reload(); });
  ipcMain.handle('nav:stop', (e) => { const t = windowFromEvent(e).activeTab(); if (t) t.view.webContents.stop(); });
  ipcMain.handle('nav:home', (e) => { const w = windowFromEvent(e); const t = w.activeTab(); if (t) w.loadUrl(t, resolveInput(store.getSettings().homepage)); });
  ipcMain.handle('nav:internal', (e, page) => windowFromEvent(e).newTab('hukix://' + page));
  ipcMain.handle('window:private', () => { new HukixWindow(true); return true; });
  ipcMain.handle('panel:ai', (e) => windowFromEvent(e).toggleAi());
  ipcMain.handle('panel:close', (e) => windowFromEvent(e).toggleAi(false));
  ipcMain.handle('panel:ask', (e) => windowFromEvent(e).askAboutPage());
  ipcMain.handle('panel:resize', (e, delta) => windowFromEvent(e).resizeAi(delta));
  ipcMain.handle('panel:reload', (e) => { const w = windowFromEvent(e); if (w.aiView) w.aiView.webContents.reload(); return true; });
  ipcMain.handle('panel:open-full', (e) => windowFromEvent(e).newTab(HUKIX_CHAT_URL));
  ipcMain.handle('nav:zoom', (e, dir) => windowFromEvent(e).zoom(dir));
  ipcMain.handle('nav:devtools', (e) => { const t = windowFromEvent(e).activeTab(); if (t) t.view.webContents.openDevTools({ mode: 'detach' }); });
  ipcMain.handle('nav:find', (e, text) => { const t = windowFromEvent(e).activeTab(); if (t && text) t.view.webContents.findInPage(text); });
  ipcMain.handle('nav:find-stop', (e) => { const t = windowFromEvent(e).activeTab(); if (t) t.view.webContents.stopFindInPage('clearSelection'); });

  ipcMain.handle('state:get', (e) => {
    const w = windowFromEvent(e);
    return {
      tabs: w.tabsSnapshot(), settings: store.getSettings(), auth: auth.status(),
      bookmarks: store.data.bookmarks, history: store.data.history, downloads: store.data.downloads,
    };
  });
  ipcMain.handle('settings:get', () => store.getSettings());
  ipcMain.handle('settings:set', (_e, patch) => {
    const s = store.setSettings(patch || {});
    for (const w of windows) { w.layout(); w.pushState(); }
    return s;
  });
  ipcMain.handle('bookmarks:add', (_e, title, url) => store.addBookmark(title, url));
  ipcMain.handle('bookmarks:remove', (_e, id) => store.removeBookmark(id));
  ipcMain.handle('bookmarks:current', (e) => windowFromEvent(e).bookmarkCurrent());
  ipcMain.handle('history:remove', (_e, id) => store.removeHistory(id));
  ipcMain.handle('history:clear', () => { store.clearHistory(); return []; });
  ipcMain.handle('downloads:clear', () => { store.clearDownloads(); return []; });
  ipcMain.handle('downloads:open', (_e, id) => {
    const d = store.data.downloads.find((x) => x.id === id);
    if (d && fs.existsSync(d.path)) shell.openPath(d.path);
    return !!d;
  });
  ipcMain.handle('downloads:show', (_e, id) => {
    const d = store.data.downloads.find((x) => x.id === id);
    if (d) shell.showItemInFolder(d.path);
    return !!d;
  });
  ipcMain.handle('data:clear', async () => {
    store.clearAll();
    await session.fromPartition('persist:hukix').clearStorageData();
    await session.fromPartition('persist:hukix').clearCache();
    return true;
  });
  ipcMain.handle('clipboard:copy', (_e, text) => { clipboard.writeText(String(text || '')); return true; });

  // ---- Hukix account: Login by Google ----
  const broadcastAuth = () => { for (const w of windows) w.send('auth:updated', auth.status()); };
  ipcMain.handle('auth:status', () => auth.status());
  ipcMain.handle('auth:login', async () => {
    try {
      const res = await auth.login();
      broadcastAuth();
      return res;
    } catch (err) {
      return { ok: false, error: String((err && err.message) || err), ...auth.status() };
    }
  });
  ipcMain.handle('auth:logout', async () => {
    const res = await auth.logout();
    broadcastAuth();
    return res;
  });

  // ---- Vault ----
  ipcMain.handle('vault:status', () => ({ exists: vault.exists(), unlocked: vault.isUnlocked() }));
  ipcMain.handle('vault:create', (_e, pw) => { vault.create(pw); return { exists: true, unlocked: true }; });
  ipcMain.handle('vault:unlock', (_e, pw) => { vault.unlock(pw); return { exists: true, unlocked: true }; });
  ipcMain.handle('vault:lock', () => { vault.lock(); for (const w of windows) w.send('vault:locked', {}); return { exists: vault.exists(), unlocked: false }; });
  ipcMain.handle('vault:list', () => vault.list());
  ipcMain.handle('vault:get', (_e, id) => vault.get(id));
  ipcMain.handle('vault:add', (_e, entry) => vault.add(entry));
  ipcMain.handle('vault:update', (_e, id, patch) => vault.update(id, patch));
  ipcMain.handle('vault:remove', (_e, id) => vault.remove(id));
  ipcMain.handle('vault:generate', () => Vault.generatePassword(20));
  ipcMain.handle('vault:for-current', (e) => {
    const t = windowFromEvent(e).activeTab();
    return t ? vault.findForUrl(t.url) : [];
  });
  ipcMain.handle('vault:autofill', async (e, id) => {
    const w = windowFromEvent(e); const t = w.activeTab();
    const entry = vault.get(id);
    if (!t || !entry) return { ok: false, error: 'Entry ya tab nahi mila' };
    const script = `(() => {
      const user = ${JSON.stringify(entry.username)};
      const pass = ${JSON.stringify(entry.password)};
      const pwFields = [...document.querySelectorAll('input[type="password"]')];
      let filled = 0;
      const setVal = (el, v) => {
        const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
        setter.call(el, v);
        el.dispatchEvent(new Event('input', { bubbles: true }));
        el.dispatchEvent(new Event('change', { bubbles: true }));
        filled++;
      };
      pwFields.forEach((el) => setVal(el, pass));
      const userFields = [...document.querySelectorAll('input[type="email"], input[type="text"], input:not([type])')]
        .filter((el) => /user|email|login|name/i.test((el.name||'') + (el.id||'') + (el.placeholder||'') + (el.autocomplete||'')));
      if (userFields[0]) setVal(userFields[0], user);
      return filled;
    })()`;
    try {
      const filled = await t.view.webContents.executeJavaScript(script, true);
      return { ok: filled > 0, filled };
    } catch (err) { return { ok: false, error: String(err && err.message || err) }; }
  });
}

app.whenReady().then(() => {
  const userData = app.getPath('userData');
  store = new Store(userData);
  vault = new Vault(userData);
  auth = new GoogleAuth(userData, { safeStorage, openExternal: (url) => shell.openExternal(url) });
  registerIpc();
  new HukixWindow(false);
  app.on('activate', () => { if (BrowserWindow.getAllWindows().length === 0) new HukixWindow(false); });
});
app.on('window-all-closed', () => { if (process.platform !== 'darwin') app.quit(); });
