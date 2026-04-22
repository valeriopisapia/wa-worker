# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## What this is

A one-shot Node.js worker that polls an SFTP/FTP/FTPS server for new PDF files and sends a WhatsApp Business notification for each one (via Twilio), then deletes the remote file. Designed to run on a schedule (Heroku Scheduler, cron, etc.) — it starts, does its work, and exits.

## Running

```bash
node index.js        # run once (exits 0 on success, 1 on fatal error)
npm start            # same
```

No long-running server. No test suite. No build step.

### Local end-to-end testing

Full stack locally (Postgres + SFTP in Docker, real WhatsApp via Twilio sandbox):

```bash
npm run local:up      # boot postgres + sftp containers
npm run local:seed    # seed agent_mapping + upload test PDFs
npm run local:run     # run the worker once
npm run local:reset   # wipe DB + SFTP for a clean re-run
```

See `LOCAL-TESTING.md` for the full step-by-step guide.

## Environment

Copy `.env.example` → `.env` and fill in values before running locally.

Required vars: `DATABASE_URL`, `SFTP_HOST`, `SFTP_USER`, `TWILIO_ACCOUNT_SID`, `TWILIO_AUTH_TOKEN`, `TWILIO_WA_FROM`.

Key optional vars:
- `REMOTE_FS_PROTOCOL` — `sftp` (default), `ftp`, or `ftps`
- `SFTP_AGENT_ROOT` — root directory on the remote (default `/`)
- `SFTP_AGENT_DIR_REGEX` — regex to match agent sub-folders (default `^AGENTE_\d+$`)
- `SFTP_AGENT_FOLDERS` — comma-separated allow-list; if empty, all folders matching the regex are discovered automatically
- `SFTP_DEBUG=1` — enables verbose ssh2 / basic-ftp logging
- `TWILIO_CONTENT_SID` — approved WhatsApp Content Template SID (`HX...`). Required in production (outside 24h window); leave empty for freeform sandbox messages.
- `TWILIO_STATUS_CALLBACK` — optional webhook URL for delivery/read receipts
- `WA_MESSAGE_TEMPLATE` — override the freeform default message (used only when `TWILIO_CONTENT_SID` is empty; `{file_name}` placeholder)
- `R2_ACCOUNT_ID`, `R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY`, `R2_BUCKET` — Cloudflare R2 bucket (required for PDF attachments)
- `R2_PUBLIC_BASE_URL` — if set, generates public URLs; otherwise uses signed GET URLs
- `R2_SIGNED_URL_TTL_SEC` — default `3600`

## Architecture

```
index.js          entry point — calls run(), closes DB, exits
processor.js      orchestration: DB agents → FTP list → dedup → download → R2 upload → WA send → FTP+R2 delete → mark processed
sftp.js           remote FS abstraction (list/download/delete). SFTP via ssh2, FTP/FTPS via basic-ftp
whatsapp.js       Twilio REST API — sends a WhatsApp message (optional MediaUrl for PDF attachment)
r2.js             Cloudflare R2 adapter (S3-compatible). Uploads PDFs + generates signed or public URLs + delete
db.js             PostgreSQL via pg Pool — migration, dedup check, agent→phone mapping
config.js         reads & validates all env vars (fails fast on missing required vars)
```

### Operating modes (two orthogonal axes)

**Attach mode** (governs whether the PDF is included):
- `ATTACHMENT` — all `R2_*` vars are set. PDF is uploaded to R2 and sent via `MediaUrl`.
- `TEXT-ONLY` — any `R2_*` missing. Only the filename is mentioned; useful for dev/dry-run.

**Delivery mode** (governs which Twilio API shape is used):
- `CONTENT_TEMPLATE` — `TWILIO_CONTENT_SID` is set. Uses `ContentSid` + `ContentVariables`. Required in production (outbound messages outside the 24h WhatsApp window).
- `FREEFORM` — `TWILIO_CONTENT_SID` is empty. Uses `Body` with the `WA_MESSAGE_TEMPLATE` string. Only works in Twilio sandbox or within the 24h session window.

Both modes are logged at startup.

### Data flow

Il DB è la **source of truth** per chi riceve cosa: le cartelle FTP che non sono in `agent_mapping` vengono ignorate (non vengono neppure aperte sul server remoto).

1. `db.getAllAgentMappings()` → lista degli agenti configurati (`agent_folder → wa_phone`). Se è vuota il worker esce senza fare nulla.
2. `sftp.listPdfs(folders)` apre solo quelle cartelle `SFTP_AGENT_ROOT/<agent_folder>/*.pdf`.
3. Ogni file è controllato contro `processed_files` in Postgres (dedup by `file_path`).
4. **ATTACHMENT**: `sftp.downloadFile()` → `r2.putObject()` → URL → `whatsapp.sendMessage(..., { mediaUrl })`. **TEXT-ONLY** (nessun `R2_*`): nessun download locale; si invia solo il messaggio (nome file nel template / variabili template).
5. `whatsapp.sendMessage()` POSTa a Twilio (`/2010-04-01/Accounts/{SID}/Messages.json`) con `From`/`To` prefissati `whatsapp:` (e `MediaUrl` se allegando).
6. **Solo se l'invio al punto 5 va a buon fine**: `sftp.deleteFile(file_path)` rimuove il PDF dal server remoto (FTP/SFTP/FTPS). Su **FTP**, se `DELE` con path assoluto fallisce (comportamento tipico di alcuni server), si ritenta con `CWD` nella cartella agente e `DELE` sul solo nome file. In ATTACHMENT si elimina anche l'oggetto da R2 (`r2.deleteObject()`). Poi si inserisce la riga in `processed_files` (`ON CONFLICT DO NOTHING`). Se l'invio fallisce, il file **resta** sull'FTP così può essere ritentato al prossimo run. Nei log cerca `Remote PDF deleted:` oppure un warning se la delete remota non va a buon fine.

> Nota R2: Twilio fetch-a il media subito dopo l'accettazione della richiesta.
> La cancellazione immediata dopo `sendMessage()` funziona nella pratica. Come
> safety net è **già configurata** una lifecycle rule sul bucket `wa-pdf-outbox`
> (`outbound-cleanup`: prefix `outbound/`, expire 1 giorno). Per riapplicarla
> (o replicarla su un altro bucket):
>
> ```bash
> # Via wrangler (richiede `wrangler login` una volta):
> CLOUDFLARE_ACCOUNT_ID=<account-id> \
>   npx wrangler r2 bucket lifecycle add <bucket> outbound-cleanup outbound/ \
>     --expire-days 1 --abort-multipart-days 1 --force
>
> # Via script (richiede un token R2 "Admin Read & Write"):
> node scripts/prod/r2-set-lifecycle.js
> ```

### DB schema (auto-migrated on startup)

- `processed_files` — dedup log: `file_path UNIQUE`, `agent_folder`, `wa_message_id`
- `agent_mapping` — lookup: `agent_folder → wa_phone` (**popola questa tabella prima della prima run** — vedi `scripts/prod/seed-agents-prod.js`)

## GitHub (repo pubblico = solo cartella `worker`)

Il codice pubblicato su [valeriopisapia/wa-worker](https://github.com/valeriopisapia/wa-worker) è lo **stesso albero** della cartella `worker/` nel monorepo locale.

**Non** usare `git push github-wa-worker heroku-worker:main`: quel branch contiene **tutta** la history del subtree, inclusi commit vecchi dove erano finiti segreti in `.env.example` / `heroku-config-set.sh`. GitHub **Push Protection** (GH013) blocca il push.

La pubblicazione corretta è `scripts/publish-github.sh`: fa `git subtree split`, poi crea **un solo commit orfano** (nessun parent) dal tree corrente e fa `git push --force` su `main`. Così su GitHub non arriva history sporca.

Dal **root del monorepo** il remote è già configurato come `github-wa-worker`. Da `worker/`:

```bash
npm run deploy:github        # alias: publish-github.sh (sempre --force su main)
npm run deploy:github:force  # identico; tenuto per abitudine
# messaggio del commit su GitHub:
PUBLISH_MSG="fix: FTP delete" npm run deploy:github
```

**Setup una tantum** (se cloni il monorepo su un’altra macchina):

```bash
git remote add github-wa-worker https://github.com/valeriopisapia/wa-worker.git
```

Non committare mai `.env` o segreti: restano fuori grazie a `worker/.gitignore`.

## Deploying to Heroku

The worker is deployed as a git subtree, not the full repo:

```bash
npm run deploy:heroku        # subtree split + push
npm run deploy:heroku:force  # same with --force
```

On Heroku, no permanent dyno is needed. Use **Heroku Scheduler** add-on with command `node index.js` on whatever interval you want (hourly is typical).

The `Procfile` only defines a `release` phase that runs the DB migration on every deploy.

To provision from scratch:
```bash
# 1) Crea l'app + add-on
heroku create <app-name>
heroku addons:create heroku-postgresql:essential-0 --app <app-name>
heroku addons:create scheduler:standard --app <app-name>

# 2) Imposta le env vars (FTP produzione, Twilio, R2) — i segreti restano fuori dal repo:
#    cp .env.example .env.heroku && compila .env.heroku, poi:
HEROKU_ENV_FILE=.env.heroku bash heroku-config-set.sh <app-name>

# 3) Primo deploy (crea le tabelle via `release: … migrate`)
npm run deploy:heroku

# 4) Popola agent_mapping con gli agenti reali — vedi sezione sotto

# 5) Apri lo Scheduler e aggiungi "node index.js" ogni ora
heroku addons:open scheduler --app <app-name>
```

### Popolare `agent_mapping` in produzione

Due modi. **Preferire il modo A**: i numeri degli agenti restano sul tuo laptop
e non finiscono nel repo git.

**A — Seed dal laptop puntando al DB Heroku (consigliato)**

```bash
cd worker
export DATABASE_URL=$(heroku config:get DATABASE_URL --app <app-name>)
# modifica l'array AGENTS in scripts/prod/seed-agents-prod.js con i numeri reali,
# SENZA committare le modifiche
node scripts/prod/seed-agents-prod.js
# (opzionale) rimuovi dall'environment il DATABASE_URL appena usato
unset DATABASE_URL
```

Lo script legge `DATABASE_URL` dall'env; quando esportato come sopra
sovrascrive quello del `.env` locale e scrive direttamente sul Postgres Heroku.

**B — Commit dei numeri + `heroku run`**

Solo se i numeri possono stare nel repo:

```bash
# modifica l'array AGENTS, poi:
git add worker/scripts/prod/seed-agents-prod.js
git commit -m "Popola agent_mapping"
npm --prefix worker run deploy:heroku
heroku run node scripts/prod/seed-agents-prod.js --app <app-name>
```

### Aggiornare la mappatura (aggiunte / modifiche / rimozioni)

Lo script è idempotente: `INSERT … ON CONFLICT (agent_folder) DO UPDATE`.
Riesegui con l'opzione A dopo aver modificato `AGENTS`.

Per rimuovere un agente (la sola modifica allo script non basta):

```bash
heroku pg:psql --app <app-name> \
  -c "DELETE FROM agent_mapping WHERE agent_folder = 'AGENTE_XXX';"
```

## Path safety

`sftp.js` enforces strict path validation before any delete: paths must be under `SFTP_AGENT_ROOT`, match `SFTP_AGENT_DIR_REGEX`, end in `.pdf`, and contain no `..` traversal. This is intentional — do not weaken it.
