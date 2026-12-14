# Fase 0 · 6. Matriz de permisos [PROPUESTA basada en §5, §6, §13, §15, §16, §17, §23]

Los permisos se evalúan **en el servidor**, por **finca**, para cada solicitud. La fuente de verdad en código es `packages/domain/src/permisos.ts`; este documento debe coincidir con ella (hay una prueba que lo verifica a partir de la tabla de código).

Leyenda: **L** leer · **E** crear/editar · **A** aprobar · **X** ejecutar · **—** sin acceso.

| Recurso | Propietario | Copropietario* | Gerente | Administrador | Veterinario | Operario | Invitado |
|---|---|---|---|---|---|---|---|
| Finca: datos y configuración | L E | L | L E | L E | L | L | L† |
| Finca: archivar | A | — | — | — | — | — | — |
| Personal, roles e invitaciones | L E | L | L E | L E | — | — | — |
| Animales (ficha, identidad) | L E | L | L E | L E | L | L | L† |
| Corrección de identidad/genealogía | A | — | A | E | — | — | — |
| Pesajes | L E | L | L E | L E | L E | L E | L† |
| Sanidad (eventos y tratamientos) | L E | L | L E | L E | L E | L E‡ | L† |
| Protocolos sanitarios y alimentarios | L E | L | L E | L E | L E | L | — |
| Reproducción | L E | L | L E | L E | L E | L E‡ | L† |
| Ceba (productivo) | L E | L | L E | L E | L | L | L† |
| Alimentación: registro de consumo (§12; D-055) | L E | L | L E | L E | L E | L E‡ | — |
| Importación de animales y pesajes desde Excel/CSV (§18; D-062); L = consultar la bitácora | L E | L E | L E | L E | L | L | — |
| Potreros y lotes | L E | L | L E | L E | L | L | L† |
| Movimientos | L E A X | L | L E A X | L E A X | L E (solicitar) | L E (solicitar) X§ | — |
| Mortalidad | L E A | L | L E A | L E | L E | L E (reportar) | — |
| **Finanzas** (costos, ingresos, márgenes, costo de oportunidad) | L E | L | L E | L E | **—** | **—** | — |
| Compras y ventas | L E A | L | L E A | L E | — | — | — |
| Inventario de insumos (cantidades) | L E | L | L E | L E | L | L | — |
| Inventario de insumos (costos) | L E | L | L E | L E | **—** | **—** | — |
| Alertas y tareas | L E (todas) | L | L E (todas) | L E (todas) | L (propias y de su función) | L (propias) | L† |
| Informes productivos | L E | L | L E | L E | — | — | — |
| Informes financieros | L E | L | L E | L E | **—** | **—** | — |
| Tablero | completo | lectura | completo | completo | sanitario/reproductivo | tareas del día | según concesión |
| Calidad de datos (indicador y panel) | L | — | — | L | — | — | — |
| Auditoría | L, exportar | — | L | L, exportar (si autorizado) | — | — | — |
| Planes y suscripción | L E (solo titular principal) | — | L | — | — | — | — |

\* Copropietario (D-007, aprobado 14/12/2026): "es propietario en esa parte". Tiene los mismos permisos que el propietario en las fincas asignadas, salvo archivar fincas, asignar el rol propietario y actuar sobre el titular principal. Su participación porcentual se registra en la Fase 3. La columna de abajo conserva la propuesta inicial solo como referencia histórica: la fuente de verdad es `packages/domain/src/permisos.ts`. † Invitado: solo lo que se le conceda explícitamente. ‡ Operario registra actividades asignadas; no edita protocolos. § Operario ejecuta un movimiento solo si ya está aprobado y asignado.

## Reglas de combinación de roles (C13 — propuesta)
1. Los permisos efectivos de una persona en una finca son la **unión** de los permisos de sus roles en **esa** finca (nunca de otra finca).
2. **Restricción financiera**: si la persona solo tiene roles sin acceso financiero (veterinario, operario, invitado), ninguna combinación entre ellos concede finanzas. Si además tiene un rol de dirección (propietario, gerente, administrador) en esa finca, aplica el acceso de ese rol, porque la regla de §5.1 protege a quienes no dirigen la finca.
3. **Separación editar / aprobar / ejecutar**: quien **solicita** un movimiento, venta o corrección sensible no puede **aprobar su propia solicitud**, excepto propietario o gerente cuando sea el único aprobador disponible; en ese caso queda auditado y se alerta al propietario principal.
4. Un usuario **bloqueado** o **revocado** no tiene permisos, aunque conserve asignaciones históricas.
5. Los permisos se recalculan en cada solicitud (no se confía en lo guardado en el token).
