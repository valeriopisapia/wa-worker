#!/usr/bin/env node
'use strict';

// Smoke test for the R2 integration. Does a full round-trip:
//   1. PUT a small buffer
//   2. presignGetUrl()
//   3. HTTP GET that URL and compare bytes
//   4. DELETE the object
//
// Run after setting R2_* vars in .env:
//   node scripts/local/r2-smoke-test.js

const path = require('path');
require('dotenv').config({ path: path.join(__dirname, '..', '..', '.env'), override: true });

const https = require('https');
const crypto = require('crypto');
const r2 = require('../../r2');

function httpGet(url) {
  return new Promise((resolve, reject) => {
    https
      .get(url, (res) => {
        const chunks = [];
        res.on('data', (c) => chunks.push(c));
        res.on('end', () =>
          resolve({ status: res.statusCode, body: Buffer.concat(chunks), headers: res.headers })
        );
      })
      .on('error', reject);
  });
}

async function main() {
  if (!r2.isEnabled()) {
    throw new Error('R2 not configured in .env (need R2_ACCOUNT_ID, R2_ACCESS_KEY_ID, R2_SECRET_ACCESS_KEY, R2_BUCKET)');
  }

  const key = `smoke-tests/${Date.now()}-${crypto.randomBytes(4).toString('hex')}.txt`;
  const body = Buffer.from('R2 smoke test — hello from worker ' + new Date().toISOString(), 'utf8');

  console.log(`[r2-smoke] PUT  ${key} (${body.length} bytes)`);
  await r2.putObject({ key, body, contentType: 'text/plain; charset=utf-8' });

  const url = r2.presignGetUrl(key, 300);
  console.log(`[r2-smoke] GET  ${url.slice(0, 120)}...`);
  const res = await httpGet(url);
  if (res.status !== 200) throw new Error(`GET failed status=${res.status} body=${res.body.toString().slice(0, 200)}`);
  if (!res.body.equals(body)) throw new Error('Downloaded bytes differ from uploaded bytes');
  console.log(`[r2-smoke] GET OK — ${res.body.length} bytes match`);

  console.log(`[r2-smoke] DEL  ${key}`);
  await r2.deleteObject(key);

  console.log('[r2-smoke] All good ✓');
}

main().catch((e) => {
  console.error('[r2-smoke] FAILED:', e.message);
  process.exit(1);
});
