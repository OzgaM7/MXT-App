'use strict';
// Dni robocze w Polsce: weekendy i święta ustawowe (stałe i ruchome – liczone od Wielkanocy).
// Daty jako tekst RRRR-MM-DD; obliczenia w UTC w południe, więc zmiana czasu nie przesuwa dnia.
const D = s => new Date(s + 'T12:00:00Z');
const iso = d => d.toISOString().slice(0, 10);
const addDays = (s, n) => { const d = D(s); d.setUTCDate(d.getUTCDate() + n); return iso(d); };
const daysBetween = (a, b) => Math.round((D(b) - D(a)) / 864e5);

// Niedziela wielkanocna (algorytm Meeusa/Jonesa/Butchera, kalendarz gregoriański).
function easter(y) {
  const a = y % 19, b = Math.floor(y / 100), c = y % 100, d = Math.floor(b / 4), e = b % 4, f = Math.floor((b + 8) / 25), g = Math.floor((b - f + 1) / 3),
    h = (19 * a + b - d - g + 15) % 30, i = Math.floor(c / 4), k = c % 4, l = (32 + 2 * e + 2 * i - h - k) % 7, m = Math.floor((a + 11 * h + 22 * l) / 451);
  const mo = Math.floor((h + l - 7 * m + 114) / 31), da = (h + l - 7 * m + 114) % 31 + 1;
  return `${y}-${String(mo).padStart(2, '0')}-${String(da).padStart(2, '0')}`;
}
const cache = new Map();
function holidays(y) {
  if (cache.has(y)) return cache.get(y);
  const E = easter(y), h = new Map([['01-01', 'Nowy Rok'], ['01-06', 'Trzech Króli'], ['05-01', 'Święto Pracy'], ['05-03', 'Święto Konstytucji 3 Maja'], ['08-15', 'Wniebowzięcie NMP'],
    ['11-01', 'Wszystkich Świętych'], ['11-11', 'Święto Niepodległości'], ['12-25', 'Boże Narodzenie'], ['12-26', 'Boże Narodzenie']].map(([d, n]) => [y + '-' + d, n]));
  if (y >= 2025) h.set(y + '-12-24', 'Wigilia');   // dzień wolny od 2025 r.
  h.set(E, 'Wielkanoc'); h.set(addDays(E, 1), 'Poniedziałek Wielkanocny'); h.set(addDays(E, 49), 'Zielone Świątki'); h.set(addDays(E, 60), 'Boże Ciało');
  cache.set(y, h);
  return h;
}
const holiday = s => holidays(Number(s.slice(0, 4))).get(s) || '';
function isWorkday(s, saturdays = false) {
  const w = D(s).getUTCDay();
  return w !== 0 && (saturdays || w !== 6) && !holiday(s);
}
function nextWorkday(s, saturdays = false) { let d = s; while (!isWorkday(d, saturdays)) d = addDays(d, 1); return d; }
// Dzień roboczy numer n (1 = start; start przesunięty na najbliższy roboczy).
function addWorkdays(s, n, saturdays = false) { let d = nextWorkday(s, saturdays); for (let i = 1; i < n; i++) d = nextWorkday(addDays(d, 1), saturdays); return d; }
function workdaysBetween(a, b, saturdays = false) { let n = 0; for (let d = a; d <= b; d = addDays(d, 1)) if (isWorkday(d, saturdays)) n++; return n; }

module.exports = { addDays, daysBetween, easter, holidays, holiday, isWorkday, nextWorkday, addWorkdays, workdaysBetween };
