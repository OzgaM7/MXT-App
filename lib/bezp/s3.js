'use strict';
// Niezależny magazyn kopii zapasowych zgodny z S3 (Cloudflare R2, Backblaze B2, AWS S3 i inne): podpis AWS Signature V4.
// Konfiguracja wyłącznie w zmiennych środowiskowych serwera: BACKUP_S3_ENDPOINT, BACKUP_S3_BUCKET, BACKUP_S3_KEY, BACKUP_S3_SECRET, BACKUP_S3_REGION.
const crypto = require('crypto'), http = require('http'), https = require('https'), fs = require('fs');

const E = process.env, EMPTY = crypto.createHash('sha256').update('').digest('hex');
const configured = () => !!(E.BACKUP_S3_ENDPOINT && E.BACKUP_S3_BUCKET && E.BACKUP_S3_KEY && E.BACKUP_S3_SECRET);
const place = () => { try { return new URL(E.BACKUP_S3_ENDPOINT).hostname; } catch (e) { return ''; } };
const hmac = (k, s) => crypto.createHmac('sha256', k).update(s).digest();
const enc = s => encodeURIComponent(s).replace(/[!'()*]/g, c => '%' + c.charCodeAt(0).toString(16).toUpperCase());

function sign({ method, host, path, headers = {}, sha = EMPTY, region, key, secret, now = new Date() }) {
  const t = now.toISOString().replace(/[:-]|\.\d{3}/g, ''), day = t.slice(0, 8), scope = `${day}/${region}/s3/aws4_request`;
  const h = { ...headers, host, 'x-amz-content-sha256': sha, 'x-amz-date': t }, names = Object.keys(h).map(k => k.toLowerCase()).sort();
  const low = Object.fromEntries(Object.entries(h).map(([k, v]) => [k.toLowerCase(), String(v).trim()]));
  const canon = [method, path.split('/').map(enc).join('/'), '', ...names.map(k => k + ':' + low[k]), '', names.join(';'), sha].join('\n');
  const text = ['AWS4-HMAC-SHA256', t, scope, crypto.createHash('sha256').update(canon).digest('hex')].join('\n');
  const k = hmac(hmac(hmac(hmac('AWS4' + secret, day), region), 's3'), 'aws4_request');
  return { ...h, Authorization: `AWS4-HMAC-SHA256 Credential=${key}/${scope}, SignedHeaders=${names.join(';')}, Signature=${crypto.createHmac('sha256', k).update(text).digest('hex')}` };
}
function request(method, name, { file = null, size = 0, sha = EMPTY } = {}) {
  const base = new URL(E.BACKUP_S3_ENDPOINT), local = ['127.0.0.1', 'localhost'].includes(base.hostname);
  if (base.protocol !== 'https:' && !local) throw new Error('Magazyn kopii musi używać HTTPS.');
  const path = `/${E.BACKUP_S3_BUCKET}/${name}`;
  const headers = sign({ method, host: base.host, path, headers: file ? { 'content-length': size } : {}, sha, region: E.BACKUP_S3_REGION || 'auto', key: E.BACKUP_S3_KEY, secret: E.BACKUP_S3_SECRET });
  return new Promise((ok, no) => {
    const q = (base.protocol === 'https:' ? https : http).request({ method, hostname: base.hostname, port: base.port || undefined, path: path.split('/').map(enc).join('/'), headers, timeout: 5 * 60e3 }, res => {
      if (res.statusCode < 300) return ok(res);
      res.resume(); no(new Error(`Magazyn kopii odpowiedział błędem ${res.statusCode}.`));
    });
    q.on('timeout', () => q.destroy(new Error('Magazyn kopii nie odpowiada.'))); q.on('error', no);
    if (file) fs.createReadStream(file).on('error', no).pipe(q); else q.end();
  });
}
const put = (name, file, size, sha) => request('PUT', name, { file, size, sha }).then(r => { r.resume(); });
const get = name => request('GET', name);
const remove = name => request('DELETE', name).then(r => { r.resume(); });

module.exports = { configured, place, sign, put, get, remove };
