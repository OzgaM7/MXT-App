'use strict';
// Szyfrowanie end-to-end Komunikatora. Kryptografia: biblioteka matrix-sdk-crypto (Olm/Megolm, ta sama co w kliencie Element) – ten plik
// tylko łączy ją z serwerem MXT. Zasady:
//  • wiadomości i pliki są szyfrowane tutaj, przed wysłaniem; gdy szyfrowanie zawiedzie, nic nie jest wysyłane (brak wersji jawnej),
//  • klucze dostają wyłącznie urządzenia potwierdzone przez ich właściciela (podpis tożsamości sprawdzany lokalnie),
//  • zmiana składu rozmowy albo urządzeń = nowy klucz sesji; w rozmowie 1:1 odbiorcą nigdy nie jest nikt poza dwiema osobami,
//  • klucze lokalne leżą w zaszyfrowanej bazie przeglądarki (IndexedDB), a ich kopia na serwerze jest zaszyfrowana kluczem użytkownika.
// Plik działa też w Node (testy wielu urządzeń) – dlatego wszystko, co zależy od przeglądarki, dostaje z zewnątrz.
(root => {
  const te = new TextEncoder(), td = new TextDecoder();
  const b64 = u => { let s = ''; for (let i = 0; i < u.length; i += 8192) s += String.fromCharCode(...u.subarray(i, i + 8192)); return btoa(s); };
  const unb64 = s => Uint8Array.from(atob(s), c => c.charCodeAt(0));
  const B32 = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';   // alfabet Crockforda: bez liter I, L, O, U
  const blad = (m, kod) => Object.assign(new Error(m), { kod });

  // ---------- kod odzyskiwania: 160 bitów losowości, serwer go nie zna ----------
  function nowyKod() {
    const b = root.crypto.getRandomValues(new Uint8Array(20)); let bits = 0, n = 0, out = '';
    for (const x of b) { bits = (bits << 8) | x; n += 8; while (n >= 5) { n -= 5; out += B32[(bits >> n) & 31]; } bits &= (1 << n) - 1; }
    return out.match(/.{4}/g).join('-');
  }
  const czysty = k => String(k || '').toUpperCase().replace(/O/g, '0').replace(/[IL]/g, '1').replace(/[^0-9A-Z]/g, '');
  async function kluczZKodu(kod, sol, uzycie) {
    const k = czysty(kod); if (k.length !== 32) throw blad('Kod odzyskiwania ma 32 znaki.', 'kod');
    const base = await root.crypto.subtle.importKey('raw', te.encode(k), 'HKDF', false, ['deriveKey']);
    return root.crypto.subtle.deriveKey({ name: 'HKDF', hash: 'SHA-256', salt: sol, info: te.encode('MXT komunikator – odzyskiwanie v1') }, base, { name: 'AES-GCM', length: 256 }, false, [uzycie]);
  }

  class Silnik {
    /** env: { me, api(metoda, sciezka, dane, naglowki), wyslijPlik(sciezka, bajty, naglowki), pobierzPlik(sciezka, naglowki), lib, pamiec, baza(nazwa|null), stan(co), usunBaze(nazwa) } */
    constructor(env) { this.env = env; this.me = env.me; this.q = Promise.resolve(); this.faza = 'start'; this.od = 0; this.zmienione = new Map(); this.tasma = new Map(); this.L = env.lib; }
    // Operacje na kluczach idą pojedynczo.
    kolejka(fn) { const p = this.q.then(fn, fn); this.q = p.catch(() => {}); return p; }
    uid(id) { return new this.L.UserId(`@${id}:mxt`); }
    rid(id) { return new this.L.RoomId(`!${id}:mxt`); }
    nagl() { return this.urz ? { 'X-Mxt-Urzadzenie': `${this.urz.id}.${this.urz.token}` } : {}; }
    api(m, p, d) { return this.env.api(m, 'czat/e2e/' + p, d, this.nagl()); }
    ustaw(f) { if (this.faza !== f) { this.faza = f; if (this.env.stan) this.env.stan(f); } }

    // ---------- start ----------
    /** Zwraca fazę: gotowy / niepotwierdzone / zablokowany. odblokuj: { pin } albo { odpowiedz } (biometria). */
    start(odblokuj) { return this.kolejka(() => this._start(odblokuj)); }
    async _start(odblokuj, raz) {
      const P = this.env.pamiec, k = 'mxt-e2e:' + this.me;
      this.urz = JSON.parse(P.get(k) || 'null');
      let st = await this.api('GET', 'stan');
      if (this.urz && !st.urzadzenie) { await this._zapomnij(); st = await this.api('GET', 'stan'); }   // urządzenie usunięte zdalnie
      this.info = st; let klucz;
      if (!this.urz) {
        if (st.blokada.pin || st.blokada.biometria) { if (!odblokuj) { this.nowe = true; this.ustaw('zablokowany'); return this.faza; } }
        const n = await this.api('POST', 'urzadzenie', {}); this.urz = { id: n.device_id, token: n.token }; klucz = n.klucz; P.set(k, JSON.stringify(this.urz));
        if (st.blokada.pin || st.blokada.biometria) { try { klucz = (await this.api('POST', 'odblokuj', odblokuj)).klucz; } catch (e) { await this.api('DELETE', 'urzadzenia/' + this.urz.id).catch(() => {}); await this._zapomnij(); throw e; } }
      } else {
        try { klucz = (await this.api('POST', 'odblokuj', odblokuj || {})).klucz; }
        catch (e) { if (e.kod === 'blokada' && !odblokuj) { this.ustaw('zablokowany'); return this.faza; } throw e; }
      }
      const h = await this.env.baza('mxt-e2e-' + this.urz.id, unb64(klucz)), L = this.L;
      this.m = await L.OlmMachine.initFromStore(this.uid(this.me), new L.DeviceId(this.urz.id), h);
      this.m.roomKeyRequestsEnabled = false; this.m.roomKeyForwardingEnabled = false;
      this.od = +(P.get('mxt-e2e-od:' + this.urz.id) || 0); this.ack = +(P.get('mxt-e2e-ack:' + this.urz.id) || 0);
      try { await this._pompa(); } catch (e) {
        // Lokalna baza zniknęła (np. wyczyszczone dane przeglądarki), a urządzenie zostało na serwerze: rejestrujemy nowe.
        if (e.kod !== 'urzadzenie' || raz) throw e;
        await this.api('DELETE', 'urzadzenia/' + this.urz.id).catch(() => {}); await this._zapomnij(); return this._start(odblokuj, true);
      }
      if (!st.tozsamosc) await this._tozsamosc();
      await this._sync(); await this._faza(); return this.faza;
    }
    async _tozsamosc() {
      const b = await this.m.bootstrapCrossSigning(true);
      if (b.uploadKeysRequest) await this._wyslij(b.uploadKeysRequest);
      try { await this.api('POST', 'tozsamosc', JSON.parse(b.uploadSigningKeysRequest.body)); }
      catch (e) { if (e.kod !== 'tozsamosc') throw e; this.info = await this.api('GET', 'stan'); return; }   // w tej samej chwili skonfigurowano inne urządzenie
      await this._wyslij(b.uploadSignaturesRequest);
    }
    async _zapomnij() {
      if (this.m) { try { this.m.close(); } catch (e) { /* już zamknięta */ } this.m = null; }
      const u = this.urz; this.urz = null; this.env.pamiec.del('mxt-e2e:' + this.me);
      if (u) { this.env.pamiec.del('mxt-e2e-od:' + u.id); this.env.pamiec.del('mxt-e2e-ack:' + u.id); await this.env.usunBaze('mxt-e2e-' + u.id).catch(() => {}); }
    }
    /** Zamknięcie (blokada czatu, inna karta, wylogowanie): klucze znikają z pamięci, zostaje zaszyfrowana baza. */
    zamknij(f = 'zamkniety') { return this.kolejka(async () => { if (this.m) { try { this.m.close(); } catch (e) { /* już zamknięta */ } this.m = null; } this.ustaw(f); }); }
    async _faza() {
      const s = await this.m.crossSigningStatus(), ok = s.hasSelfSigning && s.hasMaster;
      if (ok) {
        const st = this.info = await this.api('GET', 'stan'), own = await this.m.getIdentity(this.uid(this.me));
        // Klucze prywatne muszą odpowiadać tożsamości widocznej na serwerze.
        if (!own || !own.isVerified()) { this.ustaw('niepotwierdzone'); return; }
        if (!st.urzadzenie.potwierdzone) { const d = await this.m.getDevice(this.uid(this.me), new this.L.DeviceId(this.urz.id)); if (d) await this._wyslij(await d.verify()); await this._sync(); }
        await this._kopia(); this.ustaw('gotowy');
      } else this.ustaw('niepotwierdzone');
    }

    // ---------- żądania biblioteki → serwer ----------
    async _wyslij(r) {
      const T = this.L.RequestType, b = r.body ? JSON.parse(r.body) : {}; let res = {};
      if (r.type === T.KeysUpload) res = await this.api('POST', 'klucze', b);
      else if (r.type === T.KeysQuery) res = await this.api('POST', 'zapytanie', b);
      else if (r.type === T.KeysClaim) res = await this.api('POST', 'pobierz', b);
      else if (r.type === T.ToDevice) await this.api('POST', 'przesylki', { typ: r.event_type, messages: b.messages });
      else if (r.type === T.SignatureUpload || (r.type === undefined && !r.event_type)) res = await this.api('POST', 'podpisy', b);
      else if (r.type === T.KeysBackup) res = await this.api('PUT', 'kopia/klucze?version=' + encodeURIComponent(r.version), b);
      else throw blad('Nieznana operacja na kluczach.');
      if (r.id && r.type !== undefined) await this.m.markRequestAsSent(r.id, r.type, JSON.stringify(res));
    }
    async _pompa() { for (let i = 0; i < 5; i++) { const l = await this.m.outgoingRequests(); if (!l.length) return; for (const r of l) await this._wyslij(r); } }
    sync() { return this.kolejka(async () => { if (!this.m) return; const n = await this._sync(); if (this.faza === 'niepotwierdzone') await this._poPotwierdzeniu(); return n; }); }
    async _sync() {
      const L = this.L; let n = 0;
      for (let i = 0; i < 20; i++) {
        const r = await this.api('POST', 'sync', { od: this.od, ack: this.ack });
        await this.m.updateTrackedUsers(r.osoby.map(x => this.uid(x)));
        await this.m.receiveSyncChanges(JSON.stringify(r.przesylki.map(({ id, ...x }) => x)), new L.DeviceLists(r.zmiany.map(x => this.uid(x))), new Map([['signed_curve25519', r.otk]]), new Set(r.zapas ? ['signed_curve25519'] : []), this._zaufanie());
        n += r.przesylki.length; this.od = r.od; if (r.przesylki.length) this.ack = r.przesylki[r.przesylki.length - 1].id;
        this.env.pamiec.set('mxt-e2e-od:' + this.urz.id, String(this.od)); this.env.pamiec.set('mxt-e2e-ack:' + this.urz.id, String(this.ack));
        await this._pompa();
        for (const p of r.paczki) n += await this._odbierzHistorie(p);
        if (!r.wiecej) break;
      }
      if (this.faza === 'gotowy') await this._kopiujKlucze();
      if (n && this.env.nowe) this.env.nowe();
      return n;
    }
    // Historia z kopii kluczy lub paczki jest odczytywana, ale oznaczana (nie da się już sprawdzić urządzenia nadawcy).
    _zaufanie() { return new this.L.DecryptionSettings(this.L.TrustRequirement.CrossSignedOrLegacy); }

    // ---------- szyfrowanie ----------
    /** Szyfruje treść dla odbiorców rozmowy. Rzuca wyjątek zamiast zwrócić cokolwiek niezaszyfrowanego. */
    szyfruj(pokoj, tresc, odbiorcy) { return this.kolejka(() => this._szyfruj(pokoj, tresc, odbiorcy)); }
    async _szyfruj(p, tresc, odbiorcy) {
      if (this.faza !== 'gotowy' || !this.m) throw blad('Szyfrowanie nie jest gotowe. Wiadomość nie została wysłana.', 'szyfrowanie');
      let ids = [...new Set(odbiorcy)];
      if (p.peer) { const obcy = ids.filter(x => x !== this.me && x !== p.peer); if (obcy.length) throw blad('Serwer podał nieoczekiwanego odbiorcę rozmowy prywatnej. Wiadomość nie została wysłana.', 'odbiorcy'); }
      if (!ids.includes(this.me)) throw blad('Nie uczestniczysz już w tej rozmowie.', 'odbiorcy');
      const L = this.L, us = () => ids.map(x => this.uid(x));
      await this.m.updateTrackedUsers(us()); await this._pompa();
      const zmiana = [], bez = [];
      for (const id of ids) { if (id === this.me) continue; const i = await this.m.getIdentity(this.uid(id)); if (!i) bez.push(id); else if (i.identityNeedsUserApproval() || i.hasVerificationViolation()) zmiana.push(id); }
      if (p.peer && bez.length) throw blad('Ta osoba nie uruchomiła jeszcze szyfrowanego komunikatora. Będzie można do niej napisać, gdy zaloguje się do aplikacji.', 'brak-kluczy');
      if (zmiana.length) throw Object.assign(blad('Zmieniły się klucze bezpieczeństwa rozmówcy.', 'zmiana-kluczy'), { osoby: zmiana });
      const c = await this.m.getMissingSessions(us()); if (c) await this._wyslij(c);
      const s = new L.EncryptionSettings(); s.sharingStrategy = L.CollectStrategy.identityBasedStrategy();
      s.historyVisibility = p.strefa === 'firmowa' ? L.HistoryVisibility.Shared : L.HistoryVisibility.Joined;
      for (const r of await this.m.shareRoomKey(this.rid(p.id), us(), s)) await this._wyslij(r);
      const out = JSON.parse(await this.m.encryptRoomEvent(this.rid(p.id), 'mxt.v1', JSON.stringify({ v: 1, r: p.id, ...tresc })));
      if (out.algorithm !== 'm.megolm.v1.aes-sha2' || !out.ciphertext) throw blad('Szyfrowanie nie powiodło się. Wiadomość nie została wysłana.', 'szyfrowanie');
      return out;
    }
    /** Szyfruje i wysyła. Gdy w międzyczasie zmienił się skład lub urządzenia, szyfruje ponownie nowym kluczem. */
    async wyslij(p, tresc, opcje = {}) {
      const txn = opcje.txn || root.crypto.randomUUID(), typ = opcje.typ || 'wiadomosc';
      for (let i = 0; ; i++) {
        const u = await this.env.api('GET', `czat/pokoje/${p.id}/uklad`, undefined, this.nagl());
        await this.sync();
        const c = await this.szyfruj({ ...p, strefa: u.strefa }, { t: typ, txn, ...(opcje.cel ? { cel: opcje.cel } : {}), ...(opcje.raz ? { raz: true } : {}), ...tresc }, u.odbiorcy);
        try {
          const e = await this.env.api('POST', `czat/pokoje/${p.id}/wiadomosci`, { typ, txn, cel: opcje.cel, tresc: c, uklad: u.uklad, wazna: opcje.wazna, raz: opcje.raz, pliki: opcje.pliki }, this.nagl());
          this.kolejka(() => this._kopiujKlucze()).catch(() => {}); return e;
        } catch (e) { if (e.kod !== 'uklad' || i >= 4) throw e; }
      }
    }
    /** Odszyfrowanie zdarzenia: { tresc, znak } albo { blad }. znak: '' – pewne, 'kopia' – klucz z kopii lub paczki historii. */
    async odszyfruj(pokoj, e) {
      if (!this.m) return { blad: 'zamkniety' };
      try {
        const r = await this.m.decryptRoomEvent(JSON.stringify({ type: 'm.room.encrypted', event_id: '$' + e.id, sender: `@${e.od}:mxt`, origin_server_ts: +new Date(e.at) || 0, room_id: `!${pokoj}:mxt`, content: e.tresc }), this.rid(pokoj), this._zaufanie());
        const c = JSON.parse(r.event).content;
        // Serwer nie może przenieść szyfrogramu do innej rozmowy, pod inną wiadomość ani powtórzyć go jako nowego.
        if (c.r !== pokoj || c.t !== e.typ || c.txn !== e.txn || (c.cel || undefined) !== (e.cel || undefined)) return { blad: 'niezgodna' };
        const s = r.shieldState(false), kod = s.code, K = this.L.ShieldStateCode;
        return { tresc: c, znak: kod === K.VerificationViolation || kod === K.MismatchedSender ? 'uwaga' : kod === K.AuthenticityNotGuaranteed || kod === K.UnknownDevice ? 'kopia' : '' };
      } catch (x) { return { blad: x && x.code === this.L.DecryptionErrorCode.MissingRoomKey || x && x.code === this.L.DecryptionErrorCode.UnknownMessageIndex ? 'brak-klucza' : 'nieczytelna' }; }
    }
    szyfrujPlik(bajty) { const x = this.L.Attachment.encrypt(bajty), info = x.mediaEncryptionInfo; return { dane: x.encryptedData, info }; }
    odszyfrujPlik(bajty, info) { return this.L.Attachment.decrypt(new this.L.EncryptedAttachment(bajty, info)); }   // sprawdza też skrót pliku
    async wyslijPlik(pokoj, bajty) { const x = this.szyfrujPlik(bajty), r = await this.env.wyslijPlik(`czat/pokoje/${pokoj}/pliki`, x.dane, this.nagl()); return { id: r.id, i: x.info }; }
    async pobierzPlik(id, info) { return this.odszyfrujPlik(await this.env.pobierzPlik('czat/pliki/' + id, this.nagl()), info); }

    // ---------- tożsamość rozmówców ----------
    /** Zapamiętuje nowe klucze osoby po świadomym potwierdzeniu. */
    zaakceptuj(id) { return this.kolejka(async () => { const i = await this.m.getIdentity(this.uid(id)); if (!i) return; if (i.hasVerificationViolation()) await i.withdrawVerification(); await i.pinCurrentMasterKey(); }); }
    /** Kod bezpieczeństwa rozmowy 1:1 (60 cyfr): u obu osób musi być taki sam. */
    async kodRozmowy(id) {
      const kl = async x => { const i = await this.m.getIdentity(this.uid(x)); return i && Object.values(JSON.parse(i.masterKey).keys)[0]; };
      const a = await kl(this.me), b = await kl(id); if (!a || !b) return null;
      const h = new Uint8Array(await root.crypto.subtle.digest('SHA-512', te.encode('MXT kod rozmowy v1|' + [this.me + a, id + b].sort().join('|'))));
      let out = []; for (let i = 0; i < 12; i++) out.push(String(((h[i * 5] * 2 ** 32) + (h[i * 5 + 1] << 24 >>> 0) + (h[i * 5 + 2] << 16) + (h[i * 5 + 3] << 8) + h[i * 5 + 4]) % 100000).padStart(5, '0'));
      return out;
    }

    // ---------- kopia kluczy (historia na nowych urządzeniach) ----------
    async _kopia() {
      const st = this.info, bk = await this.m.getBackupKeys(), L = this.L; let key = bk.decryptionKeyBase64 ? L.BackupDecryptionKey.fromBase64(bk.decryptionKeyBase64) : null;
      if (!st.kopia) {
        if (!key) key = L.BackupDecryptionKey.createRandomKey();
        const v = String((await this.api('POST', 'kopia', { public_key: key.megolmV1PublicKey.publicKeyBase64 })).version); await this.m.saveBackupDecryptionKey(key, v);
        await this.m.enableBackupV1(key.megolmV1PublicKey.publicKeyBase64, v); st.kopia = { version: +v, public_key: key.megolmV1PublicKey.publicKeyBase64 };
      } else {
        if (!key) for (const s of await this.m.getSecretsFromInbox('m.megolm_backup.v1')) { const x = L.BackupDecryptionKey.fromBase64(s); if (x.megolmV1PublicKey.publicKeyBase64 === st.kopia.public_key) key = x; }
        if (!key || key.megolmV1PublicKey.publicKeyBase64 !== st.kopia.public_key) return false;   // klucz kopii przyjdzie z innego urządzenia
        const v = String(st.kopia.version), nowy = !bk.decryptionKeyBase64;
        if (nowy) { await this.m.saveBackupDecryptionKey(key, v); await this.m.deleteSecretsFromInbox('m.megolm_backup.v1'); }
        if (!await this.m.isBackupEnabled()) await this.m.enableBackupV1(st.kopia.public_key, v);
        if (nowy || this.env.pamiec.get('mxt-e2e-hist:' + this.urz.id) !== '1') await this._odtworz(st.kopia.public_key === key.megolmV1PublicKey.publicKeyBase64 ? L.BackupDecryptionKey.fromBase64(key.toBase64()) : key, v);
      }
      this.env.pamiec.set('mxt-e2e-hist:' + this.urz.id, '1');
      await this._kopiujKlucze(); return true;
    }
    async _kopiujKlucze() { if (!this.m || !await this.m.isBackupEnabled()) return; for (let i = 0; i < 50; i++) { const r = await this.m.backupRoomKeys(); if (!r) return; await this._wyslij(r); } }
    async _odtworz(key, wersja) {
      let po = '', n = 0;
      do {
        const r = await this.api('GET', 'kopia/klucze?po=' + encodeURIComponent(po)), map = new Map();
        for (const [rid, x] of Object.entries(r.rooms)) {
          const m = new Map();
          for (const [sid, s] of Object.entries(x.sessions)) try { m.set(sid, JSON.parse(key.decryptV1(s.session_data.ephemeral, s.session_data.mac, s.session_data.ciphertext))); } catch (e) { /* uszkodzony wpis kopii */ }
          map.set(new this.L.RoomId(rid), m);
        }
        n += (await this.m.importBackedUpRoomKeys(map, () => {}, wersja)).importedCount; po = r.po;
      } while (po);
      return n;
    }

    // ---------- kod odzyskiwania ----------
    /** Nowy kod: szyfruje klucze konta i zapisuje na serwerze tylko szyfrogram. Zwraca kod do zapisania przez użytkownika. */
    utworzKod() { return this.kolejka(async () => {
      if (this.faza !== 'gotowy') throw blad('Najpierw potwierdź to urządzenie.');
      const kod = nowyKod(), sol = root.crypto.getRandomValues(new Uint8Array(16)), iv = root.crypto.getRandomValues(new Uint8Array(12)), sekrety = (await (await this.m.exportSecretsBundle())).to_json();
      if (!sekrety.backup) throw blad('Kopia kluczy nie jest jeszcze gotowa. Spróbuj za chwilę.');
      const dane = new Uint8Array(await root.crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: te.encode(this.me) }, await kluczZKodu(kod, sol, 'encrypt'), te.encode(JSON.stringify(sekrety))));
      await this.api('PUT', 'odzyskiwanie', { blob: { v: 1, sol: b64(sol), iv: b64(iv), dane: b64(dane) } });
      this.info.odzyskiwanie = new Date().toISOString(); return kod;
    }); }
    odzyskaj(kod) { return this.kolejka(async () => {
      const { blob } = await this.api('GET', 'odzyskiwanie'); let j;
      const k = await kluczZKodu(kod, unb64(blob.sol), 'decrypt');
      try { j = JSON.parse(td.decode(await root.crypto.subtle.decrypt({ name: 'AES-GCM', iv: unb64(blob.iv), additionalData: te.encode(this.me) }, k, unb64(blob.dane)))); } catch (e) { throw blad('Nieprawidłowy kod odzyskiwania.', 'kod'); }
      await this.m.importSecretsBundle(this.L.SecretsBundle.from_json(j)); await this._pompa();
      const d = await this.m.getDevice(this.uid(this.me), new this.L.DeviceId(this.urz.id)); await this._wyslij(await d.verify());
      await this._sync(); await this._faza(); if (this.faza !== 'gotowy') throw blad('Ten kod dotyczy poprzednich kluczy konta. Użyj najnowszego kodu.', 'kod');
      return this.faza;
    }); }

    // ---------- potwierdzanie nowego urządzenia (porównanie symboli) ----------
    /** Nowe urządzenie prosi pozostałe o potwierdzenie. */
    popros() { return this.kolejka(async () => { await this._anuluj(); const own = await this.m.getIdentity(this.uid(this.me)); if (!own) throw blad('Brak kluczy konta.'); const [v, r] = await own.requestVerification([this.L.VerificationMethod.SasV1]); await this._wyslij(r); this.ver = v; this.wyslana = true; this.sas = null; return true; }); }
    /** Stan bieżącego potwierdzania dla obu stron: null / { etap: 'czeka' | 'prosba' | 'symbole' | 'potwierdzone' | 'gotowe' | 'anulowane', symbole }. Wołane po każdej synchronizacji. */
    potwierdzanie() { return this.kolejka(async () => {
      if (!this.m) return null;
      if (!this.ver) this.ver = this.m.getVerificationRequests(this.uid(this.me)).find(x => !x.weStarted() && !x.isPassive() && !x.isCancelled() && !x.isDone() && !x.timedOut()) || null;
      const v = this.ver; if (!v) return null;
      if (v.isCancelled() || v.timedOut()) { this.ver = this.sas = null; return { etap: 'anulowane' }; }
      if (v.isPassive()) { this.ver = this.sas = null; return null; }   // potwierdza inne urządzenie
      if (v.isReady() && this.wyslana && !this.sas) { const x = await v.startSas(); if (x) { this.sas = x[0]; await this._wyslij(x[1]); } }
      if (!this.sas) { const x = v.getVerification(); if (x) { this.sas = x; const r = x.accept && x.accept(); if (r) await this._wyslij(r); } }
      const s = this.sas;
      if (s && s.isCancelled()) { this.ver = this.sas = null; return { etap: 'anulowane' }; }
      if (v.isDone() || (s && s.isDone())) { const mine = this.wyslana; this.ver = this.sas = null; this.wyslana = false; if (mine) this.czekaNaSekrety = true; await this._pompa(); return { etap: 'gotowe' }; }
      const e = s && s.emojiIndex(); if (e) return { etap: s.haveWeConfirmed() ? 'potwierdzone' : 'symbole', symbole: [...e], znaki: s.emoji().map(x => x.symbol) };
      return { etap: this.wyslana || v.isReady() ? 'czeka' : 'prosba', urzadzenie: v.otherDeviceId && v.otherDeviceId.toString() };
    }); }
    przyjmij() { return this.kolejka(async () => { const r = this.ver && this.ver.acceptWithMethods([this.L.VerificationMethod.SasV1]); if (r) await this._wyslij(r); }); }
    symboleZgodne() { return this.kolejka(async () => { if (this.sas) for (const r of await this.sas.confirm()) await this._wyslij(r); }); }
    anulujPotwierdzanie() { return this.kolejka(() => this._anuluj()); }
    async _anuluj() { const v = this.ver; this.ver = this.sas = null; this.wyslana = false; if (v && !v.isDone() && !v.isCancelled()) { const r = v.cancel(); if (r) await this._wyslij(r).catch(() => {}); } }
    // Po potwierdzeniu nowe urządzenie dostaje od starego (zaszyfrowane) klucze konta i klucz kopii historii.
    async _poPotwierdzeniu() {
      const own = await this.m.getIdentity(this.uid(this.me)); if (!own || !own.isVerified()) return;
      const s = await this.m.crossSigningStatus();
      if (!s.hasSelfSigning || (this.info.kopia && !(await this.m.getBackupKeys()).decryptionKeyBase64 && !(await this.m.getSecretsFromInbox('m.megolm_backup.v1')).size)) { await this.m.requestMissingSecretsIfNeeded(); await this._pompa(); }
      if ((await this.m.crossSigningStatus()).hasSelfSigning) await this._faza();
      if (this.faza === 'gotowy' && this.info.kopia && !(await this.m.getBackupKeys()).decryptionKeyBase64) this.czekaNaKopie = true;
    }
    /** Klucz kopii bywa dostarczany chwilę po potwierdzeniu – dokończenie odtwarzania historii. */
    dokonczHistorie() { return this.kolejka(async () => { if (this.faza !== 'gotowy' || !this.czekaNaKopie) return false; const ok = await this._kopia(); if (ok) { this.czekaNaKopie = false; if (this.env.nowe) this.env.nowe(); } return ok; }); }

    // ---------- wcześniejsze ustalenia w kanałach firmowych ----------
    /** Przekazuje klucze historii nowym uczestnikom rozmów firmowych (zaszyfrowane, od urządzenia do urządzenia). */
    przekazHistorie() { return this.kolejka(async () => {
      if (this.faza !== 'gotowy') return 0; let n = 0;
      for (const x of await this.api('GET', 'historia')) {
        if (!(await this.api('POST', 'historia', { co: 'wez', pokoj: x.pokoj, osoba: x.osoba })).ok) continue;
        try {
          await this.m.updateTrackedUsers([this.uid(x.osoba)]); await this._pompa();
          const c = await this.m.getMissingSessions([this.uid(x.osoba)]); if (c) await this._wyslij(c);
          const b = await this.m.buildRoomKeyBundle(this.rid(x.pokoj)); if (!b) continue;
          const info = b.mediaEncryptionInfo, f = await this.env.wyslijPlik(`czat/pokoje/${x.pokoj}/pliki?dla=${x.osoba}`, b.encryptedData, this.nagl());
          for (const r of await this.m.shareRoomKeyBundleData(this.uid(x.osoba), this.rid(x.pokoj), 'mxt://' + f.id, info, this.L.CollectStrategy.identityBasedStrategy())) await this._wyslij(r);
          await this.api('POST', 'historia', { co: 'wyslana', pokoj: x.pokoj, osoba: x.osoba }); n++;
        } catch (e) { if (this.env.log) this.env.log('historia', e); }
      }
      return n;
    }); }
    async _odbierzHistorie(p) {
      if (this.faza !== 'gotowy') return 0;
      try {
        const d = await this.m.getReceivedRoomKeyBundleData(this.rid(p.pokoj), this.uid(p.od)); if (!d || d.url !== 'mxt://' + p.id) return 0;
        await this.m.receiveRoomKeyBundle(d, await this.env.pobierzPlik('czat/pliki/' + p.id, this.nagl()));
        await this.api('POST', 'historia', { co: 'odebrana', pokoj: p.pokoj }); return 1;
      } catch (e) { if (this.env.log) this.env.log('paczka', e); return 0; }
    }
    poprosHistorie(pokoj) { return this.api('POST', 'historia', { co: 'popros', pokoj }); }
    /** Nowe klucze konta, gdy nie ma ani innego urządzenia, ani kodu. Serwer wymaga potwierdzenia hasłem. */
    resetuj() { return this.kolejka(async () => { await this.api('POST', 'reset', {}); await this._zapomnij(); return this._start(); }); }
  }

  const api = { Silnik, nowyKod, b64, unb64 };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.MXT_E2E = api;
})(globalThis);
