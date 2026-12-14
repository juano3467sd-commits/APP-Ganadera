# Informe — Fase 3, módulo 2: Costos y participación de propietarios (§14)

1. **Alcance:**
   - Registro de costos con fecha, categoría, clase (directo o indirecto), descripción, valor, proveedor y documento, cargados a un animal, lote, potrero, la finca, un sistema productivo, una actividad o la empresa (D-072).
   - Reparto entre animales al registrar: por número de animales, por peso vivo (equivale a UGG) o por porcentaje manual por lote. Sin el peso de todos los animales, el reparto por peso se rechaza (D-073).
   - Anulación con motivo; repetir el registro no duplica (D-074).
   - Resumen del período (por defecto el mes en curso): total, registrados aquí, alimentación y sanidad sin duplicar, directos e indirectos, costos sin repartir, por categoría y por lote (D-075).
   - Participación de propietarios con vigencia, quién pagó cada costo y saldo de cada socio (D-076).
   - Costo acumulado por animal en su ficha: su parte de cada reparto, lo cargado directo, su alimentación y su parte de los medicamentos.
   - Todo con `finanzas`: veterinario y operario no ven costos en ninguna pantalla.
2. **Cambios técnicos:**
   - Dominio: `packages/domain/src/costos.ts` (categorías, destinos, métodos, reparto al centavo por mayor residuo, validación de la participación, saldos).
   - API: `apps/api/src/modulos/costos.ts`. Rutas: participación (consultar y definir), registrar y listar costos, anular, resumen y costos de un animal.
   - App: pantalla `fincas/[id]/costos`, enlace "Ver costos" (solo dirección) y tarjeta "Costos acumulados" en la ficha del animal (`src/CostosAnimal.tsx`).
3. **Migraciones:** `0011_costos.sql` (participacion_conjunto y participacion_propietario solo de inserción; costo, que solo admite la anulación y no se borra; costo_distribucion y costo_reparto_lote solo de inserción). Se aplicó sobre la base de desarrollo sin pérdida.
4. **Pruebas y resultados reales:**
   - `pnpm test`: 142 de dominio y 196 de API, todas aprobadas (338 en total). Son 5 pruebas nuevas de dominio y 11 de API.
   - Cubren:
     - Permisos: veterinario y operario reciben 403 en todas las rutas; otra cuenta recibe 404.
     - Participación: porcentajes que no suman 100, mezcla de porcentaje y monto, y montos que derivan 60/40.
     - Reparto: por animales al centavo (33.334 + 33.333 + 33.333), por peso (300/200/500 kg) y rechazo cuando falta un peso; manual 60/40 por lotes y suma distinta de 100.
     - Validaciones de destino, método, fecha futura, pagador y sistema sin animales.
     - Idempotencia, incluido el identificador usado por otra persona.
     - Resumen exacto con alimentación incluida, por categoría, lote y propietario; costo acumulado de un animal.
     - Anulación (403, 404, 409 al repetir), y costos y repartos que la base no deja editar ni borrar.
   - Prueba de navegador `e2e/costos-web.mjs`: la propietaria define la participación 60/40, registra un jornal de $100.000 repartido entre los 2 animales del lote y pagado por Ana, anula un costo errado con motivo, revisa el resumen (solo suma el jornal) y la ficha del animal. El operario en el celular no ve el enlace, la pantalla le dice que su rol no lo permite y la ficha no muestra costos.
   - Se repitieron las pruebas de navegador de inventario y alimentación y siguen pasando.
   - Evidencias en `docs/evidencias/fase-3/`.
5. **Errores encontrados y corregidos:**
   - La prueba de navegador buscaba "Participación de propietarios" y encontraba también el aviso del resumen; se hizo exacta.
   - Tipado de la prueba de API corregido.
6. **Pendiente del módulo:**
   - Las compras de animales, las ventas y los ingresos se integran en los módulos siguientes.
   - Los márgenes y el costo por kilo producido vendrán con ventas y rentabilidad.
   - El registro de costos requiere conexión (como los movimientos manuales del inventario).
7. **Decisiones:** D-072 a D-076. Quedan como propuestas:
   - D-073: el reparto se congela al registrar.
   - D-075: las compras de insumos no son costo del período; lo es el consumo.
   - D-076: la participación de propietarios es por finca e informativa.
8. **Costos de infraestructura:** sin cambios. US$0 (D-015).
9. **Siguiente:** compras de animales.
