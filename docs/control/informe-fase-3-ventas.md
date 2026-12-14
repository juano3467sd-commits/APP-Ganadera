# Informe — Fase 3, módulo 4: Ventas de animales (§15, §11.1)

1. **Alcance:**
   - Venta programada (reserva los animales) y confirmación posterior, o confirmación directa; cancelación de programadas con motivo (D-082).
   - Precio por kg vivo, por arroba o total (misma regla que compras), con gastos de la venta repartidos por animal.
   - Verificación previa por animal y validación obligatoria al confirmar (D-083):
     - estado activo e IDE;
     - que no esté en otra venta;
     - movimientos pendientes;
     - cuarentena;
     - enfermedad activa;
     - tratamiento en curso;
     - retiro de carne o leche.
   - El retiro de carne con destino a frigorífico se bloquea siempre. Las demás restricciones solo se superan con autorización excepcional y motivo de propietario, copropietario o gerente.
   - Transporte: el despacho exige conductor, placa y destino (D-085).
   - La confirmación (D-084):
     - deja el animal vendido y fuera del lote;
     - registra el peso de venta;
     - cierra la ceba activa con motivo venta, como estaba previsto en D-051;
     - congela precio, gastos, costo de compra y costos de operación.
   - Muestra ingreso, costos y margen por animal y por venta.
   - Concurrencia: dos ventas simultáneas del mismo animal no pueden confirmarse ambas. Repetir una venta o una confirmación no la duplica.
   - Veterinario y operario no ven ventas. En la ficha ven el estado "vendido", sin precio ni comprador.
2. **Cambios técnicos:**
   - Dominio: `evaluarRestriccionesVenta` en `comercial.ts`.
   - API: `apps/api/src/modulos/ventas.ts`. `costosDeAnimal` se extrajo en `costos.ts` para reutilizarlo.
   - App: pantalla `fincas/[id]/ventas`:
     - selección por lote o por IDE;
     - verificación de restricciones;
     - programar o confirmar;
     - peso por animal, precio, gastos, entrega y autorización excepcional;
     - detalle con margen;
     - confirmar o cancelar programadas;
     - enlace "Ver ventas de animales".
3. **Migraciones:** `0014_ventas.sql`:
   - venta: transiciones solo de programada a confirmada o cancelada; sin borrado;
   - venta_animal: el valor se fija una sola vez; sin borrado;
   - permisos del rol de la aplicación.
   - Se aplicó sobre la base de desarrollo sin pérdida.
4. **Pruebas y resultados reales:**
   - `pnpm test`: 148 de dominio y 215 de API, todas aprobadas (363 en total). Son 1 prueba nueva de dominio y 10 de API.
   - Cubren:
     - Permisos: veterinario y operario reciben 403; otra cuenta recibe 404.
     - Programación: reserva y no se repite; no se programa en el pasado.
     - Confirmación exige los mismos animales, la versión vigente, el transporte al despachar y el peso con precio por kg.
     - Venta confirmada: estado vendido, fuera del lote, pesaje de 280 kg, ceba cerrada con motivo venta, historial sin precios, margen exacto por animal y total, placa normalizada.
     - Repetirla no duplica; volver a confirmar da 409.
     - Retiro de carne:
       - a frigorífico se bloquea aun con autorización;
       - a otra finca sin autorización da 409;
       - el administrador con autorización recibe 403;
       - el propietario confirma y la excepción queda en la venta y en la auditoría.
     - Un movimiento pendiente bloquea y la verificación lo anticipa.
     - Dos ventas simultáneas del mismo animal: una 201 y una 409.
     - Idempotencia, incluido el identificador usado por otra persona.
     - Cancelación de una programada; una venta confirmada no se cancela.
     - La base no deja modificar ni borrar ventas confirmadas ni su valor.
   - Prueba de navegador `e2e/ventas-web.mjs`, en el computador:
     - la verificación bloquea el animal en retiro para el frigorífico;
     - se venden 2 animales por kg con despacho ($5.880.000) y se ve el margen;
     - se programa la venta del animal en retiro a otra finca y se confirma con autorización excepcional.
   - En el celular, el operario no ve ventas ni valores.
   - Se repitieron las pruebas de navegador de compras y costos y siguen pasando.
   - Evidencias en `docs/evidencias/fase-3/`.
   - Aceptación 7, 8 y 10: comprobadas para ventas (ver `pruebas-aceptacion.md`).
5. **Errores encontrados y corregidos:**
   - La prueba de navegador buscaba las casillas por nombre accesible, que la web no calcula. Se buscaron por su texto, también con la marca ✓.
   - El campo "Conductor" coincidía con "Teléfono del conductor"; se usó la búsqueda exacta.
6. **Pendiente del módulo:**
   - Corrección o anulación de una venta confirmada.
   - Venta sin conexión como "pendiente de confirmación" (Fase 5).
   - Búsqueda en listas largas de compradores.
   - El ingreso de la venta alimentará el resumen de ingresos y la rentabilidad (siguientes módulos).
7. **Decisiones:** D-082 a D-085. Quedan como propuestas D-082, D-083 y D-084.
8. **Costos de infraestructura:** sin cambios. US$0 (D-015).
9. **Siguiente:** ingresos adicionales (leche, genética, semen, estiércol, arrendamiento y otros).
