'use strict';
// Approval Center – powiadomienia o wnioskach:
// - nowy wniosek: administratorzy (pilny – z oznaczeniem PILNE),
// - decyzja: zgłaszający dostaje odpowiedź (zaakceptowany / odrzucony) z komentarzem administratora.
const { pool } = require('../db');
const { notify } = require('./notify');

const LINK = '/akceptacje';
const money = (a, c) => a == null ? '' : Number(a).toLocaleString('pl-PL', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + ' ' + (c || 'PLN');

async function onCreate(a, actor) {
  if (a.requested_by_type !== 'user' || a.status !== 'oczekuje') return 0;
  const admins = (await pool.query(`SELECT id FROM users WHERE is_active AND role = 'administrator' AND id <> $1`, [actor.id])).rows.map(x => x.id);
  if (!admins.length) return 0;
  const pilny = (a.payload || {}).priorytet === 'pilny';
  const who = actor.full_name || actor.login;
  return notify(admins, {
    kind: 'wniosek.nowy', title: `${pilny ? 'PILNY wniosek' : 'Nowy wniosek'}: ${a.title}`,
    body: [who, money(a.amount, a.currency), String(a.description || '').slice(0, 160)].filter(Boolean).join(' · '),
    link: LINK, related_type: 'approval', related_id: a.id
  });
}

async function onDecision(a, actor) {
  if (a.requested_by_type !== 'user' || String(a.requested_by) === String(actor.id)) return 0;
  const ok = a.status === 'zatwierdzona';
  return notify([a.requested_by], {
    kind: 'wniosek.decyzja', title: `Wniosek ${ok ? 'zaakceptowany' : 'odrzucony'}: ${a.title}`,
    body: [a.decision_note ? `Odpowiedź: ${a.decision_note}` : '', actor.full_name || actor.login].filter(Boolean).join(' · '),
    link: LINK, related_type: 'approval', related_id: a.id
  });
}

module.exports = { onCreate, onDecision };
