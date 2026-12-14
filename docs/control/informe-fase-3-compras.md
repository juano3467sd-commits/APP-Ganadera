# Informe — Fase 3, módulo 3: Compras de animales (§15)

1. **Alcance:**
   - Vendedores y compradores por cuenta, con tipo (persona, empresa, finca, frigorífico, intermediario u otro) (D-077).
   - Compra por kilogramo vivo, por arroba (12,5 kg) o por precio total, con transporte y otros gastos repartidos entre los animales. Costo por animal congelado (D-079).
   - La compra crea los animales comprados en una sola operación (D-078):
     - con o sin IDE; sin IDE el animal no se pesa ni entra al lote hasta completar la identificación;
     - registra el pesaje de ingreso;
     - ubica los animales en el lote de destino.
   - Repetir la compra con el mismo identificador no duplica ni la compra ni los animales.
   - Anulación controlada, solo por propietario, copropietario o gerente, y solo si los animales no tienen registros posteriores (D-080).
   - Integraciones:
     - el historial del animal muestra el alta por compra sin precios (D-081);
     - la ficha (solo dirección) muestra el costo de la compra;
     - la ceba toma el precio de la compra sin copiarlo;
     - el resumen de costos muestra las compras aparte.
   - Veterinario y operario no ven compras, vendedores ni precios.
2. **Cambios técnicos:**
   - Dominio: `packages/domain/src/comercial.ts` (valoración por kg, arroba o total y reparto de gastos; tipos de tercero), que también usarán las ventas.
   - API: `apps/api/src/modulos/compras.ts`. `crearAnimal` acepta la compra de origen. `costos.ts` añade compras al resumen y la adquisición al costo del animal. `ceba-servicio.ts` lee el precio de la compra.
   - App: pantalla `fincas/[id]/compras` con vista previa del total y del costo por kg calculada con la misma regla del servidor; enlace "Ver compras de animales"; compra en la tarjeta de costos de la ficha.
3. **Migraciones:**
   - `0012_compras.sql` crea tercero, compra_animales (solo se anula) y compra_animal_detalle (solo inserción).
   - `0013_compras_permisos.sql` agrega los permisos del rol de la aplicación que faltaron en la 0012. Se creó una migración nueva porque las ya aplicadas no se editan.
   - Ambas se aplicaron sobre la base de desarrollo sin pérdida.
4. **Pruebas y resultados reales:**
   - `pnpm test`: 147 de dominio y 205 de API, todas aprobadas (352 en total). Son 5 pruebas nuevas de dominio y 9 de API.
   - Cubren:
     - Valoración: por kg (250 y 300,5 kg a $9.500), por arroba (250 kg = 20 @) y por total (por peso o por partes iguales); pesos faltantes con precio por kg.
     - Gastos repartidos sin perder centavos.
     - Animales creados con origen, peso, lote e historial sin precios.
     - Rechazo de todo cuando un IDE ya existe o se repite: no quedan animales a medias.
     - Fecha futura y precio mal indicado.
     - Permisos: veterinario y operario reciben 403; otra cuenta recibe 404; el administrador no anula.
     - Idempotencia, incluido el identificador usado por otra persona.
     - La ceba toma el costo de compra sin copiarlo.
     - Adquisición en el costo del animal; compras aparte en el resumen.
     - Anulación bloqueada por historia y anulación limpia.
     - La base no deja editar ni borrar compras, detalle ni vendedores.
   - Prueba de navegador `e2e/compras-web.mjs`, en el computador:
     - la propietaria crea un vendedor y compra 2 novillos (250 y 300 kg a $9.500/kg con $300.000 de transporte);
     - la vista previa muestra $5.525.000 y $10.045/kg efectivos;
     - el detalle muestra $2.511.364 para el primer animal;
     - anula una compra errada y ve la compra en la ficha.
   - En el celular, el operario no ve compras ni el valor en la ficha.
   - Se repitieron las pruebas de navegador de ceba y costos y siguen pasando.
   - Evidencias en `docs/evidencias/fase-3/`.
5. **Errores encontrados y corregidos:**
   - Faltaban los permisos del rol de la aplicación sobre las tablas nuevas (error 500 en la primera prueba). Se corrigió con la migración 0013.
   - La prueba de navegador esperaba la opción marcada con `checked`; la app usa `selected`. Se ajustó la prueba.
6. **Pendiente del módulo:**
   - Registrar compras sin conexión (hoy requiere conexión; se consolida en la Fase 5 con validación al sincronizar).
   - Editar o desactivar vendedores.
7. **Decisiones:** D-077 a D-081. Quedan como propuestas:
   - D-078: la compra no pasa por aprobación previa; anularla sí exige aprobar.
   - D-079: los gastos se reparten según el precio, y las compras son inversión aparte del costo de operación.
8. **Costos de infraestructura:** sin cambios. US$0 (D-015).
9. **Siguiente:** ventas (validaciones sanitarias, retiro, movimientos pendientes, cierre del ciclo de ceba e idempotencia).
