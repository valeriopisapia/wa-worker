'use strict';

// Cloudflare R2 adapter (S3-compatible).
//
// Two URL strategies for handing the object to Twilio:
//   1) Public URL — set R2_PUBLIC_BASE_URL to the bucket's public hostname
//      (custom domain or the r2.dev dev URL). Simpler, no signing.
//   2) Signed GET URL — private bucket, short-lived presigned URL.
//      Used automatically when R2_PUBLIC_BASE_URL is empty.
//
// Cleanup: the processor calls `deleteObject()` after WhatsApp acknowledges
// the message. A lifecycle rule on the bucket is still recommended as a
// safety net for orphans left behind by crashes mid-send.

const {
  S3Client,
  PutObjectCommand,
  GetObjectCommand,
  DeleteObjectCommand,
} = require('@aws-sdk/client-s3');
const { getSignedUrl } = require('@aws-sdk/s3-request-presigner');
const cfg = require('./config');

let clientSingleton = null;

function isEnabled() {
  return Boolean(
    cfg.R2_ACCOUNT_ID &&
      cfg.R2_ACCESS_KEY_ID &&
      cfg.R2_SECRET_ACCESS_KEY &&
      cfg.R2_BUCKET
  );
}

function client() {
  if (clientSingleton) return clientSingleton;
  if (!isEnabled()) {
    throw new Error('R2 is not configured (missing R2_ACCOUNT_ID / keys / bucket)');
  }
  clientSingleton = new S3Client({
    region: 'auto',
    endpoint: `https://${cfg.R2_ACCOUNT_ID}.r2.cloudflarestorage.com`,
    credentials: {
      accessKeyId: cfg.R2_ACCESS_KEY_ID,
      secretAccessKey: cfg.R2_SECRET_ACCESS_KEY,
    },
  });
  return clientSingleton;
}

async function putObject({ key, body, contentType, contentDisposition }) {
  await client().send(
    new PutObjectCommand({
      Bucket: cfg.R2_BUCKET,
      Key: key,
      Body: body,
      ContentType: contentType,
      ContentDisposition: contentDisposition,
    })
  );
}

function publicUrl(key) {
  const base = (cfg.R2_PUBLIC_BASE_URL || '').trim();
  if (!base) return null;
  const baseNoSlash = base.replace(/\/+$/, '');
  const keyNoSlash = String(key).replace(/^\/+/, '');
  return `${baseNoSlash}/${encodeURI(keyNoSlash)}`;
}

async function presignGetUrl(key, expiresInSec) {
  const ttl = Math.max(60, Number(expiresInSec) || cfg.R2_SIGNED_URL_TTL_SEC || 3600);
  return getSignedUrl(
    client(),
    new GetObjectCommand({ Bucket: cfg.R2_BUCKET, Key: key }),
    { expiresIn: ttl }
  );
}

async function getObject(key) {
  const { Body } = await client().send(
    new GetObjectCommand({ Bucket: cfg.R2_BUCKET, Key: key })
  );
  const chunks = [];
  for await (const chunk of Body) chunks.push(chunk);
  return Buffer.concat(chunks);
}

async function deleteObject(key) {
  await client().send(
    new DeleteObjectCommand({ Bucket: cfg.R2_BUCKET, Key: key })
  );
}

module.exports = { isEnabled, getObject, putObject, publicUrl, presignGetUrl, deleteObject };
