'use strict';
// Kroki, do których trzeba dołożyć aktualny stan z bazy (zapis w aplikacji zastępuje całość albo pilnuje wersji).
const { pool } = require('../../db');
const Z = require('../zarobki');
const { plToday } = require('../dzis');
const zl = v => v == null ? 'brak' : String(v).replace('.', ',') + ' zł';

module.exports = {
  // Decyzja dotyczy tej wersji wniosku, którą widać teraz: po zmianie kwoty lub treści trzeba nowego planu.
  async wniosek(user, d) {
    const a = (await pool.query(`SELECT title, description, amount::float AS amount, currency, status, version, coalesce((SELECT coalesce(nullif(u.full_name, ''), u.login) FROM users u WHERE u.id::text = approvals.requested_by), (SELECT g.name FROM agents g WHERE g.id = approvals.requested_by)) AS od FROM approvals WHERE id = $1`, [d.id])).rows[0];
    if (a.status !== 'oczekuje') throw new Error('Ten wniosek nie czeka już na decyzję.');
    return [{ akcja: 'wniosek.decyzja', body: { ...d, version: a.version }, opis: [['Wniosek', a.title], ['Od', a.od || '–'], ...(a.amount != null ? [['Kwota', `${String(a.amount).replace('.', ',')} ${a.currency || ''}`.trim()]] : []), ...(a.description ? [['Opis', a.description.slice(0, 800)]] : []),
      ['Decyzja', d.decision === 'zatwierdz' ? 'zatwierdź' : 'odrzuć'], ...(d.note ? [['Uzasadnienie', d.note]] : [])] }];
  },
  // Zmieniają się tylko podane stawki. Bez daty: od dziś, żeby nie przeliczyć wcześniejszych prac.
  async stawki(user, d) {
    const p = (await Z.people()).by.get(d.id); if (!p) throw new Error('Nie ma takiego pracownika.');
    const st = await Z.rates(p), od = d.od || plToday(), now = Z.rateAt(st.wersje, od) || {}, m = now.montaz || {};
    const inne = d.inne || now.inne || [], v = { montaz: d.montaz ?? m.kwota ?? null, montaz_za: d.montaz_za || m.za || 'budynek', serwis: d.serwis ?? now.serwis ?? null, odczyt: d.odczyt ?? now.odczyt ?? null, inne };
    return [{ akcja: 'stawki.ustaw', body: { id: d.id, ...v, od, updated_at: st.updated_at }, opis: [['Pracownik', p.name], ['Montaż', v.montaz == null ? 'brak' : `${zl(v.montaz)} za ${v.montaz_za === 'urzadzenie' ? 'urządzenie' : 'budynek'}`], ['Serwis', zl(v.serwis)], ['Odczyt', zl(v.odczyt)],
      ...(inne.length ? [['Inne prace', inne.map(x => `${x.nazwa}: ${zl(x.stawka)}`).join('; ')]] : []), ['Obowiązuje od', st.wersje.length ? od.split('-').reverse().join('.') : 'od początku (pierwsze stawki)']] }];
  }
};
