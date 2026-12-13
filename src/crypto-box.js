'use strict';
/** AES-256-GCM helpers. Keys: scrypt (password) or random device key. */
const crypto = require('crypto');

function encryptWithKey(key, plaintext) {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const data = Buffer.concat([cipher.update(String(plaintext), 'utf8'), cipher.final()]);
  return { iv: iv.toString('base64'), tag: cipher.getAuthTag().toString('base64'), data: data.toString('base64') };
}
function decryptWithKey(key, payload) {
  const decipher = crypto.createDecipheriv('aes-256-gcm', key, Buffer.from(payload.iv, 'base64'));
  decipher.setAuthTag(Buffer.from(payload.tag, 'base64'));
  return Buffer.concat([decipher.update(Buffer.from(payload.data, 'base64')), decipher.final()]).toString('utf8');
}
function deriveKey(password, salt) {
  return crypto.scryptSync(String(password), salt, 32, { N: 32768, r: 8, p: 1, maxmem: 128 * 1024 * 1024 });
}
/** Encrypt a JSON-able object with a password. Returns a self-describing doc. */
function encryptWithPassword(password, obj) {
  const salt = crypto.randomBytes(32);
  const key = deriveKey(password, salt);
  return { version: 1, kdf: 'scrypt', cipher: 'aes-256-gcm', salt: salt.toString('base64'), payload: encryptWithKey(key, JSON.stringify(obj)) };
}
function decryptWithPassword(password, doc) {
  const key = deriveKey(password, Buffer.from(doc.salt, 'base64'));
  return JSON.parse(decryptWithKey(key, doc.payload));
}
module.exports = { encryptWithKey, decryptWithKey, deriveKey, encryptWithPassword, decryptWithPassword };
