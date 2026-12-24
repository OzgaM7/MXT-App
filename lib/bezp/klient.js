'use strict';
// Skąd przychodzi żądanie: prawdziwy adres IP, kraj z wbudowanej bazy (bez wysyłania adresów na zewnątrz) i nazwa urządzenia.
const fs = require('fs'), net = require('net');

// Na Render ruch przechodzi przez Cloudflare: adres połączenia jest adresem serwera pośredniczącego, a adres użytkownika
// jest w nagłówku CF-Connecting-IP (Cloudflare nadpisuje go zawsze, więc nie da się go podrobić z przeglądarki).
// Poza Render nagłówkowi nie ufamy.
const EDGE = !!process.env.RENDER || process.env.TRUST_CF === '1';
const clean = ip => String(ip || '').replace(/^::ffff:/, '');
// Asystent AI wywołuje API aplikacji od środka: znacznik losowany przy starcie procesu pozwala przekazać adres osoby, dla której działa.
const INNER = require('crypto').randomBytes(24).toString('hex');
const inner = req => !!req.headers && req.headers['x-mxt-wew'] === INNER;
function ipOf(req) {
  if (inner(req)) return clean(req.headers['x-mxt-ip']);
  if (EDGE && req.headers) {
    // Zapas: przedostatni adres w X-Forwarded-For – dopisuje go Cloudflare, ostatni to sam serwer Cloudflare.
    const x = String(req.headers['x-forwarded-for'] || '').split(',').map(s => s.trim()).filter(Boolean);
    for (const h of [String(req.headers['cf-connecting-ip'] || '').trim(), x.length > 1 ? x[x.length - 2] : '']) if (net.isIP(h)) return clean(h);
  }
  return clean(req.ip || (req.socket && req.socket.remoteAddress));
}
// Klucz do limitów: IPv6 liczony całą siecią /64 (jedna osoba ma w niej miliardy adresów).
const netOf = ip => net.isIPv6(ip) ? ip.split(':').slice(0, 4).join(':') + '::/64' : ip;

// Baza krajów (geo-whois-asn-country, CC0) – ładowana przy pierwszym użyciu.
let reader;
function countryOf(ip) {
  if (!net.isIP(ip)) return '';
  if (reader === undefined) {
    try { const { Reader } = require('mmdb-lib'); reader = new Reader(fs.readFileSync(require.resolve('@ip-location-db/geo-whois-asn-country-mmdb/geo-whois-asn-country.mmdb'))); }
    catch (e) { console.error('Baza krajów IP niedostępna:', e.message); reader = null; }
  }
  if (!reader) return '';
  try { const r = reader.get(ip); return (r && (r.country_code || (r.country && r.country.iso_code))) || ''; } catch (e) { return ''; }
}
const names = new Intl.DisplayNames(['pl'], { type: 'region' });
const countryName = c => { try { return c ? names.of(c) : ''; } catch (e) { return c; } };

function deviceOf(ua) {
  const s = String(ua || '').slice(0, 400);
  const app = /Edg\//.test(s) ? 'Edge' : /OPR\/|Opera/.test(s) ? 'Opera' : /SamsungBrowser/.test(s) ? 'Samsung Internet' : /Firefox\/|FxiOS/.test(s) ? 'Firefox' : /Chrome\/|CriOS/.test(s) ? 'Chrome' : /Safari\//.test(s) ? 'Safari' : '';
  const os = /iPhone/.test(s) ? 'iPhone' : /iPad/.test(s) ? 'iPad' : /Android/.test(s) ? 'Android' : /Windows/.test(s) ? 'Windows' : /Mac OS X|Macintosh/.test(s) ? 'macOS' : /CrOS/.test(s) ? 'ChromeOS' : /Linux/.test(s) ? 'Linux' : '';
  const kind = /iPad|Tablet/.test(s) || (/Android/.test(s) && !/Mobile/.test(s)) ? 'tablet' : /Mobi|iPhone|Android/.test(s) ? 'telefon' : os ? 'komputer' : '';
  return { label: [app, os].filter(Boolean).join(' · ') || 'Nieznane urządzenie', kind };
}

module.exports = { INNER, inner, ipOf, netOf, countryOf, countryName, deviceOf };
