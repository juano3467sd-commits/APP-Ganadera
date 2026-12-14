# Fase 0 · 5. Plan por fases y criterios de aceptación

Los números entre paréntesis remiten a las pruebas de aceptación obligatorias de §26 (detalle y estado en `docs/control/pruebas-aceptacion.md`).

## Fase 0 — Análisis y planificación
Entregables: documentos `docs/fase-0/01…07`, registro de decisiones, estructura del repositorio.
Criterio de salida: arquitectura aprobada por el propietario; contradicciones que bloquean la Fase 1 resueltas.

## Fase 1 — Base técnica y seguridad
| Entregable | Criterio de aceptación |
|---|---|
| Monorepo (pnpm, TypeScript), CI de pruebas | `pnpm test` ejecuta todas las pruebas desde cero en una base limpia |
| Base de datos y migraciones versionadas con checksum | Aplicar migraciones dos veces no cambia nada; una migración modificada se detecta (21) |
| Autenticación: registro, inicio de sesión, refresh rotativo, cierre, recuperación de contraseña de un solo uso | Token de recuperación usado o vencido es rechazado; reutilizar un refresh revoca la familia |
| Cuentas, empresas (o propietario individual) y fincas; archivar finca | Finca archivada no se borra; queda de solo lectura |
| Membresías, invitaciones, roles por finca, bloqueo y revocación | Límites del plan gratuito aplicados (total 20 y por rol); invitaciones pendientes y bloqueados ocupan cupo; revocar libera cupo (20) |
| Motor de permisos en servidor | (1) (2) (3) (4) (14) automatizadas |
| Auditoría básica append-only | Cambios de roles/invitaciones/fincas auditados; el usuario de la aplicación no puede modificar auditoría (17) |
| Base de sincronización: `sync/push` con idempotencia | (10) operación repetida no se duplica |
| Interfaz móvil y de computador (inicio de sesión, selección de finca, empresas/fincas, personal) | (22) diseño adaptativo verificado en web; móvil verificado en emulador/dispositivo (pendiente de equipo) |
| Ambientes `.env` dev/test/prod, secretos fuera del repositorio | Escaneo de secretos en CI |
| Copia de seguridad y restauración inicial | (15) script de respaldo + restauración probado automáticamente |

## Fase 2 — Operación ganadera
Orden: animales e historial → potreros y lotes → movimientos → sanidad → cría → ceba → alimentación. Importación Excel de animales.
Criterios: (5) arete duplicado, (6) tratamiento de lote → eventos individuales, (9) movimiento pendiente no cambia ubicación, (16) importación inválida no aplica cambios, (17) corrección conserva evidencia, (18) kg/arroba/GDP; cada módulo con pruebas de permisos y errores (24).

## Fase 3 — Control económico
Costos (directos/indirectos, distribución), inventarios (costo promedio ponderado), compras, ventas (idempotentes, validación sanitaria), ingresos, márgenes, costo de oportunidad, permisos financieros.
Criterios: (7) venta actualiza todo, (8) bloqueo sanitario, (10) venta repetida, (18) costos y márgenes, (2) financiero restringido en cada endpoint nuevo.

## Fase 4 — Gestión gerencial
Tablero, alertas, tareas, informes y exportaciones (Excel/CSV/PDF), auditoría ampliada, calidad de datos.
Criterios: (13) tablero = informes, (23) indicadores incompletos señalados, (14) informes revocados.

## Fase 5 — Sincronización y validación integral
Offline completo en móvil, concurrencia, conflictos, recuperación, rendimiento con inventarios grandes (≥ 50.000 animales por cuenta), revisión de seguridad.
Criterios: (11) (12) (10) a escala, (19) dispositivos definidos.

## Fase 6 — Preparación comercial y piloto
Planes, límites, suscripciones (pasarela de pago a decidir), monitoreo, respaldo verificado, documentación de soporte, despliegue, aceptación del piloto (3–5 fincas).
Criterio: cero errores críticos abiertos de seguridad, inventario, comercio o pérdida de datos.

## Primeras tareas ejecutables (Fase 1)
1. Crear monorepo: `apps/api`, `apps/app` (Expo), `packages/domain` (reglas compartidas: permisos, conversiones, validaciones).
2. Migración 001: usuarios, sesiones, recuperación, cuentas, membresías, empresas, fincas, roles, invitaciones, límites de plan, auditoría, operaciones de sincronización.
3. Servicio de autenticación + pruebas.
4. Motor de permisos (`packages/domain/permisos.ts`) + pruebas unitarias de la matriz.
5. Endpoints de empresas, fincas, personal + pruebas de acceso negativo.
6. Conteo de cupos del plan gratuito + pruebas.
7. Auditoría append-only (permiso de base de datos) + prueba.
8. `sync/push` con idempotencia + prueba.
9. Scripts de respaldo/restauración + prueba automatizada.
10. App Expo: inicio de sesión, selección de finca, gestión de fincas y personal; exportación web verificada.
