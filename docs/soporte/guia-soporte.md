# Guía de soporte (equipo de la aplicación)

## Atender un reporte
1. Pida: correo de la persona, finca, hora aproximada, pantalla y la **referencia** del error (si apareció).
2. Busque la referencia en los logs de la API (campo `reqId`): está en cada respuesta como cabecera `x-request-id` y en los errores 500 como `detalles.referencia`.
3. Revise la **auditoría** de la finca (filtros por persona, módulo y fechas) para ver qué se registró.
4. Nunca pida contraseñas ni códigos. Nunca modifique datos directamente en la base: las correcciones se hacen desde la app (anulación o corrección con motivo) para que quede el historial.

## Problemas frecuentes
| Síntoma | Causa probable | Qué hacer |
|---|---|---|
| "Sin conexión" aunque hay internet | API caída o dormida (plan gratuito) | Revisar `/salud`; esperar el arranque (hasta 1 minuto en Render Free) |
| Registro "Rechazado" | Dato inválido o permiso retirado | Leer el motivo en Sincronización; volver a registrar bien |
| Registro "En revisión" | Otra persona cambió lo mismo sin señal | Un responsable decide en Conflictos de sincronización |
| "Se alcanzó el número máximo de personas" | Cupo del plan gratuito | Revocar invitaciones vencidas o personas que ya no trabajan |
| "Demasiadas solicitudes" | Límite de uso (1.200 por minuto por persona; 10 intentos de ingreso por minuto) | Esperar un minuto; si se repite, revisar si un script o dispositivo está en bucle |
| Lista de animales incompleta | Inventario > 1.000 | Usar la búsqueda o "Ver más" |

## Monitoreo diario
Ver `docs/operacion/monitoreo.md`.

## Respaldos
Ver `docs/operacion/respaldos.md`. La restauración está probada automáticamente: se compara el contenido de todas las tablas antes y después.
