# Informe — Fase 2, módulo 2: Potreros y lotes (§28)

1. **Alcance:**
   - Potreros con código, nombre, área, tipo de pasto, estado (activo, mantenimiento, inactivo), días de ocupación y descanso, y capacidad de carga por tres métodos explicados en la app: UGG por hectárea, hectáreas por animal y número fijo de animales.
   - Historial de ocupación y descanso por potrero: lote, entrada, salida, días y descanso previo.
   - Sugerencia de rotación basada en días de ocupación, descanso y el último aforo. Es solo una guía: nunca mueve animales.
   - Aforo por método del marco. Se guardan los datos de campo y se calculan estimaciones de materia seca, forraje aprovechable, UGG-día, capacidad y duración del pastoreo.
   - Mantenimiento de potreros (fumigación, limpieza, corte, fertilización, aplicación) con fechas, responsable y estado.
   - Lotes por sistema (cría, levante, ceba, mixto). Se puede agregar animales (si vienen de otro lote es un traslado), retirarlos, asignar o sacar el lote de un potrero, dividir y fusionar. La genealogía del lote se conserva (de dónde viene y a qué lotes dio origen).
   - Indicadores del lote: número de animales por sexo, UGG, peso promedio y GDP promedio. Cuando faltan datos se informa la limitación.
   - Cada cambio de ubicación agrega un evento al historial del animal. La ficha del animal muestra su lote y potrero actuales. Si el animal muere o se descarta, sale de su lote.
2. **Cambios técnicos:** `packages/domain/src/potreros.ts` (capacidad, aforo, rotación); `apps/api/src/modulos/potreros-servicio.ts` y `potreros-lotes.ts`; ajustes en `animales.ts` (ubicación, cierre al cambiar de estado); pantallas `app/fincas/[id]/potreros`, `app/fincas/[id]/lotes`, `app/potreros/[id]`, `app/lotes/[id]`; componentes `Opciones`, `Casilla` y `Barra`.
3. **Migraciones:** `0003_potreros_lotes.sql`. Agrega las tablas potrero, lote, lote_origen, pertenencia_lote, ocupacion_potrero, mantenimiento_potrero y aforo, el tipo de evento "ubicacion" y `kg_por_ugg` en la configuración. Se aplicó sobre la base de desarrollo con datos existentes, sin pérdida. Los intervalos de pertenencia y ocupación solo pueden cerrarse una vez; la base impide reescribirlos o borrarlos.
4. **Pruebas y resultados reales:** `pnpm test` dio 165/165: 76 de dominio (20 nuevas de capacidad, aforo y rotación) y 89 de API (28 nuevas de potreros y lotes). Cubren permisos por finca (operario y veterinario solo leen; otra cuenta recibe 404), operaciones inválidas sin cambios parciales, cronología, capacidad con confirmación auditada, división y fusión con genealogía, historial individual intacto e inmutabilidad en la base. La prueba de navegador `e2e/potreros-web.mjs` se aprobó en celular y computador: crear potrero, crear lote, agregar animales, advertencia de sobrecarga, confirmación, aforo y vistas de computador. Las capturas están en `docs/evidencias/fase-2/`.
5. **Errores encontrados y corregidos:** (a) las pantallas nuevas mostraban la ruta técnica como título; (b) los mensajes del servidor mostraban números con punto decimal y fechas AAAA-MM-DD; ahora usan el formato colombiano.
6. **Pendiente del módulo:**
   - Operaciones de lotes y potreros sin conexión. Hoy requieren conexión; las solicitudes de movimiento offline llegan con el módulo de movimientos y la Fase 5.
   - Mapa de potreros (función paga, §20).
   - Alertas de rotación vencida y de mantenimiento (Fase 4).
   - Costos de mantenimiento (Fase 3).
7. **Decisiones nuevas:** D-024 a D-028 en `registro-decisiones.md`. D-024 (un lote por potrero) queda como propuesta.
8. **Próximo módulo:** movimientos (solicitud → aprobación → ejecución). Usará las funciones de ubicación de este módulo.
