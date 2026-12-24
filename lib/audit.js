'use strict';
const { pool } = require('../db');

// Moduł zdarzenia: obszar bieżącego żądania albo początek nazwy zdarzenia (logowania, konta, kopie…).
const BY_ACTION = [[/^(logowanie|wylogowanie|sesja|haslo|2fa|klucz|urzadzenie)/, 'logowanie'], [/^(konto|uprawnienia|rola)/, 'konta'], [/^(bezp|kopia|kosz|alert|dziennik|awaryjny|eksport\.(zgoda|blokada|prosba))/, 'bezpieczenstwo'],
  [/^(ai|zarzad|agenci|pomocnik|asystent)/, 'ai'], [/^(automatyzac|integracj|token|poczta)/, 'integracje'], [/^czat/, 'komunikator']];
const moduleOf = (req, action) => (BY_ACTION.find(([re]) => re.test(action)) || [])[1] || (req && req.obszar && req.obszar !== 'wlasne' ? req.obszar : null);

// Zapis do rejestru operacji. `req` może być żądaniem HTTP (z req.user) albo obiektem { user, ip }.
// Dla wpisu, którego dotyczy żądanie, dopisuje wartości przed i po zmianie (lib/bezp/dziennik.js).
async function audit(req, action, { status = 'ok', resource = null, resourceId = null, details = {}, actor = null, client = pool, before = null, after = null } = {}) {
  const u = actor || (req && req.user) || null;
  const actorType = u ? (u.type === 'agent' ? 'agent' : u.type === 'system' ? 'system' : 'user') : 'anonim';
  if (req) req.wpis = true;
  if (!before && !after && status === 'ok' && req && req.zmiana && resourceId != null) {
    const d = await require('./bezp/dziennik').change(req, resource, resourceId, client);
    if (d) { before = d.before; after = d.after; }
  }
  const { text } = require('./bezp/maska');
  await client.query(
    `INSERT INTO audit_logs (actor_type, actor_id, actor_label, action, resource, resource_id, status, ip, details, module, old_value, new_value)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)`,
    [actorType, u ? String(u.id) : null, u ? (u.login || u.name || null) : null, action, resource,
      resourceId == null ? null : String(resourceId), status, (req && req.ip) || null, text(JSON.stringify(details || {})), moduleOf(req, action),
      before ? JSON.stringify(before) : null, after ? JSON.stringify(after) : null]);
}

module.exports = { audit };
