# Informe — Fase 2, módulo 6: Ceba (§28)

1. **Alcance:**
   - Ciclo de ceba por animal (D-049): fecha y origen de ingreso, peso de entrada (queda como pesaje), precio de compra (solo con acceso a finanzas), sistema de alimentación, peso objetivo, fecha objetivo y peso mínimo de venta. El lote y el potrero salen de la ubicación oficial del animal.
   - Cálculos: ganancia de peso, GDP acumulada del ciclo y del último período, clase de GDP, días en ceba, peso en arrobas, comparación con el promedio del lote y proyección al peso objetivo (estimación).
   - Clases predeterminadas 0 a 0,30 (baja), más de 0,30 a 0,55 (media) y más de 0,55 kg/día (alta), con límites propios por cuenta y sin rangos superpuestos (D-053).
   - Vista de la finca por lote: GDP promedio (solo con quienes tienen datos, informando cuántos faltan), peso promedio, animales por clase y lista ordenada por GDP.
   - Sugerencias: GDP baja → revisar el protocolo alimentario con el veterinario o el administrador; pérdida de peso; pesaje atrasado; separar por desempeño. La app no mueve animales ni prescribe alimento (D-054).
   - Precio de mercado por kg registrado a mano, con fuente y fecha, y valor estimado del animal (D-052). No modifica compras ni ventas.
   - Inicio de ceba para un lote completo, ajustes de objetivos con versión y cierre del ciclo con motivo.
   - Inicio de ceba sin conexión con la operación `ceba.iniciar`, que conserva la fecha real.
2. **Cambios técnicos:**
   - Dominio: `packages/domain/src/ceba.ts` (análisis del ciclo, clases, resumen del lote, comparación).
   - API: `ceba-servicio.ts` y `ceba.ts` (ficha, inicio individual y por lote, ajustes, cierre, vista de finca, precios de mercado, clases de GDP); operación `ceba.iniciar` en `/sync/push`. La API declara explícitamente PATCH y PUT en CORS.
   - App: componente `CebaAnimal` en la ficha del animal; pantalla `fincas/[id]/ceba`; eventos de ceba en el historial; etiqueta en la pantalla de sincronización.
3. **Migraciones:** `0007_ceba.sql` (ceba_ciclo, precio_mercado, límites de clases de GDP en la configuración de la cuenta y tipo de evento `ceba`). Se aplicó sobre la base de desarrollo sin pérdida. En la base, los datos del ingreso no se reescriben, un ciclo cerrado no cambia, los precios no se modifican y nada se borra.
4. **Pruebas y resultados reales:**
   - `pnpm test`: 114 de dominio y 153 de API, todas aprobadas. Son 10 pruebas nuevas de dominio y 15 de API para este módulo.
   - Cubren: clases en sus límites (0,30 baja, 0,31 media, 0,55 media, 0,56 alta), límites propios y rechazo de rangos superpuestos, GDP solo con pesajes del ciclo, proyección y su limitación, objetivo alcanzado, pérdida de peso, pesaje atrasado, promedio del lote con datos incompletos, comparación individual, permisos (veterinario y operario consultan pero no inician ni ajustan; otra cuenta → 404), precios ocultos para veterinario y operario, valor estimado, cierre por venta remitido a ventas, inmutabilidad en la base, reintento con el mismo identificador (también simultáneo) y operación sin conexión.
   - Prueba de navegador `e2e/ceba-web.mjs`: la propietaria, en el computador, inicia la ceba de un lote, registra el precio de mercado y ve el promedio (0,506 kg/día), la distribución por clase, la sugerencia de separar y el valor estimado. En el celular inicia sin conexión la ceba de otro animal con peso de entrada y precio de compra, y sincroniza. El operario ve la ceba sin precios, sin valores y sin opciones para iniciar o ajustar. Se repitieron las pruebas de navegador de animales y reproducción, y siguen pasando.
   - Evidencias en `docs/evidencias/fase-2/` (computador-ceba-lote, computador-ficha-ceba, movil-ceba-iniciar, movil-ceba-operario).
5. **Errores encontrados y corregidos:**
   - (a) La expectativa del promedio del lote en la prueba de navegador estaba mal calculada (0,505); el valor correcto es 0,506, como mostró la app.
   - (b) Se declararon PATCH y PUT en CORS para que el navegador permita ajustar objetivos y clases desde la web.
6. **Pendiente del módulo:**
   - Venta con fecha, peso y precio, y cierre del ciclo desde ventas (Fase 3, D-051).
   - Costo de oportunidad de ceba y márgenes (Fase 3; la fórmula ya existe en el dominio).
   - Alertas de GDP baja y de pesajes atrasados (Fase 4). Hoy aparecen como sugerencias.
   - Conversión alimenticia (función paga o futura, §10).
   - Prueba en un celular real.
7. **Decisiones:** D-049 a D-054. Queda como propuesta D-051 (la venta se registra en ventas y cierra el ciclo).
8. **Costos de infraestructura:** sin cambios. US$0 en desarrollo local (D-015).
9. **Próximo módulo:** alimentación y suplementación (§12), último de la Fase 2.
