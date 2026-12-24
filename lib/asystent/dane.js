'use strict';
// Dane, które Asystent AI może odczytać: lista źródeł = ekrany, które widzi osoba pytająca (to samo API, te same uprawnienia).
const { pool } = require('../../db');
const { can, ROLES } = require('../rbac');
const { plToday } = require('../dzis');
const { call } = require('./api');

const D1 = 'podzielniki-i-montaze';
const S = {
  osoby: { perm: 'chat.use', opis: 'aktywne konta pracowników (id do zadań, wiadomości, zespołu)', fn: async () => (await pool.query(`SELECT id, coalesce(nullif(full_name, ''), login) AS nazwa, role FROM users WHERE is_active ORDER BY 2`)).rows.map(x => ({ id: x.id, nazwa: x.nazwa, rola: ROLES[x.role] || x.role })) },
  grupy_czatu: { perm: 'chat.use', opis: 'grupy i kanały w Komunikatorze (id do room_id)', fn: async (req) => (await call(req, 'GET', 'czat')).rozmowy.filter(x => x.kind !== 'para' && x.pisza !== false && !x.archiwum).map(x => ({ id: x.id, nazwa: x.name, rodzaj: x.strefa })) },
  pracownicy_montazu: { perm: 'tasks.use', opis: 'pracownicy do montaży i serwisów (id do worker_ids i worker_id) z obciążeniem, zajętymi terminami i nieobecnościami od dziś', fn: dostepnosc },
  zadania: { perm: 'tasks.use', url: 'tasks', par: { status: 'otwarte|nowe|w_toku|zakonczone', scope: 'moje' } },
  wnioski: { perm: 'approvals.decide', url: 'approvals', par: { status: 'oczekuje|historia' } },
  klienci: { perm: 'tasks.use', url: 'klienci', par: { q: 'szukaj' } }, klient: { perm: 'tasks.use', url: 'klienci/{id}' },
  budynki: { perm: 'tasks.use', url: 'd1/budynki', par: { q: 'szukaj' } },
  projekty: { perm: 'tasks.use', url: 'd1/kontrakty' }, projekt: { perm: 'tasks.use', url: 'd1/projekty/{id}' },
  montaze: { perm: 'tasks.use', url: 'd1/montaze', par: { od: 'data', do: 'data', status: 'zaplanowany|w_toku|wykonany|odebrany|anulowany', pracownik: 'id z pracownicy_montazu' } }, montaz: { perm: 'tasks.use', url: 'd1/montaze/{id}' },
  serwisy: { perm: 'service.manage', url: 'serwisy', par: { widok: 'aktywne|do_przydzielenia|zaplanowane|po_terminie|do_zatwierdzenia|wszystkie', q: 'szukaj' } }, serwis: { perm: 'service.manage', url: 'serwisy/{id}' },
  odczyty: { perm: 'readings.manage', url: 'odczyty', par: { widok: 'najblizsze|po_terminie|aktywne|wszystkie', dni: 'liczba' } },
  reklamacje: { perm: 'tasks.use', url: 'reklamacje' },
  polisy: { perm: 'insurance.manage', url: 'polisy', par: { q: 'szukaj' } }, polisy_do_odnowienia: { perm: 'insurance.manage', url: 'polisy/do-odnowienia' },
  oferty: { perm: 'tasks.use', url: 'oferty' },
  finanse: { perm: 'finance.view', url: 'finanse', par: { rodzaj: 'przychod|koszt', status: 'nieoplacone|po_terminie', project_id: 'id projektu', customer_id: 'id klienta' } },
  naleznosci: { perm: 'finance.view', url: 'finanse-erp/naleznosci' }, zobowiazania: { perm: 'finance.view', url: 'finanse-erp/zobowiazania' },
  wyniki: { perm: 'finance.view', url: 'finanse-erp/wyniki', par: { od: 'data', do: 'data' } }, rozliczenie_projektow: { perm: 'finance.view', url: 'd1/rozliczenie-projektow' },
  firma: { perm: 'owner.dashboard', url: 'wlasciciel', opis: 'wynik firmy, należności i alerty dla właściciela' },
  material_zleceniodawcy: { perm: 'stock.view', url: 'd1/mp/zleceniodawcy' }, material_projekty: { perm: 'stock.view', url: 'd1/mp/projekty', par: { klient: 'id zleceniodawcy*' } }, material_pozycje: { perm: 'stock.view', url: 'd1/mp/pozycje', par: { klient: 'id zleceniodawcy*' } },
  material_stany: { perm: 'stock.view', url: 'd1/mp/stany', par: { klient: 'id zleceniodawcy*', projekt: 'id projektu' } }, material_dokumenty: { perm: 'stock.view', url: 'd1/mp/dokumenty', par: { klient: 'id zleceniodawcy', projekt: 'id projektu' } },
  magazyn_stany: { perm: 'stock.view', url: 'magazyn/stany' }, dostawcy: { perm: 'stock.view', url: 'magazyn/dostawcy' }, zakupy: { perm: 'stock.view', url: 'zakupy' },
  nieobecnosci: { perm: 'employees.manage', url: 'nieobecnosci', par: { od: 'data' } }, czas_pracy: { perm: 'time.own', url: 'czas', par: { od: 'data', do: 'data' } },
  szukaj: { perm: 'search.global', url: 'szukaj', par: { q: 'szukany tekst*' }, opis: 'wyszukiwarka całej aplikacji' }
};
const allowed = user => Object.keys(S).filter(k => can(user, S[k].perm));
const catalogText = user => allowed(user).map(k => `- ${k}${S[k].opis ? ': ' + S[k].opis : ''}${S[k].url && S[k].url.includes('{id}') ? ' [id*]' : ''}${S[k].par ? ` [${Object.entries(S[k].par).map(([a, b]) => a + ': ' + b).join('; ')}]` : ''}`).join('\n');

// Kto może przyjąć montaż: liczba otwartych montaży, zajęte terminy i nieobecności (bez rodzaju – to dane kadrowe).
async function dostepnosc() {
  const today = plToday();
  const [w, busy, abs] = await Promise.all([
    pool.query(`SELECT id, name, is_monter, is_serwisant, user_id FROM installers WHERE is_active ORDER BY name`),
    pool.query(`SELECT iw.installer_id AS i, x.planned_date AS a, greatest(x.planned_date, coalesce(x.planned_end, x.planned_date)) AS z FROM installation_workers iw JOIN installations x ON x.id = iw.installation_id
      WHERE x.status IN ('zaplanowany', 'w_toku') AND coalesce(x.planned_end, x.planned_date) >= $1 ORDER BY x.planned_date`, [today]),
    pool.query(`SELECT user_id, date_from AS a, date_to AS z FROM absences WHERE date_to >= $1 ORDER BY date_from`, [today])
  ]);
  return w.rows.map(p => { const b = busy.rows.filter(x => x.i === p.id); return { id: p.id, nazwa: p.name, monter: p.is_monter, serwisant: p.is_serwisant, otwarte_montaze: b.length,
    zajete: [...new Set(b.map(x => x.a === x.z ? x.a : `${x.a}..${x.z}`))].slice(0, 25), nieobecny: abs.rows.filter(x => p.user_id && x.user_id === p.user_id).map(x => `${x.a}..${x.z}`) }; });
}

// Krótsza odpowiedź dla modelu: bez pustych pól i danych technicznych.
const SKIP = /^(created_by|updated_by|payload_hash|decided_hash|total_count|.*_login|sha256|contacts|payload|version|avatar.*)$/;
function slim(v, deep = 0) {
  if (Array.isArray(v)) return v.slice(0, deep ? 40 : 80).map(x => slim(x, deep + 1));
  if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v).filter(([k, x]) => !SKIP.test(k) && x !== null && x !== '' && x !== false && !(Array.isArray(x) && !x.length)).map(([k, x]) => [k, slim(x, deep + 1)]));
  return typeof v === 'string' && v.length > 400 ? v.slice(0, 400) + '…' : v;
}
async function read(req, name, params) {
  const s = S[name], p = params && typeof params === 'object' ? params : {};
  if (!s || !can(req.user, s.perm)) throw new Error(`Źródło „${name}” nie istnieje albo ta osoba nie ma do niego dostępu.`);
  let out;
  if (s.fn) out = await s.fn(req);
  else {
    let url = s.url;
    if (url.includes('{id}')) { if (!/^[0-9a-f-]{36}$/i.test(String(p.id || ''))) throw new Error('Podaj id.'); url = url.replace('{id}', p.id); }
    const q = Object.entries(s.par || {}).filter(([k]) => p[k] != null && p[k] !== '').map(([k]) => `${k}=${encodeURIComponent(String(p[k]).slice(0, 100))}`);
    out = await call(req, 'GET', url + (q.length ? '?' + q.join('&') : ''));
  }
  const n = Array.isArray(out) ? out.length : null;
  return { ...(n != null ? { liczba: n, ...(n > 80 ? { uwaga: 'Pokazano pierwsze 80 – zawęź zapytanie.' } : {}) } : {}), dane: slim(out) };
}
module.exports = { read, catalogText, allowed, dostepnosc, D1 };
