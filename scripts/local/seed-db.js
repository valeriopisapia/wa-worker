#!/usr/bin/env node
'use strict';

// Seeds the local Postgres with a minimal `agent_mapping` row so the worker
// has a destination WhatsApp number when it processes AGENTE_001/*.pdf.
//
// Requires env:
//   DATABASE_URL
//   LOCAL_TEST_TO_PHONE  (your own WhatsApp number, e.g. +393331234567)
//
// Optional env:
//   LOCAL_TEST_AGENT_FOLDER (default: AGENTE_001)

const path = require('path');
require('dotenv').config({ path: path.join(__dirname, '..', '..', '.env'), override: true });

const { Pool } = require('pg');

async function main() {
  const databaseUrl = process.env.DATABASE_URL;
  const toPhone = process.env.LOCAL_TEST_TO_PHONE;
  const agentFolder = process.env.LOCAL_TEST_AGENT_FOLDER || 'AGENTE_001';

  if (!databaseUrl) throw new Error('Missing DATABASE_URL in .env');
  if (!toPhone) throw new Error('Missing LOCAL_TEST_TO_PHONE in .env (e.g. +393331234567)');

  const digits = String(toPhone).replace(/[^\d]/g, '');
  if (digits.length < 8) throw new Error(`LOCAL_TEST_TO_PHONE looks invalid: "${toPhone}"`);

  const pool = new Pool({ connectionString: databaseUrl, max: 2 });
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

    await pool.query(
      `INSERT INTO agent_mapping (agent_folder, wa_phone, label)
       VALUES ($1, $2, $3)
       ON CONFLICT (agent_folder)
       DO UPDATE SET wa_phone = EXCLUDED.wa_phone,
                     label    = EXCLUDED.label,
                     updated_at = NOW()`,
      [agentFolder, digits, 'local-test']
    );

    const { rows } = await pool.query(
      'SELECT agent_folder, wa_phone, label FROM agent_mapping ORDER BY agent_folder'
    );
    console.log('[seed-db] agent_mapping rows:');
    for (const r of rows) {
      console.log(`  ${r.agent_folder.padEnd(14)} → +${r.wa_phone}  (${r.label ?? ''})`);
    }
  } finally {
    await pool.end().catch(() => {});
  }
}

main().catch((e) => {
  console.error('[seed-db] FAILED:', e.message);
  process.exit(1);
});
