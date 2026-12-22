'use strict';
// Moduły odłożone na później: kod, dane i API zostają, ale aplikacja nigdzie ich nie pokazuje (menu, adresy, wyszukiwarka, listy działów, agenci).
// Decyzja właściciela z 22.12.2026: Części samochodowe (Express Parts) i GHOST wracają w drugiej połowie 2027 r.
// Włączenie z powrotem: usuń nazwę modułu z listy poniżej albo ustaw zmienną UKRYTE_MODULY (pusta = pokaż wszystko).
const DEFAULT = 'czesci,ghost';
const list = String(process.env.UKRYTE_MODULY === undefined ? DEFAULT : process.env.UKRYTE_MODULY).split(',').map(x => x.trim()).filter(Boolean);
const DEPTS = { czesci: 'sprzedaz-czesci-i-eksport' };   // moduł → dział w bazie

const hidden = key => list.includes(key);
const hiddenDepts = list.map(k => DEPTS[k]).filter(Boolean);
const deptHidden = id => hiddenDepts.includes(id);

module.exports = { list, hidden, hiddenDepts, deptHidden };
