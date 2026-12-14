# Registro de decisiones

Formato: Decisión · Motivo · Alternativas · Consecuencias técnicas y económicas · Fecha · Estado.
Estados: **Aprobada** (por el propietario o por el documento rector) · **Propuesta** (pendiente de aprobación) · **Rutinaria** (técnica, sin impacto en requisitos; §2 permite tomarla).

| ID | Decisión | Motivo | Alternativas | Consecuencias | Fecha | Estado |
|---|---|---|---|---|---|---|
| D-001 | Pila: Expo (Android/iOS/web) + Node/TypeScript/Fastify + PostgreSQL 16 + SQLite local | Un lenguaje, código compartido, estándares abiertos, costo bajo | Flutter, PWA, nativo; Django; Supabase/Firebase; app sin API (descartada por el propietario el 14/12/2026 al confirmar API gratuita) | Desarrollo y pruebas US$0 (local + niveles gratuitos); piloto ≈ US$30–35/mes solo cuando se autorice | 14/12/2026 | Aprobada (propietario: "sí, por el momento sigue así", 14/12/2026; interpretada como API en planes gratuitos) |
| D-002 | Sincronización con outbox de comandos propio + pull incremental | Las reglas de negocio requieren validar comandos en servidor | PowerSync, ElectricSQL, CouchDB | Más código propio; US$0 | 14/12/2026 | Propuesta (parte de D-001) |
| D-003 | Web de computador con conexión en v1; offline completo solo en móvil | Navegadores pueden borrar datos locales; reduce pruebas | Offline completo también en web | Menor costo de desarrollo | 14/12/2026 | Propuesta (C9) |
| D-004 | Autenticación propia (Argon2id, JWT 15 min, refresh rotativo) | Sin costo por usuario ni dependencia | Auth0, Clerk, Supabase Auth | Mayor responsabilidad de seguridad, cubierta con pruebas | 14/12/2026 | Propuesta (parte de D-001) |
| D-005 | Unicidad de IDE por cuenta (no global); RFID único global entre activos | 4 dígitos no pueden ser únicos entre todas las cuentas | Único global; único por finca | Restricción `UNIQUE(cuenta_id, ide_normalizado)` | 14/12/2026 | Propuesta (C1) |
| D-006 | IDE = identificador de explotación (obligatorio); IDV = identificador visual/oficial opcional | §8.1 no los define | Otra definición del propietario | Afecta formularios e importación | 14/12/2026 | Propuesta (C2) |
| D-007 | Copropietario como rol separado con lectura total y sin autoridad final | §5.2 lo cuenta, §5 no lo lista | Variante de propietario | Afecta matriz de permisos | 14/12/2026 | Propuesta (C6) |
| D-008 | Combinación de roles: unión por finca; finanzas solo con rol de dirección; sin autoaprobación salvo único aprobador | §5 y prueba (3) | Restricciones de rol siempre prevalecen | Ver `06-matriz-permisos.md` | 14/12/2026 | Propuesta (C13) |
| D-009 | Ventas offline quedan "pendientes de confirmación" hasta validar en servidor | §15 exige validaciones concurrentes | Confirmar offline | Evita doble venta | 14/12/2026 | Propuesta (C3) |
| D-010 | Informes por correo como enlace autenticado, no adjunto | Permite revocación (§17) | Adjuntar archivo | Requiere inicio de sesión para ver | 14/12/2026 | Propuesta (C4) |
| D-011 | Montos en enteros (unidad mínima) + moneda ISO; pesos en kg `numeric(10,3)` | Precisión y multimoneda | Decimales flotantes | — | 14/12/2026 | Rutinaria |
| D-012 | Identificadores UUIDv7 generados en cliente | Operaciones offline sin colisión | Secuencias del servidor | — | 14/12/2026 | Rutinaria |
| D-013 | Migraciones SQL numeradas, inmutables, con checksum, solo hacia adelante | Trazabilidad y recuperación | ORM con migraciones generadas | — | 14/12/2026 | Rutinaria |
| D-014 | Repositorio en monorepo pnpm | Código compartido de dominio | Repos separados | — | 14/12/2026 | Rutinaria |
| D-015 | Costo cero hasta el piloto: desarrollo local; pruebas en campo en niveles gratuitos (Render free + Neon free); ningún servicio pago sin autorización | Pedido del propietario (14/12/2026) | Contratar planes pagos desde el inicio | Niveles gratuitos: la API "duerme" tras inactividad, Neon 1 GB y 100 CU-hora/mes, PITR 6 h → **no aptos para datos reales del piloto** | 14/12/2026 | Aprobada |
| D-016 | Nadie asigna roles con más autoridad que el propio: propietario/titular → todos; gerente → administrador, veterinario, operario, invitado; administrador → veterinario, operario, invitado. El titular es propietario de toda finca nueva y no puede ser bloqueado ni perder la propiedad | Evitar escalamiento de privilegios y bloqueo del propietario principal (§4.1, §22.1) | Cualquier rol con `personal:editar` asigna cualquier rol | Seguridad | 14/12/2026 | Propuesta |
| D-017 | Recursos de otra finca o cuenta responden 404 (no 403) | No revelar la existencia de datos ajenos | 403 | — | 14/12/2026 | Rutinaria |
| D-018 | Expo SDK 58 con Expo Router; tokens en SecureStore (móvil) y sessionStorage (web); cola offline en SQLite (móvil) y localStorage (web) | Recomendaciones de Expo; seguridad de credenciales | AsyncStorage | — | 14/12/2026 | Rutinaria |
| D-019 | Respaldos con pg_dump cifrado; restauración solo en base vacía | Evitar sobrescribir operaciones recientes (§21.6) | Restaurar en sitio | — | 14/12/2026 | Rutinaria |
