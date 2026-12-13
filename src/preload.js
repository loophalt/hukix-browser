'use strict';
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('hukix', {
  // tabs / navigation
  newTab: (url) => ipcRenderer.invoke('tab:new', url),
  closeTab: (id) => ipcRenderer.invoke('tab:close', id),
  switchTab: (id) => ipcRenderer.invoke('tab:switch', id),
  navigate: (input) => ipcRenderer.invoke('nav:go', input),
  back: () => ipcRenderer.invoke('nav:back'),
  forward: () => ipcRenderer.invoke('nav:forward'),
  reload: () => ipcRenderer.invoke('nav:reload'),
  stop: () => ipcRenderer.invoke('nav:stop'),
  home: () => ipcRenderer.invoke('nav:home'),
  openInternal: (page) => ipcRenderer.invoke('nav:internal', page),
  newPrivateWindow: () => ipcRenderer.invoke('window:private'),
  toggleAiPanel: () => ipcRenderer.invoke('panel:ai'),
  closeAiPanel: () => ipcRenderer.invoke('panel:close'),
  askHukixAboutPage: () => ipcRenderer.invoke('panel:ask'),
  resizeAiPanel: (delta) => ipcRenderer.invoke('panel:resize', delta),
  reloadAiPanel: () => ipcRenderer.invoke('panel:reload'),
  openAiPanelFull: () => ipcRenderer.invoke('panel:open-full'),
  zoom: (dir) => ipcRenderer.invoke('nav:zoom', dir),
  devtools: () => ipcRenderer.invoke('nav:devtools'),
  findInPage: (text) => ipcRenderer.invoke('nav:find', text),
  stopFind: () => ipcRenderer.invoke('nav:find-stop'),

  // data
  getState: () => ipcRenderer.invoke('state:get'),
  getSettings: () => ipcRenderer.invoke('settings:get'),
  setSettings: (patch) => ipcRenderer.invoke('settings:set', patch),
  addBookmark: (title, url) => ipcRenderer.invoke('bookmarks:add', title, url),
  removeBookmark: (id) => ipcRenderer.invoke('bookmarks:remove', id),
  bookmarkCurrent: () => ipcRenderer.invoke('bookmarks:current'),
  removeHistory: (id) => ipcRenderer.invoke('history:remove', id),
  clearHistory: () => ipcRenderer.invoke('history:clear'),
  clearDownloads: () => ipcRenderer.invoke('downloads:clear'),
  clearBrowsingData: () => ipcRenderer.invoke('data:clear'),
  openDownload: (id) => ipcRenderer.invoke('downloads:open', id),
  showDownload: (id) => ipcRenderer.invoke('downloads:show', id),

  // vault
  vaultStatus: () => ipcRenderer.invoke('vault:status'),
  vaultCreate: (pw) => ipcRenderer.invoke('vault:create', pw),
  vaultUnlock: (pw) => ipcRenderer.invoke('vault:unlock', pw),
  vaultLock: () => ipcRenderer.invoke('vault:lock'),
  vaultList: () => ipcRenderer.invoke('vault:list'),
  vaultGet: (id) => ipcRenderer.invoke('vault:get', id),
  vaultAdd: (entry) => ipcRenderer.invoke('vault:add', entry),
  vaultUpdate: (id, patch) => ipcRenderer.invoke('vault:update', id, patch),
  vaultRemove: (id) => ipcRenderer.invoke('vault:remove', id),
  vaultGenerate: () => ipcRenderer.invoke('vault:generate'),
  vaultAutofill: (id) => ipcRenderer.invoke('vault:autofill', id),
  vaultForCurrent: () => ipcRenderer.invoke('vault:for-current'),
  copyText: (text) => ipcRenderer.invoke('clipboard:copy', text),

  // profiles (secure identities)
  profilesStatus: () => ipcRenderer.invoke('profiles:status'),
  profilesList: () => ipcRenderer.invoke('profiles:list'),
  profileCreate: (input) => ipcRenderer.invoke('profiles:create', input),
  profileUpdate: (id, patch) => ipcRenderer.invoke('profiles:update', id, patch),
  profileDuplicate: (id) => ipcRenderer.invoke('profiles:duplicate', id),
  profileRemove: (id) => ipcRenderer.invoke('profiles:remove', id),
  profileOpen: (id) => ipcRenderer.invoke('profiles:open', id),
  profileRegenerateFingerprint: (id) => ipcRenderer.invoke('profiles:regenerate-fingerprint', id),
  profileProxyTest: (proxy) => ipcRenderer.invoke('profiles:proxy-test', proxy),
  profilesSetMaster: (pw) => ipcRenderer.invoke('profiles:set-master', pw),
  profilesUnlock: (pw) => ipcRenderer.invoke('profiles:unlock', pw),
  profilesLock: () => ipcRenderer.invoke('profiles:lock'),
  profileExport: (id, pw) => ipcRenderer.invoke('profiles:export', id, pw),
  profileImport: (pw) => ipcRenderer.invoke('profiles:import', pw),

  // Hukix account: Login by Google
  authStatus: () => ipcRenderer.invoke('auth:status'),
  authLogin: () => ipcRenderer.invoke('auth:login'),
  authLogout: () => ipcRenderer.invoke('auth:logout'),

  // events from main
  on: (channel, cb) => {
    const allowed = ['tabs:updated', 'nav:updated', 'downloads:updated', 'bookmarks:updated', 'settings:updated', 'vault:locked', 'find:result', 'auth:updated', 'profiles:updated'];
    if (!allowed.includes(channel)) return;
    ipcRenderer.on(channel, (_e, data) => cb(data));
  },
});
