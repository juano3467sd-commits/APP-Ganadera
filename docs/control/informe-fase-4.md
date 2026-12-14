# Informe — Fase 4: Gestión gerencial (§6, §16, §17, §18, §23, §24)

1. **Alcance implementado:**
   - **Tablero** (§6, D-090–D-092): consolida las fincas autorizadas o una selección, sin comparar fincas; compara con el período anterior; secciones según el perfil (dirección, finanzas, veterinario, operario); cada indicador muestra fórmula, casos y limitación, y lleva al detalle; vista personal (secciones, orden, ocultos) y filtros guardados por persona.
   - **Alertas** (§16, D-093–D-095): 21 tipos en reproducción, ceba, sanidad, alimentación, potreros, movimientos, finanzas e inventarios, tareas vencidas, cambios sensibles y calidad de datos; prioridades crítica, importante e informativa; estados pendiente, vista, en proceso, resuelta y descartada; sin duplicados y con cierre automático cuando la situación desaparece; las críticas no se desactivan; ver no autoriza a resolver.
   - **Tareas** (§16, §21.3, D-096): las asigna la dirección, sueltas o desde una alerta, con prioridad y fecha límite; el responsable las inicia y resuelve con nota; las vencidas escalan a la dirección.
   - **Informes y exportaciones** (§17, §18, D-097–D-100): 9 tipos (indicadores productivos y financieros con el mismo cálculo del tablero, inventario de animales, sanitario, movimientos, costos, compras, ventas y calidad de datos) en Excel, CSV y PDF desde un solo modelo; historial con versión; descarga que vuelve a verificar permisos; aviso por correo sin archivo ni cifras.
   - **Auditoría ampliada** (§23, D-101, D-102): filtros por persona, módulo, acción, registro, texto y fechas, con nombres de quien solicitó, aprobó y ejecutó; exportación solo del propietario, auditada con filtros, formato y filas.
   - **Calidad de datos** (§24, D-103–D-107): 18 reglas en integridad, completitud, validez y consistencia, tres severidades, indicador transparente con tope por errores críticos, umbrales por finca, evolución, alertas críticas inmediatas, aviso cada 14 días e informe solo a pedido.
2. **Cambios técnicos:**
   - Dominio: `tablero.ts`, `alertas.ts`, `informes.ts` (modelo de informe y CSV), `auditoria.ts`, `calidad.ts`.
   - API: módulos `tablero`, `alertas`, `informes` (exceljs y pdfkit), `auditoria`, `calidad`. Se extrajeron `agendaReproductiva`, `indicadoresFinca`, `rentabilidad` y `costoOportunidadFinca` para que tablero, alertas e informes usen el mismo cálculo que las pantallas.
   - App: pantallas `tablero`, `tareas`, `informes`, `fincas/[id]/alertas`, `fincas/[id]/auditoria` y `fincas/[id]/calidad`, con enlaces según permisos.
3. **Archivos y módulos afectados:** `packages/domain/src/{tablero,alertas,informes,auditoria,calidad}.ts`; `apps/api/src/modulos/{tablero,alertas,informes,auditoria,calidad,reproduccion,rentabilidad}.ts`; `apps/app/app/{tablero,tareas,informes}.tsx` y `apps/app/app/fincas/[id]/{alertas,auditoria,calidad}.tsx`.
4. **Migraciones:** `0017_tablero.sql`, `0018_alertas_tareas.sql`, `0019_informes.sql`, `0020_calidad_datos.sql`. Aplicadas sobre la base de desarrollo sin pérdida de datos. Historial protegido: informes generados y avisos de calidad son de solo inserción; alertas y tareas solo cambian de estado.
5. **Pruebas y resultados reales:**
   - `pnpm test`: **165 de dominio y 252 de API, todas aprobadas (417 en total)**. Typecheck sin errores.
   - Navegador (Chrome, computador 1366 px y celular 390 px): `tablero-web`, `alertas-web`, `informes-web`, `auditoria-web` y `calidad-web`, aprobadas.
   - Aceptación 13 (informe = tablero): el CSV de indicadores financieros y productivos trae las mismas cifras que el tablero para los mismos filtros (prueba automática).
   - Aceptación 14 ampliada: un informe ya generado deja de descargarse cuando se revoca el rol (403 y "Sin acceso").
   - Aceptación 23 ampliada: los indicadores del tablero muestran casos y limitación; el de calidad avisa cuando lo limita un error crítico.
6. **Errores encontrados y corregidos:** columnas mal nombradas en consultas (pesaje, clase de GDP); redirección al recargar el tablero antes de cargar la sesión; mensaje de exportación que se borraba al recargar la lista; nombres de exportaciones del dominio que chocaban entre módulos.
7. **Riesgos y limitaciones pendientes:**
   - Sin servidor de tareas (D-015): alertas y el aviso de calidad de 14 días se evalúan al consultar; el envío programado de informes (semanal o mensual) y el correo real necesitan un proveedor con cuenta.
   - Los informes aún no llevan el logotipo de la empresa.
   - Filtros de informe por lote y sistema: pendientes (hoy: tipo, finca y período).
   - La exportación de auditoría para administradores autorizados (§23) requiere una concesión expresa; hoy solo el propietario.
8. **Instrucciones de ejecución:** sin cambios (README). Nuevas pruebas de navegador en `apps/app/e2e/{informes,auditoria,calidad}-web.mjs`.
9. **Documentación actualizada:** este informe, registro de decisiones (D-090–D-107), estado del proyecto, pruebas de aceptación, README y OpenAPI.
10. **Criterios de aceptación:** 13 ✅; 14 ✅ (ampliado a informes); 23 ✅ (ampliado al tablero y calidad). Pendientes de otras fases: 11, 19, 20 (parciales).
11. **Costos de infraestructura:** US$0 (todo local). Correo y tareas programadas quedan para cuando se autorice un proveedor.
12. **Próxima fase:** Fase 5, sincronización y validación integral: operaciones sin conexión de los módulos restantes, conflictos, recuperación, rendimiento con inventarios grandes y revisión de seguridad.

**Evidencias:** `docs/evidencias/fase-4/` (tablero, alertas, informes con PDF, auditoría, calidad y vistas del operario).
