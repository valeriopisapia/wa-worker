#!/usr/bin/env bash
# Uso:
#   cd worker
#   cp .env.example .env.heroku
#   # compila .env.heroku con i valori di PRODUZIONE (file gitignored)
#   HEROKU_ENV_FILE=.env.heroku bash heroku-config-set.sh <nome-app-heroku>
#
# I segreti non stanno mai in questo script: così il repo può essere pubblicato
# su GitHub senza violare il push protection.

set -euo pipefail

APP=${1:?Specifica il nome dell\'app Heroku come primo argomento}

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ENV_REL="${HEROKU_ENV_FILE:?Imposta HEROKU_ENV_FILE (es. .env.heroku). Crea il file da .env.example — vedi CLAUDE.md.}"
ENV_PATH="$SCRIPT_DIR/$ENV_REL"
if [ ! -f "$ENV_PATH" ]; then
  echo "File mancante: $ENV_PATH" >&2
  exit 1
fi

set -a
# shellcheck disable=SC1090
source "$ENV_PATH"
set +a

: "${SFTP_HOST:?SFTP_HOST mancante in $ENV_REL}"
: "${SFTP_USER:?SFTP_USER mancante in $ENV_REL}"
: "${TWILIO_ACCOUNT_SID:?TWILIO_ACCOUNT_SID mancante in $ENV_REL}"
: "${TWILIO_AUTH_TOKEN:?TWILIO_AUTH_TOKEN mancante in $ENV_REL}"
: "${TWILIO_WA_FROM:?TWILIO_WA_FROM mancante in $ENV_REL}"

heroku config:set \
  REMOTE_FS_PROTOCOL="${REMOTE_FS_PROTOCOL:-ftp}" \
  SFTP_HOST="$SFTP_HOST" \
  SFTP_USER="$SFTP_USER" \
  SFTP_PASS="${SFTP_PASS:-}" \
  SFTP_PORT="${SFTP_PORT:-21}" \
  SFTP_AGENT_ROOT="${SFTP_AGENT_ROOT:-/}" \
  SFTP_AGENT_DIR_REGEX="${SFTP_AGENT_DIR_REGEX:-^AGENTE_\\d+$}" \
  SFTP_AGENT_FOLDERS="${SFTP_AGENT_FOLDERS:-}" \
  SFTP_READY_TIMEOUT_MS="${SFTP_READY_TIMEOUT_MS:-25000}" \
  SFTP_DEBUG="${SFTP_DEBUG:-0}" \
  TWILIO_ACCOUNT_SID="$TWILIO_ACCOUNT_SID" \
  TWILIO_AUTH_TOKEN="$TWILIO_AUTH_TOKEN" \
  TWILIO_WA_FROM="$TWILIO_WA_FROM" \
  TWILIO_CONTENT_SID="${TWILIO_CONTENT_SID:-}" \
  TWILIO_STATUS_CALLBACK="${TWILIO_STATUS_CALLBACK:-}" \
  WA_MESSAGE_TEMPLATE="${WA_MESSAGE_TEMPLATE:-Nuovo documento disponibile: {file_name}}" \
  R2_ACCOUNT_ID="${R2_ACCOUNT_ID:-}" \
  R2_ACCESS_KEY_ID="${R2_ACCESS_KEY_ID:-}" \
  R2_SECRET_ACCESS_KEY="${R2_SECRET_ACCESS_KEY:-}" \
  R2_BUCKET="${R2_BUCKET:-}" \
  R2_PUBLIC_BASE_URL="${R2_PUBLIC_BASE_URL:-}" \
  R2_SIGNED_URL_TTL_SEC="${R2_SIGNED_URL_TTL_SEC:-3600}" \
  NODE_ENV="production" \
  --app "$APP"

echo ""
echo "✓ Config impostata."
echo ""
echo "Se è la prima volta, aggiungi anche Postgres e Scheduler:"
echo "  heroku addons:create heroku-postgresql:essential-0 --app $APP"
echo "  heroku addons:create scheduler:standard --app $APP"
echo ""
echo "Popola agent_mapping (numeri WhatsApp degli agenti)."
echo "Modo consigliato (numeri NON committati nel repo):"
echo "  export DATABASE_URL=\$(heroku config:get DATABASE_URL --app $APP)"
echo "  # modifica AGENTS in scripts/prod/seed-agents-prod.js"
echo "  node scripts/prod/seed-agents-prod.js"
echo "  unset DATABASE_URL"
echo ""
echo "Scheduler: node index.js — Every hour"
