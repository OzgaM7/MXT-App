'use strict';
// Ustawienia Strefy bezpieczeństwa i stan trybu awaryjnego (system_settings: bezp.ustawienia, bezp.awaryjny).
// Czytane przy każdym żądaniu, dlatego trzymane w pamięci; zapis w aplikacji odświeża je od razu, a zmiana z zewnątrz
// (np. skrypt odzyskiwania dostępu właściciela) działa najpóźniej po 5 sekundach.
const { pool } = require('../../db');

const DEFAULTS = {
  admin_bezczynnosc_min: 15,      // wylogowanie administratora po bezczynności
  bezczynnosc_h: 168,             // pozostałe konta: wylogowanie po 7 dniach bez używania aplikacji
  sesja_admin_h: 24,              // najdłuższa sesja administratora
  sesja_dni: 30,                  // najdłuższa sesja pozostałych kont
  zaufane_dni: 30,                // zaufane urządzenie: bez drugiego składnika
  zaufane_admin_dni: 7,
  okres_2fa_dni: 7,               // czas na włączenie 2FA, gdy staje się obowiązkowe
  eksport_blokada: false,
  eksport_limit: 500,             // więcej wierszy = zgoda właściciela
  pobrania_h: 60,                 // plików na godzinę na osobę
  kosz_dni: 90,
  dziennik_mies: 24,              // retencja dziennika (najmniej 12 – pilnuje tego też baza)
  alert_email: false,
  kopie_godzina: 2, kopie_zostaw: 30, kopie_test_dni: 7
};
const LIMITS = { admin_bezczynnosc_min: [5, 60], bezczynnosc_h: [1, 720], sesja_admin_h: [1, 168], sesja_dni: [1, 90], zaufane_dni: [0, 90], zaufane_admin_dni: [0, 30],
  okres_2fa_dni: [1, 30], eksport_limit: [10, 50000], pobrania_h: [5, 1000], kosz_dni: [7, 365], dziennik_mies: [12, 120], kopie_godzina: [0, 23], kopie_zostaw: [3, 365], kopie_test_dni: [1, 60] };
const EMERGENCY = { logowania: false, odczyt: false, eksport: false, zawieszenie: false, lockdown: false };

let cache = null, at = 0, loading = null, gen = 0;
// Odczyt rozpoczęty przed zmianą nie może zapisać w pamięci starego stanu.
const reset = () => { cache = null; loading = null; gen++; };
async function load() {
  const g = gen;
  const q = await pool.query(`SELECT key, value FROM system_settings WHERE key IN ('bezp.ustawienia', 'bezp.awaryjny')`);
  const by = Object.fromEntries(q.rows.map(x => [x.key, x.value]));
  const fresh = { u: { ...DEFAULTS, ...by['bezp.ustawienia'] }, a: { ...EMERGENCY, ...by['bezp.awaryjny'] } };
  if (g === gen) { cache = fresh; at = Date.now(); }
  return fresh;
}
async function get() {
  if (cache && Date.now() - at < 5000) return cache;
  if (!loading) { const p = load().finally(() => { if (loading === p) loading = null; }); loading = p; }
  return loading;
}
async function save(key, value, userId, client = pool) {
  await client.query(`INSERT INTO system_settings (key, value, updated_by, updated_at) VALUES ($1, $2, $3, now())
    ON CONFLICT (key) DO UPDATE SET value = excluded.value, updated_by = excluded.updated_by, updated_at = now()`, [key, JSON.stringify(value), userId || null]);
  reset();
}
const active = a => Object.keys(EMERGENCY).filter(k => a[k]);

module.exports = { DEFAULTS, LIMITS, EMERGENCY, get, save, active, peek: () => cache || { u: DEFAULTS, a: EMERGENCY }, reset };
