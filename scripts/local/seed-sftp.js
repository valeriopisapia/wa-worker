#!/usr/bin/env node
'use strict';

// Uploads a few tiny placeholder PDF files into the local SFTP container, under
// the same agent folder layout the worker expects (SFTP_AGENT_ROOT/AGENTE_XXX/*.pdf).
//
// Uses the existing ssh2 dependency so no extra install is needed.
//
// Reads SFTP connection settings from .env (SFTP_HOST, SFTP_PORT, SFTP_USER,
// SFTP_PASS, SFTP_AGENT_ROOT). Creates the agent folder if missing and uploads
// a couple of unique .pdf files each run (timestamped names, so dedup can be
// observed across repeated runs).

const path = require('path');
require('dotenv').config({ path: path.join(__dirname, '..', '..', '.env'), override: true });

const { Client } = require('ssh2');

function joinPath(root, ...parts) {
  const base = (root || '/').replace(/\/+$/, '');
  const tail = parts.filter(Boolean).join('/');
  return `${base === '' ? '' : base}/${tail}`.replace(/\/{2,}/g, '/');
}

// Minimal valid PDF (~400 bytes). The worker only filters by .pdf extension,
// but producing an actually valid PDF makes local debugging easier.
function buildTinyPdf(label) {
  const content = `BT /F1 14 Tf 40 60 Td (${label}) Tj ET`;
  const stream = `<< /Length ${content.length} >>\nstream\n${content}\nendstream`;
  const objs = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 300 120] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>',
    stream,
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
  ];
  let body = '%PDF-1.4\n';
  const offsets = [0];
  objs.forEach((o, i) => {
    offsets.push(Buffer.byteLength(body));
    body += `${i + 1} 0 obj\n${o}\nendobj\n`;
  });
  const xrefStart = Buffer.byteLength(body);
  let xref = `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n`;
  for (let i = 1; i <= objs.length; i++) {
    xref += `${String(offsets[i]).padStart(10, '0')} 00000 n \n`;
  }
  body += `${xref}trailer\n<< /Size ${objs.length + 1} /Root 1 0 R >>\nstartxref\n${xrefStart}\n%%EOF`;
  return Buffer.from(body, 'binary');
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

function mkdir(s, dir) {
  return new Promise((resolve) => {
    s.mkdir(dir, { mode: 0o755 }, (err) => {
      if (err && err.code !== 4 /* already exists */) {
        console.warn(`[seed-sftp] mkdir ${dir}: ${err.message} (continuing)`);
      }
      resolve();
    });
  });
}

function ensureDirs(s, root, folder) {
  return (async () => {
    const segments = root.split('/').filter(Boolean);
    let acc = '';
    for (const seg of segments) {
      acc += `/${seg}`;
      await mkdir(s, acc);
    }
    await mkdir(s, joinPath(root, folder));
  })();
}

function uploadBuffer(s, remotePath, buf) {
  return new Promise((resolve, reject) => {
    const stream = s.createWriteStream(remotePath);
    stream.on('close', resolve);
    stream.on('error', reject);
    stream.end(buf);
  });
}

async function main() {
  const host = process.env.SFTP_HOST || 'localhost';
  const port = Number(process.env.SFTP_PORT) || 2222;
  const user = process.env.SFTP_USER || 'testuser';
  const pass = process.env.SFTP_PASS || 'testpass';
  const root = process.env.SFTP_AGENT_ROOT || '/upload';
  const agentFolder = process.env.LOCAL_TEST_AGENT_FOLDER || 'AGENTE_001';
  const count = Math.max(1, Number(process.env.LOCAL_TEST_PDF_COUNT) || 2);

  console.log(`[seed-sftp] connect ${user}@${host}:${port} root=${root} folder=${agentFolder}`);

  const conn = await connect({
    host,
    port,
    username: user,
    password: pass,
    readyTimeout: 15000,
  });

  try {
    const s = await sftp(conn);
    await ensureDirs(s, root, agentFolder);

    const ts = new Date().toISOString().replace(/[:.]/g, '-');
    const uploaded = [];
    for (let i = 1; i <= count; i++) {
      const fileName = `doc_${ts}_${i}.pdf`;
      const remotePath = joinPath(root, agentFolder, fileName);
      const buf = buildTinyPdf(`Test ${fileName}`);
      await uploadBuffer(s, remotePath, buf);
      uploaded.push(remotePath);
      console.log(`[seed-sftp] uploaded ${remotePath} (${buf.length} bytes)`);
    }

    console.log(`[seed-sftp] Done — ${uploaded.length} file(s) in ${joinPath(root, agentFolder)}`);
  } finally {
    conn.end();
  }
}

main().catch((e) => {
  console.error('[seed-sftp] FAILED:', e.message);
  process.exit(1);
});
