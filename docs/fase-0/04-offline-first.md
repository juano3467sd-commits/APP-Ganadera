# Fase 0 · 4. Estrategia offline-first [PROPUESTA]

## Objetivo
Registrar en campo sin conexión las operaciones autorizadas (§19), sincronizar después **sin pérdidas, sin duplicados y sin sobrescrituras silenciosas**.

## Componentes
1. **Base local SQLite** en el dispositivo con: copia de lectura de las fincas descargadas, y la **cola de operaciones (outbox)**.
2. **Comandos de negocio**, no copias de filas: `registrar_pesaje`, `solicitar_movimiento`, `registrar_tratamiento_lote`, `registrar_venta`… Cada comando lleva:
   - `operation_id` (UUIDv7, generado una vez y conservado en reintentos),
   - `tipo`, `finca_id`, `payload`,
   - `ocurrido_en` (fecha real) y `registrado_en` (dispositivo),
   - `version_base` de las entidades que modifica (para detectar conflictos),
   - `dispositivo_id`.
3. **Endpoint de envío** `POST /api/v1/sync/push`: procesa las operaciones en orden, cada una en su propia transacción:
   - si `operation_id` ya existe en `operacion_sync` → devuelve el resultado guardado (**idempotencia**);
   - valida autenticación, permisos **actuales** del usuario en la finca, reglas de negocio y versión;
   - resultado por operación: `aplicada`, `rechazada` (con motivo) o `en_revision` (conflicto).
4. **Endpoint de descarga** `GET /api/v1/sync/pull?finca=…&cursor=…`: cambios desde el último cursor (secuencia monótona del servidor), filtrados por permisos y por los datos que el usuario eligió descargar. Campos financieros excluidos para roles sin permiso.

## Estados de la cola (visibles al usuario)
`en_cola → sincronizando → sincronizado` · `con_error` (reintentable) · `en_revision` (requiere decisión humana).
La UI muestra pendientes, progreso, errores, y permite **reintentar** o **ceder el turno** (§19.1). Los registros locales **nunca** se borran hasta recibir confirmación del servidor.

## "Turnos" de sincronización
No son bloqueos: cualquier dispositivo sigue registrando localmente. El servidor serializa por finca las operaciones sensibles (ventas, inventario) con bloqueo de fila / `SELECT … FOR UPDATE`. Si un dispositivo falla, sus operaciones quedan en su cola y el siguiente puede sincronizar ("ceder turno").

## Resolución de conflictos por tipo de dato

| Tipo | Ejemplo | Estrategia |
|---|---|---|
| Eventos que se suman (append) | pesajes, observaciones, aplicaciones sanitarias | Sin conflicto: se agregan. Se detectan duplicados probables (mismo animal, tipo y fecha cercana) → advertencia de calidad, no borrado |
| Campos descriptivos de bajo riesgo | observaciones de un potrero, nombre de lote | Última escritura gana **por campo**, conservando el valor anterior en auditoría |
| Identidad | IDE, RFID, sexo, fecha de nacimiento, genealogía | Si `version_base` ≠ versión actual → `en_revision` |
| Inventario y ventas | venta de un animal ya vendido o muerto | Rechazo o `en_revision`; nunca se aplican dos salidas del mismo animal |
| Movimientos | dos traslados del mismo animal | El primero aprobado gana; el segundo queda `en_revision` |
| Tratamientos | edición concurrente de dosis | `en_revision` |

## Datos que requieren conexión en v1 (§19)
Configuración estructural: empresas, fincas, permisos, personal, invitaciones, planes.

## Seguridad offline
- Los datos locales se limitan a fincas autorizadas y elegidas. Al revocar un permiso, la siguiente descarga ordena **purgar** esa finca del dispositivo (las operaciones pendientes del usuario se envían primero y el servidor las rechaza si ya no tiene permiso, quedando visibles como rechazadas).
- Bloqueo a los 10 minutos de inactividad: la base local se conserva cifrada por el sistema operativo; desbloqueo con biometría/PIN.

## Pruebas obligatorias asociadas (§26)
10 (reintento no duplica), 11 (conflictos no se sobrescriben), 12 (falla de sync no borra locales), 14 (revocación). Se automatizan desde la Fase 1 sobre el endpoint `sync/push` y se consolidan en la Fase 5 con pruebas de concurrencia.
