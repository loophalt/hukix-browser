'use strict';
/**
 * Hukix Password Vault
 * - AES-256-GCM encryption, key derived with PBKDF2 (SHA-512, 310k iterations)
 * - Vault file NEVER contains plaintext passwords.
 * - Master password is never stored. Bhoolne par recovery NAHI hai.
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const ITERATIONS = 310000;

class Vault {
  constructor(dir, profileId = 'default') {
    this.profileId = profileId;
    this.file = path.join(dir, profileId === 'default' ? 'hukix-vault.enc.json' : `hukix-vault-${profileId}.enc.json`);
    this.key = null;       // Buffer while unlocked
    this.entries = null;   // decrypted entries while unlocked
    this.salt = null;
  }
  exists() { return fs.existsSync(this.file); }
  isUnlocked() { return !!this.key; }

  _derive(masterPassword, salt) {
    return crypto.pbkdf2Sync(masterPassword, salt, ITERATIONS, 32, 'sha512');
  }
  _encrypt(key, plaintext) {
    const iv = crypto.randomBytes(12);
    const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
    const enc = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
    return { iv: iv.toString('base64'), tag: cipher.getAuthTag().toString('base64'), data: enc.toString('base64') };
  }
  _decrypt(key, payload) {
    const decipher = crypto.createDecipheriv('aes-256-gcm', key, Buffer.from(payload.iv, 'base64'));
    decipher.setAuthTag(Buffer.from(payload.tag, 'base64'));
    return Buffer.concat([decipher.update(Buffer.from(payload.data, 'base64')), decipher.final()]).toString('utf8');
  }
  _persist() {
    if (!this.key) throw new Error('Vault locked');
    const payload = this._encrypt(this.key, JSON.stringify({ entries: this.entries }));
    const doc = {
      version: 1, kdf: 'pbkdf2-sha512', iterations: ITERATIONS,
      salt: this.salt.toString('base64'), cipher: 'aes-256-gcm', payload,
      updatedAt: new Date().toISOString(),
    };
    const tmp = this.file + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify(doc, null, 2), { mode: 0o600 });
    fs.renameSync(tmp, this.file);
  }

  create(masterPassword) {
    if (this.exists()) throw new Error('Vault already exists');
    if (!masterPassword || masterPassword.length < 8) throw new Error('Master password kam az kam 8 characters ka ho');
    this.salt = crypto.randomBytes(32);
    this.key = this._derive(masterPassword, this.salt);
    this.entries = [];
    this._persist();
    return true;
  }
  unlock(masterPassword) {
    const doc = JSON.parse(fs.readFileSync(this.file, 'utf8'));
    const salt = Buffer.from(doc.salt, 'base64');
    const key = crypto.pbkdf2Sync(masterPassword, salt, doc.iterations || ITERATIONS, 32, 'sha512');
    let plain;
    try { plain = this._decrypt(key, doc.payload); }
    catch (_) { throw new Error('Ghalat master password'); }
    this.salt = salt; this.key = key;
    this.entries = JSON.parse(plain).entries || [];
    return true;
  }
  lock() { this.key = null; this.entries = null; }

  list() {
    if (!this.isUnlocked()) throw new Error('Vault locked');
    // list without passwords
    return this.entries.map(({ id, site, url, username, notes, updatedAt }) => ({ id, site, url, username, notes, updatedAt }));
  }
  get(id) {
    if (!this.isUnlocked()) throw new Error('Vault locked');
    return this.entries.find((e) => e.id === id) || null;
  }
  add(entry) {
    if (!this.isUnlocked()) throw new Error('Vault locked');
    const e = {
      id: 'p' + Date.now().toString(36) + crypto.randomBytes(3).toString('hex'),
      site: String(entry.site || ''), url: String(entry.url || ''),
      username: String(entry.username || ''), password: String(entry.password || ''),
      notes: String(entry.notes || ''), updatedAt: Date.now(),
    };
    this.entries.unshift(e); this._persist(); return e.id;
  }
  update(id, patch) {
    if (!this.isUnlocked()) throw new Error('Vault locked');
    const e = this.entries.find((x) => x.id === id);
    if (!e) throw new Error('Entry not found');
    Object.assign(e, patch, { updatedAt: Date.now() });
    this._persist(); return true;
  }
  remove(id) {
    if (!this.isUnlocked()) throw new Error('Vault locked');
    this.entries = this.entries.filter((e) => e.id !== id);
    this._persist(); return true;
  }
  findForUrl(url) {
    if (!this.isUnlocked()) return [];
    let host = '';
    try { host = new URL(url).hostname.replace(/^www\./, ''); } catch (_) { return []; }
    return this.entries.filter((e) => {
      try { return new URL(e.url).hostname.replace(/^www\./, '') === host; }
      catch (_) { return (e.site || '').toLowerCase().includes(host.split('.')[0]); }
    }).map(({ id, site, username }) => ({ id, site, username }));
  }
  static generatePassword(length = 20) {
    const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz23456789!@#$%^&*()-_=+';
    const bytes = crypto.randomBytes(length);
    return Array.from(bytes, (b) => chars[b % chars.length]).join('');
  }
}
module.exports = { Vault };
