#!/usr/bin/env node
'use strict';

// Resets local state so you can re-run the full flow from scratch:
//   - TRUNCATE processed_files and agent_mapping
//   - delete every .pdf under SFTP_AGENT_ROOT/AGENTE_*
//
// Safe to run against the local docker-compose stack. Refuses to run if
// DATABASE_URL doesn't look like localhost — prevents accidental prod wipes.

const path = require('path');
require('dotenv').config({ path: path.join(__dirname, '..', '..', '.env'), override: true });

const { Pool } = require('pg');
const { Client } = require('ssh2');

function assertLocal(databaseUrl, sftpHost) {
  const dbHost = (() => {
    try {
      return new URL(databaseUrl).hostname;
    } catch {
      return '';
    }
  })();
  const localish = (h) => /^(localhost|127\.|0\.0\.0\.0|::1|host\.docker\.internal)/.test(h || '');
  if (!localish(dbHost) || !localish(sftpHost)) {
    throw new Error(
      `Refusing to reset: DATABASE_URL host="${dbHost}" SFTP_HOST="${sftpHost}" — not clearly local.`
    );
  }
}

async function resetDb(databaseUrl) {
  const pool = new Pool({ connectionString: databaseUrl, max: 2 });
  try {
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
    await pool.query('TRUNCATE processed_files RESTART IDENTITY');
    await pool.query('TRUNCATE agent_mapping RESTART IDENTITY');
    console.log('[reset] DB: processed_files + agent_mapping truncated');
  } finally {
    await pool.end().catch(() => {});
  }
}

function connect(opts) {
  return new Promise((resolve, reject) => {
    const conn = new Client();
    conn.on('ready', () => resolve(conn));
    conn.on('error', reject);
    conn.connect(opts);
  });
}

function sftp(conn) {
  return new Promise((resolve, reject) => {
    conn.sftp((err, s) => (err ? reject(err) : resolve(s)));
  });
}

function readdir(s, dir) {
  return new Promise((resolve, reject) => {
    s.readdir(dir, (err, list) => (err ? reject(err) : resolve(list || [])));
  });
}

function unlink(s, p) {
  return new Promise((resolve) => s.unlink(p, () => resolve()));
}

function rmdir(s, p) {
  return new Promise((resolve) => s.rmdir(p, () => resolve()));
}

function isDir(ent) {
  const a = ent?.attrs;
  if (!a) return false;
  if (typeof a.isDirectory === 'function') return a.isDirectory();
  return (a.mode & 0o040000) === 0o040000;
}

async function resetSftp() {
  const host = process.env.SFTP_HOST || 'localhost';
  const port = Number(process.env.SFTP_PORT) || 2222;
  const user = process.env.SFTP_USER || 'testuser';
  const pass = process.env.SFTP_PASS || 'testpass';
  const root = process.env.SFTP_AGENT_ROOT || '/upload';
  const agentRe = new RegExp(process.env.SFTP_AGENT_DIR_REGEX || '^AGENTE_\\d+$');

  const conn = await connect({ host, port, username: user, password: pass, readyTimeout: 15000 });
  try {
    const s = await sftp(conn);
    let topLevel = [];
    try {
      topLevel = await readdir(s, root);
    } catch (e) {
      console.log(`[reset] SFTP: root ${root} not present (${e.message}) — nothing to clean`);
      return;
    }
    const agentDirs = topLevel.filter((e) => isDir(e) && agentRe.test(e.filename));
    for (const d of agentDirs) {
      const dirPath = `${root.replace(/\/$/, '')}/${d.filename}`;
      const files = await readdir(s, dirPath).catch(() => []);
      for (const f of files) {
        if (f.filename && !isDir(f)) await unlink(s, `${dirPath}/${f.filename}`);
      }
      await rmdir(s, dirPath);
      console.log(`[reset] SFTP: removed ${dirPath}`);
    }
  } finally {
    conn.end();
  }
}

async function main() {
  const databaseUrl = process.env.DATABASE_URL;
  const sftpHost = process.env.SFTP_HOST || 'localhost';
  if (!databaseUrl) throw new Error('Missing DATABASE_URL in .env');
  assertLocal(databaseUrl, sftpHost);

  await resetDb(databaseUrl);
  await resetSftp();

  console.log('[reset] Done.');
}

main().catch((e) => {
  console.error('[reset] FAILED:', e?.message || e || '(no message)');
  if (e?.stack) console.error(e.stack);
  process.exit(1);
});
