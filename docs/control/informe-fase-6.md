# Informe — Fase 6: Preparación comercial y piloto

> Estado: **completa en todo lo que no necesita cuentas, pagos ni fincas reales.** Los cobros quedan aplazados por decisión del propietario (D-115). El despliegue y el piloto están preparados y esperan su autorización.

1. **Alcance implementado:**
   - **Monitoreo sin costo** (`docs/operacion/monitoreo.md`): `/salud` y `/salud/detalle` (base de datos y latencia, versión, tiempo activo, memoria, solicitudes, errores 500, solicitudes lentas y último error con referencia, sin datos de personas). Cada respuesta lleva `x-request-id`; los errores 500 devuelven la referencia para soporte; las solicitudes de más de 2 s quedan en el log.
   - **Respaldo verificado:** la prueba de restauración compara ahora el contenido de todas las tablas (filas y huella de cada fila), con datos de animales, lotes, importación y costos, además del cifrado y la detección de archivos dañados.
   - **Documentación de soporte:** manual de uso por tarea (`docs/soporte/manual-de-uso.md`) y guía del equipo de soporte (`docs/soporte/guia-soporte.md`).
   - **Plan del piloto** (`docs/operacion/piloto.md`): requisitos previos, selección de 3 a 5 fincas, arranque, seguimiento y criterio de aceptación.
   - **Cobros:** se empezó un módulo de planes pagos con pago manual y se retiró completo al pedirlo el propietario (D-115). La base de desarrollo quedó como antes.
2. **Pruebas y resultados reales:** `pnpm test`: **169 de dominio y 264 de API, todas aprobadas (433)**. Typecheck sin errores.
3. **Errores encontrados y corregidos:** tres archivos de pruebas (ceba, reproducción, sanidad) calculaban "hoy" en hora UTC y fallaban si se corrían entre las 7 p. m. y la medianoche de Colombia. Era un error de las pruebas, no de la app: ahora usan el día de Colombia.
4. **Revisión final (criterio: cero errores críticos abiertos):** no hay errores críticos conocidos abiertos de seguridad, inventario, economía o pérdida de datos en lo construido. Quedan **sin comprobar** (no son errores conocidos, pero falta evidencia):
   - uso en un celular Android o iOS real (cola y copia local en SQLite);
   - despliegue en internet;
   - revisión legal de datos personales (Ley 1581 de 2012, C12).
5. **Pendiente que requiere al propietario:**
   - Autorizar el despliegue (cuentas en proveedores) y los planes de base de datos con respaldo para datos reales.
   - Elegir las fincas del piloto.
   - La revisión legal.
   - Cuando lo decida: los cobros.
6. **Costos:** US$0. El piloto con datos reales tiene costos estimados en `docs/operacion/despliegue.md`; no se ha creado ninguna cuenta.
