'use strict';
// Asystent AI działa przez to samo API co przeglądarka, z sesją osoby, dla której pracuje. Dzięki temu obowiązują go te same
// uprawnienia, walidacja, powiadomienia i rejestr zdarzeń – asystent nie ma żadnych własnych praw do danych.
const { INNER } = require('../bezp/klient');
const PORT = () => +process.env.PORT || 3000;
class ApiError extends Error { constructor(status, msg, sure) { super(msg); this.status = status; this.sure = sure; } }   // sure: na pewno nic nie zapisano

async function call(req, method, path, body) {
  let res;
  try {
    res = await fetch(`http://127.0.0.1:${PORT()}/api/${path}`, { method, redirect: 'error', signal: AbortSignal.timeout(5 * 60 * 1000),
      headers: { Cookie: req.headers.cookie || '', 'User-Agent': 'MXT-Asystent', 'X-MXT-Wew': INNER, 'X-MXT-IP': req.ip || '', ...(body === undefined ? {} : { 'Content-Type': 'application/json' }) },
      body: body === undefined ? undefined : JSON.stringify(body) });
  } catch (e) { throw new ApiError(502, 'Połączenie zostało przerwane.', method === 'GET'); }
  const j = await res.json().catch(() => null);
  if (!res.ok) throw new ApiError(res.status, (j && j.error) || `Błąd ${res.status}`, res.status < 500);
  return j;
}
module.exports = { call, ApiError };
