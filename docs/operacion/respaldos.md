# Copias de seguridad y recuperación

## Mecanismos
1. **PITR del proveedor** (cuando exista un plan con esa función).
2. **Respaldo lógico diario** con `apps/api/scripts/respaldo.sh` (pg_dump formato custom, cifrado AES-256 con `BACKUP_KEY`, archivo `.sha256` de verificación). Destino recomendado: almacenamiento S3 compatible (Cloudflare R2, 10 GB gratis), retención 30 diarios + 12 mensuales.

## Respaldar
```bash
BACKUP_KEY='clave-larga-guardada-fuera-del-servidor' apps/api/scripts/respaldo.sh "$DATABASE_ADMIN_URL" ./backups
```

## Restaurar (procedimiento probado)
1. Crear una base **nueva y vacía** (el script se niega a restaurar sobre una base con datos, para no pisar operaciones recientes).
2. `BACKUP_KEY=... apps/api/scripts/restaurar.sh ./backups/ganadera_<fecha>.dump.enc "$URL_BASE_NUEVA"`
3. El script verifica el checksum, descifra y restaura en una sola transacción.
4. Ejecutar `pnpm migrar` contra la base restaurada (aplica migraciones posteriores al respaldo, si las hay).
5. Cambiar `DATABASE_URL` de la API a la base restaurada y reiniciar.
6. Los dispositivos con operaciones offline pendientes las reenvían con su `operation_id`: las que ya estaban en el respaldo no se duplican; las posteriores se aplican.

## Pruebas
`apps/api/test/respaldo.test.ts` (automática): respaldo cifrado → restauración en base nueva → mismos conteos por tabla y misma huella de auditoría; rechazo de base no vacía; detección de archivo dañado. **Pendiente:** prueba periódica mensual en el ambiente real cuando exista.
