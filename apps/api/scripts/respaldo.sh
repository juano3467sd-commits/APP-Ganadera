#!/usr/bin/env bash
# Copia de seguridad lógica de PostgreSQL (formato custom), opcionalmente cifrada (AES-256, PBKDF2).
# Uso: scripts/respaldo.sh <DATABASE_ADMIN_URL> <directorio_destino>
# Variables: BACKUP_KEY (clave de cifrado; recomendado en producción).
set -euo pipefail
URL="${1:?Falta DATABASE_ADMIN_URL}"
DESTINO="${2:?Falta directorio destino}"
mkdir -p "$DESTINO"
MARCA="$(date -u +%Y%m%dT%H%M%SZ)"
BASE="$DESTINO/ganadera_${MARCA}.dump"
pg_dump --format=custom --no-owner --dbname="$URL" --file="$BASE"
if [[ -n "${BACKUP_KEY:-}" ]]; then
  openssl enc -aes-256-cbc -pbkdf2 -iter 200000 -salt -in "$BASE" -out "$BASE.enc" -pass env:BACKUP_KEY
  rm -f "$BASE"
  BASE="$BASE.enc"
fi
( cd "$(dirname "$BASE")" && sha256sum "$(basename "$BASE")" > "$(basename "$BASE").sha256" )
echo "$BASE"
