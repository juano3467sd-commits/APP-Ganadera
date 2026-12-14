#!/usr/bin/env bash
# Restaura una copia en una base de datos VACÍA. Nunca sobrescribe una base con datos:
# así no se pisan operaciones recientes ni se generan duplicados (las colas offline se reenvían con su operation_id).
# Uso: scripts/restaurar.sh <archivo.dump[.enc]> <DATABASE_ADMIN_URL_destino>
set -euo pipefail
ARCHIVO="${1:?Falta archivo de respaldo}"
URL="${2:?Falta URL de la base destino}"
if [[ -f "$ARCHIVO.sha256" ]]; then
  ( cd "$(dirname "$ARCHIVO")" && sha256sum --check --quiet "$(basename "$ARCHIVO").sha256" ) || { echo "Checksum inválido: archivo dañado" >&2; exit 2; }
fi
TABLAS="$(psql "$URL" -tAc "SELECT count(*) FROM information_schema.tables WHERE table_schema = 'public'")"
if [[ "$TABLAS" != "0" ]]; then
  echo "La base destino no está vacía ($TABLAS tablas). Restaure en una base nueva y luego cambie la conexión." >&2
  exit 3
fi
TMP="$(mktemp)"
trap 'rm -f "$TMP"' EXIT
if [[ "$ARCHIVO" == *.enc ]]; then
  openssl enc -d -aes-256-cbc -pbkdf2 -iter 200000 -in "$ARCHIVO" -out "$TMP" -pass env:BACKUP_KEY
else
  cp "$ARCHIVO" "$TMP"
fi
pg_restore --no-owner --exit-on-error --single-transaction --dbname="$URL" "$TMP"
echo "Restauración completa."
