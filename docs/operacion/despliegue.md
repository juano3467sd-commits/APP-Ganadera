# Despliegue

> Estado: **desplegado para pruebas (15/12/2026)**, planes gratuitos. App: https://ganaderia-col-web.onrender.com · API: https://ganaderia-col-api.onrender.com (`/salud/detalle` verificado: base de datos ok, migración 0022). Neon proyecto `ganadera` (AWS us-east-2), Render API en Oregon. No usar con datos reales del piloto. Las migraciones se aplican al arrancar la API con `MIGRAR_AL_ARRANCAR=si` (D-116).
>
> Estado anterior: **preparado, no ejecutado.** Desplegar requiere crear cuentas en proveedores (Render, Neon), lo cual necesita autorización del propietario (§2). Decisión vigente D-015: solo planes gratuitos hasta el piloto.

## Ambientes
| Ambiente | Base de datos | API | App |
|---|---|---|---|
| Desarrollo | PostgreSQL local | `pnpm api` | `pnpm app` |
| Pruebas | Bases temporales creadas por las pruebas / CI | en memoria (inject) | — |
| Pruebas en campo (gratis) | Neon plan Free | Render web service Free (Docker) | Render static Free + build Expo de desarrollo |
| Producción (piloto) | Postgres administrado con PITR (p. ej. Render 1 GB, ≈US$19/mes) | Render 512 MB (≈US$7/mes) | tiendas o distribución interna |

Cada ambiente tiene sus propias variables y secretos; nunca se comparten.

## Pasos (cuando se autorice crear las cuentas)
1. Crear proyecto en Neon (Free) y dos roles: `ganadera_admin` (dueño) y `ganadera_app`.
2. En Render, crear un Blueprint desde el repositorio (`render.yaml`, planes `free`).
3. Cargar en el panel de Render: `DATABASE_URL` (rol app), `DATABASE_ADMIN_URL` (rol admin), `APP_URL`, `CORS_ORIGINS`, `EXPO_PUBLIC_API_URL`. `JWT_SECRET` se genera automáticamente.
4. Ejecutar migraciones antes de cada versión: `DATABASE_ADMIN_URL=... DATABASE_APP_USER=ganadera_app pnpm migrar`.
5. Verificar `GET /salud` y el flujo de ingreso desde la web.
6. App móvil: `npx eas-cli build --profile preview --platform android` (APK instalable sin Google Play; 15 builds gratis/mes). iOS requiere cuenta Apple Developer (US$99/año).

## Limitaciones de los planes gratuitos (no aptos para datos reales)
- Render Free suspende la API tras inactividad (primer acceso lento).
- Neon Free: 1 GB, 100 CU-hora/mes, historial de restauración de 6 horas.
- Para el piloto con datos reales se debe pasar a planes con respaldo (ver costos en `docs/fase-0/02-arquitectura.md`), previa autorización.

## Imagen Docker
`docker build -f apps/api/Dockerfile -t ganadera-api .` — verificada localmente el 14/12/2026 (arranca y responde `/salud` contra PostgreSQL).
