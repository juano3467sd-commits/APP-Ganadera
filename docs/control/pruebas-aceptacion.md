# Pruebas de aceptación (§26) — estado al 14/12/2026

Resultado de la última ejecución: `pnpm test` → **417 pruebas aprobadas, 0 fallidas** (165 de dominio + 252 de API contra PostgreSQL 16). Pruebas de navegador (`apps/app/e2e`) aprobadas en tamaño móvil (390×844) y computador (1366×860). Evidencias en `docs/evidencias/fase-1/` y `docs/evidencias/fase-2/` (animales: registro, pesaje en línea, pesaje sin conexión y sincronización; potreros y lotes: creación, asignación con advertencia de sobrecarga, aforo; movimientos: solicitud sin conexión, aprobación y ejecución; sanidad: registro de lote sin conexión, detalle, restricción en la ficha y protocolos; cría: servicio sin conexión, parto con cría creada, agenda e indicadores; ceba: inicio por lote, clases y promedio, precio de mercado, inicio sin conexión y operario sin información financiera; alimentación: protocolo, asignación, consumo de lote, plan frente a real con costo y GDP, consumo sin conexión y operario sin costos; importación: plantilla, archivo con error sin cambios, conflicto con decisión, animales y pesajes importados, bitácora y operario sin permiso; inventario: compras con costo promedio, consumos descontados desde alimentación y sanidad y operario sin costos; costos: participación de socios, jornal repartido entre animales, anulación con motivo, resumen, costo en la ficha del animal y operario sin costos; compras: vendedor nuevo, compra por kg con transporte repartido, compra errada anulada, compra en la ficha y operario sin compras; ventas: verificación que bloquea el retiro a frigorífico, venta por kg con despacho y margen, venta programada confirmada con autorización excepcional y operario sin ventas; rentabilidad: ingreso de leche por lote, resultado y margen por lote y sistema, tasa de oportunidad y operario sin acceso). Fase 4 en `docs/evidencias/fase-4/`: tablero con comparación y vista personal, alertas y tareas, informes en Excel, CSV y PDF, auditoría filtrada y exportada, calidad de datos e informe a pedido, y operario sin acceso.

| # | Criterio | Estado | Dónde |
|---|---|---|---|
| 1 | Sin autorización no se consultan datos de otra finca | ✅ Comprobado | api/test/permisos.test.ts |
| 2 | Veterinario y operario sin información financiera | ✅ Comprobado (matriz y `/me`; costos de sanidad; precios de compra y de mercado y valor estimado de ceba, también en navegador). Se repetirá en cada endpoint financiero (Fase 3) | domain/test/permisos, api/test/permisos, api/test/sanidad, api/test/ceba, e2e/ceba-web.mjs, api/test/alimentacion, e2e/alimentacion-web.mjs |
| 3 | Múltiples roles no obtienen permisos prohibidos | ✅ Comprobado (incluye no escalamiento de roles y no autoaprobación) | ídem |
| 4 | Permisos correctos en cada finca | ✅ Comprobado | api/test/permisos |
| 5 | Arete duplicado rechazado | ✅ Comprobado: IDE único por cuenta (D-005), normalizado (espacios/mayúsculas), también entre fincas; otra cuenta puede usarlo; RFID único entre activos sin revelar el dueño | api/test/animales.test.ts |
| 6 | Tratamiento de lote → evento por animal | ✅ Comprobado: un registro de lote (o de selección) crea un evento `sanidad` en el historial de cada animal y su retiro; también sin conexión en navegador | api/test/sanidad.test.ts, e2e/sanidad-web.mjs |
| 7 | Venta actualiza estado, inventario, ingresos… | ✅ Comprobado en la API y el navegador: el animal queda vendido y fuera del lote (inventario), con peso de venta, ceba cerrada, ingreso, costos de compra y operación y margen congelados. La venta entra al resumen de ingresos y al resultado del período | api/test/ventas, e2e/ventas-web |
| 8 | Venta bloqueada por restricción sanitaria | ✅ Retiro de carne a frigorífico y cuarentena bloquean siempre; las demás restricciones solo con autorización excepcional y motivo de quien aprueba (el administrador recibe 403), registrada en la venta y la auditoría (D-083) | api/test/ventas, e2e/ventas-web |
| 9 | Movimiento pendiente no cambia ubicación | ✅ Comprobado: solicitado y aprobado no cambian la ubicación; solo la ejecución. También en navegador con solicitud offline | api/test/movimientos.test.ts, e2e/movimientos-web.mjs |
| 10 | Reintento no duplica | ✅ Comprobado para observaciones y pesajes offline (secuencial y 5 envíos simultáneos). Comprobado también para movimientos y registros sanitarios (envíos repetidos y simultáneos, en línea y por la cola offline). Comprobado para compras y ventas (repetición con el mismo identificador y dos ventas simultáneas del mismo animal). Fase 5: a escala (50.000 animales: el mismo envío de 50 pesajes 10 veces a la vez y el mismo costo 10 veces a la vez, sin duplicados), y para costos, ingresos, inventario y tareas reenviados desde la cola | api/test/auth-cupos-sync, compras, ventas, alertas; api/scripts/rendimiento.ts; e2e/registros-sin-conexion-web.mjs |
| 11 | Cambios incompatibles offline no se sobrescriben | ✅ Comprobado: el mismo campo cambiado en dos dispositivos queda en revisión sin sobrescribir (API y navegador); campos distintos se combinan; identidad con versión distinta siempre a revisión; dos muertes del mismo animal: una se aplica y la otra se rechaza; la revisión decide con autoridad y motivo, una sola vez | api/test/conflictos, e2e/conflictos-web.mjs |
| 12 | Falla de sincronización no elimina registros locales | ✅ Comprobado en navegador (red cortada → "Con error" → reintento → aplicada una vez). Fase 5: también para costos, ingresos y tareas, y la copia local se conserva sin conexión | apps/app/e2e/offline-web.mjs, descarga-web.mjs, registros-sin-conexion-web.mjs |
| 13 | Informes = tablero | ✅ Comprobado: el informe de indicadores (CSV, Excel y PDF del mismo modelo) trae las mismas cifras que el tablero para los mismos filtros y período | api/test/informes, e2e/informes-web |
| 14 | Revocación impide acceso posterior | ✅ Comprobado (rol revocado, persona bloqueada, sesión cerrada, contraseña restablecida). También informes ya generados: al revocar el rol la descarga responde 403 y el historial muestra "Sin acceso" | api/test, api/test/informes |
| 15 | Respaldos restaurables | ✅ Comprobado (cifrado, checksum, base nueva). Fase 6: se compara el contenido de **todas** las tablas (filas y huella de cada fila) con datos de animales, lotes, importación y costos | api/test/respaldo.test.ts |
| 16 | Importación inválida sin cambios parciales | ✅ Comprobado: una fila con error o un conflicto sin decisión rechaza toda la importación sin escribir nada (también en navegador); la vista previa nunca escribe; la rechazada queda en la bitácora | api/test/importacion, e2e/importacion-web.mjs |
| 17 | Corrección conserva evidencia | ✅ Comprobado: auditoría solo-inserción; historial de animales inmutable; corregir un pesaje crea un evento nuevo con motivo y conserva el original; corrección de identidad con valores anteriores | api/test/permisos, api/test/animales |
| 18 | Precisión kg, arrobas, GDP, costos | ✅ Comprobado en dominio y en la API (300 → 345 kg en 90 días = 0,5 kg/día; 345 kg = 27,6 @; costo promedio ponderado de inventario sin redondeo acumulado; reparto de costos al centavo sin perder ni sumar centavos; compras por kg, arroba de 12,5 kg y total con gastos repartidos; margen por animal y por venta; resultado del período y margen por lote exactos; costo de oportunidad compuesto al centavo) | domain/test, api/test/animales, ventas, rentabilidad |
| 19 | Funciona en entornos y dispositivos definidos | 🟡 Parcial: web en Chrome (móvil y computador). **Pendiente**: Android/iOS reales o emulador (no disponibles en este entorno) | — |
| 20 | Cambios de suscripción no eliminan registros ni usuarios | 🟡 Parcial: cupos, bloqueo y revocación conservan historia. Planes pagos y cobros: aplazados por decisión del propietario (D-115) | api/test/auth-cupos-sync |
| 21 | Migraciones preservan datos | ✅ Comprobado (repetición, preservación, detección de cambios, reversión ante error) | api/test/migraciones |
| 22 | Interfaz móvil y computador con diseños propios | ✅ Comprobado en web (diseño adaptativo). Pendiente dispositivo físico | docs/evidencias/fase-1 |
| 23 | Indicadores incompletos señalados | ✅ GDP sin datos suficientes informa la limitación; UGG, peso y GDP promedio de lote y carga de potrero se marcan como parciales cuando faltan pesajes. El promedio de GDP del lote en ceba indica cuántos animales quedan fuera y las proyecciones se marcan como estimación. Los indicadores reproductivos muestran fórmula, número de casos y "sin datos suficientes" con su limitación. Los indicadores del tablero muestran casos y limitación (p. ej. GDP sin pesajes suficientes) y el de calidad avisa cuando lo limita un error crítico | domain/test/ganaderia, domain/test/potreros, domain/test/reproduccion, api/test/potreros-lotes, api/test/reproduccion |
| 24 | Funciones críticas con pruebas de permisos, errores y recuperación | ✅ Para lo implementado en Fases 1 a 6 (cada módulo tiene pruebas de permisos y errores; Fase 5 suma conflictos, seguridad y rendimiento; Fase 6, monitoreo y respaldo completo) | api/test |

## Pruebas específicas — potreros y lotes (`api/test/potreros-lotes.test.ts`, `domain/test/potreros.test.ts`)
- Permisos: operario y veterinario consultan potreros y lotes pero no los modifican (403); otra cuenta recibe 404.
- Operación inválida sobre varios animales no deja cambios parciales.
- Traslado entre lotes cierra la pertenencia anterior; fechas anteriores a la entrada se rechazan.
- Capacidad: sobrecarga, mantenimiento o descanso incompleto exigen confirmación y quedan auditados; potrero ocupado o inactivo se rechaza.
- Rotación sugerida (vencida, descanso, disponible) sin ejecutar movimientos.
- Aforo con mínimo 3 muestras y resultado marcado como estimación.
- División y fusión conservan la genealogía del lote y la historia de cada animal (solo se agregan eventos).
- Muerte de un animal lo saca de su lote.
- La base de datos impide reescribir o borrar intervalos cerrados, lotes y aforos.

## Pruebas específicas — sanidad (`api/test/sanidad.test.ts`, `domain/test/sanidad.test.ts`)
- Aceptación 6: un registro de lote crea exactamente un evento por animal del lote y ninguno en animales fuera del lote.
- Retiro: el mayor de los medicamentos, contado desde el día de aplicación; con varios registros rige el que termina más tarde.
- Lo aplicado no se modifica ni se borra en la base; un registro anulado no vuelve a vigente.
- Anulación: solo el autor o la dirección, con motivo; deja un evento de corrección por animal y el retiro deja de aplicar.
- Permisos: otra cuenta y lotes o animales de otra finca → 404; veterinario y operario no registran ni ven costos (tampoco en el historial); catálogo y protocolos solo los editan veterinario y dirección.
- Enfermedades: el operario reporta sospechas pero no confirma; la veterinaria confirma y da por resuelta; transiciones inválidas → 409; cada paso queda en el historial.
- Tratamiento con fecha de fin: restricción "tratamiento pendiente" hasta finalizarlo.
- Protocolos: candidatos por sexo, edad, categoría y sistema; sin fecha de nacimiento no se presume la edad y se informa; aplicar con el protocolo actualiza la próxima fecha.
- Producto del catálogo: se copian sus datos; cambiar el catálogo no altera la historia; producto vencido genera advertencia sin bloquear.
- Reintento con el mismo identificador (también simultáneo) y operación `sanidad.registrar` sin conexión: un solo registro, con fecha real y de registro conservadas.

## Pruebas específicas — cría y reproducción (`api/test/reproduccion.test.ts`, `domain/test/reproduccion.test.ts`)
- Estado derivado de los eventos (vacía, servida, preñada); fecha probable de parto con 283 días o la configuración de la cuenta.
- Atribución del servicio por días de gestación o por el último servicio; diagnóstico sin servicio atribuido a la monta grupal del lote.
- Parto con cría viva: la cría queda creada con madre, padre del servicio, pesaje al nacer y lote de la madre; la madre pasa a vaca. IDE obligatorio para cada cría viva; parto a menos de 240 días del anterior rechazado.
- Destete una sola vez por animal, con su pesaje.
- Anulación solo por el autor o la dirección, con motivo; un parto con crías vivas no se anula (409); en la base un evento solo pasa de vigente a anulado.
- Permisos: otra cuenta o finca → 404; temporadas y protocolos solo veterinario y dirección; temporadas superpuestas → 409.
- Agenda (partos, diagnósticos, destetes, vacías largas, protocolos) e indicadores con fórmula, n y limitación.
- Reintento con el mismo identificador y operación `reproduccion.registrar` sin conexión: un solo registro.
- Navegador (`e2e/reproduccion-web.mjs`): servicio sin conexión y sincronizado en el celular, parto con cría creada, agenda e indicadores en el computador; un ternero no aparece como toro.

## Pruebas específicas — ceba (`api/test/ceba.test.ts`, `domain/test/ceba.test.ts`)
- Clases de GDP en sus límites (0,30 baja; 0,31 y 0,55 media; 0,56 alta); límites propios válidos; rangos superpuestos o vacíos rechazados; solo la dirección los cambia.
- GDP acumulada y del período solo con pesajes desde el ingreso; ganancia, días y arrobas; el peso de entrada queda como un único pesaje.
- Proyección al peso objetivo marcada como estimación; sin dos pesajes o sin ganancia no se proyecta y se informa la limitación.
- Lote: promedio solo con animales con datos e indicación de cuántos faltan; comparación individual frente al promedio; sugerencia de separar sin mover.
- Permisos: veterinario y operario consultan, no inician ni ajustan; otra cuenta → 404; precio de compra, precio de mercado y valor estimado solo con acceso a finanzas; el historial del animal no lleva precios.
- Un ciclo activo por animal; ajustes con versión (versión vieja → 409) y auditoría; la venta se remite al módulo de ventas; ciclo cerrado inmutable; en la base no se reescribe el ingreso ni se borra nada.
- Reintento con el mismo identificador (también simultáneo) y operación `ceba.iniciar` sin conexión: un solo ciclo y un solo pesaje.

## Pruebas específicas — alimentación (`api/test/alimentacion.test.ts`, `domain/test/alimentacion.test.ts`)
- Plan diario según frecuencia; "a voluntad" sin plan; días-animal con cambios de protocolo (la asignación cerrada cuenta hasta el día anterior).
- Real solo con consumo de animales asignados en esa fecha y de alimentos del protocolo; sin consumo se informa la falta de datos; GDP del período solo con dos pesajes; reparto sin pérdida.
- Permisos: el operario registra consumo pero no crea alimentos, protocolos ni asignaciones; el veterinario crea alimentos sin costo y protocolos; costos solo con acceso a finanzas; otra cuenta → 404.
- Cambio de protocolo conserva anterior, nuevo, fecha, motivo y responsable; no se archiva un protocolo en uso; repetir la asignación no duplica.
- Costo congelado y repartido por animal; advertencia sin bloqueo cuando se supera lo planificado; anulación por autor o dirección; en la base no se reescribe ni se borra.
- Reintento con el mismo identificador y operación `alimentacion.registrar` sin conexión con la fecha real: un solo registro.
- Navegador (`e2e/alimentacion-web.mjs`): catálogo con costo, protocolo, asignación al lote, consumo del lote y plan frente a real en el computador; consumo por animal sin conexión y ficha del animal en el celular; operario sin costos ni gestión de protocolos.

## Pruebas específicas — importación (`api/test/importacion.test.ts`, `domain/test/importacion.test.ts`)
- Encabezados sin importar tildes ni orden; faltantes → plantilla inválida; columnas desconocidas informadas; formato no soportado rechazado.
- Fechas DD/MM/AAAA, ISO y celdas de Excel; fechas imposibles rechazadas; números con coma decimal; separadores de miles rechazados.
- Vista previa sin escritura; errores por fila (todos los de cada fila); repetidos en el archivo; lote o raza inexistentes; IDE de otra finca; RFID ya usado.
- Todo o nada: con errores o sin decisión no se importa nada y queda la bitácora "rechazada".
- Conflicto de IDE: actualizar (sin tocar historial, con auditoría y motivo) u omitir; pesaje del mismo día: registrar u omitir.
- Excel real (.xlsx) con raza, peso de ingreso (pesaje) y lote (movimiento al lote); comprado sin IDE.
- Permisos: veterinario y operario no importan (403); otra cuenta → 404. Repetir con el mismo identificador no duplica. Bitácora solo inserción en la base.
- Navegador (`e2e/importacion-web.mjs`): plantilla descargada, archivo con error, conflicto decidido, importación de animales y pesajes, bitácora en el celular y operario sin permiso.

## Pruebas específicas — inventario (`api/test/inventario.test.ts`, `domain/test/inventario.test.ts`)
- Costo promedio ponderado con dos compras; promedios con decimales sin redondeo acumulado; entrada sin costo; existencia negativa con advertencia y reinicio del promedio; ajuste por conteo; stock mínimo.
- Permisos: veterinario y operario no crean ítems ni compran; otra cuenta → 404; ven existencias y kardex sin costos, proveedores ni documentos.
- Compra repetida con el mismo identificador: una sola entrada.
- Consumo de alimentación descontado una vez y valorado al promedio (no al costo de referencia); anulación con reversa; medicamento descontado desde sanidad con su costo visible solo para la dirección; anulación sanitaria devuelve la cantidad.
- Kardex e ítems sin modificación ni borrado físico en la base.
- Navegador (`e2e/inventario-web.mjs`): ítems y compras en el computador; descuento desde alimentación; desparasitación del operario en el celular que descuenta el medicamento; operario sin costos.

## Pruebas específicas — costos (`api/test/costos.test.ts`, `domain/test/costos.test.ts`)
- Reparto al centavo por mayor residuo; validación de la participación (porcentajes, montos, nombres repetidos); saldos de socios.
- Permisos: veterinario y operario reciben 403 en registrar, listar, resumen, participación y costos del animal; otra cuenta → 404.
- Reparto por número de animales, por peso (último pesaje) y manual por lotes; sin peso de todos se rechaza; validaciones de destino, método, fecha futura y pagador.
- Registro repetido con el mismo identificador: uno solo; otra persona con ese identificador → rechazo.
- Resumen exacto con alimentación incluida sin duplicar, por categoría, lote y propietario; costo acumulado del animal.
- Anulación con motivo (repetida → 409); costos y repartos sin modificación ni borrado físico en la base.
- Navegador (`e2e/costos-web.mjs`): participación 60/40, jornal repartido entre 2 animales, costo errado anulado, resumen y ficha del animal en el computador; operario sin costos en el celular.

## Pruebas específicas — compras de animales (`api/test/compras.test.ts`, `domain/test/comercial.test.ts`)
- Valoración por kg, por arroba (12,5 kg) y por total (por peso o partes iguales); sin pesos no se valora por kg ni arroba; gastos repartidos al centavo según el precio.
- Vendedores: sin duplicados; veterinario y operario → 403; otra cuenta → 404.
- La compra crea los animales (origen comprado, pesaje de ingreso, lote) en una sola transacción; un IDE existente o repetido rechaza todo sin dejar animales a medias; historial sin precios.
- Permisos: veterinario y operario no compran ni ven compras; el administrador registra pero no anula.
- Compra repetida con el mismo identificador: una sola compra y los mismos animales; otra persona con ese identificador → rechazo.
- Ceba toma el costo de compra sin copiarlo; costo del animal con su adquisición; resumen con compras aparte del total.
- Anulación bloqueada si los animales ya tienen historia; anulación limpia deja los animales en estado "otro" fuera del lote; compras, detalle y vendedores sin modificación ni borrado físico.
- Navegador (`e2e/compras-web.mjs`): vendedor nuevo y compra de 2 novillos por kg con transporte en el computador ($5.525.000; $2.511.364 el primero), anulación de una compra errada, compra en la ficha; operario sin compras en el celular.

## Pruebas específicas — ventas (`api/test/ventas.test.ts`, `domain/test/comercial.test.ts`)
- Política sanitaria: retiro de carne a frigorífico y cuarentena bloquean; enfermedad, tratamiento y otros retiros requieren autorización.
- Permisos: veterinario y operario → 403; otra cuenta → 404; el administrador no autoriza excepciones.
- Programar reserva los animales (no se programan dos veces ni en el pasado); confirmar exige los mismos animales, versión vigente, transporte al despachar y pesos con precio por kg.
- Confirmar: animal vendido y fuera del lote, pesaje de venta, ceba cerrada por venta, historial sin precios, margen exacto por animal y total; repetir no duplica; reconfirmar → 409.
- Movimiento pendiente bloquea; la verificación lo anticipa.
- Dos ventas simultáneas del mismo animal: solo una se confirma. Idempotencia con el mismo identificador; otra persona con ese identificador → rechazo.
- Cancelación de programadas con motivo; las confirmadas no se cancelan; la base impide modificar o borrar ventas confirmadas y su valor.
- Navegador (`e2e/ventas-web.mjs`): bloqueo por retiro a frigorífico, venta por kg con despacho y margen, venta programada confirmada con autorización excepcional; operario sin ventas.

### Ingresos y rentabilidad (Fase 3)
- API: permisos por rol; validaciones de fecha, cantidad y atribución; idempotencia; anulación; resultado y margen exactos; lote con su resultado; costo de oportunidad 40 días al 12 % EA; ciclo sin capital y finca sin tasa informados como limitaciones.
- Navegador (`e2e/rentabilidad-web.mjs`): ingreso de leche por lote, resultado por lote con margen, tasa de oportunidad, los lotes suman el resultado; operario sin acceso.

## Pruebas específicas — Fase 4 (`api/test/{tablero,alertas,informes,auditoria,calidad}.test.ts`, `domain/test/{tablero,alertas,informes,auditoria,calidad}.test.ts`)
- Tablero: secciones por perfil (veterinario: tareas, alertas, reproducción y sanidad; operario: tareas y alertas), consolidación ponderada, comparación con el período anterior, preferencias inválidas → 422.
- Alertas y tareas: sin duplicados, cierre automático, críticas no desactivables, visibilidad por función (finanzas, auditoría, calidad), ver no autoriza a resolver, tareas solo a personas con rol en la finca.
- Informes: tipos por perfil, mismo cálculo que el tablero, versiones, CSV con `;` y coma decimal, Excel y PDF válidos, revocación, aviso por correo solo a personas autorizadas y sin cifras.
- Auditoría: lectura solo de la dirección, filtros por persona, módulo, fechas y texto; exportación solo del propietario, en tres formatos y auditada.
- Calidad de datos: panel solo para propietario y administradores; incompletos, duplicados y valores improbables; umbrales configurables y auditados; error crítico que limita el indicador a 59, genera alerta inmediata solo para quien ve la calidad y se cierra al corregirlo; aviso de 14 días registrado una sola vez sin generar el informe; informe a pedido con permisos.
