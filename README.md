# wa-worker

Worker Node.js che legge gli agenti da Postgres, elenca i PDF sul server remoto (SFTP / FTP / FTPS), invia notifiche WhatsApp Business via Twilio (con allegato PDF su Cloudflare R2 se configurato), poi rimuove il file dal remoto e da R2.

Documentazione operativa e architettura: vedi [`CLAUDE.md`](./CLAUDE.md).

## Requisiti

- Node.js ≥ 20  
- Postgres (`DATABASE_URL`)  
- Variabili in `.env` — partire da [`.env.example`](./.env.example)

## Comandi rapidi

```bash
cp .env.example .env   # poi compila i valori
npm install
npm start              # una esecuzione (exit 0/1)
```

Test locale con Docker: `npm run local:up`, `npm run local:seed`, `npm run local:run` (dettagli in `CLAUDE.md` e `LOCAL-TESTING.md`).

## Repo e monorepo

Questo repository GitHub contiene **solo** il contenuto della cartella `worker` di un monorepo più grande. Gli aggiornamenti si pubblicano con `git subtree` (script `deploy:github` nel `package.json`).
