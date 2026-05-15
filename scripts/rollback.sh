#!/usr/bin/env bash
# =====================================================================
# Faza 17 — rollback do poprzedniego commita.
# =====================================================================
# Cofa kod do commita zapisanego w `.deploy-previous-commit` przez
# `deploy.sh`, odbudowuje i restartuje kontenery. NIE przywraca bazy —
# do tego użyj `backend/scripts/restore.sh` z plikiem `db-pre-deploy-*`.
#
# Użycie:
#   ./scripts/rollback.sh
# =====================================================================
set -euo pipefail

cd "$(dirname "$0")/.."

if [[ ! -f ".deploy-previous-commit" ]]; then
  echo "[rollback] BŁĄD — brak `.deploy-previous-commit` (czy uruchamiałeś deploy.sh?)" >&2
  exit 2
fi

PREVIOUS_COMMIT=$(cat .deploy-previous-commit)
CURRENT_COMMIT=$(git rev-parse HEAD)

if [[ "$PREVIOUS_COMMIT" == "$CURRENT_COMMIT" ]]; then
  echo "[rollback] Jesteśmy już na poprzednim commicie ($CURRENT_COMMIT). Nic do zrobienia."
  exit 0
fi

echo "[rollback] Cofnięcie z $CURRENT_COMMIT → $PREVIOUS_COMMIT"
read -p "[rollback] Kontynuować? (yes/no): " CONFIRM
[[ "$CONFIRM" == "yes" ]] || exit 0

echo "[rollback] 1/3 git checkout $PREVIOUS_COMMIT"
git checkout "$PREVIOUS_COMMIT"

echo "[rollback] 2/3 docker compose build --pull"
docker compose build --pull

echo "[rollback] 3/3 docker compose up -d"
docker compose up -d

GATEWAY_PORT="${GATEWAY_PORT:-8090}"
HEALTH_URL="http://localhost:${GATEWAY_PORT}/crm/api/health"

for i in {1..20}; do
  if curl -fsS "$HEALTH_URL" >/dev/null 2>&1; then
    echo "[rollback] OK — backend wstał ($CURRENT_COMMIT cofnięty)."
    echo "[rollback] UWAGA: jeśli były migracje DB w nowym kodzie — baza może być w schemacie nowszym niż kod."
    echo "[rollback] Jeśli tak, przywróć też bazę przez backend/scripts/restore.sh z db-pre-deploy-*"
    exit 0
  fi
  sleep 2
done

echo "[rollback] BŁĄD — backend nie wstaje po cofnięciu. Logi:" >&2
docker compose logs --tail=60 backend >&2
exit 4
