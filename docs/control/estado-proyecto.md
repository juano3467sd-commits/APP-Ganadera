# Estado del proyecto — 14/12/2026

## Fases
| Fase | Estado |
|---|---|
| 0 · Análisis y planificación | ✅ Completa. Arquitectura aprobada (D-001, D-015) |
| 1 · Base técnica y seguridad | ✅ Implementada y probada localmente. Pendiente: prueba en dispositivo móvil real |
| 2 · Operación ganadera | ✅ Completa y probada localmente: animales e historial, potreros y lotes, movimientos y cuarentena, sanidad, cría y reproducción, ceba, alimentación y suplementación, e importación desde Excel o CSV. Pendiente: prueba en un celular real |
| 3 · Control económico | ✅ Completa. Inventario de insumos, costos con participación de propietarios, compras y ventas de animales, ingresos adicionales, rentabilidad por lote y sistema y costo de oportunidad, implementados y probados. Siguiente: Fase 4 (tablero, alertas, tareas, informes y exportaciones) |
| 4 · Gestión gerencial | ✅ Completa y probada localmente: tablero, alertas, tareas, informes y exportaciones (Excel, CSV, PDF), auditoría ampliada y calidad de datos. Pendiente: envío programado de informes y correo real (requieren proveedor) |
| 5 · Sincronización y validación integral | ✅ Completa y probada localmente: conflictos sin conexión con revisión, copia local para trabajar sin señal, registros administrativos sin conexión, rendimiento con 50.000 animales y revisión de seguridad. Versión de demostración publicada en Claude. Pendiente: prueba en un celular real |
| 6 · Preparación comercial y piloto | ✅ Completa en lo que no requiere cuentas ni pagos: monitoreo, respaldo verificado, manual de uso, guía de soporte y plan del piloto. Cobros aplazados por el propietario (D-115). Despliegue y piloto: esperan autorización |

## Requisitos pendientes de decisión del propietario

- C8, C3, C4, C9, C13: propuestas registradas; se aplican salvo indicación contraria.
- D-030 (movimientos directos de la dirección) y D-033 (salida de cuarentena la autoriza quien aprueba movimientos): propuestas.
- D-037 (costos de medicamentos solo con acceso a finanzas) y D-038 (confirmar enfermedades: veterinario o dirección): propuestas.
- D-043 (gestación 283 días y destete a 8 meses) y D-045 (el operario registra el parto y crea la cría): propuestas.
- D-051 (la venta se registra en el módulo de ventas y cierra el ciclo de ceba): propuesta.
- D-055 (el operario registra consumo de alimento) y D-059 (costo de alimento congelado, solo finanzas): propuestas.
- D-062 (importan solo propietario, copropietario, gerente y administrador): propuesta.
- D-070 (un consumo de campo puede dejar la existencia negativa, con advertencia): propuesta.
- D-073 (el reparto de un costo se congela al registrar), D-075 (las compras de insumos no son costo del período; lo es el consumo) y D-076 (participación de propietarios por finca, informativa): propuestas.
- D-078 (la compra no pasa por aprobación previa; anularla sí) y D-079 (gastos de compra repartidos según el precio; compras como inversión aparte): propuestas.
- D-082 (venta programada y confirmada; sin corrección de ventas confirmadas por ahora), D-083 (política sanitaria de ventas: retiro a frigorífico bloquea siempre; lo demás con autorización excepcional) y D-084 (margen congelado al confirmar): propuestas.
- D-086 (ingresos adicionales), D-087 (fórmula del resultado del período; las compras son inversión), D-088 (rentabilidad por lote y sistema) y D-089 (costo de oportunidad con tasa definida por la finca, informativo): propuestas.
- D-090 a D-107 (tablero, alertas, tareas, informes, auditoría y calidad de datos): propuestas; se aplican salvo indicación contraria.
- D-108 a D-114 (conflictos, copia local, registros sin conexión, demostración en Claude, rendimiento y seguridad): propuestas; se aplican salvo indicación contraria.
- D-024: un lote por potrero a la vez (propuesta; se aplica salvo indicación contraria).
- C11: cobros aplazados por el propietario (D-115). C12: revisión legal Ley 1581/2012 (antes del piloto).
- Autorizar el despliegue (cuentas Render/Neon u otro) y elegir 3 a 5 fincas para el piloto (`docs/operacion/piloto.md`).

## Problemas conocidos
- La app no se ha probado en Android/iOS físico ni emulador (el entorno de desarrollo no los tiene). Riesgo bajo: no usa módulos nativos fuera de Expo, pero **no está comprobado**.
- El bloqueo por inactividad pide contraseña; biometría y PIN pendientes.
- La copia para trabajar sin conexión se arma con las lecturas de la API (D-110), no con descarga incremental por cursor: suficiente hasta 2.000 fichas por finca; el resto se guarda al abrirlas.
- La aplicación no está desplegada en internet.
- Alertas y aviso de calidad de 14 días se evalúan al consultar (sin servidor de tareas, D-015); el envío programado de informes está pendiente.

## Deuda técnica
- Pruebas unitarias de componentes de interfaz (hoy solo pruebas de navegador de extremo a extremo).
- Tipado de filas SQL en la API es manual; evaluar generación de tipos desde el esquema.
- Notificaciones por correo: solo adaptador de consola (desarrollo). Proveedor real requiere cuenta.

## Riesgos activos
Ver `docs/fase-0/07-riesgos.md`. Más relevantes ahora: RG3 (alcance), RG8 (Ley 1581), RG12 (revisión humana).

## Costos de infraestructura
Actual: **US$0** (todo local). Pruebas en campo: US$0 con planes gratuitos (pendiente crear cuentas). Piloto: ≈US$30–35/mes + Apple US$99/año + Google US$25 único (requiere autorización).
