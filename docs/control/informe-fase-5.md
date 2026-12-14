# Informe — Fase 5: Sincronización y validación integral (§19, §20, §3.1)

1. **Alcance implementado:**
   - **Conflictos sin conexión** (§19.1, D-108, D-109): los cambios a la ficha del animal (datos, identidad, muerte o descarte) viajan con la versión y los valores que vio el dispositivo. Si nadie tocó lo mismo, se combinan; si alguien cambió el mismo campo, nada se sobrescribe y queda en revisión. La pantalla "Conflictos de sincronización" muestra qué vio el dispositivo, qué hay hoy y qué se propone. Decide quien tiene la autoridad, con motivo, una sola vez y con auditoría. El dispositivo libera su cola al conocer la decisión.
   - **Copia local para trabajar sin señal** (D-110): cada lectura hecha en línea queda en el dispositivo por persona y finca. "Descargar para trabajar sin conexión" trae por adelantado lo que la persona puede ver (hasta 2.000 fichas). Sin conexión, las pantallas leen la copia y muestran la fecha. Al perder el acceso a una finca se borra su copia; al salir, toda la copia (la cola pendiente se conserva).
   - **Más registros sin conexión** (D-111): costos, ingresos, movimientos de inventario y cambios de estado de tareas quedan en la cola con el mismo identificador y se envían al volver la conexión, en orden y una sola vez. Se suman a pesajes, observaciones, sanidad, reproducción, ceba, alimentación, solicitudes de movimiento y cambios de ficha.
   - **Rendimiento con 50.000 animales** (D-113): medido con una base aislada y la misma importación que usa la app. Lista de animales por páginas de 1.000 con conteo y "Ver más". Resúmenes por animal en lote, reparto de costos en una sola inserción e índices por animal (migración 0022).
   - **Revisión de seguridad** (D-114): límite general por persona, además del límite de ingreso; cabeceras de seguridad; la IP reenviada solo se acepta detrás de un proxy propio; documentación interactiva fuera de producción; dependencias corregidas; todas las rutas fuera de `/auth` exigen sesión.
   - **Versión de demostración dentro de Claude** (D-112): la misma app con datos ficticios, sin servidor; los cambios no se guardan y la app lo avisa.
2. **Resultados de rendimiento** (50.000 animales activos y 100.000 pesajes en una finca, computador de desarrollo; detalle en `docs/evidencias/fase-5/rendimiento-50000-animales.txt`):

   | Operación | Tiempo |
   |---|---|
   | Lista de animales (página de 1.000) | 60–90 ms |
   | Conteo · búsqueda por IDE · ficha | 5 ms · 12 ms · 20–35 ms |
   | Recorrer los 50.000 por páginas (sin repetir ni saltar) | 2,7 s |
   | Lotes con resumen | 0,25–0,28 s |
   | Tablero gerencial | 1,5 s (2,9 s la primera vez) |
   | Calidad de datos | 1,2–1,3 s |
   | Costo repartido entre 50.000 animales | 0,9 s (antes 5,4 s) |
   | Informe Excel de indicadores | 0,6 s |
   | 50 pesajes de campo en un envío | 0,12 s |
   | Importar 50.000 animales y 50.000 pesajes (archivos de 5.000 filas) | 3 min 8 s |

   Concurrencia: el mismo envío de 50 pesajes repetido 10 veces a la vez no duplica ninguno; el mismo costo enviado 10 veces a la vez deja un solo registro.
3. **Cambios técnicos:** dominio `conflictos.ts`; API `animales-cambios.ts`, `sync-animales.ts`, resúmenes en lote (`resumenesAnimales`), conteo y página siguiente en `/fincas/:id/animales`, reparto de costos en una inserción, cambio de tarea repetido idempotente, límites y cabeceras en `app.ts`, variables `CONFIAR_PROXY` y `LIMITE_POR_MINUTO`; app: `EditarAnimal`, `conflictos`, copia local (`copia-almacen`), `descarga.ts`, `enviarOGuardar` en la cola, "Ver más" en animales; scripts `rendimiento.ts` y `poblar-demo.ts`, `demo/capturar.mjs` y `demo/empaquetar.mjs`.
4. **Migraciones:** `0021_revision_sync.sql` (decisiones de revisión, solo inserción) y `0022_indices_rendimiento.sql` (índices). Aplicadas en desarrollo sin pérdida de datos.
5. **Pruebas y resultados reales:**
   - `pnpm test`: **169 de dominio y 263 de API, todas aprobadas (432 en total)**. Typecheck sin errores.
   - Nuevas pruebas de API: conflictos (7), seguridad (4), tarea repetida, y la prueba de rendimiento y concurrencia (`pnpm --filter @ganadera/api rendimiento`).
   - Navegador (Chrome, celular 390 px): `conflictos-web`, `descarga-web` y `registros-sin-conexion-web`, aprobadas; regresión de `animales`, `inventario`, `costos`, `alertas` y `tablero`, aprobadas.
   - La versión de demostración se revisó en el visor de Claude: abre con sesión, muestra las fincas y navega a fincas y fichas sin errores de consola.
6. **Errores encontrados y corregidos:** la lista de animales se cortaba en 1.000 sin avisarlo (ahora conteo y páginas); tres consultas por animal en listas e informes; el reparto de un costo insertaba fila por fila; faltaban índices por animal en reparto de costos, costos, ingresos y alertas; la API confiaba en X-Forwarded-For sin proxy; un cambio de tarea reenviado daba error.
7. **Riesgos y limitaciones pendientes:**
   - Sin prueba en Android o iOS reales (el entorno no los tiene): la cola y la copia en SQLite del celular están escritas, pero sin comprobar en un teléfono.
   - Biometría o PIN para desbloquear: pendiente.
   - 3 avisos moderados de dependencias (glob y minimatch, solo de construcción y empaquetado; no procesan datos de usuarios).
   - El tablero tarda 1,5 s con 50.000 animales en una finca: dentro de la meta, pero es lo más lento; si un cliente lo necesita, se puede guardar el cálculo de calidad del día.
   - La copia local trae hasta 2.000 fichas por finca; el resto se guarda al abrirlas.
8. **Instrucciones:** README (nuevas variables, prueba de rendimiento y versión de demostración).
9. **Documentación actualizada:** este informe, registro de decisiones (D-108 a D-114), estado del proyecto, pruebas de aceptación, README y OpenAPI.
10. **Criterios de aceptación:** 10 ✅ (ampliado a escala y a costos, ingresos, inventario y tareas); 11 ✅; 12 ✅ (ampliado a los registros administrativos). 19 sigue parcial (falta dispositivo real).
11. **Costos de infraestructura:** US$0 (todo local; la versión de demostración se aloja en Claude sin costo adicional).
12. **Próxima fase:** Fase 6, preparación comercial y piloto: planes y suscripción (C11, pasarela de pagos: requiere autorización y cuenta), revisión legal de datos personales (C12), despliegue de prueba y manual de uso.

**Evidencias:** `docs/evidencias/fase-5/` (conflictos, descarga, registros sin conexión y rendimiento).
