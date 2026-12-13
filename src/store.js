'use strict';
const fs = require('fs');
const path = require('path');

class Store {
  constructor(dir, profileId = 'default') {
    this.profileId = profileId;
    this.dir = dir;
    fs.mkdirSync(dir, { recursive: true });
    this.data = {
      settings: {
        searchEngine: 'hukix', // hukix | google | bing | duckduckgo
        theme: 'light', // light | dark
        homepage: 'hukix://newtab',
        showBookmarksBar: true,
        downloadDir: '',
        aiPanelWidth: 420,
      },
      bookmarks: [
        { id: 'b1', title: 'Hukix', url: 'https://hukix.dev', createdAt: Date.now() },
        { id: 'b2', title: 'GitHub', url: 'https://github.com/loophalt', createdAt: Date.now() },
        { id: 'b3', title: 'Frinjo', url: 'https://frinjo.me', createdAt: Date.now() },
      ],
      history: [],
      downloads: [],
    };
    // Default profile keeps the v1.1 file (migration); other profiles
    // get their own history/bookmarks/downloads/settings file.
    this.file = path.join(dir, profileId === 'default' ? 'hukix-data.json' : `hukix-data-${profileId}.json`);
    this.load();
  }
  load() {
    try {
      const raw = fs.readFileSync(this.file, 'utf8');
      const parsed = JSON.parse(raw);
      this.data.settings = { ...this.data.settings, ...(parsed.settings || {}) };
      if (Array.isArray(parsed.bookmarks)) this.data.bookmarks = parsed.bookmarks;
      if (Array.isArray(parsed.history)) this.data.history = parsed.history;
      if (Array.isArray(parsed.downloads)) this.data.downloads = parsed.downloads;
    } catch (_) { /* first run */ }
  }
  save() {
    const tmp = this.file + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify(this.data, null, 2));
    fs.renameSync(tmp, this.file);
  }
  getSettings() { return { ...this.data.settings }; }
  setSettings(patch) { this.data.settings = { ...this.data.settings, ...patch }; this.save(); return this.getSettings(); }

  addBookmark(title, url) {
    if (this.data.bookmarks.some((b) => b.url === url)) return this.data.bookmarks;
    this.data.bookmarks.push({ id: 'b' + Date.now().toString(36), title: title || url, url, createdAt: Date.now() });
    this.save(); return this.data.bookmarks;
  }
  removeBookmark(id) { this.data.bookmarks = this.data.bookmarks.filter((b) => b.id !== id); this.save(); return this.data.bookmarks; }
  isBookmarked(url) { return this.data.bookmarks.some((b) => b.url === url); }

  addHistory(title, url) {
    if (!url || url.startsWith('hukix://') || url.startsWith('about:')) return;
    this.data.history = this.data.history.filter((h) => h.url !== url);
    this.data.history.unshift({ id: 'h' + Date.now().toString(36), title: title || url, url, visitedAt: Date.now() });
    if (this.data.history.length > 2000) this.data.history.length = 2000;
    this.save();
  }
  removeHistory(id) { this.data.history = this.data.history.filter((h) => h.id !== id); this.save(); return this.data.history; }
  clearHistory() { this.data.history = []; this.save(); }

  upsertDownload(d) {
    const i = this.data.downloads.findIndex((x) => x.id === d.id);
    if (i >= 0) this.data.downloads[i] = { ...this.data.downloads[i], ...d };
    else this.data.downloads.unshift(d);
    if (this.data.downloads.length > 200) this.data.downloads.length = 200;
    this.save();
  }
  clearDownloads() { this.data.downloads = []; this.save(); }
  clearAll() { this.data.history = []; this.data.downloads = []; this.save(); }
}
module.exports = { Store };
