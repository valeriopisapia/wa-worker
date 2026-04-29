'use strict';

const { run } = require('./processor');
const db = require('./state');

function formatFatal(err) {
  if (!err) return String(err);
  const msg = err.message && String(err.message).trim();
  if (msg) return msg;
  // AggregateError (es. pg su ECONNREFUSED) spesso ha message vuota — usa i figli.
  if (typeof err.errors?.[Symbol.iterator] === 'function') {
    const parts = [...err.errors].map((e) => e?.message || String(e)).filter(Boolean);
    if (parts.length) return parts.join(' | ');
  }
  return String(err.code || err);
}

(async () => {
  try {
    await run();
    process.exit(0);
  } catch (err) {
    console.error('[worker] Fatal:', formatFatal(err));
    process.exit(1);
  } finally {
    await db.close().catch(() => {});
  }
})();
