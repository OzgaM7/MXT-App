'use strict';
// Hierarchia kont. Właściciel: jedno konto, nikt inny go nie zmienia. Konta administratorów, dostęp do finansów, wynagrodzeń
// i decyzji zmienia wyłącznie właściciel albo administrator z pełnymi uprawnieniami (D.full). Zwykły administrator zarządza pozostałymi kontami i nie nada więcej, niż sam ma.
const D = require('./dostep');
const err = (s, m) => Object.assign(new Error(m), { status: s });
const HIGH = ['administrator', 'wlasciciel', 'ksiegowosc', 'rozliczajacy'];   // role z dostępem do pieniędzy albo do wszystkiego

/** Czy zalogowana osoba może zarządzać tym kontem. */
function assertManage(actor, target) {
  if (actor.is_owner) return;
  if (target.is_owner) throw err(403, 'Konto właściciela jest chronione. Zmienia je tylko właściciel.');
  if (D.full(actor)) return;
  if (target.role === 'administrator' && target.id !== actor.id) throw err(403, 'Kontami administratorów zarządza właściciel.');
}
/** Zmiana ról: before/after = { role, extra_roles }. */
function assertRoles(actor, target, after) {
  if (target && target.is_owner) { if (after.role !== target.role) throw err(400, 'Konto właściciela zachowuje swoją rolę.'); return; }
  if (D.full(actor)) return;
  const had = target ? [target.role, ...(target.extra_roles || [])] : [], now = [after.role, ...(after.extra_roles || [])];
  if (now.some(r => HIGH.includes(r) && !had.includes(r))) throw err(403, 'Rolę z dostępem do finansów lub administracji nadaje właściciel.');
  if (target && target.id === actor.id && now.some(r => !had.includes(r))) throw err(403, 'Nie możesz rozszerzyć własnych uprawnień.');
}
/** Wyjątek uprawnień dla konta (allow = true / false / null – powrót do roli). */
function assertGrant(actor, target, key, allow) {
  if (!D.validKey(key)) throw err(400, 'Nieznane uprawnienie.');
  if (target.is_owner) throw err(400, 'Właściciel ma wszystkie uprawnienia.');
  if (target.id === actor.id) throw err(403, 'Nie możesz zmieniać własnych uprawnień.');
  if (D.full(actor)) return;
  if (D.ownerOnly(key)) throw err(403, 'Dostęp do finansów, wynagrodzeń i decyzji zmienia tylko właściciel.');
  if (allow && !D.may(actor, ...key.split('.'))) throw err(403, 'Nie możesz nadać uprawnienia, którego nie masz.');
}
const assertOwner = actor => { if (!D.full(actor)) throw err(403, 'Tę operację wykonuje tylko właściciel.'); };

module.exports = { HIGH, assertManage, assertRoles, assertGrant, assertOwner, err };
