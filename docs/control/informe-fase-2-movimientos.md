# Informe — Fase 2, módulo 3: Movimientos (§28)

1. **Alcance:**
   - Movimientos de animales individuales, de una selección o de un lote completo. Tipos: cambiar de lote, llevar el lote a un potrero, sacarlo del potrero, retirar animales del lote y trasladar a otra finca.
   - Motivos predefinidos (rotación, separación por desempeño, cuarentena, preparto, parto, destete, sanitario, reproductivo, alimentario, salidas y entradas temporales, transferencia, manejo) y motivo libre.
   - Flujo solicitud → aprobación → ejecución. Cada movimiento registra solicitante, aprobador y ejecutor, y las fechas real, de registro, de sincronización y de aprobación.
   - La aprobación respeta la regla de no aprobar la propia solicitud.
   - Advertencias de capacidad y mantenimiento del destino, que se confirman al aprobar.
   - Validaciones: animal activo y con IDE, ubicación de origen sin cambios al ejecutar, movimientos pendientes y cuarentena.
   - Traslado entre fincas conservando identidad e historia.
   - Movimientos directos para quien puede aprobar y ejecutar.
   - Cuarentena con motivo, ubicación, responsable, salida prevista, seguimiento y autorización de salida.
   - Solicitud de movimiento sin conexión por la cola de sincronización.
2. **Cambios técnicos:**
   - Migración `0004_movimientos.sql`.
   - API: `movimientos-servicio.ts` y `movimientos.ts`. La operación `movimiento.solicitar` se agregó a `/sync/push`, y las acciones de lote ahora quedan registradas como movimientos directos.
   - Pantallas `fincas/[id]/movimientos` y `fincas/[id]/solicitar-movimiento`, y el componente `CuarentenaAnimal`.
   - Fechas en la zona horaria de la finca (`diaLocal`, `fechaHoraLocal`).
3. **Migraciones:** `0004_movimientos.sql`. Se aplicó sobre la base de desarrollo sin pérdida. En la base de datos, un movimiento ejecutado, rechazado o cancelado no se puede modificar, y ningún movimiento se puede borrar.
4. **Pruebas y resultados reales:** `pnpm test` dio 184/184: 79 de dominio y 105 de API, de las cuales 16 son nuevas de movimientos. Las pruebas de movimientos se repitieron 10 veces seguidas sin fallas. Prueba de navegador `e2e/movimientos-web.mjs`: el operario solicita en el celular sin conexión, sincroniza, la ubicación no cambia, y la propietaria aprueba y ejecuta en el computador. Las pruebas de navegador de animales y de potreros se repitieron y siguen pasando.
5. **Errores encontrados y corregidos:**
   - (a) Dos envíos simultáneos de la misma solicitud podían devolver un error en lugar del movimiento ya creado. No había duplicación de datos, pero la respuesta era incorrecta. Ya está corregido y probado con envíos en paralelo.
   - (b) Las horas y fechas se mostraban en UTC. Un registro a las 8 p. m. en Colombia aparecía con fecha del día siguiente y podía alterar la cuenta de días de la GDP. Ahora se usa la zona horaria de la finca.
   - (c) Las columnas de fecha dependían de la zona horaria del servidor.
6. **Pendiente del módulo:**
   - Datos de transporte, obligatorios en ventas (Fase 3).
   - Corrales de parto y destete como ubicaciones especiales. Hoy se manejan como lotes con su motivo.
   - Descarga de lotes y potreros al dispositivo para armar solicitudes totalmente sin conexión (Fase 5). Hoy el formulario necesita conexión para cargar las listas; el envío sí funciona sin conexión.
   - Alertas de movimientos pendientes (Fase 4).
7. **Próximo módulo:** sanidad (tratamientos individuales y por lote, aceptación 6).
