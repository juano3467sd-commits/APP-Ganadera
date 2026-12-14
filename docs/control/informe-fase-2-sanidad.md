# Informe — Fase 2, módulo 4: Sanidad (§28)

1. **Alcance:**
   - Registro de vacunas, vitaminas, desparasitaciones, enfermedades, tratamientos, heridas y curaciones, procedimientos, suplementación y observaciones clínicas.
   - Tres alcances: un animal, el lote completo o una selección de animales. Cada registro crea un evento individual en el historial de cada animal (aceptación 6).
   - Varios medicamentos por registro: nombre comercial, principio activo, presentación, dosis indicada por el profesional, vía, lote del producto, vencimiento, días de retiro de carne y leche, y costo. Profesional y responsable.
   - La app no calcula ni sugiere dosis, no diagnostica y no prescribe (§11.1). Un producto vencido se registra con advertencia, sin bloquear.
   - Retiro de carne y leche calculado desde el día de aplicación con el medicamento de mayor retiro (D-036).
   - Enfermedades sospechadas y confirmadas, con su ciclo: sospechada → confirmada o descartada; confirmada → resuelta. Cada cambio queda en el historial.
   - Fecha de fin de tratamiento y finalización del tratamiento.
   - Restricciones sanitarias por animal: enfermedad activa, tratamiento pendiente, retiro vigente y cuarentena (§11.1). Se muestran en la ficha y quedan listas para la confirmación de ventas (Fase 3).
   - Catálogo de productos veterinarios por cuenta y protocolos por finca con criterios de sexo, edad, categoría y sistema productivo, y frecuencia. La lista de animales pendientes de cada protocolo es una sugerencia; nada se aplica solo.
   - Anulación con motivo en lugar de edición o borrado.
   - Registro sin conexión con la operación `sanidad.registrar`, que conserva la fecha real.
2. **Cambios técnicos:**
   - Dominio: `packages/domain/src/sanidad.ts` (tipos, vías, retiro, advertencias, criterios de protocolo, transiciones de enfermedad).
   - API: `sanidad-servicio.ts` y `sanidad.ts`, con 15 rutas nuevas; operación `sanidad.registrar` en `/sync/push`.
   - App: pantallas `fincas/[id]/sanidad`, `fincas/[id]/registrar-sanidad`, `fincas/[id]/protocolos` y `sanidad/[id]`; componente `SanidadAnimal` en la ficha del animal; eventos de sanidad y enfermedad en el historial; registro sanitario en la pantalla de sincronización.
3. **Migraciones:** `0005_sanidad.sql` (producto_veterinario, protocolo_sanitario, registro_sanitario, registro_medicamento, registro_animal, enfermedad_animal; tipos de evento `sanidad` y `enfermedad`). Se aplicó sobre la base de desarrollo sin pérdida. En la base de datos, lo aplicado no se modifica, un registro anulado no vuelve a vigente, una enfermedad cerrada no cambia y nada se borra.
4. **Pruebas y resultados reales:**
   - `pnpm test`: ver el total en `pruebas-aceptacion.md`. Son 19 pruebas nuevas de API de sanidad y 9 de dominio.
   - Cubren: aceptación 6, retiro con varios medicamentos y con varios registros, inmutabilidad en la base, anulación (solo el autor o la dirección), aislamiento entre cuentas y fincas (404), costos ocultos para veterinario y operario, catálogo y protocolos editables solo por veterinario y dirección, enfermedad que el operario no puede confirmar, tratamiento pendiente hasta finalizar, candidatos de protocolo por sexo, edad y sistema, reintento con el mismo identificador (también en paralelo) y operación sin conexión.
   - Prueba de navegador `e2e/sanidad-web.mjs`: el operario, en el celular y sin conexión, registra una desparasitación del lote completo; sincroniza; cada animal del lote tiene su evento y su retiro. La propietaria, en el computador, ve el detalle, la restricción en la ficha y crea un protocolo. La prueba de navegador de animales se repitió y sigue pasando.
   - Evidencias en `docs/evidencias/fase-2/` (movil-sanidad-*, computador-sanidad-detalle, computador-ficha-restriccion, computador-protocolos).
5. **Errores encontrados y corregidos:**
   - (a) La ficha repetía la misma restricción de retiro cuando había varios registros vigentes. Ahora se muestra una por tipo, la que termina más tarde.
   - (b) En el celular, el aviso "guardado en el dispositivo" quedaba arriba, fuera de la vista. Ahora aparece junto al botón, y el botón se bloquea para no guardar el mismo registro dos veces.
6. **Pendiente del módulo:**
   - Descuento de inventario y costo de medicamentos desde el módulo de inventarios (Fase 3, sin duplicar).
   - Bloqueo de ventas con restricción sanitaria y su autorización excepcional (aceptación 8, Fase 3). La consulta de restricciones ya existe.
   - Mortalidad desde sanidad: hoy se registra con el cambio de estado del animal (módulo de animales), que conserva el historial.
   - Alertas de protocolos vencidos, retiros por terminar y enfermedades sin seguimiento (Fase 4).
   - Descarga de lotes y productos al dispositivo para armar el registro totalmente sin conexión (Fase 5). Hoy el formulario necesita conexión para cargar las listas; el envío sí funciona sin conexión.
   - Resumen de patrones con IA limitado a recomendar consultar al profesional (fase posterior).
7. **Decisiones:** D-035 a D-041. Quedan como propuestas D-037 (costos solo con acceso a finanzas) y D-038 (quién confirma enfermedades).
8. **Costos de infraestructura:** sin cambios. US$0 en desarrollo local (D-015).
9. **Próximo módulo:** cría y reproducción (§9).
