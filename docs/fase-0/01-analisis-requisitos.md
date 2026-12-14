# Fase 0 · 1. Análisis de requisitos

Fuente: *Prompt Maestro — Aplicación Ganadera* (documento rector), recibido el 14/12/2026.
Este archivo resume los requisitos, separa lo **aprobado** de lo **propuesto**, revisa los 21 módulos y sus dependencias, e identifica contradicciones y ambigüedades.

Convención usada en todos los documentos:

- **[APROBADO]**: decisión tomada en el documento rector. No se cambia sin autorización del propietario.
- **[PROPUESTA]**: decisión técnica del equipo de desarrollo, pendiente o sujeta a revisión.
- **[PENDIENTE]**: requiere respuesta del propietario del producto.

---

## 1. Resumen de requisitos y restricciones críticas

### 1.1 Producto
- Administración de ganadería bovina, inicialmente **cría y ceba**; escala desde una finca pequeña hasta múltiples empresas. [APROBADO]
- Mercado inicial Colombia: **COP, español, DD/MM/AAAA**; almacenamiento ISO 8601; zona horaria por finca; arquitectura lista para otros países, idiomas y monedas. [APROBADO]
- Acceso desde **móvil y computador**. [APROBADO]
- **Offline-first** es requisito central. [APROBADO]
- Plan gratuito + planes pagos (mensual/anual), prueba de 30 días, solo-lectura al vencer. [APROBADO]

### 1.2 Restricciones críticas (no negociables)
| # | Restricción | Origen |
|---|---|---|
| R1 | Permisos validados en el servidor, por cuenta, empresa, finca y recurso | §1.1, §3.1, §5 |
| R2 | Veterinario y operario **nunca** ven información financiera | §5.1 |
| R3 | Combinación de roles no anula restricciones de seguridad | §5 |
| R4 | Editar ≠ aprobar ≠ ejecutar (permisos independientes) | §5.1 |
| R5 | Historia conservada: sin borrado físico de animales con historia ni de fincas (archivar) | §4.1, §8.3 |
| R6 | Cada evento se registra una sola vez y alimenta todos los módulos | §8.4 |
| R7 | Operaciones sincronizables con identificador único e idempotencia | §3.1, §15, §19 |
| R8 | Conflictos offline nunca se sobrescriben silenciosamente | §19.1 |
| R9 | Auditoría inmutable para el propio usuario (no puede editar ni borrar su evidencia) | §23 |
| R10 | No automatizar movimientos, aprobaciones ni ventas | §7.1, §10, §21.3 |
| R11 | No inventar datos ni presentar estimaciones como datos reales | §1.1, §9, §24 |
| R12 | Importaciones transaccionales (todo o nada) | §18 |
| R13 | 1 arroba = 12,5 kg; peso almacenado en kg | §8.2, §15 |
| R14 | IA sanitaria no diagnostica ni prescribe | §11.1 |
| R15 | Límites del plan gratuito: 20 personas por cuenta, con límites por rol | §5.2 |
| R16 | Límites de planes pagos configurables (no fijos en código) | §5.2, §20 |
| R17 | Sin comparaciones entre fincas; solo entre períodos | §6, §17 |
| R18 | Bloqueo por inactividad a los 10 minutos sin perder registros offline | §22.1 |

---

## 2. Revisión de los 21 módulos y sus dependencias

| # | Módulo (§) | Depende de | Fase |
|---|---|---|---|
| M1 | Organización multiempresa (§4) | — | 1 |
| M2 | Usuarios, roles y permisos (§5) | M1 | 1 |
| M3 | Tablero gerencial (§6) | M5–M14, M16, M20 | 4 |
| M4 | Potreros y lotes (§7) | M1, M5 | 2 |
| M5 | Animales e historial (§8) | M1, M2, M20 | 2 |
| M6 | Cría y reproducción (§9) | M5, M4 | 2 |
| M7 | Ceba (§10) | M5, M4, (M11 para precios) | 2 |
| M8 | Sanidad (§11) | M5, (M11 inventario de medicamentos) | 2 |
| M9 | Alimentación (§12) | M5, M4, (M11 inventario de alimentos) | 2 |
| M10 | Movimientos (§13) | M4, M5, M2 (aprobaciones) | 2 |
| M11 | Costos, ingresos e inventarios (§14) | M1, M5, M4 | 3 |
| M12 | Compras y ventas (§15) | M5, M8 (restricciones sanitarias), M10, M11 | 3 |
| M13 | Alertas y tareas (§16) | todos los operativos | 4 (motor base en 2) |
| M14 | Informes (§17) | M3 (mismas definiciones), M11, M12 | 4 |
| M15 | Importación/exportación (§18) | M5 y módulos con historial | 2 (animales) / 4 |
| M16 | Offline-first y sincronización (§19) | M2, M20 | **Base en 1**, consolidación 5 |
| M17 | Planes y configuración comercial (§20) | M2 (conteo de usuarios) | Conteo en 1, resto 6 |
| M18 | Integraciones y automatización (§21) | M5, M8, M10, M13 | Posterior (adaptadores en diseño) |
| M19 | Configuración y UX (§22) | M1 | 1 |
| M20 | Auditoría y trazabilidad (§23) | M2 | **Básica en 1**, ampliada 4 |
| M21 | Calidad e inconsistencias de datos (§24) | todos | Reglas base desde 2, panel en 4 |

**Dependencias que obligan a decidir temprano** (no pueden "agregarse después" sin reconstruir):
1. **Identificadores únicos generados en el cliente** (UUIDv7) en todas las tablas sincronizables → desde la Fase 1.
2. **Modelo de eventos** (historial basado en eventos inmutables con correcciones explícitas) → define cómo funcionan M5–M12.
3. **Motor de permisos** por finca/recurso/acción con separación editar/aprobar/ejecutar → M2 bloquea todo lo demás.
4. **Bitácora de auditoría append-only** → M20 desde la Fase 1.
5. **Cola de operaciones (outbox) en el cliente con idempotencia en el servidor** → M16 desde la Fase 1.
6. **Moneda y unidades** (montos en enteros de centavos + código de moneda; pesos en gramos enteros o kg decimal) → desde el primer registro económico.

---

## 3. Contradicciones, ambigüedades y decisiones bloqueantes

Se clasifican por impacto. Solo las marcadas **BLOQUEA** impiden avanzar; para el resto se propone la alternativa más segura y económica y se sigue trabajando.

### C1. Unicidad del arete "en toda la aplicación" vs. longitud de 4 dígitos — **BLOQUEA Fase 2 (no Fase 1)**
§8.1 exige un identificador de arete **único en toda la aplicación**, con longitud predeterminada de 4 dígitos. Si la aplicación es multiempresa y abierta al público, un espacio de 10.000 valores no puede ser único entre miles de fincas no relacionadas: dos ganaderos independientes que usen el arete "0123" se bloquearían mutuamente, y además se filtraría información (un usuario sabría que otra cuenta tiene ese arete).
- **Propuesta (más segura):** unicidad **por cuenta** para animales activos e históricos de la cuenta (no se reutiliza un arete mientras exista historia en la cuenta, salvo procedimiento autorizado). El RFID (15 dígitos ISO 11784/11785) sí puede ser único global entre animales activos, como dice §21.1.
- Impacto: restricción de base de datos `UNIQUE (cuenta_id, arete_normalizado)`.

### C2. Significado de IDE e IDV — **PENDIENTE (Fase 2)**
§8.1 pide explicar la diferencia pero no la define. **Interpretación propuesta:**
- **IDE** (Identificador de Explotación): número de arete/identificación interna que la finca usa en el día a día. Obligatorio para registrar actividades. Es el campo sujeto a la regla de unicidad de C1.
- **IDV** (Identificador Visual u oficial): identificación adicional opcional (marca a fuego, chapeta oficial ICA/registro de asociación de raza, nombre). No es único obligatoriamente.
Se pide confirmación.

### C3. Ventas offline vs. validaciones de concurrencia — no bloquea
§19 permite registrar compras/ventas offline, pero §15 exige validar estado, restricciones sanitarias y transacciones concurrentes antes de **confirmar**. **Propuesta:** offline se registra la venta como **"pendiente de confirmación"**; se confirma solo en el servidor al sincronizar. Si falla una validación, la venta queda en revisión, nunca se pierde.

### C4. Revocación de acceso a informes ya enviados por correo — no bloquea
§17 exige que la revocación impida acceso a informes generados previamente, pero un informe adjunto a un correo ya no puede retirarse. **Propuesta:** los correos llevan un **enlace autenticado** al informe, no el archivo adjunto. Exportaciones descargadas por el usuario quedan registradas en auditoría y se advierte que no pueden revocarse.

### C5. Jerarquía Potrero → Lote → Animales — no bloquea
La jerarquía es lógica, no de contención fija: un lote cambia de potrero y un potrero puede quedar vacío. **Propuesta:** Finca contiene potreros y lotes; la ocupación (lote ↔ potrero) y la pertenencia (animal ↔ lote) son **relaciones con vigencia en el tiempo** (historial).

### C6. "Copropietario" no figura en la lista de roles — **PENDIENTE (Fase 1, no bloquea)**
§5 define 6 roles, pero §5.2 asigna cupos a "propietarios adicionales" (3) y "copropietarios" (2). **Propuesta:** "Copropietario" es una **variante del rol Propietario** con participación porcentual (§14) y autoridad limitada a su participación; cuenta contra su propio cupo de 2. Mientras se confirma, se implementa como rol separado `copropietario` con los mismos permisos de lectura que propietario y sin autoridad final exclusiva.

### C7. Autoridad final: Propietario vs. Gerente — no bloquea
Gerente "decide y dirige", propietario "conserva autoridad final". **Propuesta:** las aprobaciones sensibles (ventas, compras, mortalidad, correcciones de identidad) pueden aprobarlas gerente o propietario según la matriz; el propietario puede revertir/anular cualquier aprobación de su finca y recibe alerta. Ver `06-matriz-permisos.md`.

### C8. Operario y veterinario registran costos que no pueden ver — no bloquea
Registran tratamientos y consumos que actualizan costos e inventario (§11, §12, §14). **Propuesta:** pueden registrar la cantidad consumida; el **costo lo calcula el servidor** y nunca se devuelve en respuestas para esos roles (filtrado por campo en el servidor).

### C9. Web en computador: ¿offline completo? — **PENDIENTE (decisión de arquitectura)**
Offline-first completo en navegador de escritorio (base local en el navegador) duplica el esfuerzo de pruebas y es menos confiable (el navegador puede borrar el almacenamiento). **Propuesta:** offline completo en la **app móvil** (uso de campo); el acceso web de computador funciona **con conexión** en la primera versión, con caché de lectura. Se incluye en la decisión de arquitectura.

### C10. Bloqueo a 10 minutos durante trabajo de campo — no bloquea
Un bloqueo en medio de un pesaje masivo puede ser molesto. **Propuesta:** se cumple el bloqueo de 10 minutos, con desbloqueo rápido por biometría/PIN y sin perder el formulario ni la cola offline.

### C11. Pasarela de pagos — no bloquea hasta Fase 6
Cobro en Colombia requiere un proveedor (Wompi, PayU, Mercado Pago u otro) y cuenta comercial. Se decidirá en la Fase 6 (requiere crear cuentas → autorización).

### C12. Protección de datos personales (Ley 1581 de 2012) — no bloquea, riesgo legal
Se almacenarán datos personales (usuarios, transportadores, conductores, compradores). Se requiere política de tratamiento de datos y autorización de los titulares antes del piloto. El documento rector menciona obligaciones legales pero no define responsable. **Pendiente** para la Fase 6: revisión por un abogado.

---

## 4. Decisiones aprobadas (no se vuelven a preguntar)

Todas las de §1–§27 del documento rector. Las que más afectan el diseño:
- Roles iniciales: Propietario, Gerente, Administrador, Veterinario, Operario, Invitado.
- Límites del plan gratuito (§5.2): total 20 personas; adicionales: propietarios 3, copropietarios 2, gerentes 2, administradores 4, veterinarios 1, operarios 6, invitados 1. Invitaciones pendientes y usuarios bloqueados ocupan cupo; revocar libera cupo.
- Clases de GDP: baja 0–0,30; media >0,30–0,55; alta >0,55 kg/día (configurables, sin superposición).
- Fotos plan gratuito: 1 de perfil + 2 de eventos por animal.
- Condición corporal 1–5.
- Sin depreciación de maquinaria, sin subdivisión de potreros, sin ubicaciones internas de inventario y sin transferencia de propiedad entre empresas en v1.
- Calidad de datos: notificación cada 14 días; informe solo bajo demanda.
- Fases 0–6 en el orden definido.

## 5. Propuestas técnicas (sujetas a aprobación)
Ver `02-arquitectura.md`, `03-modelo-datos.md`, `04-offline-first.md` y el registro `docs/control/registro-decisiones.md`.
