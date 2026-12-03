'use strict';
// Szyfrowanie treści wiadomości Communication Hub w bazie (AES-256-GCM, klucz MXT_SECRET_KEY z ustawień serwera – lib/secrets.js).
// Chroni treść przy wycieku bazy lub kopii zapasowej (sam adres bazy nie wystarcza do odczytu). Aplikacja szyfruje przy zapisie
// i odszyfrowuje przy odczycie – użytkownicy niczego nie zauważają. To nie jest szyfrowanie end-to-end: serwer z kluczem odczyta treść.
const { pool } = require('../db');
const secrets = require('./secrets');

const P = 'enc1:';
const enc = async t => P + await secrets.encrypt(String(t));
async function dec(b) {
  const s = String(b == null ? '' : b);
  if (!s.startsWith(P)) return s;   // starsze wiadomości przed szyfrowaniem
  try { return await secrets.decrypt(s.slice(P.length)); } catch (e) { return '[nie można odszyfrować wiadomości]'; }
}
// Odszyfrowanie wskazanych pól w wierszach.
async function decRows(rows, fields = ['body']) {
  for (const r of rows) for (const f of fields) if (r[f] != null) r[f] = await dec(r[f]);
  return rows;
}

// Jednorazowo (przy starcie, w paczkach): szyfrowanie wiadomości zapisanych jeszcze jawnie.
async function encryptLegacy(batch = 200) {
  let done = 0;
  for (;;) {
    const q = await pool.query(`SELECT id, body FROM chat_messages WHERE body NOT LIKE 'enc1:%' ORDER BY id LIMIT $1`, [batch]);
    if (!q.rows.length) break;
    for (const r of q.rows) await pool.query(`UPDATE chat_messages SET body = $2 WHERE id = $1 AND body NOT LIKE 'enc1:%'`, [r.id, await enc(r.body)]);
    done += q.rows.length;
    if (q.rows.length < batch) break;
  }
  return done;
}

module.exports = { enc, dec, decRows, encryptLegacy, PREFIX: P };
