'use strict';

const { run } = require('./processor');
const db = require('./db');

(async () => {
  try {
    await run();
    process.exit(0);
  } catch (err) {
    console.error('[worker] Fatal:', err.message);
    process.exit(1);
  } finally {
    await db.close().catch(() => {});
  }
})();
