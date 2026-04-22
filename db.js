'use strict';

const { Pool } = require('pg');
const cfg = require('./config');

const pool = new Pool({
  connectionString: cfg.DATABASE_URL,
  ssl: process.env.NODE_ENV === 'production' ? { rejectUnauthorized: false } : false,
  max: 5,
});

async function migrate() {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS processed_files (
      id            SERIAL       PRIMARY KEY,
      file_path     TEXT         NOT NULL UNIQUE,
      agent_folder  TEXT,
      file_name     TEXT,
      wa_message_id TEXT,
      status        TEXT         DEFAULT 'sent',
      processed_at  TIMESTAMPTZ  DEFAULT NOW()
    );

    CREATE TABLE IF NOT EXISTS agent_mapping (
      id            SERIAL       PRIMARY KEY,
      agent_folder  TEXT         NOT NULL UNIQUE,
      wa_phone      TEXT         NOT NULL,
      label         TEXT,
      updated_at    TIMESTAMPTZ  DEFAULT NOW()
    );
  `);
}

async function isProcessed(filePath) {
  const { rows } = await pool.query(
    'SELECT 1 FROM processed_files WHERE file_path = $1',
    [filePath]
  );
  return rows.length > 0;
}

async function markProcessed({ filePath, agentFolder, fileName, waMessageId }) {
  await pool.query(
    `INSERT INTO processed_files (file_path, agent_folder, file_name, wa_message_id)
     VALUES ($1, $2, $3, $4)
     ON CONFLICT (file_path) DO NOTHING`,
    [filePath, agentFolder, fileName, waMessageId || null]
  );
}

async function getWaPhone(agentFolder) {
  const { rows } = await pool.query(
    'SELECT wa_phone FROM agent_mapping WHERE agent_folder = $1',
    [agentFolder]
  );
  return rows[0]?.wa_phone ?? null;
}

async function getAllAgentMappings() {
  const { rows } = await pool.query(
    'SELECT agent_folder, wa_phone, label FROM agent_mapping ORDER BY agent_folder'
  );
  return rows;
}

async function close() {
  await pool.end();
}

module.exports = {
  migrate,
  isProcessed,
  markProcessed,
  getWaPhone,
  getAllAgentMappings,
  close,
};
