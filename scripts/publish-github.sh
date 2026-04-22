#!/usr/bin/env bash
# Pubblica su GitHub SOLO lo snapshot attuale della cartella worker/ come un
# commit senza parent. Necessario perché `git push … heroku-worker:main` invierebbe
# tutta la history del subtree, inclusi commit vecchi con segreti → GitHub
# Push Protection blocca (GH013).
#
# Uso (da worker/): npm run deploy:github
# Remote di default: github-wa-worker → branch main

set -euo pipefail

REPO_ROOT="$(git rev-parse --show-toplevel)"
cd "$REPO_ROOT"

REMOTE="${GITHUB_WA_WORKER_REMOTE:-github-wa-worker}"
REF="${GITHUB_WA_WORKER_REF:-refs/heads/main}"
MSG="${PUBLISH_MSG:-wa-worker: publish snapshot}"

git subtree split --prefix worker -b heroku-worker
TREE=$(git rev-parse heroku-worker^{tree})
NEW=$(git commit-tree "$TREE" -m "$MSG")

# Nota bash: non usare "$NEW:refs/..." dentro virgolette — ${NEW:0} è substring.
git push "$REMOTE" "$NEW":"$REF" --force

echo "Pushed orphan commit $NEW to $REMOTE $REF"
