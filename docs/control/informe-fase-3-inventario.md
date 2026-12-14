# Informe — Fase 3, módulo 1: Inventario de insumos (§14)

1. **Alcance:**
   - Inventario por finca de alimentos (del catálogo de alimentación), medicamentos (del catálogo veterinario) y otros insumos, con unidad, stock mínimo, existencia, costo promedio y valor (D-067).
   - Compras con costo total, proveedor y documento; el costo promedio ponderado se recalcula en cada compra (D-068).
   - Entradas sin compra (donación, sobrante, devolución), salidas manuales y ajustes por conteo físico, con motivo.
   - Consumo automático sin duplicar (D-069): alimentación descuenta el alimento si la finca lo lleva en inventario y valora el consumo al costo promedio; en sanidad, cada medicamento puede marcar su insumo y la cantidad usada. Anular el registro devuelve la cantidad con una reversa.
   - Existencia negativa permitida con advertencia para no frenar el registro de campo (D-070).
   - Kardex por insumo con fecha, tipo, cantidad, existencia resultante, autor, origen y, para quien tiene acceso, costo, proveedor y documento.
   - Permisos (D-071): la dirección gestiona; veterinario y operario consultan existencias sin costos.
2. **Cambios técnicos:**
   - Dominio: `packages/domain/src/inventario.ts` (entrada, salida, ajuste, stock mínimo).
   - API: `inventario-servicio.ts` (movimientos sobre el ítem bloqueado, reversas) e `inventario.ts` (rutas). `alimentacion-servicio.ts` y `sanidad-servicio.ts` descuentan inventario; la anulación sanitaria revierte.
   - App: pantalla `fincas/[id]/inventario`, enlace "Ver inventario" y, en el registro sanitario, la opción "Descontar del inventario" con la cantidad usada (preseleccionada si el producto tiene insumo).
3. **Migraciones:** `0010_inventario.sql` (item_inventario, movimiento_inventario solo de inserción con un movimiento único por registro de origen; columnas de insumo y cantidad en registro_medicamento). Se aplicó sobre la base de desarrollo sin pérdida.
4. **Pruebas y resultados reales:**
   - `pnpm test`: 137 de dominio y 185 de API, todas aprobadas (322 en total). Son 6 pruebas nuevas de dominio y 9 de API.
   - Cubren: promedio ponderado (100 kg a $1.800 + 50 kg a $2.100 = $1.900), promedios con decimales sin redondeo acumulado, existencia negativa y reinicio del promedio, entradas sin costo, ajustes, stock mínimo; permisos (veterinario y operario no crean ni compran; otra cuenta 404; sin costos para ellos); compra repetida sin duplicar; consumo del operario valorado al promedio y no al costo de referencia; anulación con reversa; medicamento descontado desde sanidad con costo solo para la dirección; validaciones (insumo de alimento en sanidad, cantidad faltante); kardex inmutable en la base.
   - Prueba de navegador `e2e/inventario-web.mjs`: la propietaria agrega un alimento y un medicamento, registra dos compras (promedio $1.900/kg) y ve el consumo de alimentación descontado; el operario registra en el celular una desparasitación que descuenta 10 ml del medicamento y ve existencias sin costos ni botones de compra. Se repitieron las pruebas de navegador de sanidad y alimentación y siguen pasando.
   - Evidencias en `docs/evidencias/fase-3/`.
5. **Errores encontrados y corregidos:** la prueba de navegador esperaba "100,00 kg"; la app muestra "100 kg" (sin decimales innecesarios). Se corrigió la prueba.
6. **Pendiente del módulo:**
   - Alerta de stock mínimo y de existencia negativa (Fase 4; hoy se marcan en la pantalla).
   - La compra de insumos aún no genera el costo contable del período: se integra con el módulo de costos (siguiente).
   - Descuento de inventario sin conexión ya funciona a través de los registros de alimentación y sanidad; los movimientos manuales del inventario requieren conexión.
7. **Decisiones:** D-067 a D-071. Queda como propuesta D-070 (existencia negativa permitida con advertencia).
8. **Costos de infraestructura:** sin cambios. US$0 (D-015).
9. **Siguiente:** costos (directos e indirectos, distribución y participación de propietarios).
