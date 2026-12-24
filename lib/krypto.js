'use strict';
// Biblioteka szyfrowania Komunikatora (matrix-sdk-crypto, WebAssembly) podawana przeglądarce z node_modules – bez kopii w repozytorium.
// Adres zawiera wersję, więc przeglądarka pobiera pliki raz (ok. 1,8 MB po kompresji) i trzyma je do następnej wersji biblioteki.
const fs = require('fs'), path = require('path'), zlib = require('zlib');
const DIR = path.dirname(require.resolve('@matrix-org/matrix-sdk-crypto-wasm'));
const VERSION = JSON.parse(fs.readFileSync(path.join(DIR, 'package.json'), 'utf8')).version, BASE = `/vendor/krypto-${VERSION}`;
const FILES = { 'index.mjs': 'text/javascript', 'pkg/matrix_sdk_crypto_wasm_bg.js': 'text/javascript', 'pkg/matrix_sdk_crypto_wasm_bg.wasm': 'application/wasm' };
const gz = new Map();   // skompresowane raz, przy pierwszym pobraniu
const packed = f => { if (!gz.has(f)) { const p = new Promise((ok, no) => zlib.gzip(fs.readFileSync(path.join(DIR, f)), { level: 9 }, (e, b) => e ? no(e) : ok(b))); p.catch(() => gz.delete(f)); gz.set(f, p); } return gz.get(f); };
module.exports = {
  VERSION, BASE,
  mount(app) {
    for (const [f, type] of Object.entries(FILES)) app.get(`${BASE}/${f}`, (req, res, next) => {
      res.set({ 'Content-Type': type, 'Cache-Control': 'public, max-age=31536000, immutable', Vary: 'Accept-Encoding' });
      if (!/\bgzip\b/.test(req.get('accept-encoding') || '')) return res.sendFile(path.join(DIR, f), { headers: { 'Content-Type': type } });
      packed(f).then(b => res.set('Content-Encoding', 'gzip').send(b), next);
    });
  }
};
