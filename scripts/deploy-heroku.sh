#!/usr/bin/env bash
# Deploya su Heroku solo la cartella worker/ tramite git subtree split.
# Uso (da worker/): npm run deploy:heroku
# Con --force: npm run deploy:heroku:force

set -euo pipefail

FORCE="${1:-}"
SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
REPO_ROOT="$(cd "$SCRIPT_DIR/../.." && pwd)"
cd "$REPO_ROOT"

echo "[deploy-heroku] Root: $REPO_ROOT"
echo "[deploy-heroku] Splitting worker/ subtree..."

SPLIT=$(git subtree split --prefix worker)
echo "[deploy-heroku] Split SHA: $SPLIT"

if [ "$FORCE" = "--force" ]; then
  git push heroku-worker "${SPLIT}:main" --force
else
  git push heroku-worker "${SPLIT}:main"
fi
