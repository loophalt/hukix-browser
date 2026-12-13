'use strict';
/** Per-profile proxy helpers. Proxy is user-supplied; Hukix ships none. */
const { localeForCountry } = require('./fingerprint');

function normalizeProxy(input) {
  if (!input || !input.host) return null;
  const type = ['http', 'https', 'socks5', 'socks4'].includes(input.type) ? input.type : 'http';
  const host = String(input.host).trim();
  const port = Number(input.port);
  if (!/^[a-zA-Z0-9.-]+$/.test(host)) throw new Error('Proxy host ghalat hai');
  if (!port || port < 1 || port > 65535) throw new Error('Proxy port ghalat hai');
  return {
    type, host, port,
    username: String(input.username || ''),
    password: String(input.password || ''),
    country: String(input.country || '').toUpperCase(),
    label: String(input.label || ''),
  };
}
function proxyRules(proxy) {
  if (!proxy) return null;
  return `${proxy.type}://${proxy.host}:${proxy.port}`;
}
/**
 * Test a proxy through a throwaway Electron session: fetch IP info
 * through the proxy and report IP/country/city + locale suggestion.
 */
async function testProxy(session, proxy) {
  const p = normalizeProxy(proxy);
  if (!p) throw new Error('Proxy details dalen');
  const ses = session.fromPartition('hukix-proxy-test-' + Date.now());
  await ses.setProxy({ proxyRules: proxyRules(p), proxyBypassRules: '<-loopback>' });
  const auth = (event, _wc, _details, authInfo, callback) => {
    if (authInfo.isProxy && p.username) { event.preventDefault(); callback(p.username, p.password); }
  };
  const { app } = require('electron');
  app.on('login', auth);
  try {
    const res = await Promise.race([
      ses.fetch('https://ipapi.co/json/', { headers: { 'User-Agent': 'HukixBrowser/1.2' } }),
      new Promise((_, reject) => setTimeout(() => reject(new Error('Proxy test timeout (15s)')), 15000)),
    ]);
    if (!res.ok) throw new Error('IP check HTTP ' + res.status);
    const data = await res.json();
    const suggestion = localeForCountry(data.country_code);
    return {
      ok: true, ip: data.ip, country: data.country_name, countryCode: data.country_code,
      city: data.city, region: data.region, org: data.org,
      suggestion, // {language, timezone} to match the proxy country
    };
  } finally {
    app.removeListener('login', auth);
    try { await ses.clearStorageData(); } catch (_) {}
  }
}
module.exports = { normalizeProxy, proxyRules, testProxy };
