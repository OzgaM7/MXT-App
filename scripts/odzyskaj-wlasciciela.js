// Awaryjne odzyskanie konta właściciela, gdy przepadło hasło albo telefon z kodami.
// Działa tylko dla osoby z dostępem do serwera i bazy (Render → Shell). Aplikacja nie ma żadnej furtki ani uniwersalnego hasła.
// Użycie: node scripts/odzyskaj-wlasciciela.js <login właściciela>
// Skutek: nowe hasło tymczasowe (ważne 24 godziny), wyłączone 2FA, zakończone sesje, zdjęta blokada i wyłączony tryb awaryjny. Zostaje wpis w dzienniku.
'use strict';
const bcrypt = require('bcryptjs'), crypto = require('crypto');
const { pool } = require('../db');
const { audit } = require('../lib/audit');

(async () => {
  const login = String(process.argv[2] || '').trim().toLowerCase();
  const o = (await pool.query('SELECT id, login FROM users WHERE is_owner')).rows[0];
  if (!o) throw new Error('W bazie nie ma konta właściciela.');
  if (login !== o.login.toLowerCase()) throw new Error('Podaj login właściciela: node scripts/odzyskaj-wlasciciela.js <login>');
  const pass = crypto.randomBytes(15).toString('base64url') + '-7a', hash = await bcrypt.hash(pass, 12), c = await pool.connect();
  try {
    await c.query('BEGIN');
    await c.query(`SELECT set_config('mxt.wlasciciel', 'tak', true)`);
    await c.query(`UPDATE users SET password_hash = $2, must_change_password = true, temp_password_until = now() + interval '24 hours', is_active = true, blocked_at = NULL, blocked_reason = '', access_expires_at = NULL,
      totp_secret = NULL, totp_enabled_at = NULL, totp_last_step = 0, twofa_due_at = NULL WHERE id = $1`, [o.id, hash]);
    for (const t of ['passkeys', 'recovery_codes', 'sessions', 'auth_challenges']) await c.query(`DELETE FROM ${t} WHERE user_id = $1`, [o.id]);
    await c.query('UPDATE user_devices SET trusted_until = NULL WHERE user_id = $1', [o.id]);
    await c.query('DELETE FROM login_limits');
    await c.query(`DELETE FROM system_settings WHERE key = 'bezp.awaryjny'`);
    await audit({ user: { type: 'system', id: 'serwer', login: 'skrypt na serwerze' } }, 'konto.odzyskanie_wlasciciela', { resource: 'users', resourceId: o.id, details: { konto: o.login }, client: c });
    await c.query('COMMIT');
  } catch (e) { await c.query('ROLLBACK').catch(() => {}); throw e; } finally { c.release(); }
  console.log(`Konto ${o.login}: hasło tymczasowe ważne 24 godziny:\n\n  ${pass}\n\nPo zalogowaniu ustaw nowe hasło i od razu włącz 2FA.`);
  await pool.end();
})().catch(async e => { console.error('Błąd:', e.message); await pool.end().catch(() => {}); process.exit(1); });
