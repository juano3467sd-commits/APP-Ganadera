# Fase 0 · 7. Riesgos

| # | Riesgo | Tipo | Prob. | Impacto | Mitigación |
|---|---|---|---|---|---|
| RG1 | Errores en la sincronización generan duplicados o pérdidas | Técnico | Media | Crítico | Idempotencia por `operation_id`, comandos validados en servidor, pruebas automatizadas de reintento y concurrencia desde Fase 1 |
| RG2 | Fallas de permisos exponen datos de otra finca o información financiera | Seguridad | Media | Crítico | Motor de permisos central, filtrado por finca en cada consulta, pruebas de acceso negativo por cada endpoint |
| RG3 | Alcance muy amplio (21 módulos) retrasa el piloto | Operativo | Alta | Alto | Fases estrictas; piloto con Fases 1–3 + tablero básico |
| RG4 | Pérdida de datos por fallo del proveedor o error humano | Técnico | Baja | Crítico | PITR + `pg_dump` diario externo + restauración probada mensualmente |
| RG5 | Robo o pérdida del celular con datos locales | Seguridad | Media | Alto | Bloqueo a 10 min, cifrado del sistema operativo, tokens en SecureStore, revocación remota de sesiones |
| RG6 | Conectividad rural muy intermitente | Operativo | Alta | Alto | Envío por lotes pequeños, reanudable; trabajo local nunca bloqueado |
| RG7 | Dispositivos de gama baja con poco espacio | Operativo | Alta | Medio | Descarga selectiva por finca; fotos comprimidas; pruebas en un Android económico durante el piloto |
| RG8 | Incumplimiento de Ley 1581/2012 (habeas data) | Legal | Media | Alto | Política de tratamiento y autorización antes del piloto; revisión legal (pendiente) |
| RG9 | Costos de infraestructura crecen más que los ingresos | Económico | Baja | Medio | Proveedores con precios por uso, monitoreo de costos por mes, límites de plan configurables |
| RG10 | Compatibilidad con lectores RFID/básculas no verificada | Técnico | Alta | Medio | Arquitectura de adaptadores; certificar modelo por modelo con equipo real |
| RG11 | Cálculos ganaderos incorrectos (GDP, arrobas, márgenes) | Técnico | Baja | Alto | Pruebas de precisión con casos documentados; montos en enteros |
| RG12 | Dependencia de un solo desarrollador/agente sin revisión humana | Operativo | Media | Alto | Repositorio con historial, documentación de control, pruebas automatizadas, revisión del propietario en cada fase |
| RG13 | Bloqueo permanente del propietario principal (pérdida de acceso) | Operativo | Baja | Crítico | Códigos de recuperación, procedimiento de soporte con verificación de identidad |
| RG14 | Publicación en tiendas rechazada o retrasada | Operativo | Media | Medio | Revisión temprana de políticas Apple/Google; distribución interna (TestFlight / prueba cerrada) en el piloto |
