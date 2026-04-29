'use strict';

const https = require('https');
const cfg = require('./config');

function normalizeWaAddress(raw) {
  const s = String(raw || '').trim();
  if (!s) throw new Error('Empty WhatsApp destination');
  if (s.startsWith('whatsapp:')) return s;
  const digits = s.replace(/[^\d+]/g, '');
  const e164 = digits.startsWith('+') ? digits : `+${digits}`;
  return `whatsapp:${e164}`;
}

function postForm(url, form, basicAuth) {
  return new Promise((resolve, reject) => {
    const body = new URLSearchParams(form).toString();
    const u = new URL(url);
    const req = https.request(
      {
        hostname: u.hostname,
        path: u.pathname + u.search,
        method: 'POST',
        headers: {
          Authorization: `Basic ${basicAuth}`,
          'Content-Type': 'application/x-www-form-urlencoded',
          'Content-Length': Buffer.byteLength(body),
          Accept: 'application/json',
        },
        timeout: 15000,
      },
      (res) => {
        let raw = '';
        res.on('data', (c) => (raw += c));
        res.on('end', () => {
          let json = null;
          try {
            json = JSON.parse(raw);
          } catch {
            // fallthrough — handled below
          }
          if (res.statusCode >= 200 && res.statusCode < 300) {
            if (!json) {
              return reject(new Error(`Twilio non-JSON response: ${raw.slice(0, 200)}`));
            }
            return resolve(json);
          }
          const msg = json?.message || raw.slice(0, 300);
          const code = json?.code ? ` (code=${json.code})` : '';
          const e = new Error(`Twilio API ${res.statusCode}${code}: ${msg}`);
          e.status = res.statusCode;
          e.twilioCode = json?.code;
          reject(e);
        });
      }
    );
    req.on('error', reject);
    req.on('timeout', () => {
      req.destroy();
      reject(new Error('Twilio API request timed out'));
    });
    req.write(body);
    req.end();
  });
}

function deliveryMode() {
  return cfg.TWILIO_CONTENT_SID ? 'content_template' : 'freeform';
}

async function sendMessage(toPhone, fileName, opts = {}) {
  const { mediaUrl } = opts || {};
  const url = `https://api.twilio.com/2010-04-01/Accounts/${encodeURIComponent(
    cfg.TWILIO_ACCOUNT_SID
  )}/Messages.json`;
  const basicAuth = Buffer.from(
    `${cfg.TWILIO_ACCOUNT_SID}:${cfg.TWILIO_AUTH_TOKEN}`
  ).toString('base64');

  const form = {
    From: normalizeWaAddress(cfg.TWILIO_WA_FROM),
    To: normalizeWaAddress(toPhone),
  };

  if (cfg.TWILIO_CONTENT_SID) {
    // Approved WhatsApp Content Template.
    // For document templates with a variable header URL:
    //   {{1}} = media URL (document header), {{2}} = filename (body)
    // MediaUrl is ignored by Twilio when ContentSid is set — the URL must
    // be passed via ContentVariables as the header variable.
    form.ContentSid = cfg.TWILIO_CONTENT_SID;
    // {{1}} = filename (body), {{2}} = media URL (Media URL field)
    if (mediaUrl) {
      form.ContentVariables = JSON.stringify({ 1: String(fileName || ''), 2: String(mediaUrl) });
    } else {
      form.ContentVariables = JSON.stringify({ 1: String(fileName || '') });
    }
  } else {
    // Freeform message — only works within the 24h session window, or in
    // the Twilio sandbox. Required for production outbound: use a template.
    const messageBody = cfg.WA_MESSAGE_TEMPLATE.replace('{file_name}', fileName);
    form.Body = messageBody;
    if (mediaUrl) form.MediaUrl = mediaUrl;
  }

  if (cfg.TWILIO_STATUS_CALLBACK) form.StatusCallback = cfg.TWILIO_STATUS_CALLBACK;

  const data = await postForm(url, form, basicAuth);
  return data?.sid ?? null;
}

module.exports = { sendMessage, normalizeWaAddress, deliveryMode };
