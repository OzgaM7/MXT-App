'use strict';
// Spis wszystkich tras API (metoda + ścieżka) odczytany z prawdziwych routerów Express – do sprawdzenia, że każda trasa
// jest przypisana do obszaru i czynności w lib/dostep.js (niesklasyfikowana trasa = odmowa).
const express = require('express');
const orig = express.Router;
express.Router = function (...a) {
  const r = orig.apply(express, a); r.__t = [];
  for (const m of ['get', 'post', 'put', 'patch', 'delete']) { const f = r[m].bind(r); r[m] = (p, ...h) => { for (const x of [].concat(p)) r.__t.push([m.toUpperCase(), x]); return f(p, ...h); }; }
  const use = r.use.bind(r);
  r.use = (p, ...h) => { if (typeof p === 'string') for (const x of h) if (x && x.__t) r.__t.push(['USE', p, x]); return use(p, ...h); };
  return r;
};
const flat = (r, base = '') => r.__t.flatMap(([m, p, sub]) => m === 'USE' ? flat(sub, (base + p).replace(/\/+$/, '')) : [[m, (base + p).replace(/\/+$/, '') || '/']]);
module.exports = () => flat(require('../routes/api'));
if (require.main === module) { for (const [m, p] of module.exports()) console.log(m, p); process.exit(0); }
