#!/usr/bin/env bash
# =====================================================================
# Faza 17 — deploy CRM na VPS.
# =====================================================================
# Uruchamiać z katalogu repo (np. `/opt/crm`) jako użytkownik z dostępem
# do docker-compose. Wymaga `.env` z sekretami i CORS_ORIGIN=https://tatanga.eu.
#
# Co robi:
#   1. Sanity-checks: katalog .env istnieje, repo czyste, branch=main,
#   2. Backup obecnej bazy (atomic via VACUUM INTO uruchamiane w kontenerze),
#   3. `git pull --ff-only`,
#   4. `docker compose build --pull` (z pull obrazów base),
#   5. `docker compose up -d` (rolling restart — wolumeny zachowane),
#   6. Health-check przez ~30 s,
#   7. Tail logów na 30 linii.
#
# Brak w deploy.sh:
#   - reload nginx VPS-a (zewnętrzny nginx kontekstuje też inne strony).
#     Jeśli zmienia się `nginx/nginx.conf` gateway-a → docker compose i tak
#     przeładuje gateway-a. Jeśli zmienia się GŁÓWNY `nginx.conf` VPS-a
#     (tatanga.eu) → osobna procedura ręczna (patrz docs/RUNBOOK.md).
# =====================================================================
set -euo pipefail

cd "$(dirname "$0")/.."  # root repo

echo "[deploy] === START $(date -Iseconds) ==="

# 1. Sanity-checks.
if [[ ! -f ".env" ]]; then
  echo "[deploy] BŁĄD — brak .env w katalogu $(pwd)" >&2
  exit 2
fi

if [[ -n "$(git status --porcelain)" ]]; then
  echo "[deploy] BŁĄD — repo ma niezacommitowane zmiany. Wyjście." >&2
  git status --short >&2
  exit 2
fi

BRANCH=$(git rev-parse --abbrev-ref HEAD)
if [[ "$BRANCH" != "main" ]]; then
  echo "[deploy] OSTRZEŻENIE — jesteś na branchu '$BRANCH', oczekiwany 'main'." >&2
  read -p "[deploy] Kontynuować? (yes/no): " CONFIRM
  [[ "$CONFIRM" == "yes" ]] || exit 0
fi

# 2. Backup bazy zanim cokolwiek ruszymy.
TS=$(date +%Y%m%d-%H%M%S)
PRE_DEPLOY_BACKUP="./sqlite_data/backups/db-pre-deploy-${TS}.sqlite"
mkdir -p "./sqlite_data/backups"
if [[ -f "./sqlite_data/database.sqlite" ]]; then
  echo "[deploy] 1/5 Backup bazy → $PRE_DEPLOY_BACKUP"
  # VACUUM INTO przez sqlite3 CLI w hoście jeśli jest, inaczej cp (mniej atomic, ale i tak działa
  # przy nieaktywnym backendzie — backend zaraz i tak będzie restartowany).
  if command -v sqlite3 >/dev/null 2>&1; then
    sqlite3 "./sqlite_data/database.sqlite" "VACUUM INTO '$PRE_DEPLOY_BACKUP'"
  else
    cp -p "./sqlite_data/database.sqlite" "$PRE_DEPLOY_BACKUP"
  fi
else
  echo "[deploy] (brak bazy do zbackupowania — pierwszy deploy)"
fi

# 3. Pobierz nowy kod.
echo "[deploy] 2/5 git pull"
git fetch origin
git pull --ff-only origin "$BRANCH"

PREVIOUS_COMMIT=$(git rev-parse HEAD~1)
CURRENT_COMMIT=$(git rev-parse HEAD)
echo "[deploy] Wersja: $CURRENT_COMMIT (poprzednia: $PREVIOUS_COMMIT)"
echo "$PREVIOUS_COMMIT" > .deploy-previous-commit

# 4. Build obrazów.
echo "[deploy] 3/5 docker compose build --pull"
docker compose build --pull

# 5. Rolling restart.
echo "[deploy] 4/5 docker compose up -d"
docker compose up -d

# 6. Health-check.
echo "[deploy] 5/5 Health-check..."
GATEWAY_PORT="${GATEWAY_PORT:-8090}"
HEALTH_URL="http://localhost:${GATEWAY_PORT}/crm/api/health"

for i in {1..20}; do
  if curl -fsS "$HEALTH_URL" >/dev/null 2>&1; then
    echo "[deploy] OK — /api/health odpowiada po próbie $i."
    echo
    echo "[deploy] Najnowsze logi backendu:"
    docker compose logs --tail=30 backend
    echo
    echo "[deploy] === DEPLOY UKOŃCZONY $(date -Iseconds) ==="
    echo "[deploy] Aby cofnąć: ./scripts/rollback.sh"
    exit 0
  fi
  sleep 2
done

echo "[deploy] BŁĄD — /api/health nie odpowiada po 40s. Logi:" >&2
docker compose logs --tail=60 backend >&2
echo "[deploy] Aby cofnąć: ./scripts/rollback.sh" >&2
exit 4
