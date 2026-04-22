#!/usr/bin/env node
'use strict';

// Configura una lifecycle rule sul bucket R2 come "safety net" per gli
// orfani: il worker cancella già gli oggetti dopo l'invio WhatsApp, ma se
// qualcosa crasha tra l'upload e il delete un file potrebbe restare indietro.
//
// Regola applicata:
//   - Prefix: "outbound/"
//   - Expiration: 1 giorno (configurabile via R2_LIFECYCLE_EXPIRE_DAYS)
//   - AbortIncompleteMultipartUpload: 1 giorno (pulisce upload interrotti)
//
// Uso:
//   node scripts/prod/r2-set-lifecycle.js
//
// Oppure su Heroku:
//   heroku run node scripts/prod/r2-set-lifecycle.js --app <app-name>
//
// Idempotente: rilanciarlo sovrascrive la configurazione esistente.

const path = require('path');
require('dotenv').config({ path: path.join(__dirname, '..', '..', '.env'), override: true });

const {
  S3Client,
  PutBucketLifecycleConfigurationCommand,
  GetBucketLifecycleConfigurationCommand,
} = require('@aws-sdk/client-s3');

function required(name) {
  const v = (process.env[name] || '').trim();
  if (!v) throw new Error(`Missing required env var: ${name}`);
  return v;
}

async function main() {
  const accountId = required('R2_ACCOUNT_ID');
  const bucket = required('R2_BUCKET');
  const expireDays = Math.max(1, Number(process.env.R2_LIFECYCLE_EXPIRE_DAYS) || 1);

  const client = new S3Client({
    region: 'auto',
    endpoint: `https://${accountId}.r2.cloudflarestorage.com`,
    credentials: {
      accessKeyId: required('R2_ACCESS_KEY_ID'),
      secretAccessKey: required('R2_SECRET_ACCESS_KEY'),
    },
  });

  const rule = {
    ID: 'outbound-cleanup',
    Status: 'Enabled',
    Filter: { Prefix: 'outbound/' },
    Expiration: { Days: expireDays },
    AbortIncompleteMultipartUpload: { DaysAfterInitiation: 1 },
  };

  console.log(
    `[r2-lifecycle] Applying rule to "${bucket}":\n` +
      `  Prefix:     outbound/\n` +
      `  Expiration: ${expireDays} giorno/i\n` +
      `  AbortIncompleteMultipart: 1 giorno`
  );

  await client.send(
    new PutBucketLifecycleConfigurationCommand({
      Bucket: bucket,
      LifecycleConfiguration: { Rules: [rule] },
    })
  );

  const current = await client.send(
    new GetBucketLifecycleConfigurationCommand({ Bucket: bucket })
  );
  console.log('[r2-lifecycle] ✓ Regola applicata. Configurazione corrente:');
  console.log(JSON.stringify(current.Rules, null, 2));
}

main().catch((e) => {
  const msg = String(e.message || e);
  console.error('[r2-lifecycle] FAILED:', msg);
  if (/access denied|forbidden|unauthor/i.test(msg)) {
    console.error('');
    console.error('Hint: PutBucketLifecycleConfiguration richiede un token R2');
    console.error('con permessi "Admin Read & Write" (non il classico "Object Read & Write"');
    console.error('usato dal worker). Alternative:');
    console.error('  1) Dashboard Cloudflare → R2 → bucket → Settings → Object lifecycle rules');
    console.error('     (regola: prefix=outbound/  Expiration=1 day  Abort MPU=1 day)');
    console.error('  2) Wrangler CLI (richiede solo `wrangler login`, nessun token):');
    console.error('     npx wrangler r2 bucket lifecycle add wa-pdf-outbox outbound-cleanup outbound/ \\');
    console.error('       --expire-days 1 --abort-multipart-days 1');
    console.error('  3) Crea un API token R2 "Admin Read & Write" e rilancia questo script');
    console.error('     con le sue credenziali (basta export R2_ACCESS_KEY_ID/R2_SECRET_ACCESS_KEY).');
  }
  process.exit(1);
});
