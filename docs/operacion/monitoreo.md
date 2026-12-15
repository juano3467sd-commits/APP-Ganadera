# Monitoreo

Sin servicios pagos (D-015). La API expone:

| Ruta | Uso | Respuesta |
|---|---|---|
| `GET /salud` | Verificación rápida (balanceador, monitor externo) | `200 {"estado":"ok"}` o error si la base no responde |
| `GET /salud/detalle` | Revisión del equipo | estado de la base y su latencia, versión, tiempo activo, memoria, solicitudes, errores 500, solicitudes lentas (> 2 s) y el último error con su referencia. No incluye datos de personas ni fincas |

- Cada respuesta lleva `x-request-id`; los errores 500 lo devuelven como `detalles.referencia` y queda en el log (`reqId`).
- Las solicitudes de más de 2 segundos quedan en el log como `solicitud lenta` con ruta y duración.
- Los logs no incluyen contraseñas, tokens ni la cabecera de autorización.

## Rutina sugerida (piloto)
1. Cada mañana: abrir `/salud/detalle` y revisar `errores5xx`, `lentas` y `ultimoError`.
2. Si `errores5xx` subió: buscar la referencia en los logs y abrir un registro del problema.
3. Semanal: verificar que exista el respaldo de cada día y restaurar uno en una base de prueba (`scripts/restaurar.sh`).
4. Un monitor externo gratuito (por ejemplo UptimeRobot, 5 minutos) puede consultar `/salud`; requiere crear una cuenta, lo cual necesita autorización del propietario.

## Umbrales de rendimiento (D-113)
Pantallas por debajo de 2 s y operaciones masivas por debajo de 10 s con 50.000 animales en una finca. Prueba: `pnpm --filter @ganadera/api rendimiento`.
