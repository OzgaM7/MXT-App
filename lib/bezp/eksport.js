'use strict';
// Kontrola eksportu: całkowita blokada, zgoda właściciela na duże zestawienia, wpis w dzienniku i alert przy masowym pobieraniu.
// Każdy plik Excel aplikacji wychodzi przez lib/xlsx.js send(), więc kontrola jest w jednym miejscu.
const { pool } = require('../../db');
const U = require('./ustawienia'), A = require('./alerty');

/** true = można wysłać; false = odpowiedź z powodem już poszła. */
async function allow(res, rows, name) {
  const req = res.req, u = req.user, { u: st, a } = await U.get(), { audit } = require('../audit'), { refuse } = require('./dziennik');
  if (!u) return false;
  const D = require('./dostep'), full = D.full(u);
  const no = async (msg, why, code) => { await audit(req, 'eksport.xlsx', { status: 'odmowa', resource: req.originalUrl.split('?')[0], details: { zestawienie: name, wiersze: rows, powod: why } }); refuse(req, res, 403, msg, code); return false; };
  if (a.eksport || a.lockdown || st.eksport_blokada) { if (!full || a.eksport || st.eksport_blokada) return no('Eksport danych jest zablokowany przez właściciela.', 'blokada eksportu'); }
  if (!full && rows > st.eksport_limit) {
    const path = req.originalUrl.slice(0, 500);
    const used = (await pool.query(`UPDATE export_requests SET status = 'wykorzystana' WHERE id = (SELECT id FROM export_requests WHERE user_id = $1 AND path = $2 AND status = 'zgoda' AND expires_at > now() ORDER BY decided_at DESC LIMIT 1) RETURNING id`, [u.id, path])).rows[0];
    if (!used) {
      const open = (await pool.query(`SELECT id FROM export_requests WHERE user_id = $1 AND path = $2 AND status = 'oczekuje'`, [u.id, path])).rows[0];
      if (!open) {
        const q = (await pool.query('INSERT INTO export_requests (user_id, path, label, rows) VALUES ($1, $2, $3, $4) RETURNING id', [u.id, path, name, rows])).rows[0];
        const owner = (await pool.query(`SELECT u.id FROM users u WHERE u.is_active AND ${D.FULL_SQL}`)).rows.map(x => x.id);
        await require('../notify').notify(owner, { kind: 'bezpieczenstwo.eksport', title: `Zgoda na eksport: ${u.full_name || u.login}`, body: `${name}, ${rows} wierszy.`, link: '/bezpieczenstwo?tab=ochrona', dedup: 'eksport-' + q.id });
      }
      return no(`To zestawienie ma ${rows} wierszy (limit ${st.eksport_limit}). Prośba o zgodę trafiła do właściciela – po zgodzie pobierz plik ponownie.`, 'czeka na zgodę właściciela', 'zgoda_eksport');
    }
  }
  const sum = A.hit('eksport:' + u.id, 36e5);
  if (sum === 10 && !u.is_owner) await A.raise({ kind: 'masowe_pobieranie', level: 'krytyczny', userId: u.id, dedup: 'eksport' + u.id, title: `${u.full_name || u.login}: 10 eksportów danych w ciągu godziny`, details: { konto: u.login } });
  return true;
}
module.exports = { allow };
