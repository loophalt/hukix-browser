'use strict';
/**
 * Hukix account — "Login by Google".
 *
 * OAuth 2.0 for desktop apps (RFC 8252): authorization code + PKCE, system
 * browser, loopback redirect (http://127.0.0.1:<random-port>/callback).
 * Google blocks OAuth inside embedded webviews, so the sign-in page opens in
 * the user's default browser and redirects back to the loopback listener.
 *
 * Configuration (no secret in code):
 *   1. env GOOGLE_CLIENT_ID (and optional GOOGLE_CLIENT_SECRET), or
 *   2. config.json next to the app / in userData:
 *      { "googleClientId": "xxxx.apps.googleusercontent.com" }
 *      (see config.example.json — create a "Desktop app" OAuth client in
 *       Google Cloud Console; loopback redirects need no registration.)
 * Desktop clients have no confidential secret; if Google issued one, it can
 * be supplied via env/config but is never required for PKCE.
 *
 * Tokens are stored encrypted with Electron safeStorage (OS keychain /
 * DPAPI on Windows) when available; otherwise in a 0600 file in userData.
 * Only profile basics (name, email, avatar) are shown in the toolbar.
 *
 * Alternative route: hukix.dev backend auth. If Hukix web login issues its
 * own session/token, this module can swap the token exchange for a hukix.dev
 * endpoint and keep the same profile/IPC shape.
 */
const http = require('http');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

const AUTH_URL = 'https://accounts.google.com/o/oauth2/v2/auth';
const TOKEN_URL = 'https://oauth2.googleapis.com/token';
const USERINFO_URL = 'https://openidconnect.googleapis.com/v1/userinfo';
const REVOKE_URL = 'https://oauth2.googleapis.com/revoke';
const SCOPES = 'openid email profile';

function b64url(buf) {
  return buf.toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

class GoogleAuth {
  constructor(userDataDir, { safeStorage, openExternal }) {
    this.dir = userDataDir;
    this.safeStorage = safeStorage;
    this.openExternal = openExternal;
    this.file = path.join(userDataDir, 'hukix-account.enc.json');
    this.profile = null; // {name, email, picture}
    this.tokens = null;  // {access_token, refresh_token, expires_at}
    this.load();
  }

  config() {
    let fileCfg = {};
    for (const p of [path.join(this.dir, 'config.json'), path.join(__dirname, '..', 'config.json')]) {
      try { fileCfg = JSON.parse(fs.readFileSync(p, 'utf8')); break; } catch (_) { /* next */ }
    }
    return {
      clientId: process.env.GOOGLE_CLIENT_ID || fileCfg.googleClientId || '',
      clientSecret: process.env.GOOGLE_CLIENT_SECRET || fileCfg.googleClientSecret || '',
    };
  }

  status() {
    return {
      configured: !!this.config().clientId,
      signedIn: !!this.profile,
      profile: this.profile,
    };
  }

  load() {
    try {
      const raw = JSON.parse(fs.readFileSync(this.file, 'utf8'));
      let plain;
      if (raw.encrypted && this.safeStorage && this.safeStorage.isEncryptionAvailable()) {
        plain = this.safeStorage.decryptString(Buffer.from(raw.data, 'base64'));
      } else if (!raw.encrypted) {
        plain = Buffer.from(raw.data, 'base64').toString('utf8');
      } else return;
      const parsed = JSON.parse(plain);
      this.profile = parsed.profile || null;
      this.tokens = parsed.tokens || null;
    } catch (_) { /* first run / signed out */ }
  }

  save() {
    const plain = JSON.stringify({ profile: this.profile, tokens: this.tokens });
    let record;
    if (this.safeStorage && this.safeStorage.isEncryptionAvailable()) {
      record = { encrypted: true, data: this.safeStorage.encryptString(plain).toString('base64') };
    } else {
      record = { encrypted: false, data: Buffer.from(plain, 'utf8').toString('base64') };
    }
    fs.mkdirSync(this.dir, { recursive: true });
    fs.writeFileSync(this.file, JSON.stringify(record), { mode: 0o600 });
  }

  clear() {
    this.profile = null;
    this.tokens = null;
    try { fs.unlinkSync(this.file); } catch (_) { /* already gone */ }
  }

  async login() {
    const { clientId, clientSecret } = this.config();
    if (!clientId) {
      return {
        ok: false, configured: false,
        error: 'Google login abhi configure nahi hai. config.json me apna Google OAuth Desktop client ID dalen (config.example.json dekhen) ya GOOGLE_CLIENT_ID env set karen.',
      };
    }
    const verifier = b64url(crypto.randomBytes(48));
    const challenge = b64url(crypto.createHash('sha256').update(verifier).digest());
    const state = b64url(crypto.randomBytes(24));

    const { code, redirectUri } = await new Promise((resolve, reject) => {
      let port = 0;
      const server = http.createServer((req, res) => {
        const u = new URL(req.url, 'http://127.0.0.1');
        if (u.pathname !== '/callback') { res.writeHead(404); res.end(); return; }
        const err = u.searchParams.get('error');
        const gotCode = u.searchParams.get('code');
        const gotState = u.searchParams.get('state');
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
        res.end('<!doctype html><title>Hukix Browser</title>' +
          '<body style="font-family:Segoe UI,system-ui,sans-serif;text-align:center;padding:64px">' +
          '<h2>' + (err ? 'Sign-in cancel ho gaya' : 'Hukix Browser me sign in ho gaya') + '</h2>' +
          '<p>Ye tab band karke Hukix Browser par wapas jayen.</p></body>');
        server.close();
        clearTimeout(timer);
        if (err) return reject(new Error('Google sign-in: ' + err));
        if (gotState !== state) return reject(new Error('OAuth state mismatch'));
        if (!gotCode) return reject(new Error('Authorization code nahi mila'));
        resolve({ code: gotCode, redirectUri: `http://127.0.0.1:${port}/callback` });
      });
      const timer = setTimeout(() => { server.close(); reject(new Error('Sign-in timeout (5 minute)')); }, 5 * 60 * 1000);
      server.on('error', reject);
      server.listen(0, '127.0.0.1', () => {
        port = server.address().port;
        const redirectUri = `http://127.0.0.1:${port}/callback`;
        const params = new URLSearchParams({
          client_id: clientId,
          redirect_uri: redirectUri,
          response_type: 'code',
          scope: SCOPES,
          code_challenge: challenge,
          code_challenge_method: 'S256',
          state,
          access_type: 'offline',
          prompt: 'select_account',
        });
        this.openExternal(AUTH_URL + '?' + params.toString());
      });
    });

    const body = new URLSearchParams({
      code, client_id: clientId, code_verifier: verifier,
      grant_type: 'authorization_code', redirect_uri: redirectUri,
    });
    if (clientSecret) body.set('client_secret', clientSecret);
    const tokenRes = await fetch(TOKEN_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: body.toString(),
    });
    const tokens = await tokenRes.json();
    if (!tokenRes.ok || !tokens.access_token) {
      throw new Error('Token exchange fail: ' + (tokens.error_description || tokens.error || tokenRes.status));
    }
    this.tokens = {
      access_token: tokens.access_token,
      refresh_token: tokens.refresh_token || null,
      expires_at: Date.now() + (tokens.expires_in || 3600) * 1000,
    };
    await this.refreshProfile();
    this.save();
    return { ok: true, ...this.status() };
  }

  async accessToken() {
    if (!this.tokens) return null;
    if (Date.now() < this.tokens.expires_at - 60000) return this.tokens.access_token;
    if (!this.tokens.refresh_token) return null;
    const { clientId, clientSecret } = this.config();
    const body = new URLSearchParams({
      client_id: clientId, grant_type: 'refresh_token',
      refresh_token: this.tokens.refresh_token,
    });
    if (clientSecret) body.set('client_secret', clientSecret);
    const res = await fetch(TOKEN_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: body.toString(),
    });
    const tokens = await res.json();
    if (!res.ok || !tokens.access_token) return null;
    this.tokens.access_token = tokens.access_token;
    this.tokens.expires_at = Date.now() + (tokens.expires_in || 3600) * 1000;
    this.save();
    return this.tokens.access_token;
  }

  async refreshProfile() {
    const token = await this.accessToken();
    if (!token) return null;
    const res = await fetch(USERINFO_URL, { headers: { Authorization: 'Bearer ' + token } });
    if (!res.ok) return null;
    const info = await res.json();
    this.profile = { name: info.name || '', email: info.email || '', picture: info.picture || '' };
    return this.profile;
  }

  async logout() {
    const token = this.tokens && (this.tokens.refresh_token || this.tokens.access_token);
    this.clear();
    if (token) {
      try {
        await fetch(REVOKE_URL, {
          method: 'POST',
          headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
          body: new URLSearchParams({ token }).toString(),
        });
      } catch (_) { /* local sign-out already done */ }
    }
    return { ok: true, ...this.status() };
  }
}

module.exports = { GoogleAuth };
