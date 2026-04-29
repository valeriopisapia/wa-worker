'use strict';

// Persistent state backed by a single JSON file on R2 (state/processed.json).
// Replaces the PostgreSQL dependency for dedup and agent mapping.
//
// Agent mapping — read from AGENTS_JSON env var:
//   AGENTS_JSON='[{"agent_folder":"AGENTE_001","wa_phone":"+39...","label":"..."}]'
//
// Dedup state — stored on R2; entries older than TTL_DAYS are pruned on load.
// If R2 is not configured (TEXT-ONLY mode), dedup is skipped.

const r2 = require('./r2');

const STATE_KEY = 'state/processed.json';
const TTL_MS = 7 * 24 * 60 * 60 * 1000;

let cache = null; // { [filePath]: { agentFolder, fileName, waMessageId, processedAt } }

async function loadCache() {
  if (cache !== null) return cache;
  if (!r2.isEnabled()) { cache = {}; return cache; }
  try {
    const buf = await r2.getObject(STATE_KEY);
    cache = JSON.parse(buf.toString('utf8'));
  } catch (err) {
    if (err.name === 'NoSuchKey' || err.$metadata?.httpStatusCode === 404) {
      cache = {};
    } else {
      throw err;
    }
  }
  const cutoff = Date.now() - TTL_MS;
  for (const [k, v] of Object.entries(cache)) {
    if (new Date(v.processedAt).getTime() < cutoff) delete cache[k];
  }
  return cache;
}

async function isProcessed(filePath) {
  if (!r2.isEnabled()) return false;
  const c = await loadCache();
  return Boolean(c[filePath]);
}

async function markProcessed({ filePath, agentFolder, fileName, waMessageId }) {
  if (!r2.isEnabled()) return;
  const c = await loadCache();
  if (c[filePath]) return;
  c[filePath] = {
    agentFolder,
    fileName,
    waMessageId: waMessageId || null,
    processedAt: new Date().toISOString(),
  };
  await r2.putObject({
    key: STATE_KEY,
    body: Buffer.from(JSON.stringify(c)),
    contentType: 'application/json',
  });
}

function getAllAgentMappings() {
  const raw = (process.env.AGENTS_JSON || '').trim();
  if (!raw) {
    console.warn('[state] AGENTS_JSON non impostato — nessun agente configurato');
    return [];
  }
  try {
    const agents = JSON.parse(raw);
    if (!Array.isArray(agents)) throw new Error('deve essere un array JSON');
    return agents;
  } catch (err) {
    throw new Error(`AGENTS_JSON non valido: ${err.message}`);
  }
}

async function migrate() {}
async function close() {}

module.exports = { migrate, isProcessed, markProcessed, getAllAgentMappings, close };
