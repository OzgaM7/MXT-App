'use strict';
// Maskowanie numerów PESEL i dokumentów tożsamości. Rozpoznawane po sumie kontrolnej, więc zwykłe numery (liczniki, faktury) zostają.
const W = [1, 3, 7, 9, 1, 3, 7, 9, 1, 3];
function isPesel(s) {
  if (!/^\d{11}$/.test(s)) return false;
  const m = Number(s.slice(2, 4)) % 20, d = Number(s.slice(4, 6));
  if (m < 1 || m > 12 || d < 1 || d > 31) return false;
  return (10 - W.reduce((a, w, i) => a + w * Number(s[i]), 0) % 10) % 10 === Number(s[10]);
}
// Dowód osobisty: 3 litery + 6 cyfr, cyfra kontrolna na 4. pozycji. Paszport: 2 litery + 7 cyfr, kontrolna na 3. pozycji.
const val = c => /\d/.test(c) ? Number(c) : c.charCodeAt(0) - 55;
const sum = (s, w) => w.reduce((a, x, i) => a + x * val(s[i]), 0) % 10;
const isId = s => /^[A-Z]{3}\d{6}$/.test(s) && sum(s, [7, 3, 1, 9, 7, 3, 1, 7, 3]) === 0;
const isPass = s => /^[A-Z]{2}\d{7}$/.test(s) && sum(s, [7, 3, 9, 1, 7, 3, 1, 7, 3]) === 0;
const DOT = '•';
const RE = /(?<![\dA-Za-z])(\d{11}|[A-Z]{3} ?\d{6}|[A-Z]{2} ?\d{7})(?![\dA-Za-z])/g;
const text = s => typeof s === 'string' && s.length >= 9 ? s.replace(RE, m => {
  const n = m.replace(' ', '');
  return isPesel(n) ? DOT.repeat(7) + n.slice(-4) : isId(n) || isPass(n) ? n.slice(0, 2) + DOT.repeat(n.length - 5) + n.slice(-3) : m;
}) : s;
// Numerów urządzeń nie ruszamy (11-cyfrowy numer licznika może przypadkiem mieć poprawną sumę).
const SKIP = /serial|^id$|(?<!^tax)_id$|sku|catalog|phone|telefon/;
function deep(v, k = '') {
  if (typeof v === 'string') return SKIP.test(k) ? v : text(v);
  if (Array.isArray(v)) return v.map(x => deep(x, k));
  if (v && typeof v === 'object' && !(v instanceof Date) && !Buffer.isBuffer(v)) return Object.fromEntries(Object.entries(v).map(([a, b]) => [a, deep(b, a)]));
  return v;
}
/** Zamaskowana wartość odesłana z formularza: bez zmiany = pole pominięte; wpisana ręcznie = błąd (nie nadpisze prawdziwego numeru). */
const MASKED = /•{4}\d{3,4}/, same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
function restore(body, row) {
  const bad = [];
  for (const [k, v] of Object.entries(body || {})) if (v && MASKED.test(typeof v === 'string' ? v : JSON.stringify(v))) { if (row && row[k] !== undefined && same(deep(row[k], k), v)) delete body[k]; else bad.push(k); }
  return bad;
}
module.exports = { text, deep, restore, isPesel, DOT };
