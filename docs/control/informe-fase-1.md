# Informe de entrega — Fases 0 y 1 (§28)

1. **Alcance implementado:** análisis completo (Fase 0); API con autenticación (registro, ingreso, refresh rotativo con detección de reutilización, cierre, recuperación de un solo uso, bloqueo temporal por intentos), cuentas, empresas (incluido propietario individual), fincas (crear, editar con control de versión, archivar), personal (invitaciones que reservan cupo, roles por finca, bloqueo, revocación), cupos del plan gratuito configurables en base de datos, motor de permisos por finca con matriz documentada, auditoría solo-inserción, sincronización idempotente (`sync/push`), respaldo y restauración; app Expo (web y móvil) con ingreso, fincas, personal, observaciones de campo con cola offline y pantalla de sincronización; bloqueo por inactividad a los 10 minutos.
2. **Cambios técnicos:** monorepo pnpm; `packages/domain`, `apps/api`, `apps/app`.
3. **Archivos y módulos:** ver `README.md` (estructura).
4. **Migraciones:** `0001_base.sql`.
5. **Pruebas ejecutadas y resultados reales:** 91/91 automáticas aprobadas; pruebas de navegador aprobadas (flujo completo en móvil y computador; flujo sin conexión). Imagen Docker construida y verificada contra PostgreSQL. Detalle en `pruebas-aceptacion.md`.
6. **Errores encontrados y corregidos:** prueba de revocación chocaba con el cupo de 1 veterinario (el límite funcionaba; se ajustó la prueba); tipado del proveedor Zod en rutas; tipos de Node en pruebas de dominio; la imagen Docker no debe instalar paquetes del sistema (se separan los respaldos en otro trabajo).
7. **Riesgos pendientes:** sin prueba en dispositivo móvil real; sin despliegue; decisiones C1, C2, C6 abiertas; revisión legal de datos personales.
8. **Instrucciones de ejecución:** `README.md`.
9. **Documentación actualizada:** `docs/fase-0/*`, `docs/control/*`, `docs/operacion/*`, `docs/api/openapi.json`.
10. **Criterios cumplidos y pendientes:** `pruebas-aceptacion.md`.
11. **Costos estimados:** US$0 actual; ver `estado-proyecto.md`.
12. **Próxima fase y dependencias:** Fase 2, módulo de animales e historial. Depende de las decisiones C1 (unicidad del arete) y C2 (IDE/IDV).
