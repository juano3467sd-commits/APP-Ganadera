# Informe — Fase 2: Importación desde Excel o CSV (§18)

1. **Alcance:**
   - Plantillas descargables en Excel (.xlsx) para animales y para pesajes. La hoja "Instrucciones" explica cada columna (obligatoria u opcional) con un ejemplo, y los datos van en la hoja "Datos".
   - Archivos aceptados: .xlsx y CSV (separador ";" o ","). Los encabezados se reconocen sin importar tildes, mayúsculas ni orden. Las columnas desconocidas se informan y se ignoran (D-066).
   - **Vista previa** sin escribir nada: filas nuevas, filas que ya existen y filas con errores, con todos los errores de cada fila.
   - **Todo o nada** (D-063): una fila con error o un conflicto sin decisión impide importar. La confirmación vuelve a validar todo en una sola transacción.
   - **Conflictos** (D-064, D-065): si un IDE ya existe en la finca, la persona decide actualizar u omitir. Actualizar no toca el historial, el lote ni el peso, y celdas vacías no borran datos. Para un pesaje del mismo animal y día, la persona decide registrar u omitir.
   - Animales: identidad (IDE, IDV, RFID), sexo, nacimiento, raza del catálogo, cruce, castrado, origen, fecha de ingreso, peso de ingreso (queda como pesaje) y lote (queda como movimiento al lote con el motivo de la importación).
   - Pesajes: IDE, fecha, kg y método (manual, báscula o cinta).
   - **Bitácora** (§18): usuario, fecha, archivo (nombre y huella SHA-256), tipo, resultado (aplicada o rechazada), filas, creados, actualizados, omitidos y errores. No se modifica ni se borra.
   - **Permisos** (D-062): importan propietario, copropietario, gerente y administrador. Veterinario y operario solo consultan la bitácora.
2. **Cambios técnicos:**
   - Dominio: `packages/domain/src/importacion.ts` (columnas, encabezados, lectura de fechas, números y sí/no, validación de filas, CSV).
   - API: `apps/api/src/modulos/importacion.ts` (plantilla, vista previa, confirmación idempotente, bitácora). La creación de animales se extrajo a `crearAnimal` en `animales.ts` para que el alta manual y la importada usen las mismas reglas. Nueva dependencia: `exceljs` 4.4 (MIT, gratuita).
   - App: pantalla `fincas/[id]/importar` (solo en el navegador del computador; en el celular lo indica) y enlace "Importar desde Excel" en la finca para quien puede importar.
3. **Migraciones:** `0009_importacion.sql` (tabla `importacion`, solo inserción). Se aplicó sobre la base de desarrollo sin pérdida.
4. **Pruebas y resultados reales:**
   - `pnpm test`: 131 de dominio y 176 de API, todas aprobadas (307 en total). Son 10 pruebas nuevas de dominio y 11 de API para este módulo.
   - Cubren: encabezados, fechas (incluidas fechas imposibles y celdas de fecha de Excel), números con coma, errores por fila, comprados sin IDE, plantilla con sus hojas, permisos (veterinario y operario 403, otra cuenta 404), encabezados faltantes, formato no soportado, vista previa sin escritura, rechazo completo con bitácora "rechazada", conflicto sin decisión, importación desde .xlsx con raza, peso y lote, actualización sin tocar el historial y con auditoría, omitir, repetición con el mismo identificador sin duplicar, pesajes con conflicto del mismo día y la bitácora inmutable en la base.
   - Prueba de navegador `e2e/importacion-web.mjs`: descarga de la plantilla; archivo con un error (no se ofrece importar y no se escribe nada); archivo corregido con un animal existente que se decide actualizar (3 nuevos, 1 actualizado, 2 en el lote); importación de 2 pesajes; bitácora en el celular; el operario no ve el enlace y la pantalla le indica que su rol no permite importar.
   - Se repitieron las pruebas de navegador de animales y reproducción (usan el alta de animales que se reorganizó) y siguen pasando.
   - Evidencias en `docs/evidencias/fase-2/` (computador-importacion-errores, computador-importacion-conflicto, computador-importacion-aplicada, movil-importacion).
5. **Errores encontrados y corregidos:** el mensaje decía "Hay 1 filas"; se cambió a "Filas con errores: 1".
6. **Pendiente:**
   - Importar historial de vacunas, tratamientos, reproducción y movimientos (§18 "cuando las estructuras estén definidas"). Las estructuras ya existen, pero cada tipo necesita su plantilla y validaciones; queda para la Fase 4 junto con las exportaciones.
   - Madre y padre por IDE en la importación de animales.
   - Importar desde el celular (hoy solo en el navegador del computador).
7. **Decisiones:** D-062 a D-066. Queda como propuesta D-062 (quién puede importar).
8. **Costos de infraestructura:** sin cambios. US$0 (D-015). La biblioteca exceljs es gratuita.
9. **Siguiente:** con esto se completa la Fase 2. Sigue la Fase 3: costos, inventarios, compras, ventas, ingresos, márgenes y costo de oportunidad.
