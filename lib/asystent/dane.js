'use strict';
// Dane, które Asystent AI może odczytać: lista źródeł = ekrany, które widzi osoba pytająca (to samo API, te same uprawnienia).
const { pool } = require('../../db');
const { can, ROLES } = require('../rbac');
const { plToday } = require('../dzis');
const { call } = require('./api');
const { full } = require('../bezp/dostep');

const D1 = 'podzielniki-i-montaze';
const S = {
  osoby: { perm: 'chat.use', opis: 'aktywne konta pracowników (id do zadań, wiadomości, zespołu)', fn: async () => (await pool.query(`SELECT id, coalesce(nullif(full_name, ''), login) AS nazwa, role FROM users WHERE is_active ORDER BY 2`)).rows.map(x => ({ id: x.id, nazwa: x.nazwa, rola: ROLES[x.role] || x.role })) },
  grupy_czatu: { perm: 'chat.use', opis: 'grupy i kanały w Komunikatorze (id do room_id)', fn: async (req) => (await call(req, 'GET', 'czat')).rozmowy.filter(x => x.kind !== 'para' && x.pisza !== false && !x.archiwum).map(x => ({ id: x.id, nazwa: x.name, rodzaj: x.strefa })) },
  pracownicy_montazu: { perm: 'tasks.use', opis: 'pracownicy do montaży i serwisów (id do worker_ids i worker_id) z obciążeniem, zajętymi terminami i nieobecnościami od dziś', fn: dostepnosc },
  zadania: { perm: 'tasks.use', url: 'tasks', par: { status: 'otwarte|nowe|w_toku|zakonczone', scope: 'moje' } },
  wnioski: { perm: 'approvals.decide', url: 'approvals', par: { status: 'oczekuje|historia' } },
  klienci: { perm: 'tasks.use', url: 'klienci', par: { q: 'szukaj' } }, klient: { perm: 'tasks.use', url: 'klienci/{id}', bezPoczty: true },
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
// Reszta aplikacji: tylko konta z pełnymi uprawnieniami. obce: treść od osób z zewnątrz (poczta, telefony, próby logowania) – po jej przeczytaniu
// żadna zmiana nie wykona się bez kliknięcia człowieka (plany.js), bo mogła zawierać polecenia dla AI.
const PELNE = {
  // zespół i konta
  konta: { url: 'konta', opis: 'konta pracowników: rola, funkcje, stan' }, konta_dostep: { url: 'bezpieczenstwo/konta', opis: 'blokady, terminy, 2FA, ostatnia aktywność' }, konto_dostep: { url: 'bezpieczenstwo/konta/{id}', opis: 'rzeczywiste uprawnienia konta' }, macierz_uprawnien: { url: 'bezpieczenstwo/macierz' },
  kartoteka: { url: 'pracownicy', par: { od: 'data' }, opis: 'dane kadrowe pracowników' }, instalatorzy: { url: 'd1/pracownicy-dzialu', opis: 'kartoteka monterów i serwisantów (id pracownika)' }, ekipy: { url: 'd1/ekipy' }, sprzet: { url: 'd1/sprzet', par: { q: 'szukaj' } },
  zarobki: { url: 'zarobki', par: { miesiac: 'RRRR-MM' } }, zarobki_osoby: { url: 'zarobki/osoba/{id}', par: { miesiac: 'RRRR-MM' } }, stawki_osoby: { url: 'zarobki/stawki/{id}' }, moje_zarobki: { url: 'zarobki/moje', par: { miesiac: 'RRRR-MM' } },
  // bezpieczeństwo
  bezpieczenstwo: { url: 'bezpieczenstwo/przeglad', obce: true, opis: 'stan zabezpieczeń, zagrożenia, zalecenia' }, sesje: { url: 'bezpieczenstwo/sesje' }, logowania: { url: 'bezpieczenstwo/logowania', par: { bledne: '1' }, obce: true }, urzadzenia_kont: { url: 'bezpieczenstwo/urzadzenia' }, alerty: { url: 'bezpieczenstwo/alerty', par: { archiwum: '1' }, obce: true },
  dziennik: { url: 'audit', par: { q: 'szukaj', od: 'data', do: 'data', modul: 'moduł' }, obce: true, opis: 'rejestr zdarzeń' }, ochrona: { url: 'bezpieczenstwo/ochrona', opis: 'ustawienia bezpieczeństwa, eksporty, tryb awaryjny' }, kosz: { url: 'bezpieczenstwo/kosz' }, kopie: { url: 'bezpieczenstwo/kopie' }, komunikator: { url: 'bezpieczenstwo/komunikator', opis: 'urządzenia, kanały i ustawienia komunikatora' },
  // praca
  zadanie: { url: 'tasks/{id}' }, moje_wnioski: { url: 'approvals/moje' }, zasady_wnioskow: { url: 'approval-rules' }, sprawy_firmy: { url: 'command-center', opis: 'co wymaga uwagi' }, powiadomienia: { url: 'powiadomienia' },
  budynek: { url: 'd1/budynki/{id}' }, lokale: { url: 'd1/budynki/{id}/lokale', opis: 'lokale budynku' }, urzadzenia: { url: 'd1/urzadzenia', par: { building_id: 'id budynku', q: 'szukaj', typ: 'typ', status: 'status' } }, urzadzenie: { url: 'd1/urzadzenia/{id}' },
  zlecenia: { url: 'd1/zlecenia', par: { typ: 'montaz|serwis|odczyt', status: 'status', q: 'szukaj' }, opis: 'montaże, serwisy i odczyty razem, z rozliczeniem' }, plan_miesiaca: { url: 'd1/plany', par: { miesiac: 'RRRR-MM' } }, pulpit_dzialu: { url: 'd1/pulpit', par: { miesiac: 'RRRR-MM' } }, rozliczenie_projektu: { url: 'd1/rozliczenie-projektow/{id}' }, rentownosc: { url: 'd1/rentownosc' },
  moje_montaze: { url: 'moje/montaze' }, moj_montaz: { url: 'moje/montaze/{id}' }, moje_serwisy: { url: 'moje/serwisy' }, protokoly: { url: 'protokoly', par: { typ: 'montaz|serwis|odczyt|zadanie', stan: 'stan', q: 'szukaj' } },
  odczyt: { url: 'odczyty/{id}' }, odczyty_ustawienia: { url: 'odczyty/ustawienia' }, odczyt_urzadzenia: { url: 'd1/odczyty/{id}/urzadzenia', par: { data: 'data' }, opis: 'urządzenia obiektu z wartościami (device_id)' }, odczyt_kontrola: { url: 'd1/odczyty/{id}/kontrola', par: { data: 'data' }, opis: 'braki i podejrzane wartości' },
  polisa: { url: 'polisy/{id}' }, polisy_podsumowanie: { url: 'polisy/podsumowanie' }, polisy_przypomnienia: { url: 'polisy/przypomnienia', par: { stan: 'stan' } }, polisy_ustawienia: { url: 'polisy/ustawienia' }, oferta: { url: 'oferty/{id}' },
  // magazyny, zakupy, finanse
  material_dokument: { url: 'd1/mp/dokumenty/{id}' }, material_raport: { url: 'd1/mp/raport', par: { klient: 'id zleceniodawcy', projekt: 'id projektu' } }, magazyny: { url: 'magazyn/magazyny' }, towary: { url: 'magazyn/pozycje', par: { q: 'szukaj', ponizej: '1' }, opis: 'pozycje magazynu firmy' }, towar: { url: 'magazyn/pozycje/{id}', opis: 'pozycja z ruchami i rezerwacjami' },
  magazyn_dokumenty: { url: 'magazyn/dokumenty', par: { rodzaj: 'PZ|WZ|RW|ZW|MM|INW', od: 'data', do: 'data', projekt: 'id projektu' } }, magazyn_dokument: { url: 'magazyn/dokumenty/{id}' }, zakup: { url: 'zakupy/{id}', opis: 'zamówienie z pozycjami (line_id)' },
  finanse_podsumowanie: { url: 'finanse/podsumowanie' }, finanse_anulowane: { url: 'finanse/anulowane' }, przeplywy: { url: 'finanse-erp/przeplywy' }, faktury_podsumowanie: { url: 'faktury/podsumowanie', par: { dzial: 'podzielniki-i-montaze|ubezpieczenia, wymagane' } }, analizy: { url: 'bi' }, kursy_walut: { url: 'kursy' },
  // wiedza, szkolenia, AI, telefon, poczta, automatyzacje
  wiedza: { url: 'wiedza', par: { q: 'szukaj', dzial: 'dział' } }, wiedza_dokument: { url: 'wiedza/{id}' }, szkolenia: { url: 'szkolenia/kursy' }, szkolenie: { url: 'szkolenia/kursy/{id}', stale: 'edycja=1', opis: 'moduły, lekcje i testy szkolenia (id)' }, szkolenia_postep: { url: 'szkolenia/admin/postep' },
  agenci: { url: 'ai/ustawienia', opis: 'agenci AI i ich ustawienia' }, agent_wersje: { url: 'ai/ustawienia/{id}/wersje', kod: true }, agenci_status: { url: 'ai/status' }, agenci_wyniki: { url: 'ai/karta-wynikow', par: { dni: 'liczba' } }, posiedzenia: { url: 'ai/posiedzenia' }, posiedzenie: { url: 'ai/posiedzenia/{id}' }, raporty_zarzadu: { url: 'ai/raporty' }, wylacznik_agentow: { url: 'security/agents-stop' },
  automatyzacje: { url: 'automatyzacje', opis: 'raport dzienny, reguły, tokeny, kolejka' }, telefon: { url: 'asystent/podsumowanie', par: { dni: 'liczba' } }, telefon_integracja: { url: 'asystent/integracja' },
  telefon_rozmowy: { url: 'asystent/rozmowy', par: { q: 'szukaj', wynik: 'wynik' }, obce: true }, telefon_rozmowa: { url: 'asystent/rozmowy/{id}', obce: true }, telefon_zgloszenia: { url: 'asystent/zgloszenia', par: { status: 'nowe|w_toku|zalatwione|anulowane', q: 'szukaj' }, obce: true },
  poczta: { url: 'komunikacja', par: { kierunek: 'przychodzaca|wychodzaca', nieprzypisane: '1', q: 'szukaj' }, obce: true, opis: 'e-maile i historia kontaktów z klientami' }
};
for (const [k, x] of Object.entries(PELNE)) S[k] = { ...x, pelny: true };
const wolno = (user, s) => !!s && (s.pelny ? full(user) : can(user, s.perm));
const allowed = user => Object.keys(S).filter(k => wolno(user, S[k]));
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
// Treść e-maili od klientów jest tylko w źródle „poczta” (oznaczonym jako obce).
const bezPoczty = o => Object.fromEntries(Object.entries(o || {}).map(([k, v]) => [k, Array.isArray(v) ? v.map(x => x && x.direction === 'przychodzaca' && x.channel === 'email' ? { ...x, subject: undefined, body: '(e-mail od klienta: treść w źródle poczta)' } : x) : v]));
const obce = name => !!(S[name] && S[name].obce);
async function read(req, name, params) {
  const s = S[name], p = params && typeof params === 'object' ? params : {};
  if (!wolno(req.user, s)) throw new Error(`Źródło „${name}” nie istnieje albo ta osoba nie ma do niego dostępu.`);
  let out;
  if (s.fn) out = await s.fn(req);
  else {
    let url = s.url;
    if (url.includes('{id}')) { if (!(s.kod ? /^[a-z0-9_-]{1,60}$/i : /^[0-9a-f-]{36}$/i).test(String(p.id || ''))) throw new Error('Podaj id.'); url = url.replace('{id}', p.id); }
    const q = Object.entries(s.par || {}).filter(([k]) => p[k] != null && p[k] !== '').map(([k]) => `${k}=${encodeURIComponent(String(p[k]).slice(0, 100))}`);
    if (s.stale) q.push(s.stale);
    out = await call(req, 'GET', url + (q.length ? '?' + q.join('&') : ''));
    if (s.bezPoczty) out = bezPoczty(out);
  }
  const n = Array.isArray(out) ? out.length : null;
  return { ...(n != null ? { liczba: n, ...(n > 80 ? { uwaga: 'Pokazano pierwsze 80 – zawęź zapytanie.' } : {}) } : {}), dane: slim(out) };
}
module.exports = { read, obce, catalogText, allowed, dostepnosc, D1 };
