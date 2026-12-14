# Fase 0 · 2. Comparación de arquitectura y recomendación

Precios en USD consultados el 13–14/12/2026 en las páginas oficiales de cada proveedor (ver "Fuentes"). Son estimaciones: cambian con el tiempo, el tipo de cambio COP/USD y el uso real. No incluyen impuestos.

## Resumen de la recomendación [PROPUESTA — requiere aprobación]

| Capa | Recomendación | Motivo principal |
|---|---|---|
| App móvil | **React Native + Expo** (Android e iOS) | Un solo código, acceso a SQLite, biometría, Bluetooth (RFID/básculas futuras), actualizaciones OTA |
| Web de computador | **Misma app Expo exportada a web** (react-native-web) con diseño adaptativo | Un solo código y una sola lógica; v1 con conexión (ver C9) |
| Backend / API | **Node.js 22 + TypeScript + Fastify**, OpenAPI generado desde esquemas Zod | Tipos y validaciones compartidas con el cliente; API documentada automáticamente |
| Base de datos | **PostgreSQL 16** con migraciones SQL versionadas | Integridad referencial, transacciones, JSONB para auditoría, sin dependencia de proveedor |
| Almacenamiento local | **SQLite** (expo-sqlite) en el dispositivo | Robusto, transaccional, soporta inventarios grandes |
| Sincronización | **Cola de comandos propia (outbox) + descarga incremental por finca** | Las reglas de negocio (aprobaciones, ventas, conflictos) exigen validar comandos, no copiar filas |
| Autenticación | **Propia**: Argon2id, JWT de acceso corto + refresh rotativo, recuperación por enlace de un solo uso | Sin costo por usuario, sin dependencia; biometría/PIN solo en el dispositivo |
| Autorización | **Motor de permisos propio en el servidor** (rol × finca × recurso × acción) | Requisito central; probado con pruebas automatizadas |
| Notificaciones | **Expo Push** (gratis) + correo transaccional (Amazon SES o Resend) | Bajo costo, adaptadores intercambiables |
| Archivos/fotos | **Almacenamiento S3 compatible: Cloudflare R2** | Sin costo de salida, 10 GB gratis |
| Copias de seguridad | **PITR del proveedor + `pg_dump` diario cifrado a R2** + restauración probada | Dos mecanismos independientes |
| Despliegue | **Contenedor Docker** en **Render** (API + worker + Postgres) | Simple, económico; el contenedor evita amarrarse al proveedor |
| Colas/asíncrono | **Tabla de trabajos en PostgreSQL** (patrón `SKIP LOCKED`, p. ej. pg-boss) | Sin servicio adicional hasta que el volumen lo exija |

---

## 1. Aplicación móvil

| Opción | Ventajas | Desventajas | Costo |
|---|---|---|---|
| **React Native + Expo** ✅ | Android/iOS/web con un código; TypeScript compartido con backend; SQLite, SecureStore, biometría, BLE vía módulos; OTA updates | Rendimiento algo menor que nativo en listas enormes (mitigable); BLE requiere build nativo propio (no Expo Go) | Expo gratis: 15 builds Android + 15 iOS/mes; Starter US$19/mes |
| Flutter | Excelente rendimiento y UI consistente; buena base local (drift) | Dart: lenguaje distinto al backend → validaciones duplicadas; web de escritorio menos madura para apps de datos densos | Gratis |
| PWA (web instalable) | Una sola base, sin tiendas, más barata | iOS puede borrar datos locales; sin Bluetooth en iOS (RFID/básculas); sincronización en segundo plano limitada → **incumple offline confiable** | Gratis |
| Nativo (Kotlin + Swift) | Máximo rendimiento y acceso al hardware | Dos códigos, más del doble de costo y tiempo | — |

Costos fijos de tiendas: Apple Developer US$99/año, Google Play US$25 pago único (requieren cuentas del propietario → autorización).

## 2. Acceso web desde computadores
- ✅ **Misma app Expo para web**: comparte pantallas, validaciones y cliente API. Diseño adaptativo (móvil = formularios cortos; computador = tablas y tableros).
- Alternativa: Next.js separado. Mejor SEO y tablas avanzadas, pero duplica pantallas y lógica. Se reconsidera si el tablero gerencial (Fase 4) lo exige.
- **Decisión pendiente C9:** offline completo solo en móvil en v1; web con conexión.

## 3. Backend y API

| Opción | Ventajas | Desventajas |
|---|---|---|
| **Node.js + TypeScript (Fastify)** ✅ | Un lenguaje en todo el sistema; esquemas Zod compartidos → OpenAPI; rápido; ecosistema amplio | Requiere disciplina de arquitectura (no trae "admin" incluido) |
| Python + Django/DRF | Muy maduro, panel admin gratis, ORM sólido | Segundo lenguaje; validaciones duplicadas en cliente |
| Supabase (BaaS sobre Postgres) | Auth, almacenamiento y API inmediatos | Permisos complejos en RLS difíciles de probar; reglas de negocio (aprobaciones, ventas) igual requieren servidor propio; mayor dependencia |
| Firebase | Offline incorporado | NoSQL sin integridad referencial ni transacciones complejas → **incumple principio 1** |

Estructura: capas separadas **rutas (HTTP) → servicios de dominio → repositorios (SQL)**. Versionado por prefijo `/api/v1`.

## 4. Base de datos
- ✅ **PostgreSQL 16**: claves foráneas, restricciones `CHECK`/`UNIQUE`, transacciones serializables cuando se requieran, JSONB para valores anteriores/nuevos en auditoría, particionado futuro de eventos.
- Migraciones: archivos SQL numerados, inmutables una vez aplicados, con verificación de checksum. Solo migraciones "hacia adelante" en producción; cada cambio destructivo se hace en dos pasos (expandir → migrar datos → contraer).
- Montos: **enteros en la unidad mínima** (centavos) + código ISO de moneda. Pesos: `numeric(10,3)` en kg. Fechas: `timestamptz` + zona horaria de la finca.

## 5. Almacenamiento local
- ✅ **SQLite** en móvil (transaccional, consultas indexadas, maneja decenas de miles de animales).
- Datos sensibles de sesión (tokens, PIN) en **SecureStore** (Keychain/Keystore). La biometría nunca sale del dispositivo.

## 6. Sincronización offline-first

| Opción | Ventajas | Desventajas | Costo |
|---|---|---|---|
| **Outbox de comandos propio + pull incremental** ✅ | Cada operación es un comando de negocio validado en el servidor (permisos, aprobaciones, inventario); idempotencia por `operation_id`; conflictos detectados por tipo de dato | Más código propio que mantener y probar | US$0 |
| PowerSync (Postgres → SQLite) | Descarga incremental madura, buen rendimiento | Las escrituras igual pasan por nuestra API; otro servicio que operar | Open Edition gratis autoalojada; Cloud Pro desde US$49/mes |
| ElectricSQL / Zero / Replicache | Sincronización reactiva moderna | Madurez variable; modelo de escritura no se ajusta a aprobaciones | Variable |
| CouchDB / PouchDB | Replicación probada | Base documental, sin integridad referencial; conflictos por revisión de documento | — |

Detalle en `04-offline-first.md`. El protocolo de descarga se diseña para que PowerSync pueda sustituirlo en el futuro si el volumen lo exige, sin cambiar el modelo de escrituras.

## 7. Autenticación y autorización
- ✅ **Propia**: contraseñas con Argon2id; token de acceso JWT de 15 min; refresh token opaco rotativo (guardado como hash, detección de reutilización); recuperación con enlace de un solo uso, 30 min de vigencia; bloqueo progresivo por intentos fallidos; 2º factor para operaciones sensibles (re-autenticación) en fases posteriores.
- Alternativas: Auth0/Clerk (rápidas pero cobran por usuario activo y amarran la identidad a un tercero), Supabase Auth (gratis, pero acopla).
- **Recuperación del propietario principal**: correo + códigos de recuperación impresos generados al crear la cuenta + procedimiento manual de soporte con verificación de identidad.
- Autorización: matriz `rol → permisos (recurso:acción)` evaluada en el servidor por finca; los permisos financieros se **restan** explícitamente a veterinario/operario aunque tengan otro rol (ver `06-matriz-permisos.md`).

## 8. Notificaciones
- Internas (base de datos) + push con **Expo Push Service** (sin costo publicado; usa FCM/APNs).
- Correo: Amazon SES (~US$0,10 por 1.000 correos) o Resend (plan gratuito limitado). Adaptador intercambiable. Requiere cuenta → autorización en la fase correspondiente.

## 9. Archivos y fotografías
- ✅ **Cloudflare R2**: US$0,0185/GB-mes, 10 GB/mes gratis, **salida gratis**. Subida directa desde el móvil con URL firmada; compresión en el dispositivo (≈200–400 KB por foto).
- Alternativas: Amazon S3 (cobra salida), Backblaze B2. Se usa API S3 → intercambiable.
- Estimación: 10.000 animales × 3 fotos × 300 KB ≈ 9 GB → dentro del nivel gratuito.

## 10. Copias de seguridad
1. **PITR** del proveedor de Postgres (Render: 3 días en Hobby, 7 en Pro).
2. **`pg_dump` diario cifrado** a R2 con retención 30 días diarios + 12 mensuales (independiente del proveedor).
3. **Restauración probada** mensualmente en un entorno aislado (script automatizado, ver `docs/operacion/respaldos.md`).
4. Al restaurar no se borran las colas offline de los dispositivos: la idempotencia por `operation_id` evita duplicados al reenviar.

## 11. Infraestructura de despliegue

| Opción | Ventajas | Desventajas | Costo mínimo útil |
|---|---|---|---|
| **Render** ✅ | Despliegue desde Git, Postgres administrado con PITR, cron/workers; poca operación | Menos control; regiones en EE. UU./Europa/Asia (latencia aceptable desde Colombia) | API US$7 + Postgres US$19 ≈ US$26/mes |
| Fly.io | Contenedores cerca del usuario, regiones en Sudamérica | Postgres administrado aparte; más operación | Similar |
| Neon (solo base de datos) | Postgres serverless, ramas para pruebas, plan gratis | Escala a cero (latencia de arranque); se combina con otro hosting para la API | Launch: US$0,106/CU-hora + US$0,35/GB-mes |
| AWS/GCP/Azure | Máxima flexibilidad y regiones (São Paulo) | Más complejidad y costo de operación | > US$60/mes |
| VPS (Hetzner/DigitalOcean) | Muy barato | Copias, seguridad y actualizaciones a cargo del equipo → riesgo | US$6–15/mes |

La aplicación se empaqueta en Docker para poder migrar entre proveedores sin reescribir.

## 12. Costos estimados

| Etapa | Componentes | Mensual (USD) | Otros |
|---|---|---|---|
| Desarrollo | Todo local + niveles gratuitos | **US$0** | — |
| Piloto (3–5 fincas, ≤50 usuarios) | Render API 0.5 CPU/512 MB (US$7) + Postgres 0.5 CPU/1 GB (US$19) + ~10 GB disco (US$3) + R2 gratis + Expo gratis + correo gratis | **≈ US$30–35** | Apple US$99/año, Google US$25 único, dominio ≈ US$15/año |
| Producción inicial (≈500 fincas) | 2 instancias API 1 CPU/2 GB (US$50) + worker (US$7) + Postgres 1 CPU/2 GB (US$40) + 50 GB (US$15) + workspace Pro (US$25) + Expo Starter (US$19) + R2/correo (≈US$5) | **≈ US$160** | — |

## 13. Escalabilidad, mantenimiento y dependencia de proveedores
- Escalabilidad: API sin estado (escala horizontal); Postgres vertical primero, luego réplicas de lectura y particionado de tablas de eventos por fecha.
- Mantenimiento: un solo lenguaje (TypeScript), monorepo con paquetes compartidos, pruebas automatizadas en CI.
- Dependencia: estándares abiertos (Postgres, S3, Docker, OpenAPI). El mayor acoplamiento es Expo/React Native, que es de código abierto (MIT).

## Fuentes
- [Render pricing](https://render.com/pricing)
- [Neon pricing](https://neon.com/pricing)
- [Cloudflare R2 pricing](https://developers.cloudflare.com/r2/pricing/)
- [Expo pricing](https://expo.dev/pricing)
- [PowerSync pricing](https://powersync.com/pricing)
