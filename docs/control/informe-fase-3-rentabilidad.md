# Informe — Fase 3, módulo 5: Ingresos adicionales y rentabilidad (§16, §17, §6.2)

1. **Alcance:**
   - Ingresos adicionales (D-086): leche, genética, semen, estiércol, arrendamiento, servicios, subsidios y otros, con cantidad y unidad, cliente, documento y atribución opcional a un lote, animal o potrero. Anulación con motivo; repetir el registro no lo duplica.
   - Resumen de ingresos del período: ventas de animales (desde Ventas), otros ingresos por concepto y gastos de venta.
   - Resultado del período y margen (D-087), por lote y por sistema productivo (D-088), con notas que explican qué falta para que el resultado sea completo.
   - Costo de oportunidad del capital en ceba con la tasa que defina la finca (D-089).
   - Solo la dirección (`finanzas`) ve ingresos y rentabilidad. Veterinario y operario no ven los enlaces y la API les responde 403.
2. **Cambios técnicos:**
   - Dominio: `margenPorcentaje` en `rentabilidad.ts`; se reutiliza `costoOportunidad` de `ganaderia.ts`.
   - API: `apps/api/src/modulos/ingresos.ts` y `rentabilidad.ts`. Rutas: `POST/GET /fincas/:id/ingresos`, `POST /ingresos/:id/anular`, `GET /fincas/:id/ingresos/resumen`, `GET /fincas/:id/rentabilidad`, `POST /fincas/:id/tasa-oportunidad`, `GET /fincas/:id/costo-oportunidad`.
   - App: pantallas `fincas/[id]/ingresos` y `fincas/[id]/rentabilidad`, con enlaces "Ver ingresos" y "Ver rentabilidad".
3. **Migraciones:** `0015_ingresos.sql` (ingreso: solo se anula; sin borrado) y `0016_rentabilidad.sql` (tasa_oportunidad: solo inserción). Aplicadas sobre la base de desarrollo sin pérdida.
4. **Pruebas y resultados reales:**
   - `pnpm test`: 149 de dominio y 221 de API, todas aprobadas (370 en total). Nuevas: 1 de dominio y 6 de API.
   - Cubren: permisos (veterinario y operario 403 en ingresos, rentabilidad, costo de oportunidad y tasa; otra cuenta 404); validaciones (fecha futura, cantidad sin unidad, dos atribuciones); idempotencia; anulación (y no se anula dos veces); la base impide editar o borrar ingresos; resultado exacto con ventas, otros ingresos, costos, gastos y compra de los vendidos; lote con su resultado; costo de oportunidad de 40 días al 12 % anual compuesto sobre $2.700.000; ciclo sin capital informado como limitación; sin tasa no hay cálculo.
   - Navegador (`e2e/rentabilidad-web.mjs`): ingreso de leche de 1.200 l por $2.160.000 atribuido a un lote, validación sin valor, el lote en la rentabilidad con margen 100 %, tasa del 12 % definida y fórmula visible, los lotes suman el resultado (comprobado contra la API), operario sin acceso en la pantalla y en la API.
   - Regresión en navegador: ventas y costos, aprobadas.
5. **Limitaciones conocidas:**
   - El resultado no valora el crecimiento ni el inventario de animales en pie (D-087).
   - La lista de clientes no tiene buscador; con muchos terceros es larga.
   - Ingresos sin conexión: Fase 5.
6. **Evidencias:** `docs/evidencias/fase-3/computador-ingresos.png`, `computador-rentabilidad.png`, `movil-ingresos-operario.png`.
