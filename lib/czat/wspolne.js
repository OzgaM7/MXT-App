'use strict';
// Komunikator – wspólne reguły serwera. Serwer przechowuje i przekazuje wyłącznie szyfrogramy (E2EE: public/e2e.js);
// zna metadane: kto, z kim, kiedy, rozmiar plików, nazwy grup. Treści nie zna nikt poza uczestnikami.
const crypto = require('crypto');
const { pool } = require('../../db');
const { can } = require('../rbac');
const D = require('../bezp/dostep');

const KEY = 'czat.ustawienia';
const DEFAULTS = {
  wylaczony: false,          // awaryjne wyłączenie komunikatora
  pliki: true, plik_mb: 15, glosowe: true,
  grupy_prywatne: 'wszyscy', // kto zakłada grupy prywatne: wszyscy / admin
  usuwanie_min: 15,          // rozmowa firmowa: tyle minut pracownik może wycofać własną wiadomość (0 = wcale)
  firmowe_mies: 0,           // retencja rozmów firmowych w miesiącach (0 = bez kasowania)
  prywatne_dni: 0            // retencja rozmów prywatnych w dniach (0 = bez kasowania)
};
const LIMITS = { plik_mb: [1, 25], usuwanie_min: [0, 1440], firmowe_mies: [0, 240], prywatne_dni: [0, 3650] };
let cache = null, at = 0;
async function settings() {
  if (cache && Date.now() - at < 5000) return cache;
  const q = await pool.query('SELECT value FROM system_settings WHERE key = $1', [KEY]);
  cache = { ...DEFAULTS, ...(q.rows[0] ? q.rows[0].value : {}) }; at = Date.now(); return cache;
}
async function saveSettings(value, userId) {
  await pool.query(`INSERT INTO system_settings (key, value, updated_by, updated_at) VALUES ($1, $2, $3, now())
    ON CONFLICT (key) DO UPDATE SET value = excluded.value, updated_by = excluded.updated_by, updated_at = now()`, [KEY, JSON.stringify(value), userId]);
  cache = null;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const err = (status, m, kod) => Object.assign(new Error(m), { status, ...(kod ? { kod } : {}) });
const NAME = `coalesce(nullif(u.full_name, ''), u.login)`;
const who = u => u.full_name || u.login;
// Konto, które może teraz uczestniczyć w rozmowach (tylko dla takich kont szyfrowane są nowe wiadomości).
const LIVE = `(u.is_active AND u.blocked_at IS NULL AND (u.access_expires_at IS NULL OR u.access_expires_at > now()) AND NOT EXISTS (SELECT 1 FROM chat_prefs cp WHERE cp.user_id = u.id AND cp.blocked_at IS NOT NULL))`;
// Zarządzanie rozmowami firmowymi: administrator, kierownik i pełne uprawnienia. Ogłoszenia i moderacja: chat.broadcast.
const manages = u => D.full(u) || can(u, 'chat.broadcast') || can(u, 'plans.manage');

/** Rozmowa dostępna dla osoby. Dla każdego spoza listy uczestników – także właściciela – rozmowa „nie istnieje”. */
async function room(id, userId, client = pool) {
  if (!UUID.test(String(id || ''))) throw err(404, 'Nie znaleziono rozmowy.');
  const x = (await client.query(`SELECT c.*, m.role AS my_role, m.od_id, m.last_id, m.joined_at FROM chat_rooms c JOIN chat_room_members m ON m.room_id = c.id AND m.user_id = $2 WHERE c.id = $1`, [id, userId])).rows[0];
  if (!x) throw err(404, 'Nie znaleziono rozmowy.');
  return x;
}
const canWrite = (x, user) => !x.archived_at && (x.pisza !== 'admin' || can(user, 'chat.broadcast'));
const canManage = (x, user) => x.strefa === 'firmowa' ? manages(user) : x.kind === 'grupa' && x.my_role === 'wlasciciel';

/** Odbiorcy kluczy i „układ”: skrót listy uczestników oraz numerów zmian ich kluczy. Zmiana składu albo urządzenia = nowy układ,
 *  a wiadomość zaszyfrowana dla starego układu jest odrzucana (klient szyfruje ją nowym kluczem sesji). */
async function layout(roomId, client = pool) {
  const q = await client.query(`SELECT u.id, coalesce(d.seq, 0) AS seq FROM chat_room_members m JOIN users u ON u.id = m.user_id LEFT JOIN chat_devlist d ON d.user_id = u.id
    WHERE m.room_id = $1 AND ${LIVE} ORDER BY u.id`, [roomId]);
  return { ids: q.rows.map(x => x.id), uklad: crypto.createHash('sha256').update(q.rows.map(x => x.id + ':' + x.seq).join()).digest('base64url').slice(0, 22) };
}
const bumpDevices = (userId, client = pool) => client.query(`INSERT INTO chat_devlist (user_id, seq) VALUES ($1, nextval('chat_devlist_seq')) ON CONFLICT (user_id) DO UPDATE SET seq = nextval('chat_devlist_seq')`, [userId]);
/** Wpis w rozmowie o zdarzeniu (skład, archiwum, znikanie) – bez treści rozmów. */
const system = (client, roomId, meta) => client.query(`INSERT INTO chat_events (room_id, typ, meta) VALUES ($1, 'system', $2)`, [roomId, JSON.stringify(meta)]);
/** Osoby dzielące ze mną co najmniej jedną rozmowę (i ja). */
const peers = async userId => new Set([String(userId), ...(await pool.query(`SELECT DISTINCT b.user_id FROM chat_room_members a JOIN chat_room_members b ON b.room_id = a.room_id WHERE a.user_id = $1`, [userId])).rows.map(x => x.user_id)]);
/** Usunięcie urządzenia komunikatora: znika z listy kluczy, więc następna wiadomość dostaje nowy klucz sesji; kończą się też sesje tej przeglądarki. */
async function dropDevice(userId, deviceId, { sessions = true } = {}) {
  const d = (await pool.query('DELETE FROM chat_devices WHERE user_id = $1 AND device_id = $2 RETURNING label, user_device_id', [userId, deviceId])).rows[0];
  if (!d) return null;
  await bumpDevices(userId);
  if (sessions && d.user_device_id) {
    await pool.query('DELETE FROM sessions WHERE user_id = $1 AND device_id = $2', [userId, d.user_device_id]);
    await pool.query('UPDATE user_devices SET trusted_until = NULL WHERE id = $1', [d.user_device_id]);
  }
  return d;
}

module.exports = { DEFAULTS, LIMITS, settings, saveSettings, UUID, err, NAME, who, LIVE, manages, room, canWrite, canManage, layout, bumpDevices, system, peers, dropDevice };
