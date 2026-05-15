#!/usr/bin/env bash
# =====================================================================
# Faza 17 — restore SQLite z kopii zapasowej.
# =====================================================================
# Uruchamiać NA VPS-IE jako użytkownik z dostępem do docker-compose.
#
# Użycie:
#   ./backend/scripts/restore.sh /opt/crm/sqlite_data/backups/db-2026-05-15.sqlite
#
# Co robi:
#   1. Zatrzymuje kontener backendu (`docker compose stop backend`),
#   2. Tworzy kopię obecnej bazy do `database.sqlite.before-restore-<ts>`,
#   3. Kopiuje plik wskazany w argumencie na miejsce bazy (`database.sqlite`),
#   4. Startuje backend (`docker compose up -d backend`),
#   5. Sprawdza /api/health do 30 sekund.
#
# Bezpieczeństwo: nie usuwa starej bazy — można cofnąć ręcznie.
# =====================================================================
set -euo pipefail

BACKUP_FILE="${1:-}"
if [[ -z "$BACKUP_FILE" ]]; then
  echo "Użycie: $0 <ścieżka_do_pliku_backupu.sqlite>" >&2
  echo "Dostępne kopie:" >&2
  ls -1t ./sqlite_data/backups/ 2>/dev/null | head -10 >&2 || echo "  (brak)" >&2
  exit 2
fi

if [[ ! -f "$BACKUP_FILE" ]]; then
  echo "[restore] Plik nie istnieje: $BACKUP_FILE" >&2
  exit 2
fi

# Walidacja: czy to faktycznie SQLite?
HEADER=$(head -c 15 "$BACKUP_FILE" || true)
if [[ "$HEADER" != "SQLite format 3" ]]; then
  echo "[restore] Plik nie wygląda na bazę SQLite (brak magicznego nagłówka)." >&2
  echo "[restore] Anuluję — ryzyko nadpisania bazy uszkodzonym plikiem." >&2
  exit 3
fi

DB_PATH="./sqlite_data/database.sqlite"
TS=$(date +%Y%m%d-%H%M%S)
SAFETY_COPY="./sqlite_data/database.sqlite.before-restore-${TS}"

echo "[restore] Backup do przywrócenia: $BACKUP_FILE"
echo "[restore] Bieżąca baza zostanie skopiowana do: $SAFETY_COPY"
read -p "[restore] Kontynuować? (yes/no): " CONFIRM
if [[ "$CONFIRM" != "yes" ]]; then
  echo "[restore] Anulowano."
  exit 0
fi

echo "[restore] 1/4 Zatrzymuję backend..."
docker compose stop backend

if [[ -f "$DB_PATH" ]]; then
  echo "[restore] 2/4 Robię kopię obecnej bazy..."
  cp -p "$DB_PATH" "$SAFETY_COPY"
fi

echo "[restore] 3/4 Kopiuję wybrany backup na miejsce bazy..."
cp -p "$BACKUP_FILE" "$DB_PATH"

echo "[restore] 4/4 Startuję backend..."
docker compose up -d backend

echo "[restore] Czekam na health-check..."
for i in {1..15}; do
  if curl -fsS "http://localhost:${GATEWAY_PORT:-8090}/crm/api/health" >/dev/null 2>&1; then
    echo "[restore] OK — backend odpowiada (próba $i)."
    echo "[restore] Stara baza zachowana w: $SAFETY_COPY"
    echo "[restore] Po weryfikacji w UI — usuń ją ręcznie:"
    echo "[restore]   rm \"$SAFETY_COPY\""
    exit 0
  fi
  sleep 2
done

echo "[restore] BŁĄD — backend nie odpowiada po 30s. Sprawdź logi:" >&2
echo "[restore]   docker compose logs --tail=80 backend" >&2
echo "[restore] Aby cofnąć: cp \"$SAFETY_COPY\" \"$DB_PATH\" && docker compose restart backend" >&2
exit 4
