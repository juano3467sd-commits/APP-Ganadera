# Informe — Fase 2, módulo 5: Cría y reproducción (§28)

1. **Alcance:**
   - Eventos por hembra: servicio (monta natural, inseminación o transferencia de embrión, con toro propio, toro externo o dosis de semen y lote del semen), diagnóstico de preñez (preñada, vacía o dudosa, con método y días de gestación), parto (tipo, dificultad, hasta 4 crías), aborto, secado, producción de leche y condición corporal (1 a 5, pasos de 0,25, con explicación). Destete para la cría, con su peso.
   - Estado reproductivo derivado de la historia (D-042): vacía, servida, preñada, dudosa; partos, abortos, días abiertos, servicios del ciclo, lactancia y fecha probable de parto.
   - El parto con cría viva crea la cría como animal con madre, padre, pesaje al nacer y lote de la madre (D-045). La madre pasa a vaca.
   - Monta natural por grupo (toro con un lote, entrada y salida) y atribución del padre (D-044).
   - Temporadas reproductivas, toros externos y dosis de semen, y protocolos reproductivos ("día: acción") aplicados a las hembras de un lote.
   - Agenda de 60 días: partos probables (con aviso si la fecha ya pasó), diagnósticos pendientes, destetes, vacías más de 90 días y pasos de protocolos. Solo sugiere.
   - Indicadores del período con fórmula, número de casos y limitación: tasa de preñez, natalidad, abortos, intervalo entre partos, días abiertos, servicios por concepción, edad al primer servicio y al primer parto, peso al nacer y al destete, mortalidad predestete, kg destetados por hembra y desempeño por toro o semen.
   - Registro sin conexión con la operación `reproduccion.registrar`, que conserva la fecha real. Anulación con motivo.
2. **Cambios técnicos:**
   - Dominio: `packages/domain/src/reproduccion.ts`.
   - API: `reproduccion-servicio.ts` y `reproduccion.ts` (ficha, registro, anulación, temporadas, montas grupales, protocolos, agenda e indicadores); operación `reproduccion.registrar` en `/sync/push`; la categoría del animal cuenta los partos.
   - App: componente `ReproduccionAnimal` en la ficha del animal; pantalla `fincas/[id]/reproduccion` (agenda, indicadores, montas, reproductores externos, protocolos); etiqueta en la pantalla de sincronización.
3. **Migraciones:** `0006_reproduccion.sql` (temporada_reproductiva, monta_grupal, evento_reproductivo, parto_cria, protocolo_reproductivo y su aplicación; configuración de gestación y destete por cuenta; tipo de evento `reproduccion`). Se aplicó sobre la base de desarrollo sin pérdida. En la base, un evento solo puede pasar de vigente a anulado y nada se borra.
4. **Pruebas y resultados reales:**
   - `pnpm test`: 104 de dominio y 138 de API, todas aprobadas. Son 16 pruebas nuevas de dominio y 14 de API para este módulo.
   - Cubren: estado derivado, fecha probable de parto, atribución del servicio y de la monta grupal, crías creadas con madre, padre, lote y peso, rechazo de un parto a menos de 240 días, destete único, anulación (autor o dirección; parto con crías → 409), aislamiento entre cuentas y fincas, permisos de temporadas y protocolos, agenda e indicadores con limitaciones, reintento y operación sin conexión.
   - Prueba de navegador `e2e/reproduccion-web.mjs`: el operario, en el celular, registra una inseminación sin conexión y la sincroniza; registra el parto de una hembra preñada y la cría aparece creada, con su madre, en el lote de la madre y con su peso. La propietaria, en el computador, ve la agenda con el diagnóstico pendiente, los indicadores con sus fórmulas y la ficha de la cría. Se repitieron las pruebas de navegador de animales y sanidad, y siguen pasando.
   - Evidencias en `docs/evidencias/fase-2/` (movil-repro-*, computador-repro-agenda-indicadores).
5. **Errores encontrados y corregidos:**
   - (a) Un ternero recién nacido aparecía como opción de toro reproductor. Ahora solo aparecen machos de categoría toro o sin fecha de nacimiento, y la prueba de navegador lo verifica.
   - (b) La agenda no alcanzaba partos a más de 120 días: el máximo de la consulta pasó a 300 días.
6. **Pendiente del módulo:**
   - Alertas de partos, diagnósticos y destetes (Fase 4). Hoy están en la agenda.
   - Producción de leche detallada por ordeño y control lechero (fuera del alcance de cría y ceba; se registra el total del día).
   - Descarga al dispositivo de toros y semen para armar el servicio totalmente sin conexión (Fase 5).
   - Prueba en un celular real.
7. **Decisiones:** D-042 a D-048. Quedan como propuestas D-043 (283 días y destete a 8 meses) y D-045 (el operario registra el parto y la cría).
8. **Costos de infraestructura:** sin cambios. US$0 en desarrollo local (D-015).
9. **Próximo módulo:** ceba (§10).
