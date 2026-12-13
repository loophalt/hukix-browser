<div align="center">

<img src="assets/logo.png" width="110" alt="Hukix Browser logo">

# Hukix Browser

**Chrome jesa full custom browser — apna system, Hukix ke naam se.**

Chromium-based desktop browser (Electron) by [Hukix](https://hukix.dev).
Explore. Plan. Code. Verify.

</div>

---

## Features

- **Tabs** — new / close / switch, favicons, page titles, middle-click close
- **Address bar (omnibox)** — URL ya search; search engine selectable: **Hukix Search**, Google, Bing, DuckDuckGo
- **Navigation** — back / forward / reload / stop / home, zoom, find in page, DevTools (F12)
- **Bookmarks** — bookmarks bar + manager page, `Ctrl+D`
- **History** — searchable history page, per-item delete, clear all
- **Downloads** — real download handling with live progress, open file / show in folder
- **New Tab page** — Hukix logo, Hukix Search box, shortcut tiles
- **Private window** — `Ctrl+Shift+N`, separate session, kuch save nahi hota
- **Password Manager (Hukix Vault)** — master password, **AES-256-GCM** encrypted vault file (PBKDF2 key derivation), passwords kabhi plain text me save nahi hote; generate / copy / show-hide / search, aur current page ke login form me **autofill**
- **Login by Google** — Hukix account sign-in (OAuth 2.0 desktop flow, PKCE + loopback redirect, system browser me khulta hai); profile name/email/avatar toolbar me, sign out bhi wahi se. Tokens OS keychain (Windows DPAPI) se encrypted store hote hain
- **Hukix Chat side panel** (v1.1.0) — right side panel me asal [hukix.dev](https://hukix.dev) chat, apni persistent session ke sath (login restart ke baad bhi rehta hai). Toolbar **AI** button ya `Ctrl+Shift+H` se toggle, header se close / reload / full tab, width `−`/`+` se adjust (yaad rehti hai)
- **Ask Hukix about this page** — toolbar **Ask** button, panel header, View menu ya right-click se current page ka title + URL (aur selected text) seedha chat composer me bhej deta hai
- **Secure Profiles** (v1.2.0) — GoLogin-style isolated identities: har profile ke apne cookies/storage/history/cache/vault (alag Electron partition), naam/rang/note/group, profile manager (`hukix://profiles`, toolbar chip, `Ctrl+Shift+P`), har profile apni window me naam ke sath
- **Stable fingerprint per profile** — seeded aur hamesha wahi: user-agent/platform, screen size, pixel ratio, timezone, language, canvas/WebGL noise, CPU/RAM, touch, fonts. Coherent OS/browser/locale presets, random mismatch nahi
- **Proxy per profile** — HTTP/HTTPS/SOCKS5/SOCKS4, username/password ke sath; **Proxy test** button IP/mulk/sheher dikhata hai aur timezone/language match ki tajweez deta hai. Proxy user-supplied hai, Hukix koi proxy nahi deta
- **Encrypted profile data** — metadata (proxy passwords samet) AES-256-GCM encrypted at rest; device key OS keychain (DPAPI) se wrapped, ya **master password** (scrypt) set karen to browser unlock kiye baghair profiles nahi khulte. Profile **export/import** password-encrypted file se
- **Settings** — search engine, light (white) / dark theme, homepage, bookmarks bar, clear browsing data
- **Keyboard shortcuts** — `Ctrl+T` new tab, `Ctrl+W` close tab, `Ctrl+L` address bar, `Ctrl+R` reload, `Ctrl+D` bookmark, `Ctrl+F` find, `Ctrl+Shift+N` private window, `Ctrl+Shift+H` Hukix Chat panel, `F12` DevTools

## Login by Google — setup

Google login ke liye apna OAuth client ID chahiye (koi secret code me nahi hai):

1. [Google Cloud Console](https://console.cloud.google.com/apis/credentials) → **Create Credentials → OAuth client ID**
2. Application type: **Desktop app** — naam `Hukix Browser`
3. Client ID copy karen aur `config.example.json` ko `config.json` bana kar us me dalen:

```json
{ "googleClientId": "YOUR_CLIENT_ID.apps.googleusercontent.com" }
```

`config.json` app folder me ya userData folder me rakhen — ya `GOOGLE_CLIENT_ID` environment variable set karen. Desktop flow me client secret zaroori nahi (PKCE istemal hota hai) aur loopback redirect (`127.0.0.1`) ke liye kuch register nahi karna parta. `config.json` git me commit na karen (`.gitignore` me shamil hai).

> Alternative: hukix.dev backend auth — agar Hukix web login apna session/token de to `src/auth.js` ka token exchange us endpoint se joda ja sakta hai, profile/IPC shape wahi rahegi.

## Run (development)

```bash
npm install
npm start
```

## Build installers

```bash
npm run dist:win     # Windows NSIS installer (.exe)
npm run dist:linux   # Linux AppImage
npm run dist:mac     # macOS dmg
npm run dist         # current platform
```

Output `dist/` folder me ayega (electron-builder).

## Secure profiles — honest limits

- Fingerprint stable aur coherent hai, lekin **TLS/JA3 pehchan aur asal GPU** Electron se poori tarah spoof nahi ho sakte. Kuch sakht sites phir bhi pehchan sakti hain — GoLogin bhi 100% nahi hai.
- **Proxy aap ko khud lena hoga.** Bina proxy ke profile ka IP wahi hoga jo aap ka asal IP hai.
- Proxy ke mulk se timezone/language match rakhna sab se ahem hai; mismatch sab se bara signal hai.
- Master password bhoolne par **recovery nahi hai** — profiles locked reh jayenge.
- Duplicate profile ko fresh partition + fresh fingerprint milta hai taake dono profiles link na hon; cookies copy nahi hote.

## Password vault security

- Vault file: `<userData>/hukix-vault.enc.json` — sirf encrypted data
- Key: PBKDF2-SHA512, 310,000 iterations, random 32-byte salt
- Cipher: AES-256-GCM (authenticated encryption)
- Master password kahin store nahi hota. **Bhoolne par recovery nahi hai.**

## Project structure

```
src/
  main.js          Electron main process — windows, tabs (WebContentsView), downloads, IPC
  preload.js       contextBridge API (window.hukix)
  store.js         bookmarks / history / downloads / settings (JSON in userData)
  vault.js         encrypted password vault (Node crypto)
  auth.js          Login by Google — OAuth 2.0 PKCE desktop flow, encrypted tokens
  profiles.js      secure profiles — encrypted metadata, master password, export/import
  fingerprint.js   seeded stable fingerprint + main-world injection script
  proxy.js         per-profile proxy rules + live proxy test (IP/country)
  crypto-box.js    AES-256-GCM + scrypt helpers
  renderer/        browser chrome UI (tab bar, toolbar, bookmarks bar, menu)
  pages/           internal hukix:// pages — newtab, history, bookmarks,
                   downloads, settings, passwords, ai, profiles
assets/            Hukix logo + app icons (ico/png)
```

## License

MIT — Hukix
