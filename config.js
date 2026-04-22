'use strict';

const path = require('path');
require('dotenv').config({ path: path.join(__dirname, '.env'), override: true });

function required(name) {
  const v = process.env[name];
  if (!v || !String(v).trim()) throw new Error(`Missing required env var: ${name}`);
  return String(v).trim();
}

function optional(name, def = '') {
  return (process.env[name] || '').trim() || def;
}

const PROTOCOL = optional('REMOTE_FS_PROTOCOL', 'sftp').toLowerCase();

module.exports = {
  DATABASE_URL: required('DATABASE_URL'),

  REMOTE_HOST: required('SFTP_HOST'),
  REMOTE_USER: required('SFTP_USER'),
  REMOTE_PASS: (process.env.SFTP_PASS ?? process.env.SFTP_PASSWORD ?? '').toString().trim(),
  REMOTE_PORT: Number(process.env.SFTP_PORT) || (PROTOCOL === 'sftp' ? 22 : 21),
  REMOTE_PROTOCOL: ['sftp', 'ftp', 'ftps'].includes(PROTOCOL) ? PROTOCOL : 'sftp',
  REMOTE_ROOT: optional('SFTP_AGENT_ROOT', '/'),
  AGENT_DIR_REGEX: optional('SFTP_AGENT_DIR_REGEX', '^AGENTE_\\d+$'),
  AGENT_FOLDERS: (process.env.SFTP_AGENT_FOLDERS || '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean),
  READY_TIMEOUT_MS: Number(process.env.SFTP_READY_TIMEOUT_MS) || 25000,
  SFTP_DEBUG: process.env.SFTP_DEBUG === '1' || process.env.SFTP_DEBUG === 'true',

  TWILIO_ACCOUNT_SID: required('TWILIO_ACCOUNT_SID'),
  TWILIO_AUTH_TOKEN: required('TWILIO_AUTH_TOKEN'),
  TWILIO_WA_FROM: required('TWILIO_WA_FROM'),
  TWILIO_STATUS_CALLBACK: optional('TWILIO_STATUS_CALLBACK'),
  // Approved WhatsApp Content Template SID (starts with "HX...").
  // If set, messages are sent using the template (required for outbound
  // notifications outside the 24h window). If empty, freeform Body is used.
  TWILIO_CONTENT_SID: optional('TWILIO_CONTENT_SID'),
  WA_MESSAGE_TEMPLATE: optional(
    'WA_MESSAGE_TEMPLATE',
    'Nuovo documento disponibile: {file_name}'
  ),

  // Cloudflare R2 (optional — if unset, worker falls back to text-only)
  R2_ACCOUNT_ID: optional('R2_ACCOUNT_ID'),
  R2_ACCESS_KEY_ID: optional('R2_ACCESS_KEY_ID'),
  R2_SECRET_ACCESS_KEY: optional('R2_SECRET_ACCESS_KEY'),
  R2_BUCKET: optional('R2_BUCKET'),
  R2_PUBLIC_BASE_URL: optional('R2_PUBLIC_BASE_URL'),
  R2_SIGNED_URL_TTL_SEC: Number(process.env.R2_SIGNED_URL_TTL_SEC) || 3600,
};
