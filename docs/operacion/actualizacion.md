# Actualización de versiones sin pérdida de datos

1. Respaldar (`respaldo.sh`) antes de cada versión.
2. Las migraciones son archivos SQL nuevos (`NNNN_descripcion.sql`); nunca se edita uno aplicado (el ejecutor lo detecta por checksum y se detiene).
3. Cambios destructivos en dos versiones: (a) agregar columna/tabla nueva y copiar datos; (b) cuando ninguna versión de la app use lo viejo, retirarlo.
4. Cada migración corre en una transacción: si falla, no queda aplicada a medias.
5. Orden de despliegue: migraciones → API → app web → app móvil (la API mantiene compatibilidad con la versión anterior de la app mientras existan dispositivos con colas offline pendientes).
6. Dependencias: `pnpm up` en una rama, `pnpm typecheck && pnpm test`, y para Expo `npx expo install --fix`.
