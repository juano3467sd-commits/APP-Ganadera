# Fase 0 · 3. Modelo de datos inicial [PROPUESTA]

## Principios de modelado
1. **Identificadores UUIDv7** generados en el cliente para toda entidad sincronizable (ordenables por tiempo, sin colisiones offline).
2. **Sin borrado físico** de entidades con historia: columnas `archivado_en` / `estado`.
3. **Historial basado en eventos inmutables**: los hechos ganaderos (pesaje, servicio, parto, tratamiento, movimiento, venta) son filas de eventos. Una corrección crea un **evento de corrección** que referencia al original (`corrige_evento_id`) con motivo; el original no se modifica.
4. **Estado actual derivado**: tablas de "estado actual" (ubicación oficial, lote vigente, último peso, categoría) se actualizan en la misma transacción que el evento, para consultas rápidas. Siempre se pueden reconstruir a partir de los eventos.
5. **Tres fechas** en todo evento: `ocurrido_en` (fecha real), `registrado_en` (en el dispositivo), `sincronizado_en` (llegada al servidor).
6. **Ámbito explícito**: toda tabla operativa lleva `cuenta_id` y `finca_id` para filtrar permisos y descargas offline.
7. **Montos** en enteros (unidad mínima) + `moneda` (ISO 4217). **Pesos** en kg `numeric(10,3)`; arrobas solo en presentación (÷ 12,5).
8. **Auditoría append-only**: el rol de base de datos de la aplicación no tiene permiso `UPDATE`/`DELETE` sobre la tabla de auditoría.

## Diagrama lógico

```
cuenta ─┬─< empresa ─< finca ─┬─< potrero ─< ocupacion_potrero >─ lote
        │                     ├─< lote ─< pertenencia_lote >─ animal
        │                     ├─< membresia_finca (usuario × finca)
        │                     │      └─< asignacion_rol (rol)
        │                     ├─< animal ─< evento_animal (pesaje, servicio, parto, sanidad…)
        │                     └─< configuracion_finca
        ├─< membresia_cuenta (usuario × cuenta, estado: invitado/activo/bloqueado/revocado)
        ├─< plan_suscripcion
        └─< auditoria (append-only)
usuario ─< sesion (refresh tokens) / token_recuperacion
operacion_sync (operation_id único: idempotencia)
```

## Fase 1 — tablas que se implementan ahora

| Tabla | Campos clave | Reglas |
|---|---|---|
| `usuario` | id, email (único, minúsculas), nombre, hash_contrasena, estado, creado_en | email único global; nunca se borra si tiene historia |
| `sesion` | id, usuario_id, hash_refresh, familia_id, expira_en, revocada_en, dispositivo | rotación; reutilización de un refresh revocado → revoca la familia |
| `token_recuperacion` | id, usuario_id, hash_token, expira_en, usado_en | un solo uso, 30 min |
| `cuenta` | id, nombre, titular_usuario_id, plan_codigo, estado_suscripcion | el titular ocupa el cupo incluido |
| `membresia_cuenta` | cuenta_id, usuario_id, estado (`invitado`/`activo`/`bloqueado`/`revocado`), invitado_por | cuenta 1 persona en el total; `revocado` libera cupo |
| `empresa` | id, cuenta_id, nombre, tipo (`persona`/`empresa`), razon_social, nit?, logo_url?, perfil jsonb, archivado_en | un propietario individual = empresa tipo `persona` creada automáticamente |
| `finca` | id, empresa_id, cuenta_id, nombre, codigo, municipio, departamento, pais, area_ha, tipo_propiedad, lat/lon?, zona_horaria, telefono, observaciones, archivado_en | `UNIQUE(cuenta_id, codigo)`; archivar, nunca borrar |
| `asignacion_rol` | id, cuenta_id, usuario_id, finca_id, rol, asignado_por, asignado_en, revocado_en | varios roles por persona y finca; historial conservado |
| `invitacion` | id, cuenta_id, email, finca_id, rol, hash_token, expira_en, aceptada_en, revocada_en | reserva cupo mientras esté pendiente |
| `limite_plan` | plan_codigo, recurso (`personas_total`, `rol:gerente`…), maximo | **configurable en base de datos**, no en código |
| `auditoria` | id, ocurrido_en, cuenta_id, finca_id?, usuario_id, dispositivo?, modulo, accion, entidad, entidad_id, valores_anteriores jsonb, valores_nuevos jsonb, motivo?, solicitante_id?, aprobador_id?, ejecutor_id?, operation_id? | append-only |
| `operacion_sync` | operation_id (PK), usuario_id, tipo, recibido_en, resultado jsonb, estado | garantiza idempotencia: repetir la operación devuelve el mismo resultado |
| `schema_migrations` | version, nombre, checksum, aplicado_en | control de migraciones |

## Fase 2 en adelante (resumen; se detallará al iniciar cada módulo)

| Grupo | Tablas principales |
|---|---|
| Animales | `animal` (ide, ide_normalizado, idv, rfid, sexo, fecha_nacimiento, fecha_nac_estimada bool, raza_id, cruce, estado, castrado, madre_id, padre_id, padre_externo_id, origen), `raza`, `reproductor_externo` (toros externos y semen), `foto` |
| Eventos | `evento_animal` (id, animal_id, tipo, ocurrido_en, datos jsonb validado por tipo, evento_grupal_id?, corrige_evento_id?) + tablas especializadas cuando se requiere integridad (p. ej. `pesaje`, `servicio_reproductivo`, `diagnostico_prenez`, `parto`, `tratamiento` + `tratamiento_medicamento`) |
| Potreros/lotes | `potrero`, `lote` (con `lote_origen_ids` para divisiones/fusiones), `ocupacion_potrero` (vigencia), `pertenencia_lote` (vigencia), `mantenimiento_potrero`, `aforo` |
| Movimientos | `movimiento` (estado: solicitado → aprobado → ejecutado / rechazado; solicitante, aprobador, ejecutor, fechas), `movimiento_animal`, `cuarentena`, `transporte` |
| Sanidad | `protocolo_sanitario`, `producto_veterinario`, `restriccion_sanitaria` (retiro con fecha fin) |
| Alimentación | `protocolo_alimentario`, `asignacion_protocolo` (vigencia), `consumo_alimento` |
| Economía | `centro_costo`, `costo` (+ `distribucion_costo`), `ingreso`, `participacion_propietario` (suma 100 %), `item_inventario`, `movimiento_inventario` (costo promedio ponderado), `tercero`, `compra`, `venta`, `venta_animal` |
| Gestión | `alerta`, `tarea`, `regla_automatizacion`, `informe_generado`, `importacion`, `hallazgo_calidad` |

## Reglas de identificación (dependen de las decisiones C1 y C2)
- `ide_normalizado` = IDE en mayúsculas, sin espacios. Longitud configurable por cuenta: 4 por defecto, máximo 7, admite caracteres especiales.
- Propuesta: `UNIQUE (cuenta_id, ide_normalizado)` sobre todos los animales de la cuenta.
- `rfid`: `UNIQUE (rfid) WHERE estado = 'activo'` (único global entre animales activos, §21.1).
- Animal sin IDE: permitido solo para animales comprados; el servidor rechaza eventos sobre animales sin IDE.

## Cálculos con precisión documentada
- `arrobas = kg / 12.5` (redondeo de presentación a 2 decimales; nunca se almacena).
- `GDP = (peso_final − peso_inicial) / días` con días ≥ 1; no se calcula con un solo pesaje.
- Costo de oportunidad de ceba (indicador gerencial, separado de contabilidad):
  `CO = capital_invertido × ((1 + tasa_periodo)^(días / días_del_periodo) − 1)`, con tasa y período configurados por el usuario (p. ej. 12 % efectivo anual, período 365 días). Se documenta la base y se permite elegir interés simple.
