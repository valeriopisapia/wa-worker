#!/usr/bin/env node
'use strict';

// Popola la tabella `agent_mapping` in PRODUZIONE (DATABASE_URL di Heroku).
//
// Questa tabella guida il worker: le cartelle FTP che non compaiono qui NON
// vengono mai aperte e i loro PDF non vengono inviati.
//
// Uso consigliato (numeri NON committati nel repo: il seed avviene dal tuo
// laptop puntando al DATABASE_URL dell'app Heroku):
//   export DATABASE_URL=$(heroku config:get DATABASE_URL --app <app-name>)
//   node scripts/prod/seed-agents-prod.js
//   unset DATABASE_URL
//
// Alternativa (solo se accetti di committare i numeri nel repo):
//   heroku run node scripts/prod/seed-agents-prod.js --app <app-name>
//
// Modifica l'array AGENTS qui sotto con le vere coppie (agent_folder, wa_phone).
// wa_phone deve essere in formato E.164 SENZA prefisso `whatsapp:` (es.
// "+393331234567"). La normalizzazione avviene poi nel worker.
//
// ⚠️  Se usi il modo consigliato: NON committare le modifiche a questo file.
//     Per evitarlo del tutto puoi anche tenere le righe AGENTS in un file
//     separato non tracciato e fare `require('./agents.local.js')` qui.

const path = require('path');
require('dotenv').config({ path: path.join(__dirname, '..', '..', '.env'), override: true });

const { Pool } = require('pg');

// ─────────────────────────────────────────────────────────────────────────────
// ✏️  MODIFICA QUESTA LISTA con gli agenti reali
// ─────────────────────────────────────────────────────────────────────────────
const AGENTS = [
   { agent_folder: 'AGENTE_001', wa_phone: '+393891216347', label: 'Valerio Pisapia' },
   { agent_folder: 'AGENTE_002', wa_phone: '+393386613830', label: 'Francesco Paolillo' },
];

async function main() {
  const databaseUrl = process.env.DATABASE_URL;
  if (!databaseUrl) throw new Error('Missing DATABASE_URL');

  if (AGENTS.length === 0) {
    console.error(
      '⚠️  L\'array AGENTS è vuoto. Apri scripts/prod/seed-agents-prod.js e\n' +
        '    inserisci le coppie (agent_folder, wa_phone) degli agenti reali.'
    );
    process.exit(1);
  }

  const pool = new Pool({
    connectionString: databaseUrl,
    ssl: process.env.NODE_ENV === 'production' ? { rejectUnauthorized: false } : false,
    max: 2,
  });

  try {
    await pool.query(`
      CREATE TABLE IF NOT EXISTS agent_mapping (
        id            SERIAL       PRIMARY KEY,
        agent_folder  TEXT         NOT NULL UNIQUE,
        wa_phone      TEXT         NOT NULL,
        label         TEXT,
        updated_at    TIMESTAMPTZ  DEFAULT NOW()
      );
    `);

    for (const a of AGENTS) {
      if (!a.agent_folder || !a.wa_phone) {
        console.warn('[seed-prod] Skipping invalid row:', a);
        continue;
      }
      await pool.query(
        `INSERT INTO agent_mapping (agent_folder, wa_phone, label)
         VALUES ($1, $2, $3)
         ON CONFLICT (agent_folder)
         DO UPDATE SET wa_phone   = EXCLUDED.wa_phone,
                       label      = EXCLUDED.label,
                       updated_at = NOW()`,
        [a.agent_folder.trim(), a.wa_phone.trim(), a.label?.trim() || null]
      );
    }

    const { rows } = await pool.query(
      'SELECT agent_folder, wa_phone, label FROM agent_mapping ORDER BY agent_folder'
    );
    console.log(`[seed-prod] agent_mapping (${rows.length} righe):`);
    for (const r of rows) {
      console.log(`  ${r.agent_folder.padEnd(14)} → ${r.wa_phone}  (${r.label ?? ''})`);
    }
  } finally {
    await pool.end().catch(() => {});
  }
}

main().catch((e) => {
  console.error('[seed-prod] FAILED:', e.message);
  process.exit(1);
});
