# Local testing — flusso end-to-end

Gira tutto il worker sul tuo Mac: Postgres + server SFTP in Docker, poi il worker Node in locale che manda un vero messaggio WhatsApp via **Twilio Sandbox**.

## Prerequisiti (una tantum)

1. **Docker Desktop** attivo.
2. **Node.js ≥ 20**.
3. **Account Twilio gratuito** → [twilio.com/try-twilio](https://www.twilio.com/try-twilio).
4. **Joina il Sandbox WhatsApp di Twilio**:
   - Console → `Messaging → Try it out → Send a WhatsApp message`.
   - Dal tuo WhatsApp personale manda al numero mostrato (tipicamente `+1 415 523 8886`) il codice `join <parola-parola>`.
   - Ricevi la conferma "You are all set!" → da ora il tuo numero può ricevere messaggi dal sandbox per **72h** (si rinnova a ogni messaggio che ricevi o mandi).
5. Dalla [Console Twilio](https://console.twilio.com/) copia:
   - **Account SID** (inizia con `AC...`)
   - **Auth Token** (click "View" per rivelarlo)

## 1) Configura il `.env`

```bash
cd worker
cp .env.example .env
```

Edita `worker/.env` mettendo:

```env
# Remote FS — punta al container SFTP locale
SFTP_HOST=localhost
SFTP_PORT=2222
SFTP_USER=testuser
SFTP_PASS=testpass
REMOTE_FS_PROTOCOL=sftp
SFTP_AGENT_ROOT=/upload
SFTP_AGENT_DIR_REGEX=^AGENTE_\d+$

# Twilio (dal passo "Prerequisiti")
TWILIO_ACCOUNT_SID=ACxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx
TWILIO_AUTH_TOKEN=xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx
TWILIO_WA_FROM=whatsapp:+14155238886

# Postgres locale (docker-compose)
DATABASE_URL=postgresql://worker:worker@localhost:5433/worker

# Cloudflare R2 (opzionale — abilita l'invio con PDF ALLEGATO)
R2_ACCOUNT_ID=
R2_ACCESS_KEY_ID=
R2_SECRET_ACCESS_KEY=
R2_BUCKET=
R2_PUBLIC_BASE_URL=
R2_SIGNED_URL_TTL_SEC=3600

# Local seed
LOCAL_TEST_TO_PHONE=+39TUONUMEROSMARTPHONE
LOCAL_TEST_AGENT_FOLDER=AGENTE_001
LOCAL_TEST_PDF_COUNT=2
```

> ⚠️ `LOCAL_TEST_TO_PHONE` deve essere **lo stesso numero con cui hai fatto `join` al sandbox**, altrimenti Twilio rifiuta con errore `63007` o `21608`.

> 💡 Se lasci le `R2_*` vuote, il worker parte in **modalità TEXT-ONLY** e manda solo un messaggio con il nome del file (niente allegato). Riempile per attivare l'invio del PDF vero.

## 1b) (Opzionale) Configura Cloudflare R2 per allegare il PDF

Twilio/WhatsApp non accettano il binario del PDF direttamente: vogliono un **URL HTTPS pubblico** da cui scaricare il file. Usiamo R2 come "buca temporanea" con signed URL brevi.

### Crea il bucket

1. [Cloudflare Dashboard](https://dash.cloudflare.com/) → **R2 Object Storage**.
2. Clicca **Create bucket** → nome es. `wa-pdf-outbox` → regione **Automatic**.
3. Prendi nota del **nome del bucket** (va in `R2_BUCKET`).

### Account ID

Sempre nel dashboard Cloudflare, in alto a destra clicca sulla tua icona → vedi **Account ID**. Oppure nella pagina R2 è in alto a destra. Va in `R2_ACCOUNT_ID`.

### Crea API Token (Access Key + Secret)

1. Dashboard R2 → **Manage R2 API Tokens** (link a destra) → **Create API token**.
2. Nome: es. `worker-pdf-upload`.
3. Permessi: **Object Read & Write**.
4. Scope: **Specific bucket** → seleziona `wa-pdf-outbox`.
5. TTL: a piacere (anche *Forever* per dev).
6. **Create API Token** → copia **Access Key ID** e **Secret Access Key** (il secret si vede **una sola volta**).

Metti i valori nel `.env`:

```env
R2_ACCOUNT_ID=xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx
R2_ACCESS_KEY_ID=xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx
R2_SECRET_ACCESS_KEY=xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx
R2_BUCKET=wa-pdf-outbox
```

### (Opzionale) Lifecycle rule per auto-cleanup

Il worker non cancella gli oggetti da R2: affidati a una lifecycle rule.

1. Nel bucket → tab **Settings** → **Object lifecycle rules** → **Add rule**.
2. Scope: tutto il bucket (o prefix `outbound/`).
3. Action: **Delete objects** dopo **1 day** (o quanto vuoi).

### (Opzionale) Public bucket invece di signed URL

Se preferisci URL pubblici non firmati:

1. Bucket → **Settings** → **Public access** → abilita **r2.dev subdomain** (o collega un dominio custom).
2. Copia la base URL (tipo `https://pub-abcdefg.r2.dev`) in `R2_PUBLIC_BASE_URL`.

Così i link generati saranno del tipo `https://pub-abcdefg.r2.dev/outbound/2026-04-20/AGENTE_001/xxxx-doc.pdf`. Funzionano senza scadenza — ma **chiunque conosca il percorso può scaricarli**. Per PDF sensibili, lascia `R2_PUBLIC_BASE_URL` vuoto e il worker userà signed URL privati (TTL 1h di default).

## 2) Installa dipendenze

```bash
npm install
```

## 3) Avvia Postgres + SFTP in Docker

```bash
npm run local:up
```

Attendi ~5 secondi. Verifica:

```bash
docker ps --filter name=worker-
# Ti aspetti 2 container: worker-pg-local e worker-sftp-local
```

## 4) Seed: agent mapping + PDF di test

```bash
npm run local:seed
```

Cosa fa:
- `local:seed:db` — crea le tabelle (se non esistono) e inserisce una riga in `agent_mapping`: `AGENTE_001 → LOCAL_TEST_TO_PHONE`.
- `local:seed:sftp` — si collega al server SFTP locale e carica N PDF di test (nomi con timestamp) sotto `/upload/AGENTE_001/`.

Output atteso:

```
[seed-db] agent_mapping rows:
  AGENTE_001     → +39XXXXXXXXXX  (local-test)
[seed-sftp] connect testuser@localhost:2222 root=/upload folder=AGENTE_001
[seed-sftp] uploaded /upload/AGENTE_001/doc_2026-04-20T14-30-00-000Z_1.pdf (412 bytes)
[seed-sftp] uploaded /upload/AGENTE_001/doc_2026-04-20T14-30-00-000Z_2.pdf (412 bytes)
[seed-sftp] Done — 2 file(s) in /upload/AGENTE_001
```

## 5) Esegui il worker

```bash
npm run local:run
```

Cosa succede (in modalità **ATTACHMENT**, con R2 configurato):
1. Lista i PDF sotto `/upload/AGENTE_*/`.
2. Controlla `processed_files` (è vuota → tutti i file sono nuovi).
3. Legge `agent_mapping` per ogni agent folder.
4. **Scarica il PDF dal server SFTP in memoria.**
5. **Upload su R2** + genera signed URL (o URL pubblico se `R2_PUBLIC_BASE_URL` è settato).
6. **Chiama Twilio** con `MediaUrl` → il tuo smartphone riceve il PDF come allegato WhatsApp.
7. Cancella il PDF dal server SFTP.
8. Inserisce riga in `processed_files` con il `sid` Twilio.
9. Esce con codice 0.

Se le `R2_*` sono vuote, i passi 4-5 sono saltati: arriva solo il messaggio di testo (modalità **TEXT-ONLY**).

Output atteso in modalità ATTACHMENT:

```
[worker] Attach:   ATTACHMENT (R2 → Twilio MediaUrl)
[worker] Delivery: FREEFORM (no ContentSid — sandbox / 24h window only)
[worker] Listing PDFs from remote...
[worker] Found 2 PDF(s)
[worker] Downloaded doc_....pdf (612 bytes) → uploading to R2
[worker] R2 key=outbound/2026-04-20/AGENTE_001/xxxxxx-doc_....pdf
[worker] WA sent → +39XXXXXXXXXX | msg_id=SMxxxx... | file=doc_....pdf [attached]
[worker] Done — processed: 2, skipped: 0, failed: 0
```

Sul telefono arrivano 2 messaggi: un **documento PDF** + caption `"Nuovo documento disponibile: doc_....pdf"`.

## 6) Verifica lo stato

```bash
# vedi cosa è stato processato
docker exec -it worker-pg-local psql -U worker -d worker -c "SELECT agent_folder, file_name, wa_message_id, processed_at FROM processed_files ORDER BY processed_at DESC;"

# verifica che i PDF siano spariti dall'SFTP
sftp -P 2222 testuser@localhost
# password: testpass
# > ls /upload/AGENTE_001
```

## 7) Test idempotenza (dedup)

Ri-runna il worker senza ricaricare i PDF:

```bash
npm run local:run
```

Output atteso:

```
[worker] Found 0 PDF(s)
```

I file sono già stati cancellati dall'SFTP dopo l'invio → nulla da fare. Perfetto.

## 8) Test invii successivi

Ricarica nuovi PDF e ri-runna:

```bash
npm run local:seed:sftp
npm run local:run
```

I nomi file hanno un timestamp nuovo → nuove righe in `processed_files`, nuovi messaggi in arrivo.

## 9) Produzione: passare al Content Template approvato

In sandbox (o dentro la finestra 24h) i messaggi freeform funzionano. In produzione, per mandare notifiche outbound a numeri che non ti hanno scritto nelle ultime 24h, **devi** usare un Content Template WhatsApp approvato.

### Prerequisiti

- WhatsApp Sender attivo su Twilio (numero approvato, non sandbox).
- Content Template creato e **Approved** (vedi Template Builder nella Console Twilio).
- `ContentSid` del template (formato `HXxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx`).

### Attivazione

Incolla il SID nel `.env`:

```env
TWILIO_CONTENT_SID=HXxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx
```

Al prossimo `npm run local:run` il log mostrerà:

```
[worker] Delivery: CONTENT_TEMPLATE (approved)
```

Il payload inviato a Twilio passa da:

```
Body="Nuovo documento disponibile: foo.pdf"
MediaUrl=https://r2.../foo.pdf
```

a:

```
ContentSid=HXxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx
ContentVariables={"1":"foo.pdf"}
MediaUrl=https://r2.../foo.pdf     ← riempie l'header DOCUMENT del template
```

### Comportamento

- Se `TWILIO_CONTENT_SID` è **valorizzato** → template mode (production-safe).
- Se `TWILIO_CONTENT_SID` è **vuoto** → freeform mode (solo sandbox o 24h window).

Puoi alternare senza cambiare codice, basta editare il `.env`.

### Errori comuni

- **`Twilio API 400 (code=63016): Failed to send freeform message outside of the allowed window`** → stai mandando freeform a un numero fuori finestra 24h. Imposta `TWILIO_CONTENT_SID`.
- **`Twilio API 400 (code=63032): Template is not approved`** → il `ContentSid` è corretto ma lo stato non è ancora Approved, oppure hai copiato quello del template precedente rifiutato. Vai nella Console Twilio → Content Template Builder e verifica lo stato.

## Reset completo

Per ripartire da zero (svuota DB + ripulisce SFTP, **non** ferma i container):

```bash
npm run local:reset
```

Per spegnere tutto:

```bash
npm run local:down        # ferma i container (mantiene i dati)
npm run local:nuke        # ferma + cancella il volume Postgres
```

---

## Troubleshooting

**`Twilio API 401: Authenticate`**
→ `TWILIO_ACCOUNT_SID` o `TWILIO_AUTH_TOKEN` sbagliati, o hai Auth Token disattivato. Rigenera dalla Console Twilio.

**`Twilio API 400 (code=63007): Channel ... not found`**
→ Il numero `TWILIO_WA_FROM` non è abilitato sul tuo account. Per il sandbox deve essere esattamente `whatsapp:+14155238886`.

**`Twilio API 400 (code=21608): The number is unverified`** / il messaggio non arriva
→ Non hai fatto il `join <parola-parola>` dal numero destinatario, oppure la finestra 72h del sandbox è scaduta → manda un nuovo messaggio dal tuo WhatsApp al sandbox per riaprirla.

**`ECONNREFUSED localhost:5433` o `localhost:2222`**
→ Container non ancora pronti. `npm run local:logs` per controllare, oppure `docker ps`. Aspetta che Postgres risponda a `pg_isready`.

**`[worker] No WA mapping for agent_folder="AGENTE_001"`**
→ Non hai fatto `npm run local:seed:db`, oppure `LOCAL_TEST_TO_PHONE` mancava quando l'hai runnato. Riesegui il seed.

**`R2 is not configured (missing R2_ACCOUNT_ID / keys / bucket)`** oppure il log mostra `Mode: TEXT-ONLY` anche se hai riempito il `.env`
→ Hai riempito solo alcune delle 4 `R2_*` obbligatorie (`R2_ACCOUNT_ID`, `R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY`, `R2_BUCKET`). Deve esserci il valore in tutte e 4.

**`Twilio API 400 (code=12300): Invalid Content-Type` o `(code=11200): HTTP retrieval failure`**
→ Twilio non riesce a scaricare il PDF dall'URL che gli hai passato. Cause comuni:
- Signed URL scaduto prima che Twilio facesse il fetch (alza `R2_SIGNED_URL_TTL_SEC` a 3600+).
- `R2_PUBLIC_BASE_URL` sbagliato (tipo con `/` finale doppio, protocollo mancante, dominio non pubblico).
- Bucket non pubblico e stai usando `R2_PUBLIC_BASE_URL` → rimuovilo per tornare ai signed URL.

**`AccessDenied` / `SignatureDoesNotMatch` dall'SDK AWS**
→ API token R2 sbagliato o senza permessi sul bucket. Rigenera il token con scope **Object Read & Write** sul bucket specifico.

**I PDF non vengono cancellati**
→ Guarda i log: il delete ha protezione path strict (`assertDeletablePath`). Il path deve essere sotto `SFTP_AGENT_ROOT`, matchare `SFTP_AGENT_DIR_REGEX`, e finire in `.pdf`. In locale il layout generato dal seed rispetta tutto → se fallisce, controlla che `SFTP_AGENT_ROOT=/upload` nel `.env`.

**Voglio usare FTP invece di SFTP** (per testare `REMOTE_FS_PROTOCOL=ftp`)
→ Cambia il container in `docker-compose.local.yml` (es. `delfer/alpine-ftp-server` o simili). Il worker supporta già `ftp`/`ftps`. Per l'MVP l'SFTP basta.
