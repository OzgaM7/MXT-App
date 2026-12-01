'use strict';
// Jedna lista pracowników: pracownik (installers) = osoba w firmie, konto (users) = logowanie (opcjonalne, 1:1).
// Funkcje pracownika (Monter, Serwisant) i role konta (monter, serwisant) są utrzymywane zgodnie w obie strony.

const FN = { is_monter: 'monter', is_serwisant: 'serwisant' };
const hasRole = (u, r) => u.role === r || (u.extra_roles || []).includes(r);

// Konto → pracownik: zapewnia powiązanego pracownika (dopasowanie po imieniu i nazwisku albo nowy wpis) i ustawia funkcje
// według ról konta. Imię i nazwisko, telefon i e-mail przepisuje tylko te, które zmieniono na koncie (`changed`).
async function fromUser(client, userId, { create = true, changed = {} } = {}) {
  const u = (await client.query('SELECT id, login, full_name, phone, email, position, role, extra_roles, is_active FROM users WHERE id = $1', [userId])).rows[0];
  if (!u) return null;
  let i = (await client.query('SELECT * FROM installers WHERE user_id = $1', [u.id])).rows[0];
  const name = (u.full_name || '').trim() || u.login;
  if (!i && create) {
    i = (await client.query(`SELECT * FROM installers WHERE user_id IS NULL AND lower(btrim(name)) = lower($1) ORDER BY is_active DESC, created_at LIMIT 2`, [name])).rows;
    i = i.length === 1 ? (await client.query('UPDATE installers SET user_id = $2 WHERE id = $1 RETURNING *', [i[0].id, u.id])).rows[0]
      : (await client.query(`INSERT INTO installers (name, phone, email, position, user_id, is_active, department_id) VALUES ($1, $2, $3, $4, $5, $6, 'podzielniki-i-montaze') RETURNING *`,
        [name, u.phone || '', u.email || '', u.position || '', u.id, u.is_active])).rows[0];
  }
  if (!i) return null;
  return (await client.query(`UPDATE installers SET name = CASE WHEN $2 THEN $3 ELSE name END, phone = CASE WHEN $4 THEN $5 ELSE phone END,
      email = CASE WHEN $6 THEN $7 ELSE email END, is_monter = $8, is_serwisant = $9 WHERE id = $1 RETURNING *`,
    [i.id, !!changed.full_name, name, !!changed.phone, u.phone || '', !!changed.email, u.email || '', hasRole(u, 'monter'), hasRole(u, 'serwisant')])).rows[0];
}

// Pracownik → konto: funkcje Monter / Serwisant dodają lub zdejmują role dodatkowe konta.
// Rola główna konta zostaje bez zmian (np. konto z rolą główną „Monter” zawsze ma funkcję Monter).
async function toUser(client, installer) {
  if (!installer || !installer.user_id) return null;
  const u = (await client.query('SELECT id, role, extra_roles FROM users WHERE id = $1 FOR UPDATE', [installer.user_id])).rows[0];
  if (!u) return null;
  const extra = new Set(u.extra_roles || []);
  for (const [flag, role] of Object.entries(FN)) {
    if (installer[flag]) { if (u.role !== role) extra.add(role); } else extra.delete(role);
  }
  const next = [...extra].filter(r => r !== u.role);
  if (next.sort().join() !== [...(u.extra_roles || [])].sort().join())
    await client.query('UPDATE users SET extra_roles = $2, updated_at = now() WHERE id = $1', [u.id, next]);
  // funkcja z roli głównej nie da się wyłączyć z poziomu pracownika – wracamy do stanu konta
  const fixed = {};
  for (const [flag, role] of Object.entries(FN)) if (u.role === role && !installer[flag]) fixed[flag] = true;
  if (Object.keys(fixed).length) return (await client.query(`UPDATE installers SET ${Object.keys(fixed).map((k, i) => `${k} = $${i + 2}`).join(', ')} WHERE id = $1 RETURNING *`, [installer.id, ...Object.values(fixed)])).rows[0];
  return installer;
}

module.exports = { fromUser, toUser, FN };
