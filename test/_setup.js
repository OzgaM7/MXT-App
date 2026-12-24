// Wspólne przygotowanie testów: konta startowe mają must_change_password = true, co blokuje moduły do czasu zmiany hasła.
// Testy modułów zdejmują flagę na czas działania i przywracają ją na końcu (hasła pozostają bez zmian).
'use strict';
// Testy API sprawdzają też moduły odłożone na później (lib/ukryte.js); domyślny, ukryty wygląd sprawdza test/ui-erp.js.
if (process.env.UKRYTE_MODULY === undefined) process.env.UKRYTE_MODULY = '';
async function relaxPasswordFlags(pool) {
  const saved = (await pool.query('SELECT id, must_change_password FROM users')).rows;
  await pool.query('UPDATE users SET must_change_password = false');
  return async () => { for (const u of saved) await pool.query('UPDATE users SET must_change_password = $2 WHERE id = $1', [u.id, u.must_change_password]).catch(() => {}); };
}
// Porty zablokowane przez fetch (standard WHATWG „bad ports”, np. 6000 X11, 6665–6669 IRC) – losowy port testu nie może na nie trafić.
const BAD_PORTS = new Set([4045, 4190, 5060, 5061, 6000, 6566, 6665, 6666, 6667, 6668, 6669, 6679, 6697, 10080]);
// Testy równoległe: każdy zestaw ma własny tysiąc portów (TEST_PORTS z scripts/test-rownolegle.js), inaczej zestaw mógł trafić na serwer innego.
let given = 0;
function testPort(base, span) { let p; if (process.env.TEST_PORTS) { base = Number(process.env.TEST_PORTS) + 300 * given++; span = Math.min(span, 90); } do { p = base + Math.floor(Math.random() * span); } while (BAD_PORTS.has(p)); return p; }
// Data „dziś + n dni” wg czasu polskiego (jak w aplikacji). Data UTC różni się od polskiej między 23:00 a 1:00 UTC – testy oparte na niej
// losowo nie przechodziły tuż po północy.
const warsawDay = (n = 0) => { const d = new Date(new Date().toLocaleDateString('sv-SE', { timeZone: 'Europe/Warsaw' }) + 'T12:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
// Konto właściciela chroni wyzwalacz w bazie – test zmienia je z tym samym oznaczeniem co aplikacja (jedna transakcja).
const asOwner = (pool, sql) => pool.query(`BEGIN; SELECT set_config('mxt.wlasciciel', 'tak', true); ${sql}; COMMIT`);
// Osoba biura z dostępem do marż i prowizji (nadaje go właściciel w Strefie bezpieczeństwa).
const grant = (pool, userId, key, allow = true) => pool.query('INSERT INTO user_access (user_id, key, allow) VALUES ($1, $2, $3) ON CONFLICT (user_id, key) DO UPDATE SET allow = excluded.allow', [userId, key, allow]);
module.exports = { asOwner, grant, relaxPasswordFlags, testPort, BAD_PORTS, warsawDay };
