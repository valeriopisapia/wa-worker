#!/usr/bin/env node
'use strict';

// Helper: genera il comando `heroku config:set AGENTS_JSON=...` da applicare
// all'app Heroku. Non scrive più su Postgres — la mappatura agenti ora vive
// nella config var AGENTS_JSON.
//
// Uso:
//   node scripts/prod/seed-agents-prod.js
//   # copia il comando stampato e incollalo nel terminale, oppure:
//   eval "$(node scripts/prod/seed-agents-prod.js --eval)" --app <app-name>
//
// ⚠️  NON committare le modifiche a questo file se contiene numeri reali.

// ─────────────────────────────────────────────────────────────────────────────
// ✏️  MODIFICA QUESTA LISTA con gli agenti reali
// ─────────────────────────────────────────────────────────────────────────────
const AGENTS = [
  { agent_folder: 'AGENTE_001', wa_phone: '+393891216347', label: 'Valerio Pisapia' },
  { agent_folder: 'AGENTE_002', wa_phone: '+393386613830', label: 'Francesco Paolillo' },
];

if (AGENTS.length === 0) {
  console.error('⚠️  L\'array AGENTS è vuoto. Inserisci le coppie (agent_folder, wa_phone) degli agenti reali.');
  process.exit(1);
}

const json = JSON.stringify(AGENTS);
const evalMode = process.argv.includes('--eval');

if (evalMode) {
  process.stdout.write(`heroku config:set AGENTS_JSON='${json}'`);
} else {
  console.log('\nCopia e incolla questo comando nel terminale (aggiungi --app <nome-app> se necessario):\n');
  console.log(`heroku config:set AGENTS_JSON='${json}' --app <app-name>\n`);
  console.log('Agenti che verranno configurati:');
  for (const a of AGENTS) {
    console.log(`  ${a.agent_folder.padEnd(14)} → ${a.wa_phone}  (${a.label ?? ''})`);
  }
}
