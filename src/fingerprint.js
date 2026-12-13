'use strict';
/**
 * Per-profile browser fingerprint. Deterministic from a seed: the same
 * profile always presents the same identity (a changing fingerprint is
 * itself a red flag). Presets are coherent OS/browser/screen/locale
 * combinations, not random mismatches.
 *
 * Honest limits: TLS/JA3 fingerprint and the real GPU cannot be spoofed
 * from Electron; canvas/WebGL noise here is a light, stable perturbation.
 */
const crypto = require('crypto');

function hashSeed(str) {
  let h = 2166136261;
  for (let i = 0; i < String(str).length; i++) { h ^= String(str).charCodeAt(i); h = Math.imul(h, 16777619); }
  return h >>> 0;
}
function rng(seed) {
  let a = hashSeed(seed);
  return function next() {
    a |= 0; a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const pick = (r, arr) => arr[Math.floor(r() * arr.length)];

const LOCALES = [
  { language: 'en-US', languages: ['en-US', 'en'], timezone: 'America/New_York', country: 'US' },
  { language: 'en-US', languages: ['en-US', 'en'], timezone: 'America/Chicago', country: 'US' },
  { language: 'en-US', languages: ['en-US', 'en'], timezone: 'America/Los_Angeles', country: 'US' },
  { language: 'en-GB', languages: ['en-GB', 'en'], timezone: 'Europe/London', country: 'GB' },
  { language: 'en-CA', languages: ['en-CA', 'en'], timezone: 'America/Toronto', country: 'CA' },
  { language: 'en-AU', languages: ['en-AU', 'en'], timezone: 'Australia/Sydney', country: 'AU' },
  { language: 'de-DE', languages: ['de-DE', 'de', 'en'], timezone: 'Europe/Berlin', country: 'DE' },
  { language: 'fr-FR', languages: ['fr-FR', 'fr', 'en'], timezone: 'Europe/Paris', country: 'FR' },
  { language: 'nl-NL', languages: ['nl-NL', 'nl', 'en'], timezone: 'Europe/Amsterdam', country: 'NL' },
  { language: 'en-PK', languages: ['en-PK', 'en', 'ur'], timezone: 'Asia/Karachi', country: 'PK' },
  { language: 'en-IN', languages: ['en-IN', 'en', 'hi'], timezone: 'Asia/Kolkata', country: 'IN' },
  { language: 'en-AE', languages: ['en-AE', 'en', 'ar'], timezone: 'Asia/Dubai', country: 'AE' },
];
const COUNTRY_LOCALE = {};
for (const l of LOCALES) if (!COUNTRY_LOCALE[l.country]) COUNTRY_LOCALE[l.country] = l;

const PLATFORMS = [
  {
    os: 'Windows', platform: 'Win32', uaPlatform: 'Windows NT 10.0; Win64; x64',
    screens: [[1920, 1080], [1536, 864], [1366, 768], [1440, 900], [2560, 1440]],
    webgl: [['Google Inc. (Intel)', 'ANGLE (Intel, Intel(R) UHD Graphics 620 Direct3D11 vs_5_0 ps_5_0, D3D11)'],
            ['Google Inc. (NVIDIA)', 'ANGLE (NVIDIA, NVIDIA GeForce GTX 1650 Direct3D11 vs_5_0 ps_5_0, D3D11)'],
            ['Google Inc. (AMD)', 'ANGLE (AMD, AMD Radeon(TM) Graphics Direct3D11 vs_5_0 ps_5_0, D3D11)']],
    fonts: ['Arial', 'Calibri', 'Cambria', 'Consolas', 'Georgia', 'Segoe UI', 'Tahoma', 'Times New Roman', 'Verdana'],
  },
  {
    os: 'macOS', platform: 'MacIntel', uaPlatform: 'Macintosh; Intel Mac OS X 10_15_7',
    screens: [[1512, 982], [1440, 900], [1728, 1117], [2560, 1440]],
    webgl: [['Google Inc. (Apple)', 'ANGLE (Apple, ANGLE Metal Renderer: Apple M1, Unspecified Version)'],
            ['Google Inc. (Apple)', 'ANGLE (Apple, ANGLE Metal Renderer: Apple M2, Unspecified Version)']],
    fonts: ['Arial', 'Georgia', 'Helvetica Neue', 'Menlo', 'SF Pro Text', 'Times New Roman', 'Verdana'],
  },
  {
    os: 'Linux', platform: 'Linux x86_64', uaPlatform: 'X11; Linux x86_64',
    screens: [[1920, 1080], [1366, 768], [1600, 900]],
    webgl: [['Google Inc. (Intel)', 'ANGLE (Intel, Mesa Intel(R) UHD Graphics 620 (KBL GT2), OpenGL 4.6)']],
    fonts: ['Arial', 'DejaVu Sans', 'Liberation Sans', 'Noto Sans', 'Ubuntu', 'Verdana'],
  },
];

function generateFingerprint(seed) {
  const s = seed || crypto.randomBytes(8).toString('hex');
  const r = rng(s);
  const plat = pick(r, PLATFORMS);
  const locale = pick(r, LOCALES);
  const chromeMajor = 128 + Math.floor(r() * 6); // 128-133
  const [sw, sh] = pick(r, plat.screens);
  const [vendor, renderer] = pick(r, plat.webgl);
  return {
    seed: s,
    userAgent: `Mozilla/5.0 (${plat.uaPlatform}) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/${chromeMajor}.0.0.0 Safari/537.36`,
    platform: plat.platform,
    os: plat.os,
    language: locale.language,
    languages: locale.languages,
    timezone: locale.timezone,
    country: locale.country,
    screen: { width: sw, height: sh, availWidth: sw, availHeight: sh - (plat.os === 'Windows' ? 40 : 25), colorDepth: 24, pixelRatio: plat.os === 'macOS' ? 2 : pick(r, [1, 1, 1.25, 1.5]) },
    hardwareConcurrency: pick(r, [4, 6, 8, 8, 12, 16]),
    deviceMemory: pick(r, [4, 8, 8, 16]),
    maxTouchPoints: 0,
    webgl: { vendor, renderer },
    fonts: plat.fonts,
    canvasNoise: Math.floor(r() * 100000),
    audioNoise: Math.floor(r() * 100000),
  };
}

/** Locale suggestion for a proxy country code, or null. */
function localeForCountry(code) {
  const l = COUNTRY_LOCALE[String(code || '').toUpperCase()];
  return l ? { language: l.language, languages: l.languages, timezone: l.timezone, country: l.country } : null;
}

/**
 * Main-world injection script (run before page scripts via CDP
 * Page.addScriptToEvaluateOnNewDocument). Defensive: every override is
 * wrapped so a failure never breaks the page.
 */
function injectionScript(fp) {
  return `(() => {
  const FP = ${JSON.stringify(fp)};
  const def = (obj, prop, value) => { try { Object.defineProperty(obj, prop, { get: () => value, configurable: true }); } catch (e) {} };
  try {
    def(navigator, 'userAgent', FP.userAgent);
    def(navigator, 'platform', FP.platform);
    def(navigator, 'language', FP.language);
    def(navigator, 'languages', Object.freeze(FP.languages.slice()));
    def(navigator, 'hardwareConcurrency', FP.hardwareConcurrency);
    def(navigator, 'deviceMemory', FP.deviceMemory);
    def(navigator, 'maxTouchPoints', FP.maxTouchPoints);
    def(navigator, 'webdriver', undefined);
    if (navigator.userAgentData) {
      const brands = [{ brand: 'Chromium', version: FP.userAgent.match(/Chrome\\/(\\d+)/)[1] }, { brand: 'Google Chrome', version: FP.userAgent.match(/Chrome\\/(\\d+)/)[1] }, { brand: 'Not-A.Brand', version: '99' }];
      def(navigator.userAgentData, 'brands', brands);
      def(navigator.userAgentData, 'platform', FP.os === 'macOS' ? 'macOS' : FP.os);
      def(navigator.userAgentData, 'mobile', false);
    }
    def(screen, 'width', FP.screen.width);
    def(screen, 'height', FP.screen.height);
    def(screen, 'availWidth', FP.screen.availWidth);
    def(screen, 'availHeight', FP.screen.availHeight);
    def(screen, 'colorDepth', FP.screen.colorDepth);
    def(window, 'devicePixelRatio', FP.screen.pixelRatio);
    // timezone
    const OrigDTF = Intl.DateTimeFormat;
    Intl.DateTimeFormat = function (locale, options) {
      const opts = Object.assign({}, options || {});
      if (!opts.timeZone) opts.timeZone = FP.timezone;
      return new OrigDTF(locale, opts);
    };
    Intl.DateTimeFormat.prototype = OrigDTF.prototype;
    Intl.DateTimeFormat.supportedLocalesOf = OrigDTF.supportedLocalesOf;
    // seeded tiny noise: same profile -> same perturbation
    let s = FP.canvasNoise >>> 0;
    const rnd = () => { s = (Math.imul(s, 1664525) + 1013904223) >>> 0; return s / 4294967296; };
    const perturb = (canvas) => {
      try {
        const ctx = canvas.getContext('2d');
        if (!ctx || canvas.width === 0) return;
        const img = ctx.getImageData(0, 0, canvas.width, canvas.height);
        for (let i = 0; i < img.data.length; i += 997) img.data[i] = (img.data[i] + (rnd() > 0.5 ? 1 : -1)) & 255;
        ctx.putImageData(img, 0, 0);
      } catch (e) {}
    };
    const origToDataURL = HTMLCanvasElement.prototype.toDataURL;
    HTMLCanvasElement.prototype.toDataURL = function (...args) { const c = document.createElement('canvas'); c.width = this.width; c.height = this.height; try { c.getContext('2d').drawImage(this, 0, 0); perturb(c); return origToDataURL.apply(c, args); } catch (e) { return origToDataURL.apply(this, args); } };
    const origToBlob = HTMLCanvasElement.prototype.toBlob;
    HTMLCanvasElement.prototype.toBlob = function (...args) { const c = document.createElement('canvas'); c.width = this.width; c.height = this.height; try { c.getContext('2d').drawImage(this, 0, 0); perturb(c); return origToBlob.apply(c, args); } catch (e) { return origToBlob.apply(this, args); } };
    // WebGL vendor/renderer
    const patchGL = (proto) => {
      if (!proto) return;
      const orig = proto.getParameter;
      proto.getParameter = function (p) {
        if (p === 37445) return FP.webgl.vendor;   // UNMASKED_VENDOR_WEBGL
        if (p === 37446) return FP.webgl.renderer; // UNMASKED_RENDERER_WEBGL
        return orig.call(this, p);
      };
    };
    if (window.WebGLRenderingContext) patchGL(WebGLRenderingContext.prototype);
    if (window.WebGL2RenderingContext) patchGL(WebGL2RenderingContext.prototype);
    // fonts: only report the profile font set as available
    if (document.fonts && document.fonts.check) {
      const origCheck = document.fonts.check.bind(document.fonts);
      document.fonts.check = (font, text) => {
        const m = /"([^"]+)"/.exec(font) || /'([^']+)'/.exec(font);
        if (m) return FP.fonts.some((f) => f.toLowerCase() === m[1].toLowerCase());
        return origCheck(font, text);
      };
    }
  } catch (e) { /* fingerprint must never break a page */ }
})();`;
}

module.exports = { generateFingerprint, injectionScript, localeForCountry, hashSeed };
