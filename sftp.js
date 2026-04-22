'use strict';

const { Client } = require('ssh2');
const ftp = require('basic-ftp');
const cfg = require('./config');

// ── helpers ──────────────────────────────────────────────────────────────────

function normalizeRemotePath(p) {
  if (p == null || typeof p !== 'string') return null;
  let s = p.trim().replace(/\\/g, '/');
  if (!s || s.includes('\0')) return null;
  if (!s.startsWith('/')) s = `/${s}`;
  s = s.replace(/\/+/g, '/');
  const parts = s.split('/').filter(Boolean);
  if (parts.some((x) => x === '..')) return null;
  return `/${parts.join('/')}`;
}

function joinPath(root, folder) {
  const r = (root || '/').replace(/\/$/, '');
  return r === '' ? `/${folder}` : `${r}/${folder}`;
}

function parseAgentPathUnderRoot(norm, rootRaw) {
  const root = (rootRaw || '/').trim().replace(/\/+/g, '/') || '/';
  const n = norm.replace(/\/+/g, '/');
  if (root === '/') {
    const rest = n.replace(/^\/+/, '');
    const i = rest.indexOf('/');
    if (i === -1) return null;
    return { folder: rest.slice(0, i), file: rest.slice(i + 1) };
  }
  const prefix = root.endsWith('/') ? root.slice(0, -1) : root;
  if (!n.startsWith(`${prefix}/`)) return null;
  const rest = n.slice(prefix.length + 1);
  const i = rest.indexOf('/');
  if (i === -1) return null;
  return { folder: rest.slice(0, i), file: rest.slice(i + 1) };
}

function assertDeletablePath(filePath) {
  const norm = normalizeRemotePath(filePath);
  if (!norm) throw new Error('Invalid file_path');
  if (!norm.toLowerCase().endsWith('.pdf')) throw new Error('Delete allowed only for .pdf paths');
  const parsed = parseAgentPathUnderRoot(norm, cfg.REMOTE_ROOT);
  if (!parsed || !parsed.file || parsed.file.includes('/')) throw new Error('Invalid file_path structure');
  let agentRe;
  try {
    agentRe = new RegExp(cfg.AGENT_DIR_REGEX);
  } catch (e) {
    throw new Error(`Invalid AGENT_DIR_REGEX: ${e.message}`);
  }
  if (!agentRe.test(parsed.folder)) throw new Error('agent folder not allowed');
  if (cfg.AGENT_FOLDERS.length && !cfg.AGENT_FOLDERS.includes(parsed.folder)) {
    throw new Error('agent folder not in AGENT_FOLDERS allow list');
  }
  return norm;
}

function isSftpDir(entry) {
  const a = entry.attrs;
  if (!a) return false;
  if (typeof a.isDirectory === 'function') return a.isDirectory();
  return (a.mode & 0o040000) === 0o040000;
}

function buildSftpConnectOpts() {
  const opts = {
    host: cfg.REMOTE_HOST,
    port: cfg.REMOTE_PORT,
    username: cfg.REMOTE_USER,
    password: cfg.REMOTE_PASS,
    readyTimeout: cfg.READY_TIMEOUT_MS,
    keepaliveInterval: 10000,
    keepaliveCountMax: 3,
  };
  if (cfg.SFTP_DEBUG) opts.debug = (msg) => console.log('[ssh2]', msg);
  return opts;
}

// ── SFTP (ssh2) ───────────────────────────────────────────────────────────────

function listPdfsFromSftp(explicitFolders) {
  return new Promise((resolve, reject) => {
    const conn = new Client();
    const results = [];
    let settled = false;
    let agentRe;
    try {
      agentRe = new RegExp(cfg.AGENT_DIR_REGEX);
    } catch (e) {
      return reject(new Error(`Invalid AGENT_DIR_REGEX: ${e.message}`));
    }

    function done(err) {
      if (settled) return;
      settled = true;
      try { conn.end(); } catch (_) {}
      err ? reject(err) : resolve(results);
    }

    conn.on('error', (err) => done(err));

    conn.on('ready', () => {
      conn.sftp((err, sftp) => {
        if (err) return done(err);

        (async () => {
          let folders;
          if (Array.isArray(explicitFolders) && explicitFolders.length) {
            folders = explicitFolders;
          } else if (cfg.AGENT_FOLDERS.length) {
            folders = cfg.AGENT_FOLDERS;
          } else {
            folders = await new Promise((res, rej) => {
              sftp.readdir(cfg.REMOTE_ROOT, (e, list) => {
                if (e) return rej(e);
                res(
                  list
                    .filter((ent) => ent.filename && isSftpDir(ent) && agentRe.test(ent.filename))
                    .map((ent) => ent.filename)
                    .sort()
                );
              });
            });
          }

          if (folders.length === 0) return done(null);

          let pending = folders.length;
          for (const folder of folders) {
            const dirPath = joinPath(cfg.REMOTE_ROOT, folder);
            sftp.readdir(dirPath, (readErr, list) => {
              if (!readErr) {
                for (const f of list) {
                  if (!f.filename?.toLowerCase().endsWith('.pdf')) continue;
                  const mtime = f.attrs?.mtime;
                  results.push({
                    agent_folder: folder,
                    file_name: f.filename,
                    file_path: `${dirPath}/${f.filename}`,
                    size: String(f.attrs?.size ?? 0),
                    modified_at: new Date((mtime ?? 0) * 1000).toISOString(),
                  });
                }
              } else {
                console.warn(`[sftp] Cannot read ${dirPath}:`, readErr.message);
              }
              if (--pending === 0) done(null);
            });
          }
        })().catch(done);
      });
    });

    conn.connect(buildSftpConnectOpts());
  });
}

function deleteFromSftp(remotePath) {
  return new Promise((resolve, reject) => {
    const conn = new Client();
    let settled = false;

    function done(err) {
      if (settled) return;
      settled = true;
      try { conn.end(); } catch (_) {}
      err ? reject(err) : resolve();
    }

    conn.on('error', (err) => done(err));

    conn.on('ready', () => {
      conn.sftp((err, sftp) => {
        if (err) return done(err);
        sftp.unlink(remotePath, (unlinkErr) => {
          if (unlinkErr) {
            const c = unlinkErr.code;
            if (c === 2 || c === 'ENOENT' || /no such file/i.test(unlinkErr.message)) {
              const e = new Error('File not found');
              e.code = 'ENOENT';
              return done(e);
            }
            return done(unlinkErr);
          }
          done(null);
        });
      });
    });

    conn.connect(buildSftpConnectOpts());
  });
}

function downloadFromSftp(remotePath) {
  return new Promise((resolve, reject) => {
    const conn = new Client();
    let settled = false;

    function done(err, buf) {
      if (settled) return;
      settled = true;
      try { conn.end(); } catch (_) {}
      err ? reject(err) : resolve(buf);
    }

    conn.on('error', (err) => done(err));
    conn.on('ready', () => {
      conn.sftp((err, sftp) => {
        if (err) return done(err);
        const chunks = [];
        const stream = sftp.createReadStream(remotePath);
        stream.on('data', (c) => chunks.push(c));
        stream.on('error', (e) => done(e));
        stream.on('end', () => done(null, Buffer.concat(chunks)));
      });
    });

    conn.connect(buildSftpConnectOpts());
  });
}

// ── FTP / FTPS (basic-ftp) ────────────────────────────────────────────────────

async function listPdfsFromFtp(protocol, explicitFolders) {
  let agentRe;
  try {
    agentRe = new RegExp(cfg.AGENT_DIR_REGEX);
  } catch (e) {
    throw new Error(`Invalid AGENT_DIR_REGEX: ${e.message}`);
  }

  const client = new ftp.Client(cfg.READY_TIMEOUT_MS);
  if (cfg.SFTP_DEBUG) client.ftp.verbose = true;

  try {
    await client.access({
      host: cfg.REMOTE_HOST,
      port: cfg.REMOTE_PORT,
      user: cfg.REMOTE_USER,
      password: cfg.REMOTE_PASS,
      secure: protocol === 'ftps',
    });

    let folders;
    if (Array.isArray(explicitFolders) && explicitFolders.length) {
      folders = explicitFolders;
    } else if (cfg.AGENT_FOLDERS.length) {
      folders = cfg.AGENT_FOLDERS;
    } else {
      const rootList = await client.list(cfg.REMOTE_ROOT);
      folders = rootList
        .filter((f) => f.isDirectory && agentRe.test(f.name))
        .map((f) => f.name)
        .sort();
    }

    const results = [];
    for (const folder of folders) {
      const dirPath = joinPath(cfg.REMOTE_ROOT, folder).replace(/\/{2,}/g, '/');
      try {
        const entries = await client.list(dirPath);
        for (const f of entries) {
          if (!f.isFile || !f.name.toLowerCase().endsWith('.pdf')) continue;
          results.push({
            agent_folder: folder,
            file_name: f.name,
            file_path: `${dirPath}/${f.name}`.replace(/\/{2,}/g, '/'),
            size: String(f.size ?? 0),
            modified_at: f.modifiedAt ? f.modifiedAt.toISOString() : new Date(0).toISOString(),
          });
        }
      } catch (e) {
        console.warn(`[ftp] Cannot read ${dirPath}:`, e.message);
      }
    }
    return results;
  } finally {
    client.close();
  }
}

async function downloadFromFtp(protocol, remotePath) {
  const { Writable } = require('stream');
  const client = new ftp.Client(cfg.READY_TIMEOUT_MS);
  if (cfg.SFTP_DEBUG) client.ftp.verbose = true;

  try {
    await client.access({
      host: cfg.REMOTE_HOST,
      port: cfg.REMOTE_PORT,
      user: cfg.REMOTE_USER,
      password: cfg.REMOTE_PASS,
      secure: protocol === 'ftps',
    });
    const chunks = [];
    const sink = new Writable({
      write(chunk, _enc, cb) {
        chunks.push(chunk);
        cb();
      },
    });
    await client.downloadTo(sink, remotePath);
    return Buffer.concat(chunks);
  } finally {
    client.close();
  }
}

async function deleteFromFtp(protocol, remotePath) {
  const client = new ftp.Client(cfg.READY_TIMEOUT_MS);
  if (cfg.SFTP_DEBUG) client.ftp.verbose = true;

  async function removeWithCwdFallback(absPath) {
    try {
      await client.remove(absPath);
      return;
    } catch (firstErr) {
      // Molti server interpretano DELE solo sul nome file nella CWD corrente;
      // un path assoluto tipo "/AGENTE_001/doc.pdf" risponde 550 / "not found"
      // anche se RETR sullo stesso path funziona.
      const i = absPath.lastIndexOf('/');
      const dir = i > 0 ? absPath.slice(0, i) : '/';
      const base = i >= 0 ? absPath.slice(i + 1) : absPath;
      if (!base) throw firstErr;
      let pwdBefore;
      try {
        pwdBefore = await client.pwd();
      } catch (_) {
        pwdBefore = null;
      }
      try {
        await client.cd(dir);
        await client.remove(base);
      } finally {
        if (pwdBefore != null) {
          try {
            await client.cd(pwdBefore);
          } catch (_) {
            /* best-effort restore */
          }
        }
      }
    }
  }

  try {
    await client.access({
      host: cfg.REMOTE_HOST,
      port: cfg.REMOTE_PORT,
      user: cfg.REMOTE_USER,
      password: cfg.REMOTE_PASS,
      secure: protocol === 'ftps',
    });
    await removeWithCwdFallback(remotePath);
  } catch (e) {
    const msg = String(e.message || e);
    if (/550|not found|no such file|file unavailable/i.test(msg)) {
      const ne = new Error('File not found');
      ne.code = 'ENOENT';
      throw ne;
    }
    throw e;
  } finally {
    client.close();
  }
}

// ── public API ────────────────────────────────────────────────────────────────

async function listPdfs(folders) {
  const p = cfg.REMOTE_PROTOCOL;
  if (p === 'sftp') return listPdfsFromSftp(folders);
  return listPdfsFromFtp(p, folders);
}

async function deleteFile(remotePath) {
  const norm = assertDeletablePath(remotePath);
  const p = cfg.REMOTE_PROTOCOL;
  if (p === 'sftp') return deleteFromSftp(norm);
  return deleteFromFtp(p, norm);
}

async function downloadFile(remotePath) {
  // Reuse the same path safety rules as delete — we only ever read/download
  // PDFs from agent folders under REMOTE_ROOT.
  const norm = assertDeletablePath(remotePath);
  const p = cfg.REMOTE_PROTOCOL;
  if (p === 'sftp') return downloadFromSftp(norm);
  return downloadFromFtp(p, norm);
}

module.exports = { listPdfs, deleteFile, downloadFile };
