'use strict';

const crypto = require('crypto');
const db = require('./db');
const sftp = require('./sftp');
const wa = require('./whatsapp');
const r2 = require('./r2');

function buildObjectKey(agentFolder, fileName) {
  const date = new Date().toISOString().slice(0, 10); // YYYY-MM-DD
  const rand = crypto.randomBytes(6).toString('hex');
  const safeName = String(fileName).replace(/[^A-Za-z0-9._-]/g, '_');
  return `outbound/${date}/${agentFolder}/${rand}-${safeName}`;
}

async function uploadAndPresign(agentFolder, fileName, buf) {
  const key = buildObjectKey(agentFolder, fileName);
  await r2.putObject({
    key,
    body: buf,
    contentType: 'application/pdf',
    contentDisposition: `inline; filename="${fileName.replace(/"/g, '')}"`,
  });
  const url = r2.publicUrl(key) || (await r2.presignGetUrl(key, 3600));
  return { key, url };
}

async function run() {
  await db.migrate();

  const attachMode = r2.isEnabled();
  console.log(
    `[worker] Attach:   ${attachMode ? 'ATTACHMENT (R2 → Twilio MediaUrl)' : 'TEXT-ONLY (no R2 configured)'}`
  );
  console.log(
    `[worker] Delivery: ${wa.deliveryMode() === 'content_template' ? 'CONTENT_TEMPLATE (approved)' : 'FREEFORM (no ContentSid — sandbox / 24h window only)'}`
  );

  // 1) Leggi gli agenti dal DB. Sono loro a guidare tutto il flusso:
  //    se un agente non è in `agent_mapping`, la sua cartella FTP non viene
  //    neppure aperta.
  const agents = await db.getAllAgentMappings();
  if (agents.length === 0) {
    console.warn(
      '[worker] agent_mapping è vuota — nessun agente configurato. ' +
        'Popola la tabella (es. con scripts/seed-agents-prod.js) ed esegui di nuovo.'
    );
    return;
  }
  const phoneByFolder = new Map(agents.map((a) => [a.agent_folder, a.wa_phone]));
  const folders = agents.map((a) => a.agent_folder);
  console.log(
    `[worker] Agenti configurati (${agents.length}): ${folders.join(', ')}`
  );

  // 2) Scansiona la FTP SOLO nelle cartelle degli agenti presenti a DB.
  console.log('[worker] Listing PDFs from remote (only mapped agent folders)...');
  const files = await sftp.listPdfs(folders);
  console.log(`[worker] Found ${files.length} PDF(s)`);

  if (files.length === 0) return;

  const stats = { processed: 0, skipped: 0, failed: 0 };

  for (const file of files) {
    if (await db.isProcessed(file.file_path)) {
      stats.skipped++;
      continue;
    }

    // Difesa in profondità: anche se abbiamo chiesto a sftp.listPdfs solo
    // le folder mappate, riverifichiamo qui — se qualcuno cancella una
    // riga mid-run, non dobbiamo inviare a un numero inesistente.
    const waPhone = phoneByFolder.get(file.agent_folder);
    if (!waPhone) {
      console.warn(
        `[worker] No WA mapping for agent_folder="${file.agent_folder}" — skipping ${file.file_name}`
      );
      stats.failed++;
      continue;
    }

    let mediaUrl = null;
    let r2Key = null;
    try {
      // 3) Scarica il PDF da FTP → upload R2 → genera URL per Twilio.
      if (attachMode) {
        const buf = await sftp.downloadFile(file.file_path);
        console.log(
          `[worker] Downloaded ${file.file_name} (${buf.length} bytes) → uploading to R2`
        );
        const up = await uploadAndPresign(file.agent_folder, file.file_name, buf);
        mediaUrl = up.url;
        r2Key = up.key;
        console.log(`[worker] R2 key=${r2Key}`);
      }

      // 4) Invia il messaggio WhatsApp.
      const messageId = await wa.sendMessage(waPhone, file.file_name, mediaUrl ? { mediaUrl } : {});
      console.log(
        `[worker] WA sent → ${waPhone} | msg_id=${messageId} | file=${file.file_name}${
          mediaUrl ? ' [attached]' : ''
        }`
      );

      // 5a) Cancella il PDF dal server remoto (FTP/SFTP). Log sempre visibile:
      //     prima molti server FTP fallivano silenziosamente (ENOENT) se DELE
      //     non accettava il path assoluto — vedi sftp.deleteFromFtp fallback.
      try {
        await sftp.deleteFile(file.file_path);
        console.log(`[worker] Remote PDF deleted: ${file.file_path}`);
      } catch (delErr) {
        if (delErr.code === 'ENOENT') {
          console.warn(
            `[worker] Remote delete: file not found (già rimosso o path errato?) — ${file.file_path}`
          );
        } else {
          console.warn(`[worker] Remote delete failed for ${file.file_path}: ${delErr.message}`);
        }
      }

      // 5b) Cancella il PDF da R2 (il media è già stato fetchato da Twilio
      //     al momento dell'invio; possiamo pulire subito).
      if (r2Key) {
        try {
          await r2.deleteObject(r2Key);
          console.log(`[worker] R2 object deleted: ${r2Key}`);
        } catch (r2Err) {
          console.warn(`[worker] R2 delete failed for ${r2Key}: ${r2Err.message}`);
        }
      }

      // 6) Marca il file come processato (dedup futuro).
      await db.markProcessed({
        filePath: file.file_path,
        agentFolder: file.agent_folder,
        fileName: file.file_name,
        waMessageId: messageId,
      });

      stats.processed++;
    } catch (err) {
      console.error(`[worker] Failed ${file.file_name}: ${err.message}`);
      stats.failed++;
    }
  }

  console.log(
    `[worker] Done — processed: ${stats.processed}, skipped: ${stats.skipped}, failed: ${stats.failed}`
  );
}

module.exports = { run };
