// Pliki aplikacji (public/) z wersją w adresie: /app.js?v=<skrót treści>.
// Strona zawsze dostaje pliki z tego samego wydania (stara zapamiętana aplikacja nie miesza się z nową),
// a przeglądarka trzyma je bez ponownego pytania serwera – nowe wydanie ma nowy adres.
const fs = require('fs'), path = require('path'), crypto = require('crypto');
const express = require('express');

const DIR = path.join(__dirname, '..', 'public');
const read = f => fs.readFileSync(path.join(DIR, f), 'utf8');

function build() {
  const html = read('index.html');
  // Wszystkie własne skrypty, style i czcionki wymienione w index.html.
  const files = [...html.matchAll(/(?:src|href)="(\/[\w./-]+\.(?:js|css|woff2))"/g)].map(m => m[1]);
  const hash = crypto.createHash('sha256');
  for (const f of [...files, '/index.html', '/sw.js']) hash.update(f).update(fs.readFileSync(path.join(DIR, f)));
  const v = hash.digest('hex').slice(0, 10);
  const ver = f => f.endsWith('.woff2') ? f : `${f}?v=${v}`;   // czcionki mają stałą treść i są wołane także z app.css
  return {
    v, html: html.replace(/((?:src|href)=")(\/[\w./-]+\.(?:js|css))"/g, (m, a, f) => `${a}${ver(f)}"`),
    sw: read('sw.js').replace('__WERSJA__', v).replace('/*PLIKI*/', files.map(f => `'${ver(f)}'`).join(', '))
  };
}

const out = build();
module.exports = function statyczne(app) {
  const krypto = require('./krypto'); krypto.mount(app);
  out.html = out.html.replace('<html ', `<html data-wersja="${out.v}" data-krypto="${krypto.BASE}" `);   // adres biblioteki szyfrowania dla public/czat.js
  const page = (req, res) => res.set('Cache-Control', 'no-cache').type('html').send(out.html);
  app.get(['/', '/index.html'], page);
  app.get('/sw.js', (req, res) => res.set('Cache-Control', 'no-cache').type('application/javascript').send(out.sw));
  app.use(express.static(DIR, {
    index: false,
    setHeaders(res, p) {
      if (res.req.query.v || p.endsWith('.woff2')) res.set('Cache-Control', 'public, max-age=31536000, immutable');
      else if (/\.(png|webp)$/.test(p)) res.set('Cache-Control', 'public, max-age=86400');
      if (p.endsWith('.webmanifest')) res.set('Content-Type', 'application/manifest+json');
    }
  }));
  // Każdy inny adres (np. odświeżenie na /dzial/...) zwraca aplikację.
  app.use(page);
};
module.exports.WERSJA = out.v;   // nagłówek X-MXT-Wersja w odpowiedziach API: otwarta strona ze starszego wydania odświeża się (public/app.js)
