'use strict';
/**
 * Hukix Profiles — isolated browser identities (GoLogin-style).
 *
 * Storage: profile metadata (incl. proxy credentials) is AES-256-GCM
 * encrypted at rest in <userData>/hukix-profiles.enc.json.
 *  - Default: random device key, wrapped by the OS keychain
 *    (Electron safeStorage / Windows DPAPI) when available.
 *  - Master password (optional, recommended): device key is wrapped
 *    with a scrypt-derived key instead; profiles stay locked until
 *    the password is entered. Bhoolne par recovery NAHI hai.
 *
 * Each profile maps to its own persistent Electron partition, so
 * cookies / storage / cache / history are fully isolated.
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { encryptWithKey, decryptWithKey, deriveKey, encryptWithPassword, decryptWithPassword } = require('./crypto-box');
const { generateFingerprint } = require('./fingerprint');

const COLORS = ['#1f9d55', '#f2a81d', '#2563eb', '#9333ea', '#dc2626', '#0891b2', '#db2777', '#65a30d'];

class ProfileStore {
  constructor(dir, safeStorage) {
    this.dir = dir;
    this.safeStorage = safeStorage || null;
    this.file = path.join(dir, 'hukix-profiles.enc.json');
    this.keyFile = path.join(dir, 'hukix-profiles.key');
    this.deviceKey = null;
    this.profiles = null; // null = locked
    this.masterProtected = false;
    this._load();
  }

  _osEncrypt(buf) {
    if (this.safeStorage && this.safeStorage.isEncryptionAvailable()) {
      return { os: true, data: this.safeStorage.encryptString(buf.toString('base64')).toString('base64') };
    }
    return { os: false, data: buf.toString('base64') };
  }
  _osDecrypt(doc) {
    if (doc.os) return Buffer.from(this.safeStorage.decryptString(Buffer.from(doc.data, 'base64')), 'base64');
    return Buffer.from(doc.data, 'base64');
  }

  _load() {
    if (!fs.existsSync(this.file)) {
      this.deviceKey = crypto.randomBytes(32);
      this.profiles = [this._defaultProfile()];
      this._persistKey();
      this._persist();
      return;
    }
    const doc = JSON.parse(fs.readFileSync(this.file, 'utf8'));
    this.masterProtected = !!doc.master;
    if (this.masterProtected) {
      this.wrapped = doc.wrapped; // {salt, payload} device key wrapped by password
      this.payload = doc.payload;
      this.profiles = null; // locked
      return;
    }
    const keyDoc = JSON.parse(fs.readFileSync(this.keyFile, 'utf8'));
    this.deviceKey = this._osDecrypt(keyDoc);
    this.profiles = JSON.parse(decryptWithKey(this.deviceKey, doc.payload)).profiles;
  }
  _persistKey() {
    fs.writeFileSync(this.keyFile, JSON.stringify(this._osEncrypt(this.deviceKey)), { mode: 0o600 });
  }
  _persist() {
    if (!this.deviceKey || !this.profiles) throw new Error('Profiles locked');
    const doc = {
      version: 1, master: this.masterProtected,
      wrapped: this.masterProtected ? this.wrapped : undefined,
      payload: encryptWithKey(this.deviceKey, JSON.stringify({ profiles: this.profiles })),
      updatedAt: new Date().toISOString(),
    };
    const tmp = this.file + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify(doc, null, 2), { mode: 0o600 });
    fs.renameSync(tmp, this.file);
  }

  isLocked() { return !this.profiles; }
  status() { return { locked: this.isLocked(), masterProtected: this.masterProtected, count: this.profiles ? this.profiles.length : 0 }; }

  setMasterPassword(password) {
    if (this.isLocked()) throw new Error('Profiles locked');
    if (!password || password.length < 8) throw new Error('Master password kam az kam 8 characters ka ho');
    const salt = crypto.randomBytes(32);
    const key = deriveKey(password, salt);
    this.wrapped = { salt: salt.toString('base64'), payload: encryptWithKey(key, this.deviceKey.toString('base64')) };
    this.masterProtected = true;
    this._persist();
    try { fs.unlinkSync(this.keyFile); } catch (_) {}
    return true;
  }
  unlock(password) {
    if (!this.isLocked()) return true;
    const key = deriveKey(password, Buffer.from(this.wrapped.salt, 'base64'));
    let deviceKeyB64;
    try { deviceKeyB64 = decryptWithKey(key, this.wrapped.payload); }
    catch (_) { throw new Error('Ghalat master password'); }
    this.deviceKey = Buffer.from(deviceKeyB64, 'base64');
    this.profiles = JSON.parse(decryptWithKey(this.deviceKey, this.payload)).profiles;
    return true;
  }
  lock() {
    if (!this.masterProtected) throw new Error('Pehle master password set karen');
    const doc = JSON.parse(fs.readFileSync(this.file, 'utf8'));
    this.wrapped = doc.wrapped; this.payload = doc.payload;
    this.deviceKey = null; this.profiles = null;
    return true;
  }

  _defaultProfile() {
    return {
      id: 'default', name: 'Default', color: COLORS[0], note: '', group: 'General',
      createdAt: Date.now(), lastOpenedAt: Date.now(),
      fingerprint: generateFingerprint('hukix-default'),
      proxy: null,
      partition: 'persist:hukix',           // migration: v1.1 data lives here
      panelPartition: 'persist:hukix-panel',
    };
  }
  _newProfile(input = {}) {
    const id = 'p' + Date.now().toString(36) + crypto.randomBytes(3).toString('hex');
    return {
      id,
      name: String(input.name || 'New Profile').slice(0, 60),
      color: COLORS.includes(input.color) ? input.color : COLORS[Math.floor(Math.random() * COLORS.length)],
      note: String(input.note || '').slice(0, 500),
      group: String(input.group || 'General').slice(0, 40) || 'General',
      createdAt: Date.now(), lastOpenedAt: null,
      fingerprint: input.fingerprint || generateFingerprint(),
      proxy: input.proxy || null,
      partition: 'persist:hukix-profile-' + id,
      panelPartition: 'persist:hukix-panel-' + id,
    };
  }
  _require() { if (this.isLocked()) throw new Error('Profiles locked — master password dalen'); }

  list() { this._require(); return this.profiles.map((p) => ({ ...p })); }
  get(id) { this._require(); return this.profiles.find((p) => p.id === id) || null; }
  create(input) {
    this._require();
    const p = this._newProfile(input);
    this.profiles.push(p); this._persist();
    return { ...p };
  }
  update(id, patch) {
    this._require();
    const p = this.profiles.find((x) => x.id === id);
    if (!p) throw new Error('Profile not found');
    for (const k of ['name', 'color', 'note', 'group', 'proxy', 'fingerprint']) {
      if (patch[k] !== undefined) p[k] = patch[k];
    }
    this._persist();
    return { ...p };
  }
  duplicate(id) {
    this._require();
    const src = this.profiles.find((x) => x.id === id);
    if (!src) throw new Error('Profile not found');
    // New identity: fresh partition + fresh fingerprint seed (copying the
    // fingerprint would link the two profiles). Proxy/settings carry over.
    const p = this._newProfile({ name: src.name + ' copy', color: src.color, note: src.note, group: src.group, proxy: src.proxy ? { ...src.proxy } : null });
    this.profiles.push(p); this._persist();
    return { ...p };
  }
  remove(id) {
    this._require();
    if (id === 'default') throw new Error('Default profile delete nahi ho sakta');
    const p = this.profiles.find((x) => x.id === id);
    this.profiles = this.profiles.filter((x) => x.id !== id);
    this._persist();
    return p || null;
  }
  touch(id) {
    this._require();
    const p = this.profiles.find((x) => x.id === id);
    if (p) { p.lastOpenedAt = Date.now(); this._persist(); }
  }
  regenerateFingerprint(id) {
    this._require();
    const p = this.profiles.find((x) => x.id === id);
    if (!p) throw new Error('Profile not found');
    p.fingerprint = generateFingerprint();
    this._persist();
    return { ...p };
  }

  /** Export one profile as a password-encrypted JSON doc (string). */
  exportProfile(id, password) {
    this._require();
    const p = this.profiles.find((x) => x.id === id);
    if (!p) throw new Error('Profile not found');
    if (!password || password.length < 8) throw new Error('Export password kam az kam 8 characters ka ho');
    const { partition, panelPartition, ...rest } = p;
    return JSON.stringify({ hukixProfileExport: 1, exportedAt: new Date().toISOString(), ...encryptWithPassword(password, rest) }, null, 2);
  }
  importProfile(text, password) {
    this._require();
    const doc = JSON.parse(text);
    if (!doc.hukixProfileExport) throw new Error('Ye Hukix profile file nahi hai');
    let data;
    try { data = decryptWithPassword(password, doc); }
    catch (_) { throw new Error('Ghalat export password'); }
    const p = this._newProfile({
      name: (data.name || 'Imported') + ' (imported)', color: data.color, note: data.note,
      group: data.group, proxy: data.proxy || null, fingerprint: data.fingerprint || undefined,
    });
    this.profiles.push(p); this._persist();
    return { ...p };
  }
}
module.exports = { ProfileStore, COLORS };
