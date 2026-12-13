'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { generateFingerprint, injectionScript, localeForCountry } = require('../src/fingerprint');
const { encryptWithPassword, decryptWithPassword } = require('../src/crypto-box');
const { ProfileStore } = require('../src/profiles');
const { normalizeProxy, proxyRules } = require('../src/proxy');

test('fingerprint deterministic per seed, different across seeds', () => {
  const a = generateFingerprint('seed-a');
  const b = generateFingerprint('seed-a');
  const c = generateFingerprint('seed-b');
  assert.deepStrictEqual(a, b);
  assert.notStrictEqual(a.canvasNoise + a.userAgent, c.canvasNoise + c.userAgent);
  assert.match(a.userAgent, /Chrome\/\d+\.0\.0\.0/);
  assert.ok(a.screen.width >= 1366 && a.timezone.includes('/'));
});

test('injection script contains profile values and parses', () => {
  const fp = generateFingerprint('seed-x');
  const script = injectionScript(fp);
  assert.ok(script.includes(fp.timezone));
  assert.ok(script.includes('37446'));
  new Function(script); // syntax check only
});

test('locale suggestion by country', () => {
  assert.strictEqual(localeForCountry('US').timezone, 'America/New_York');
  assert.strictEqual(localeForCountry('pk').timezone, 'Asia/Karachi');
  assert.strictEqual(localeForCountry('ZZ'), null);
});

test('password crypto roundtrip + wrong password fails', () => {
  const doc = encryptWithPassword('correct horse', { hello: 'world' });
  assert.deepStrictEqual(decryptWithPassword('correct horse', doc), { hello: 'world' });
  assert.throws(() => decryptWithPassword('wrong', doc));
});

test('proxy normalize + rules', () => {
  assert.strictEqual(normalizeProxy(null), null);
  assert.strictEqual(normalizeProxy({ host: '' }), null);
  const p = normalizeProxy({ type: 'socks5', host: 'proxy.example.com', port: 1080, username: 'u', password: 'p' });
  assert.strictEqual(proxyRules(p), 'socks5://proxy.example.com:1080');
  assert.throws(() => normalizeProxy({ host: 'bad host!', port: 80 }));
  assert.throws(() => normalizeProxy({ host: 'ok.com', port: 99999 }));
});

test('profile store: CRUD, duplicate fresh identity, encrypted at rest, master lock, export/import', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hukix-profiles-'));
  const store = new ProfileStore(dir, null);
  assert.strictEqual(store.list().length, 1);
  assert.strictEqual(store.get('default').partition, 'persist:hukix');

  const p = store.create({ name: 'Client A', group: 'Clients', proxy: { type: 'http', host: 'proxy.example.com', port: 8080, username: 'u', password: 'secretpw' } });
  assert.ok(p.partition.startsWith('persist:hukix-profile-'));
  assert.ok(p.fingerprint.userAgent.includes('Chrome/'));

  // metadata file must not contain plaintext secrets/names
  const raw = fs.readFileSync(path.join(dir, 'hukix-profiles.enc.json'), 'utf8');
  assert.ok(!raw.includes('secretpw') && !raw.includes('Client A'));

  const dup = store.duplicate(p.id);
  assert.notStrictEqual(dup.partition, p.partition);
  assert.notStrictEqual(dup.fingerprint.seed, p.fingerprint.seed);

  const exported = store.exportProfile(p.id, 'export-password');
  assert.ok(!exported.includes('secretpw'));
  const imported = store.importProfile(exported, 'export-password');
  assert.ok(imported.name.includes('imported'));
  assert.throws(() => store.importProfile(exported, 'wrong-password'));

  assert.throws(() => store.remove('default'));
  store.remove(dup.id);

  // master password lock/unlock across instances
  store.setMasterPassword('master-password-1');
  assert.ok(!fs.existsSync(path.join(dir, 'hukix-profiles.key')));
  const store2 = new ProfileStore(dir, null);
  assert.strictEqual(store2.isLocked(), true);
  assert.throws(() => store2.list());
  assert.throws(() => store2.unlock('wrong'));
  store2.unlock('master-password-1');
  assert.ok(store2.list().some((x) => x.name === 'Client A'));
  store2.lock();
  assert.strictEqual(store2.isLocked(), true);
  fs.rmSync(dir, { recursive: true, force: true });
});
