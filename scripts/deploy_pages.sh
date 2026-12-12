#!/bin/bash
# Pubblica la build su GitHub Pages (repo pubblico ValerioDolci/hex-tactics-3d-play, solo build).
#
# Uso:   ./scripts/deploy_pages.sh "messaggio commit"
# URL:   https://valeriodolci.github.io/hex-tactics-3d-play/
#
# Rifà la build e copia nel clone del repo Pages tutto dist/ (pagine, assets/, manifest, icone, sw.js) (README, img/ e licenses/ restano come sono), poi commit e push se qualcosa è cambiato.

set -euo pipefail
export PATH=/opt/homebrew/bin:$PATH

MSG="${1:-Aggiorna la demo}"
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
PAGES="$ROOT/../scratch/hex3d-pages"

cd "$ROOT"
npx tsc --noEmit
npx vite build >/dev/null

if [ ! -d "$PAGES/.git" ]; then
  git clone -q https://github.com/ValerioDolci/hex-tactics-3d-play.git "$PAGES"
fi
cd "$PAGES"
git config user.name ValerioDolci
git config user.email valerio.dolci89@gmail.com
git pull -q origin main

rm -rf assets
cp -R "$ROOT/dist/." .   # pagine, assets/, manifest, icone, sw.js (public/)

if [ -n "$(git status --porcelain)" ]; then
  git add -A
  git commit -qm "$MSG

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
  git push -q origin main
  echo "[deploy] pushato: https://valeriodolci.github.io/hex-tactics-3d-play/ (online in ~30 s)"
else
  echo "[deploy] nessun cambio"
fi
