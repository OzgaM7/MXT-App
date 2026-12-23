'use strict';
// Dokumenty PDF MXT (pdfkit + czcionka DejaVu z polskimi znakami): protokół odbioru, oferta,
// dokumenty eksportowe i zaświadczenie o ukończeniu kursu.
const PDFDocument = require('pdfkit');
const path = require('path');

const FONT = path.join(__dirname, '..', 'assets', 'fonts', 'DejaVuSans.ttf');
const BOLD = path.join(__dirname, '..', 'assets', 'fonts', 'DejaVuSans-Bold.ttf');
// Logo w nagłówku: dokument działu ma logo tego działu, pozostałe – wspólne logo MXT.
const PUB = path.join(__dirname, '..', 'public');
const LOGOS = {
  mxt: path.join(PUB, 'logo.png'),
  'podzielniki-i-montaze': path.join(PUB, 'logos', 'podzielniki.png'),
  'sprzedaz-czesci-i-eksport': path.join(PUB, 'logos', 'express-parts.png'),
  ubezpieczenia: path.join(PUB, 'logos', 'ubezpieczenia.png')
};
// Kolory z logo MXT: czerń liter, złoto MXT Ubezpieczenia (zaświadczenia ze szkoleń działu Ubezpieczenia).
const INK = '#1a1a1a', MUTED = '#5f5f5b', LINE = '#dcdcd8', HEAD_BG = '#f0f0ee', GOLD = '#b59542', GOLD_TEXT = '#7d6424';
const fmt = (n, cur) => new Intl.NumberFormat('pl-PL', { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(Number(n) || 0) + (cur ? ' ' + cur : '');
const dpl = d => d ? new Date(String(d).length === 10 ? d + 'T12:00:00' : d).toLocaleDateString('pl-PL') : '–';

function make(meta, build, { landscape = false } = {}) {
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({ size: 'A4', layout: landscape ? 'landscape' : 'portrait', margin: 48, info: { Title: meta.title, Author: 'MXT', Creator: 'MXT Business OS' } });
    doc.registerFont('r', FONT); doc.registerFont('b', BOLD); doc.font('r').fillColor(INK);
    const chunks = []; doc.on('data', c => chunks.push(c)); doc.on('end', () => resolve(Buffer.concat(chunks))); doc.on('error', reject);
    try { build(doc); doc.end(); } catch (e) { reject(e); }
  });
}

function header(doc, title, number, date, dept) {
  try { doc.image(LOGOS[dept] || LOGOS.mxt, 48, 36, { fit: [124, 50], valign: 'center' }); } catch (e) { doc.font('b').fontSize(20).text('MXT', 48, 44); }
  const tw = doc.page.width - 228;
  doc.font('b').fontSize(15).fillColor(INK).text(title, 180, 42, { width: tw, align: 'right' });
  doc.font('r').fontSize(9.5).fillColor(MUTED).text(`${number ? 'Nr ' + number + '   ' : ''}Data: ${dpl(date)}`, 180, doc.y + 2, { width: tw, align: 'right' });
  const ly = Math.max(98, doc.y + 8);
  doc.moveTo(48, ly).lineTo(doc.page.width - 48, ly).strokeColor(LINE).lineWidth(1).stroke();
  doc.fillColor(INK).fontSize(10); doc.y = ly + 14; doc.x = 48;
}
const label = (doc, t) => doc.font('b').fontSize(8.5).fillColor(MUTED).text(t.toUpperCase(), { characterSpacing: 0.6 }).moveDown(0.15);
const para = (doc, t) => doc.font('r').fontSize(10).fillColor(INK).text(t || '–').moveDown(0.6);

function twoCols(doc, left, right) {
  const y = doc.y, w = (doc.page.width - 96 - 20) / 2;
  const col = (x, items) => { doc.y = y; for (const [l, v] of items) { doc.x = x; doc.font('b').fontSize(8.5).fillColor(MUTED).text(l.toUpperCase(), x, doc.y, { width: w }); doc.font('r').fontSize(10).fillColor(INK).text(v || '–', x, doc.y, { width: w }).moveDown(0.5); } return doc.y; };
  const a = col(48, left), b = col(48 + w + 20, right);
  doc.x = 48; doc.y = Math.max(a, b) + 6;
}

function table(doc, cols, rows, { totals } = {}) {
  const W = doc.page.width - 96, x0 = 48;
  const widths = cols.map(c => c.w * W);
  const draw = (cells, bold, fill) => {
    const h = Math.max(...cells.map((c, i) => doc.font(bold ? 'b' : 'r').fontSize(9).heightOfString(String(c), { width: widths[i] - 8 }))) + 8;
    if (doc.y + h > doc.page.height - 70) doc.addPage();
    const y = doc.y;
    if (fill) doc.rect(x0, y, W, h).fill(fill);
    let x = x0;
    cells.forEach((c, i) => { doc.font(bold ? 'b' : 'r').fontSize(9).fillColor(INK).text(String(c), x + 4, y + 4, { width: widths[i] - 8, align: cols[i].align || 'left' }); x += widths[i]; });
    doc.moveTo(x0, y + h).lineTo(x0 + W, y + h).strokeColor(LINE).lineWidth(0.6).stroke();
    doc.y = y + h; doc.x = x0;
  };
  draw(cols.map(c => c.t), true, HEAD_BG);
  rows.forEach(r => draw(r, false));
  if (totals) totals.forEach(t => draw(t, true));
  doc.moveDown(0.8);
}

function signatures(doc, left, right) {
  if (doc.y > doc.page.height - 150) doc.addPage();
  const y = Math.max(doc.y + 40, doc.page.height - 150), w = 200;
  doc.moveTo(48, y).lineTo(48 + w, y).strokeColor(INK).lineWidth(0.6).stroke();
  doc.moveTo(doc.page.width - 48 - w, y).lineTo(doc.page.width - 48, y).stroke();
  doc.font('r').fontSize(8.5).fillColor(MUTED).text(left, 48, y + 4, { width: w, align: 'center' }).text(right, doc.page.width - 48 - w, y + 4, { width: w, align: 'center' });
}
function footer(doc, text) {
  const range = doc.bufferedPageRange ? doc.bufferedPageRange() : null;
  // Stopka leży poniżej dolnego marginesu – na czas jej wpisania margines 0, inaczej pdfkit dokłada pustą stronę.
  const mb = doc.page.margins.bottom; doc.page.margins.bottom = 0;
  doc.font('r').fontSize(7.5).fillColor(MUTED).text(text, 48, doc.page.height - 40, { width: doc.page.width - 96, align: 'center', lineBreak: false });
  doc.page.margins.bottom = mb;
}

// ---------- protokół wykonanego zlecenia (montaż, serwis, odczyt, zadanie; dane: lib/protokol.js) ----------
// d.kwoty: brak = wersja dla klienta; { praca, przychod, … } = pełny (administrator); { moje, praca } = wynagrodzenie jednej osoby.
const PR_TYP = { montaz: 'Montaż', serwis: 'Serwis', odczyt: 'Odczyt', inne: 'Praca dodatkowa' };
const num = n => new Intl.NumberFormat('pl-PL', { maximumFractionDigits: 2 }).format(Number(n) || 0);
const workProtocol = d => make({ title: `${d.tytul} ${d.number}` }, doc => {
  const k = d.kwoty, room = h => { if (doc.y > doc.page.height - 70 - h) doc.addPage(); };
  const sec = (t, v) => { room(46); label(doc, t); para(doc, v); };
  header(doc, d.tytul, d.number, d.data, 'podzielniki-i-montaze');
  if (k) doc.font('b').fontSize(8.5).fillColor(MUTED).text(k.moje ? 'Egzemplarz pracownika' : 'Pełny protokół – dokument wewnętrzny (stawki, przychód i wynik)').moveDown(0.8);
  twoCols(doc, [['Zlecający', d.klient], ['Miejsce wykonania', d.miejsce], ...(d.kontakt ? [['Kontakt', d.kontakt]] : []), ...(d.projekt ? [['Projekt', d.projekt]] : [])],
    [['Zlecenie', `${PR_TYP[d.typ]} · ${d.zlecenie}`], ['Data wykonania', dpl(d.data)], ...(d.termin ? [['Termin', dpl(d.termin)]] : []), ...(d.zlecono ? [['Data zlecenia', dpl(d.zlecono)]] : []), ['Wykonali', d.wykonawcy.join(', ')]]);
  if (d.zakres) sec('Zakres zlecenia', d.zakres);
  sec('Wykonane prace', d.wykonano);
  if (d.ilosc) para(doc, `Razem – ${d.ilosc.co}: ${num(d.ilosc.n)}.`);
  if (d.budynki.length) {
    room(70); label(doc, `Wykonane budynki (${d.budynki.length})`);
    table(doc, [{ t: 'Lp.', w: .07 }, { t: 'Budynek', w: .3 }, { t: 'Dzień', w: .13 }, { t: 'Urządzenia', w: .13, align: 'right' }, { t: 'Wykonali', w: .2 }, { t: 'Uwagi', w: .17 }],
      d.budynki.map((b, i) => [i + 1, b.building, dpl(b.work_date), b.devices_count ?? '–', b.kto || '–', b.notes || '–']));
  }
  if (d.urzadzenia.length) {
    room(70); label(doc, `Zamontowane urządzenia (${d.urzadzenia.length})`);
    table(doc, [{ t: 'Lp.', w: .07 }, { t: 'Typ', w: .2 }, { t: 'Numer seryjny', w: .28 }, { t: 'Model', w: .2 }, { t: 'Lokalizacja', w: .25 }], d.urzadzenia.map((x, i) => [i + 1, x.type, x.serial_no, x.model || '–', x.location || '–']));
  }
  if (d.materialy.length) { room(70); label(doc, 'Użyte materiały'); table(doc, [{ t: 'Materiał', w: .6 }, { t: 'Ilość', w: .2, align: 'right' }, { t: 'J.m.', w: .2 }], d.materialy.map(m => [m.nazwa, num(m.ilosc), m.jm || 'szt.'])); }
  if (d.czesci) sec('Użyte części i urządzenia', d.czesci);
  if (d.uwagi) sec('Uwagi', d.uwagi);
  if (d.zdjecia) sec('Dokumentacja zdjęciowa', `Zdjęcia w karcie zlecenia w systemie MXT: ${d.zdjecia}.`);
  if (d.nastepny) sec('Kolejny odczyt', dpl(d.nastepny));
  if (k) {
    room(90); label(doc, k.moje ? 'Twoje wynagrodzenie' : 'Wynagrodzenie za zlecenie');
    const per = x => ({ urzadzenie: ' / urządzenie', budynek: ' / budynek' })[x.za] || '';
    table(doc, [{ t: 'Osoba', w: .34 }, { t: 'Ilość', w: .14, align: 'right' }, { t: 'Stawka', w: .3, align: 'right' }, { t: 'Kwota', w: .22, align: 'right' }],
      k.praca.length ? k.praca.map(x => [x.osoba, x.brak === 'urzadzenia' ? '–' : num(x.ilosc), x.stawka == null ? 'brak stawki' : fmt(x.stawka, 'zł') + per(x), x.kwota == null ? '–' : fmt(x.kwota, 'zł')]) : [['–', '', 'Brak osób przypisanych do pracy', '']],
      k.moje ? {} : { totals: [['Razem praca', '', '', fmt(k.koszt_pracy, 'zł')]] });
    if (!k.moje) {
      room(130); label(doc, 'Rozliczenie zlecenia (netto)');
      table(doc, [{ t: 'Pozycja', w: .7 }, { t: 'Kwota', w: .3, align: 'right' }], [['Przychód całkowity ze zlecenia', k.przychod == null ? 'nie wpisano' : fmt(k.przychod, 'zł')], ['Koszt pracy', '−' + fmt(k.koszt_pracy, 'zł')],
        ...(k.materialy ? [['Materiały z magazynu i zakupy', '−' + fmt(k.materialy, 'zł')]] : []), ...(k.inne ? [['Pozostałe koszty', '−' + fmt(k.inne, 'zł')]] : [])],
      { totals: [['Wynik na zleceniu', k.wynik == null ? '–' : fmt(k.wynik, 'zł')]] });
      if (k.braki) para(doc, 'Koszt pracy jest niepełny: przy części prac brakuje stawki albo liczby urządzeń.');
    }
  }
  // Podpisy: po prawej obraz podpisu złożonego na telefonie (jeśli był), nad linią.
  if (d.kind === 'montaz') sec('Odbiór', d.odebral ? `Prace zostały wykonane zgodnie z zakresem i przyjęte bez zastrzeżeń przez: ${d.odebral}.` : 'Prace zakończone, do odbioru przez zlecającego.');
  if (doc.y > doc.page.height - 170) doc.addPage();
  const y = Math.max(doc.y + 60, doc.page.height - 150), w = 200, xr = doc.page.width - 48 - w;
  if (d.podpis) { try { doc.image(d.podpis, xr + 10, y - 58, { fit: [w - 20, 54], align: 'center', valign: 'bottom' }); } catch (e) { /* uszkodzony obraz podpisu – zostaje linia */ } }
  doc.moveTo(48, y).lineTo(48 + w, y).strokeColor(INK).lineWidth(0.6).stroke();
  doc.moveTo(xr, y).lineTo(xr + w, y).stroke();
  doc.font('r').fontSize(8.5).fillColor(MUTED).text('Wykonawca MXT\n' + d.wykonawcy.slice(0, 3).join(', '), 48, y + 4, { width: w, align: 'center' })
    .text('Potwierdzam wykonanie prac' + (d.odebral ? '\n' + d.odebral : ''), xr, y + 4, { width: w, align: 'center' });
  footer(doc, `MXT Ciepłomierze i podzielniki · ${d.tytul} ${d.number} · wygenerowano ${new Date().toLocaleString('pl-PL', { timeZone: 'Europe/Warsaw' })}`);
});

// ---------- oferta ----------
const offer = d => make({ title: 'Oferta ' + d.number }, doc => {
  header(doc, d.language === 'en' ? 'Offer' : 'Oferta handlowa', d.number + ` (v${d.version})`, d.date, d.department_id);
  twoCols(doc, [['Odbiorca', `${d.customer}${d.customer_address ? '\n' + d.customer_address : ''}${d.customer_tax ? '\nNIP/VAT: ' + d.customer_tax : ''}`], ['Temat', d.title]],
    [['Waluta', d.currency + (d.currency !== 'PLN' ? `  (kurs ${d.rate_pln} PLN z ${dpl(d.rate_date)}, ${d.rate_source})` : '')], ['Ważna do', dpl(d.valid_until)]]);
  table(doc, [{ t: 'Lp.', w: .06 }, { t: 'Pozycja', w: .44 }, { t: 'Ilość', w: .1, align: 'right' }, { t: 'J.m.', w: .08 }, { t: 'Cena jedn.', w: .16, align: 'right' }, { t: 'Wartość', w: .16, align: 'right' }],
    d.items.map((x, i) => [i + 1, x.nazwa, x.ilosc, x.jm || 'szt.', fmt(x.cena), fmt(x.cena * x.ilosc)]),
    { totals: [...(Number(d.discount_pct) ? [['', `Rabat ${d.discount_pct}%`, '', '', '', '−' + fmt(d.subtotal - d.total)]] : []), ['', 'Razem netto', '', '', '', fmt(d.total, d.currency)]] });
  if (d.terms) { label(doc, 'Warunki'); para(doc, d.terms); }
  para(doc, 'Ceny netto. Oferta przygotowana w systemie MXT; obowiązuje po potwierdzeniu przez MXT.');
  footer(doc, `MXT · Oferta ${d.number} · wersja ${d.version}`);
});

// ---------- dokumenty eksportowe ----------
const EXPORT_TITLES = { faktura_eksportowa: 'Faktura eksportowa / Commercial invoice', specyfikacja_wysylkowa: 'Specyfikacja wysyłkowa / Packing list', dane_celne: 'Dane do zgłoszenia celnego / Customs data' };
const exportDoc = d => make({ title: EXPORT_TITLES[d.kind] + ' ' + d.number }, doc => {
  header(doc, EXPORT_TITLES[d.kind], d.number, d.date, 'sprzedaz-czesci-i-eksport');
  twoCols(doc, [['Eksporter / Exporter', 'MXT'], ['Odbiorca / Consignee', `${d.customer}${d.customer_address ? '\n' + d.customer_address : ''}${d.customer_tax ? '\nVAT: ' + d.customer_tax : ''}`]],
    [['Kraj przeznaczenia / Destination', d.destination_country], ['Incoterms 2020', d.incoterms], ['Dokument źródłowy / Reference', d.reference]]);
  if (d.kind === 'specyfikacja_wysylkowa') {
    table(doc, [{ t: 'Lp.', w: .06 }, { t: 'Opis / Description', w: .5 }, { t: 'Ilość / Qty', w: .14, align: 'right' }, { t: 'Waga kg / Weight', w: .15, align: 'right' }, { t: 'Paczki / Pkgs', w: .15, align: 'right' }],
      d.items.map((x, i) => [i + 1, x.nazwa, x.ilosc, fmt((x.waga_kg || 0) * x.ilosc), x.paczki || '–']),
      { totals: [['', 'Razem / Total', d.items.reduce((s, x) => s + Number(x.ilosc), 0), fmt(d.items.reduce((s, x) => s + (x.waga_kg || 0) * x.ilosc, 0)), '']] });
  } else {
    table(doc, [{ t: 'Lp.', w: .05 }, { t: 'Opis / Description', w: .31 }, { t: 'Kod HS', w: .12 }, { t: 'Kraj poch.', w: .11 }, { t: 'Ilość', w: .09, align: 'right' }, { t: 'Cena', w: .15, align: 'right' }, { t: 'Wartość', w: .17, align: 'right' }],
      d.items.map((x, i) => [i + 1, x.nazwa, x.kod_hs || '–', x.pochodzenie || 'PL', x.ilosc, fmt(x.cena), fmt(x.cena * x.ilosc)]),
      { totals: [['', 'Wartość razem / Total value', '', '', '', '', fmt(d.total, d.currency)]] });
  }
  if (d.kind === 'dane_celne') { label(doc, 'Masa brutto / Gross weight'); para(doc, fmt(d.items.reduce((s, x) => s + (x.waga_kg || 0) * x.ilosc, 0)) + ' kg'); }
  if (d.notes) { label(doc, 'Uwagi / Remarks'); para(doc, d.notes); }
  para(doc, 'Dane pochodzą z systemu MXT. Przed przekazaniem do agencji celnej zweryfikuj kody HS i wartości.');
  signatures(doc, 'Wystawił / Issued by', 'Podpis / Signature');
  footer(doc, `MXT · ${d.number}`);
});

// ---------- zaświadczenie ----------
const certificate = d => make({ title: 'Zaświadczenie ' + d.number }, doc => {
  const W = doc.page.width, H = doc.page.height;
  doc.rect(28, 28, W - 56, H - 56).strokeColor(GOLD).lineWidth(2).stroke();
  try { doc.image(LOGOS.ubezpieczenia, W / 2 - 90, 62, { fit: [180, 80], align: 'center', valign: 'center' }); } catch (e) { }
  doc.font('b').fontSize(28).fillColor(INK).text('ZAŚWIADCZENIE', 48, 160, { width: W - 96, align: 'center' });
  doc.font('r').fontSize(13).fillColor(MUTED).text('o ukończeniu szkolenia', { width: W - 96, align: 'center' }).moveDown(2);
  doc.font('r').fontSize(12).fillColor(INK).text('Niniejszym zaświadcza się, że', { width: W - 96, align: 'center' }).moveDown(0.6);
  doc.font('b').fontSize(22).fillColor(GOLD_TEXT).text(d.person, { width: W - 96, align: 'center' }).moveDown(0.6);
  doc.font('r').fontSize(12).fillColor(INK).text('ukończył(a) z wynikiem pozytywnym szkolenie', { width: W - 96, align: 'center' }).moveDown(0.6);
  doc.font('b').fontSize(17).fillColor(INK).text(d.course, { width: W - 96, align: 'center' }).moveDown(1.4);
  doc.font('r').fontSize(11).fillColor(MUTED).text(`Dział Ubezpieczenia · ${d.lessons} lekcji · testy: ${d.quizSummary}`, { width: W - 96, align: 'center' });
  doc.text(`Data ukończenia: ${dpl(d.date)}`, { width: W - 96, align: 'center' });
  signatures(doc, 'Data i miejsce', 'Za MXT – administrator platformy');
  footer(doc, `Numer zaświadczenia: ${d.number} · MXT Business OS`);
}, { landscape: false });

// ---------- uniwersalny raport / protokół (protokół miesięczny projektu, protokół odczytów, zestawienia) ----------
// sections: [{ heading, kv: [[etykieta, wartość]…] | cols+rows(+totals) | text }]
const report = d => make({ title: d.title + (d.number ? ' ' + d.number : '') }, doc => {
  header(doc, d.title, d.number, d.date, d.dept);
  if (d.left || d.right) twoCols(doc, d.left || [], d.right || []);
  for (const s of d.sections || []) {
    if (s.heading) label(doc, s.heading);
    if (s.text != null) para(doc, s.text);
    if (s.cols) table(doc, s.cols, s.rows && s.rows.length ? s.rows : [[s.empty || 'Brak pozycji.', ...s.cols.slice(1).map(() => '')]], { totals: s.totals });
  }
  if (d.signatures) signatures(doc, d.signatures[0], d.signatures[1]);
  footer(doc, `MXT · ${d.title}${d.number ? ' ' + d.number : ''} · wygenerowano ${new Date().toLocaleString('pl-PL')}`);
}, { landscape: !!d.landscape });

// ---------- magazyn materiału powierzonego ----------
const qtyPl = (n, unit) => new Intl.NumberFormat('pl-PL', { maximumFractionDigits: 3 }).format(Number(n) || 0) + (unit ? ' ' + unit : '');
const MP_KIND = { PRZ: 'Przyjęcie od zleceniodawcy', WYD: 'Wydanie pracownikowi', ZWR: 'Zwrot od pracownika', ZUZ: 'Zużycie (zamontowano)', ZWZ: 'Zwrot do zleceniodawcy', KOR: 'Korekta stanu' };

// Protokół dokumentu magazynowego (np. wydanie materiału pracownikowi – z podpisami).
function mpDoc(d) {
  return make({ title: `${MP_KIND[d.kind]} ${d.number}` }, doc => {
    header(doc, MP_KIND[d.kind].toUpperCase(), d.number, d.doc_date, 'podzielniki-i-montaze');
    twoCols(doc, [['Zleceniodawca', d.customer_name], ['Projekt (podmagazyn)', `${d.project_number} – ${d.project_title}`]],
      [[d.installer_name ? 'Pracownik' : 'Dokument zleceniodawcy', d.installer_name || d.ext_no || '–'], ['Wystawił', d.created_by_name || '–']]);
    if (d.status === 'anulowany') { doc.font('b').fontSize(11).fillColor('#b3261e').text(`DOKUMENT ANULOWANY: ${d.cancel_reason}`).fillColor(INK).moveDown(0.6); }
    label(doc, 'Pozycje');
    table(doc, [{ t: 'Lp.', w: 0.07 }, { t: 'Oznaczenie', w: 0.25 }, { t: 'Nazwa', w: 0.48 }, { t: 'Ilość', w: 0.2, align: 'right' }],
      d.lines.map((l, i) => [String(i + 1), l.symbol, l.name, qtyPl(l.qty, l.unit)]));
    if (d.note) { label(doc, 'Uwagi'); para(doc, d.note); }
    if (d.kind === 'WYD') para(doc, 'Pracownik potwierdza odbiór wymienionego materiału powierzonego przez zleceniodawcę i zobowiązuje się do jego rozliczenia (montaż albo zwrot na magazyn projektu).');
    const sig = { WYD: ['Wydał (magazyn MXT)', 'Odebrał (pracownik)'], ZWR: ['Zwrócił (pracownik)', 'Przyjął (magazyn MXT)'], ZUZ: ['Pracownik', 'Zatwierdził (MXT)'],
      PRZ: ['Przekazał (zleceniodawca)', 'Przyjął (magazyn MXT)'], ZWZ: ['Wydał (magazyn MXT)', 'Odebrał (zleceniodawca)'], KOR: ['Sporządził', 'Zatwierdził'] }[d.kind];
    signatures(doc, sig[0], sig[1]);
    footer(doc, `MXT · magazyn materiału powierzonego · ${d.number}`);
  });
}

// Raport tygodniowy (okres): wydania wg pracownika, pozostałe ruchy, stan na koniec okresu – dla zleceniodawcy.
function mpWeekly(r) {
  return make({ title: `Raport wydań ${r.customer.name} ${r.from} – ${r.to}` }, doc => {
    const sec = t => { if (doc.y > doc.page.height - 130) doc.addPage(); label(doc, t); };   // nagłówek sekcji nie zostaje sam na dole strony
    header(doc, 'RAPORT WYDAŃ MATERIAŁU', '', new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Warsaw' }).format(new Date()), 'podzielniki-i-montaze');
    twoCols(doc, [['Zleceniodawca', r.customer.name], ['Okres', `${dpl(r.from)} – ${dpl(r.to)}`]],
      [['Projekty', r.projects.map(p => p.number).join(', ') || '–'], ['Wygenerowano', new Date().toLocaleString('pl-PL', { timeZone: 'Europe/Warsaw' })]]);
    for (const p of r.projects) {
      const mv = r.moves.filter(m => m.project_id === p.id), st = r.stock.items.filter(x => x.project_id === p.id);
      if (!mv.length && !st.length) continue;
      if (doc.y > doc.page.height - 200) doc.addPage();
      doc.font('b').fontSize(12).fillColor(INK).text(`${p.number} – ${p.title}`).moveDown(0.4);
      const wyd = mv.filter(m => m.kind === 'WYD');
      sec(`Wydania pracownikom (${wyd.length})`);
      if (wyd.length) {
        table(doc, [{ t: 'Data', w: 0.1 }, { t: 'Dokument', w: 0.15 }, { t: 'Pracownik', w: 0.2 }, { t: 'Oznaczenie', w: 0.15 }, { t: 'Nazwa', w: 0.28 }, { t: 'Ilość', w: 0.12, align: 'right' }],
          wyd.map(m => [dpl(m.doc_date), m.number, m.worker, m.symbol, m.name, qtyPl(m.qty, m.unit)]));
        // Suma wydań wg pracownika i pozycji
        const sum = {};
        for (const m of wyd) { const k = m.worker + '|' + m.symbol; sum[k] = sum[k] || { worker: m.worker, symbol: m.symbol, name: m.name, unit: m.unit, qty: 0 }; sum[k].qty += m.qty; }
        sec('Suma wydań wg pracownika');
        table(doc, [{ t: 'Pracownik', w: 0.3 }, { t: 'Oznaczenie', w: 0.2 }, { t: 'Nazwa', w: 0.32 }, { t: 'Ilość', w: 0.18, align: 'right' }],
          Object.values(sum).map(x => [x.worker, x.symbol, x.name, qtyPl(x.qty, x.unit)]));
      } else para(doc, 'Brak wydań w tym okresie.');
      const other = mv.filter(m => m.kind !== 'WYD');
      if (other.length) {
        sec('Pozostałe ruchy');
        table(doc, [{ t: 'Data', w: 0.1 }, { t: 'Rodzaj', w: 0.2 }, { t: 'Dokument', w: 0.15 }, { t: 'Oznaczenie', w: 0.15 }, { t: 'Pracownik / dok. zleceniodawcy', w: 0.28 }, { t: 'Ilość', w: 0.12, align: 'right' }],
          other.map(m => [dpl(m.doc_date), MP_KIND[m.kind], m.number, m.symbol, m.worker || m.ext_no || '–', qtyPl(m.qty, m.unit)]));
      }
      sec(`Stan na ${dpl(r.to)}`);
      table(doc, [{ t: 'Oznaczenie', w: 0.16 }, { t: 'Nazwa', w: 0.28 }, { t: 'Przyjęto', w: 0.14, align: 'right' }, { t: 'Na magazynie', w: 0.14, align: 'right' }, { t: 'U pracowników', w: 0.14, align: 'right' }, { t: 'Zużyto', w: 0.14, align: 'right' }],
        st.map(x => [x.symbol, x.name, qtyPl(x.przyjeto, x.unit), qtyPl(x.magazyn, x.unit), qtyPl(x.u_pracownikow, x.unit), qtyPl(x.zuzyto, x.unit)]));
      doc.moveDown(0.6);
    }
    if (!r.moves.length && !r.stock.items.length) para(doc, 'Brak ruchów i stanów materiału dla wybranego zleceniodawcy.');
    footer(doc, `MXT · raport wydań materiału powierzonego · ${r.customer.name} · ${dpl(r.from)} – ${dpl(r.to)}`);
  }, { landscape: true });
}

module.exports = { workProtocol, offer, exportDoc, certificate, report, mpDoc, mpWeekly, fmt, EXPORT_TITLES };
