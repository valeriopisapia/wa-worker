'use strict';

const cron = require('node-cron');
const { run } = require('./processor');
const db = require('./state');

let running = false;

async function tick() {
  if (running) {
    console.log('[worker-loop] Previous run still in progress — skipping tick');
    return;
  }
  running = true;
  try {
    await run();
  } catch (err) {
    const msg = err?.message?.trim() || String(err.code || err);
    console.error('[worker-loop] Run error:', msg);
  } finally {
    running = false;
  }
}

cron.schedule('* * * * *', tick);
console.log('[worker-loop] Started — running every minute');

async function shutdown(signal) {
  console.log(`[worker-loop] ${signal} — shutting down`);
  await db.close().catch(() => {});
  process.exit(0);
}

process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));
