# Informe — Fase 2, módulo 7: Alimentación y suplementación (§12)

1. **Alcance:**
   - Catálogo de alimentos por cuenta (pasto, concentrado, ensilaje, heno, sal mineral, suplemento, subproducto, otro), con unidad (kg, g, litros) y costo de referencia por unidad solo para quien tiene acceso a finanzas. Se activa y desactiva; no se borra.
   - Protocolos alimentarios por finca: sistema, categorías, rango de peso, objetivo, duración, condiciones de cambio e ítems (alimento, cantidad por animal por toma, frecuencia, método). No se editan; se archivan (D-056).
   - Asignación de protocolos a un animal, una selección o un lote completo, con fecha, motivo y responsable. El cambio de protocolo queda en el historial del animal (D-057).
   - Registro de consumo por lote, selección o animal, en cantidad total o por animal, repartido por animal, también sin conexión. Se anula con motivo (D-058).
   - Costo congelado al registrar, por registro y por animal, visible solo con acceso a finanzas (D-059).
   - Plan frente a real por protocolo en el período, con días-animal, diferencia, porcentaje de lo planificado, costo y GDP promedio de los animales asignados (D-060).
   - Advertencias sin bloqueo: alimento fuera del protocolo o cantidad por animal más de 50 % por encima de lo planificado (D-061).
   - Ficha del animal: protocolo vigente, protocolos anteriores, consumo de los últimos 30 días, registro individual y, para veterinario y dirección, cambio o fin del protocolo.
2. **Cambios técnicos:**
   - Dominio: `packages/domain/src/alimentacion.ts` (plan diario por frecuencia, días-animal, plan frente a real, GDP del período, reparto) y recurso `alimentacion` en `permisos.ts`.
   - API: `alimentacion-servicio.ts` y `alimentacion.ts` (catálogo, protocolos, asignación y fin, consumo, anulación, comparación, ficha del animal); operación `alimentacion.registrar` en `/sync/push`.
   - App: pantalla `fincas/[id]/alimentacion`, componente `AlimentacionAnimal` en la ficha, eventos de alimentación en el historial, etiqueta en Sincronización y enlace "Ver alimentación" en la finca.
3. **Migraciones:** `0008_alimentacion.sql` (alimento, protocolo_alimentario y sus ítems, asignacion_alimentaria, registro_alimentacion y su reparto por animal, tipo de evento `alimentacion`). Se aplicó sobre la base de desarrollo sin pérdida. En la base, un protocolo solo puede archivarse, una asignación solo cerrarse una vez, un registro solo anularse, y nada se borra.
4. **Pruebas y resultados reales:**
   - `pnpm test`: 121 de dominio y 165 de API, todas aprobadas (286 en total). Son 7 pruebas nuevas de dominio y 12 de API para este módulo.
   - Cubren: plan según frecuencia y "a voluntad" sin plan; días-animal con cambios de protocolo; real solo de asignados y de alimentos del protocolo; sin consumo no se asume cero; GDP del período; reparto sin pérdida; permisos (el operario registra consumo pero no crea alimentos ni protocolos ni asigna; el veterinario crea sin costo; costos ocultos sin finanzas; otra cuenta → 404); cambio de protocolo con anterior, nuevo, fecha, motivo y responsable; no se archiva un protocolo en uso; costo congelado y repartido; advertencia sin bloqueo; anulación por autor o dirección e inmutabilidad en la base; reintento con el mismo identificador y operación sin conexión con la fecha real.
   - Prueba de navegador `e2e/alimentacion-web.mjs`: la propietaria, en el computador, crea un alimento con costo, un protocolo de 2 kg diarios y lo asigna a un lote de 3 novillos con motivo; registra 60 kg para el lote y ve plan frente a real con costo ($108.000) y GDP del período de los 3 animales. En el celular registra sin conexión 3 kg por animal y sincroniza; la ficha del animal muestra el protocolo, el cambio en el historial y 23 kg consumidos. El operario registra 1,5 kg desde la ficha, no ve costos ni opciones de protocolos, y el servidor le rechaza crear un protocolo (403).
   - Se repitieron las pruebas de navegador de ceba, animales y reproducción, y siguen pasando.
   - Evidencias en `docs/evidencias/fase-2/` (computador-alimentacion, movil-alimentacion-registro, movil-ficha-alimentacion, movil-alimentacion-operario).
5. **Errores encontrados y corregidos:**
   - (a) La prueba de navegador pesaba a los animales hace 30 días, fuera del período predeterminado (últimos 30 días incluido hoy), y la GDP salía "sin datos suficientes", que es el comportamiento correcto. Se ajustó la prueba a 25 días.
   - (b) La pantalla mostraba el porcentaje de lo planificado con signo, como si fuera una diferencia. Ahora dice "X % de lo planificado".
6. **Pendiente del módulo:**
   - Descuento de inventario y costo desde compras (Fase 3, inventarios).
   - Alertas de desvío del plan (Fase 4); hoy son advertencias al registrar.
   - Conversión alimenticia (función futura, §10).
   - Prueba en un celular real.
7. **Decisiones:** D-055 a D-061. Quedan como propuesta D-055 (recurso `alimentacion` con escritura para el operario) y D-059 (costo de referencia congelado, solo finanzas).
8. **Costos de infraestructura:** sin cambios. US$0 en desarrollo local (D-015).
9. **Siguiente:** con este módulo quedan los siete módulos operativos de la Fase 2. Falta la importación desde Excel con validación previa (aceptación 16) para cerrar la fase; después, Fase 3 (costos, inventarios, compras, ventas e ingresos).
