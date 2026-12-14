# Aplicación Ganadera

Aplicación para administrar ganadería bovina (cría y ceba): multiempresa, multifinca, con permisos por finca validados en el servidor y funcionamiento sin conexión en el campo.

**Estado:** Fases 0 y 1 completas; Fase 2 completa (animales, potreros y lotes, movimientos, sanidad, cría, ceba, alimentación e importación desde Excel); Fase 3 completa (inventario de insumos, costos, compras y ventas de animales, ingresos y rentabilidad); Fase 4 completa (tablero, alertas, tareas, informes y exportaciones, auditoría ampliada y calidad de datos). Probado localmente. **No está publicada en internet.** Ver [estado del proyecto](docs/control/estado-proyecto.md).

## Estructura

```
apps/api          API REST (Node 22 + TypeScript + Fastify + PostgreSQL 16)
  migrations/     Migraciones SQL versionadas e inmutables
  scripts/        migrar, respaldo.sh, restaurar.sh, seed (demo), openapi
  test/           Pruebas de aceptación contra PostgreSQL real
apps/app          App Expo (Android, iOS y web/computador) con cola offline
  e2e/            Pruebas de navegador (móvil y computador, sin conexión)
packages/domain   Reglas de negocio compartidas: permisos, cupos, kg/arrobas, GDP, costo de oportunidad
docs/fase-0       Análisis, arquitectura, modelo de datos, offline-first, plan, permisos, riesgos
docs/control      Registro de decisiones, estado, pruebas de aceptación
docs/operacion    Despliegue, respaldos, actualización de versiones
docs/api          openapi.json (también en /docs con la API en ejecución)
```

## Requisitos
- Node.js 22 y pnpm 10 (`corepack enable`)
- PostgreSQL 16

## Instalación y ejecución local (costo US$0)

```bash
corepack enable
pnpm install

# 1) Base de datos: un usuario dueño del esquema y uno de aplicación con privilegios mínimos
sudo -u postgres psql -c "CREATE ROLE ganadera_admin LOGIN SUPERUSER PASSWORD 'cambiar';"
sudo -u postgres psql -c "CREATE ROLE ganadera_app LOGIN PASSWORD 'cambiar';"
sudo -u postgres createdb -O ganadera_admin ganadera_dev

# 2) Variables de entorno
cp apps/api/.env.example apps/api/.env   # ajuste contraseñas y JWT_SECRET (openssl rand -base64 48)

# 3) Migraciones
pnpm migrar

# 4) API en http://localhost:3000 (documentación interactiva en http://localhost:3000/docs)
pnpm api

# 5) Datos de demostración (opcional, solo desarrollo): demo@ganadera.local / demo-demo-123
pnpm --filter @ganadera/api seed

# 6) App: web en el computador (tecla w) o Expo Go / build de desarrollo en el celular
pnpm app
```

Para usar la app desde un celular en la misma red, defina `EXPO_PUBLIC_API_URL=http://<IP-del-computador>:3000` antes de `pnpm app`.

## Pruebas

```bash
pnpm typecheck      # tipos en los tres paquetes
pnpm test           # pruebas de dominio y de API (total actual en docs/control/pruebas-aceptacion.md) (crean y borran bases temporales)
```

Las pruebas de la API necesitan PostgreSQL local con `ganadera_admin` (crea bases temporales) y `ganadera_app`. Se pueden cambiar con `TEST_DATABASE_ADMIN_URL`, `TEST_DATABASE_APP_USER` y `TEST_DATABASE_APP_PASSWORD`.

Pruebas de navegador (requieren API con datos demo y Chrome):

```bash
cd apps/app && EXPO_OFFLINE=1 npx expo export --platform web
node e2e/servir.mjs dist &          # sirve la app en http://localhost:8081
node e2e/flujo-web.mjs && node e2e/offline-web.mjs && node e2e/animales-web.mjs
```

## Documentación
- Análisis y planificación: [docs/fase-0](docs/fase-0)
- Decisiones: [registro-decisiones.md](docs/control/registro-decisiones.md)
- Pruebas de aceptación y resultados: [pruebas-aceptacion.md](docs/control/pruebas-aceptacion.md)
- Despliegue: [docs/operacion/despliegue.md](docs/operacion/despliegue.md)
- Respaldos y recuperación: [docs/operacion/respaldos.md](docs/operacion/respaldos.md)
- Actualización de versiones: [docs/operacion/actualizacion.md](docs/operacion/actualizacion.md)
- Informe de la Fase 1: [docs/control/informe-fase-1.md](docs/control/informe-fase-1.md)

## Seguridad
- Nunca suba `.env` ni credenciales: `.gitignore` los excluye y la CI ejecuta escaneo de secretos (gitleaks).
- Los permisos se validan en el servidor en cada solicitud. La interfaz solo oculta opciones.
