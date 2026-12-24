'use strict';
// Centrum alertów: jeden otwarty alert na sprawę (kolejne zdarzenia zwiększają licznik), powiadomienie w aplikacji i push
// dla właściciela i administratorów; e-mail, gdy włączono go w ustawieniach i skonfigurowano pocztę.
const { pool } = require('../../db');
const U = require('./ustawienia');

const LEVEL = { krytyczny: 3, uwaga: 2, info: 1 };
/** kind + dedup = jedna sprawa. userId – konto, którego dotyczy. */
async function raise({ kind, level = 'uwaga', title, details = {}, userId = null, dedup = '', notifyAll = level !== 'info' }) {
  try {
    const q = (await pool.query(`INSERT INTO security_alerts (kind, level, title, details, user_id, dedup) VALUES ($1, $2, $3, $4, $5, $6)
      ON CONFLICT (kind, dedup) WHERE status <> 'zamkniety' DO UPDATE SET count = security_alerts.count + 1, last_ts = now(), details = excluded.details,
        title = excluded.title, level = CASE WHEN excluded.level = 'krytyczny' THEN 'krytyczny' ELSE security_alerts.level END
      RETURNING id, count`, [kind, level, title.slice(0, 300), JSON.stringify(details), userId, String(dedup).slice(0, 200)])).rows[0];
    if (q.count === 1 && notifyAll) {
      const { notify } = require('../notify'), to = (await pool.query(`SELECT id, email FROM users WHERE is_active AND blocked_at IS NULL AND role = 'administrator'`)).rows;
      await notify(to.map(x => x.id), { kind: 'bezpieczenstwo.alert', title: (level === 'krytyczny' ? 'Zagrożenie: ' : 'Bezpieczeństwo: ') + title, body: 'Sprawdź w Strefie bezpieczeństwa.',
        link: '/bezpieczenstwo?tab=historia&a=' + q.id, related_type: 'security_alert', dedup: 'alert-' + q.id });
      const mail = require('../mail'), s = (await U.get()).u;
      if (s.alert_email && mail.configured()) for (const x of to.filter(x => x.email)) await mail.queue({ to: x.email, subject: 'MXT – ' + title, text: title + '\n\nSzczegóły: Strefa bezpieczeństwa → Historia i alerty.' }).catch(e => console.error('alert e-mail:', e.message));
    }
    return q.id;
  } catch (e) { console.error('alert:', e.message); return null; }   // alert nie może przerwać pracy użytkownika
}

// Liczniki zdarzeń w oknie czasu (masowe pobieranie, usuwanie, odmowy). Pamięć serwera – jedna instancja aplikacji.
const seen = new Map();
setInterval(() => { const t = Date.now(); for (const [k, v] of seen) if (!v.length || t - v[v.length - 1] > 36e5) seen.delete(k); }, 5 * 60e3).unref();
function hit(key, windowMs) {
  const t = Date.now(), list = (seen.get(key) || []).filter(x => t - x < windowMs);
  list.push(t); if (list.length > 2000) list.shift(); seen.set(key, list);
  return list.length;
}
const count = (key, windowMs) => (seen.get(key) || []).filter(x => Date.now() - x < windowMs).length;
const forget = key => seen.delete(key);

module.exports = { raise, hit, count, forget, LEVEL };
