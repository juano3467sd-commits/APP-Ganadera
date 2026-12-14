/**
 * Reglas de cría y reproducción (§9). Cada evento se registra una vez (evento_reproductivo + evento en el historial)
 * y alimenta el estado reproductivo, la categoría (partos y abortos) y los indicadores.
 */
import {
  atribuirServicio, diaLocal, diasEntre, fechaProbableParto, resumenReproductivo, uuidv7, validarCondicionCorporal,
  type EventoRepro,
} from '@ganadera/domain';
import type { Consultor, Tx } from '../db/pool';
import { auditar } from '../comun/auditoria';
import { conflicto, invalido, noEncontrado } from '../comun/errores';
import { exigirEscritura, type ContextoFinca } from '../comun/acceso';
import { animalDeFinca, configCuenta, exigirApto, registrarPesaje, validarIdeDisponible, validarRfidDisponible } from './animales-servicio';
import { exigirFechaValida, ubicarEnLote, zonaFinca } from './potreros-servicio';

const dia = (v: Date | null) => (v ? v.toISOString().slice(0, 10) : null);

export interface CriaEntrada { id?: string; sexo: 'M' | 'H'; vivo: boolean; pesoNacerKg?: number | null; ide?: string | null; idv?: string | null; rfid?: string | null; nombre?: string | null }
export interface DatosReproductivo {
  id?: string;
  operationId?: string;
  tipo: 'servicio' | 'diagnostico' | 'parto' | 'aborto' | 'destete' | 'secado' | 'condicion_corporal' | 'produccion_leche';
  animalId: string;
  ocurridoEn: string;
  registradoEn?: string;
  temporadaId?: string | null;
  tecnico?: string | null;
  observaciones?: string | null;
  metodo?: 'monta_natural' | 'inseminacion' | 'transferencia_embrion' | null;
  toroId?: string | null;
  reproductorExternoId?: string | null;
  montaGrupalId?: string | null;
  loteSemen?: string | null;
  proveedor?: string | null;
  resultado?: 'prenada' | 'vacia' | 'dudosa' | null;
  metodoDiagnostico?: 'palpacion' | 'ecografia' | 'laboratorio' | 'otro' | null;
  diasGestacion?: number | null;
  servicioId?: string | null;
  tipoParto?: 'normal' | 'asistido' | 'distocico' | 'cesarea' | null;
  dificultad?: number | null;
  causa?: string | null;
  crias?: CriaEntrada[];
  pesoKg?: number | null;
  valor?: number | null;
  dispositivo?: string;
}

/** Eventos reproductivos vigentes por animal, en el formato de las reglas de dominio. */
export async function eventosRepro(db: Consultor, animalIds: string[]): Promise<Map<string, EventoRepro[]>> {
  const m = new Map<string, EventoRepro[]>();
  if (!animalIds.length) return m;
  const { rows } = await db.query(
    `SELECT id, animal_id, tipo, dia, resultado, dias_gestacion, servicio_id, COALESCE(toro_id, reproductor_externo_id)::text AS toro
       FROM evento_reproductivo WHERE animal_id = ANY($1::uuid[]) AND estado = 'vigente' AND tipo IN ('servicio', 'diagnostico', 'parto', 'aborto', 'secado')
      ORDER BY dia, registrado_en`, [animalIds]);
  for (const r of rows) {
    const l = m.get(r.animal_id) ?? [];
    l.push({ id: r.id, tipo: r.tipo, dia: dia(r.dia)!, resultado: r.resultado, diasGestacion: r.dias_gestacion, servicioId: r.servicio_id, toro: r.toro });
    m.set(r.animal_id, l);
  }
  return m;
}

/** Monta grupal vigente en un día para el lote donde estaba la hembra ese día. */
async function montaGrupalDe(db: Consultor, animalId: string, diaConcepcion: string) {
  return (await db.query(
    `SELECT mg.* FROM monta_grupal mg JOIN pertenencia_lote pl ON pl.lote_id = mg.lote_id AND pl.animal_id = $1
      WHERE mg.desde <= $2::date AND (mg.hasta IS NULL OR mg.hasta >= $2::date)
        AND pl.desde::date <= $2::date AND (pl.hasta IS NULL OR pl.hasta::date >= $2::date)
      ORDER BY mg.desde DESC LIMIT 1`, [animalId, diaConcepcion])).rows[0] ?? null;
}

export async function registrarReproductivo(tx: Tx, ctx: ContextoFinca, usuarioId: string, d: DatosReproductivo) {
  exigirEscritura(ctx, 'reproduccion', 'editar');
  exigirFechaValida(d.ocurridoEn);
  const a = await animalDeFinca(tx, d.animalId, true);
  if (a.finca_id !== ctx.fincaId) throw noEncontrado('Animal no encontrado en esta finca.');
  exigirApto(a);
  const soloHembras = !['destete', 'condicion_corporal'].includes(d.tipo);
  if (soloHembras && a.sexo !== 'H') throw invalido('sexo_invalido', 'Este registro corresponde a hembras.');
  const zona = await zonaFinca(tx, ctx.fincaId);
  const hoyDia = diaLocal(d.ocurridoEn, zona);
  const nacimiento = dia(a.fecha_nacimiento);
  if (nacimiento && hoyDia < nacimiento) throw invalido('cronologia_invalida', 'La fecha es anterior al nacimiento del animal.');
  const cfg = await configCuenta(tx, ctx.cuentaId);
  const previos = (await eventosRepro(tx, [a.id])).get(a.id) ?? [];
  const resumen = resumenReproductivo(previos.filter((e) => e.dia <= hoyDia), hoyDia, cfg.gestacionDias);
  const advertencias: string[] = [];
  const id = d.id ?? uuidv7();
  const col: Record<string, unknown> = {};

  if (d.temporadaId) {
    const t = (await tx.query('SELECT finca_id FROM temporada_reproductiva WHERE id = $1', [d.temporadaId])).rows[0];
    if (!t || t.finca_id !== ctx.fincaId) throw noEncontrado('Temporada no encontrada.');
  }

  switch (d.tipo) {
    case 'servicio': {
      if (!d.metodo) throw invalido('metodo_obligatorio', 'Indique si fue monta natural, inseminación o transferencia.');
      if (d.toroId && d.reproductorExternoId) throw invalido('toro_invalido', 'Indique un toro propio o uno externo, no ambos.');
      if (d.toroId) {
        const t = (await tx.query('SELECT sexo, cuenta_id, estado, ide FROM animal WHERE id = $1', [d.toroId])).rows[0];
        if (!t || t.cuenta_id !== ctx.cuentaId) throw noEncontrado('Toro no encontrado.');
        if (t.sexo !== 'M') throw invalido('toro_invalido', 'El reproductor debe ser macho.');
        if (t.estado !== 'activo') advertencias.push(`El toro ${t.ide} está ${t.estado}.`);
      }
      if (d.reproductorExternoId) {
        const t = (await tx.query('SELECT tipo, cuenta_id FROM reproductor_externo WHERE id = $1', [d.reproductorExternoId])).rows[0];
        if (!t || t.cuenta_id !== ctx.cuentaId) throw noEncontrado('Reproductor externo no encontrado.');
        if (d.metodo === 'monta_natural' && t.tipo !== 'toro') throw invalido('toro_invalido', 'La monta natural requiere un toro, no una dosis de semen.');
        if (d.metodo === 'inseminacion' && t.tipo !== 'semen') throw invalido('toro_invalido', 'La inseminación usa una dosis de semen registrada.');
      }
      if (d.montaGrupalId) {
        const mg = (await tx.query('SELECT * FROM monta_grupal WHERE id = $1', [d.montaGrupalId])).rows[0];
        if (!mg || mg.finca_id !== ctx.fincaId) throw noEncontrado('Monta grupal no encontrada.');
        col.toro_id = mg.toro_id; col.reproductor_externo_id = mg.reproductor_externo_id;
      }
      if (d.metodo === 'monta_natural' && !d.toroId && !d.reproductorExternoId && !d.montaGrupalId) throw invalido('toro_obligatorio', 'Indique el toro de la monta.');
      if (resumen.estado === 'prenada') advertencias.push('La hembra figura preñada: verifique antes de registrar un nuevo servicio.');
      if (nacimiento && diasEntre(nacimiento, hoyDia) < 365) advertencias.push('La hembra tiene menos de 12 meses.');
      if (resumen.ultimoParto && diasEntre(resumen.ultimoParto, hoyDia) < 30) advertencias.push('Han pasado menos de 30 días desde el último parto.');
      Object.assign(col, {
        metodo: d.metodo, toro_id: col.toro_id ?? d.toroId ?? null, reproductor_externo_id: col.reproductor_externo_id ?? d.reproductorExternoId ?? null,
        monta_grupal_id: d.montaGrupalId ?? null, lote_semen: d.loteSemen ?? null, proveedor: d.proveedor ?? null,
      });
      break;
    }
    case 'diagnostico': {
      if (!d.resultado) throw invalido('resultado_obligatorio', 'Indique el resultado del diagnóstico.');
      const ciclo = previos.filter((e) => e.tipo === 'servicio' && e.dia <= hoyDia && (!resumen.ultimoParto || e.dia > resumen.ultimoParto));
      let servicioId: string | null = null;
      if (d.servicioId) {
        if (!ciclo.some((s) => s.id === d.servicioId)) throw invalido('servicio_invalido', 'El servicio indicado no pertenece al ciclo actual de esta hembra.');
        servicioId = d.servicioId;
      } else if (d.resultado === 'prenada') servicioId = atribuirServicio(ciclo, { dia: hoyDia, diasGestacion: d.diasGestacion });
      const serv = ciclo.find((s) => s.id === servicioId);
      if (serv && diasEntre(serv.dia, hoyDia) < 25) advertencias.push('El diagnóstico se hizo a menos de 25 días del servicio: confirme más adelante.');
      if (d.resultado === 'prenada') {
        col.fecha_probable_parto = fechaProbableParto({ diaServicio: serv?.dia, diaDiagnostico: hoyDia, diasGestacion: d.diasGestacion }, cfg.gestacionDias);
        // Sin servicio individual: se atribuye a la monta grupal del lote en la concepción estimada (requiere días de gestación).
        if (!serv && d.diasGestacion != null) {
          const mg = await montaGrupalDe(tx, a.id, diaLocal(new Date(Date.parse(`${hoyDia}T12:00:00Z`) - d.diasGestacion * 86_400_000), 'UTC'));
          if (mg) Object.assign(col, { monta_grupal_id: mg.id, toro_id: mg.toro_id, reproductor_externo_id: mg.reproductor_externo_id });
        }
        if (!col.fecha_probable_parto) advertencias.push('Sin servicio ni días de gestación no se puede estimar la fecha de parto.');
      }
      Object.assign(col, { resultado: d.resultado, metodo_diagnostico: d.metodoDiagnostico ?? null, dias_gestacion: d.diasGestacion ?? null, servicio_id: servicioId });
      break;
    }
    case 'parto': {
      if (!d.tipoParto) throw invalido('tipo_parto_obligatorio', 'Indique el tipo de parto.');
      const crias = d.crias ?? [];
      if (crias.length < 1 || crias.length > 4) throw invalido('crias_invalidas', 'Registre entre 1 y 4 crías.');
      if (resumen.ultimoParto && diasEntre(resumen.ultimoParto, hoyDia) < 240) throw invalido('cronologia_invalida', `El último parto fue el ${resumen.ultimoParto}: un nuevo parto antes de 240 días no es posible.`);
      if (resumen.estado !== 'prenada') advertencias.push('No había una preñez confirmada registrada para esta hembra.');
      Object.assign(col, { tipo_parto: d.tipoParto, dificultad: d.dificultad ?? null, servicio_id: resumen.servicioConcepcion });
      break;
    }
    case 'aborto':
      if (resumen.estado !== 'prenada' && resumen.estado !== 'dudosa') advertencias.push('No había una preñez registrada para esta hembra.');
      Object.assign(col, { causa: d.causa ?? null, dias_gestacion: d.diasGestacion ?? null, servicio_id: resumen.servicioConcepcion });
      break;
    case 'destete': {
      const ya = await tx.query("SELECT 1 FROM evento_reproductivo WHERE animal_id = $1 AND tipo = 'destete' AND estado = 'vigente'", [a.id]);
      if (ya.rowCount) throw conflicto('ya_destetado', 'El animal ya tiene un destete registrado.');
      if (nacimiento && diasEntre(nacimiento, hoyDia) < 60) advertencias.push('El animal tiene menos de 2 meses.');
      Object.assign(col, { peso_kg: d.pesoKg ?? null, madre_id: a.madre_id });
      break;
    }
    case 'secado':
      if (!resumen.enLactancia) throw conflicto('sin_lactancia', 'La hembra no tiene una lactancia abierta.');
      break;
    case 'condicion_corporal': {
      const err = validarCondicionCorporal(d.valor ?? NaN);
      if (err) throw invalido('condicion_invalida', err);
      col.valor = d.valor;
      break;
    }
    case 'produccion_leche':
      if (!(d.valor! > 0 && d.valor! < 100)) throw invalido('leche_invalida', 'Indique los litros del día (mayor que 0 y menor que 100).');
      if (!resumen.enLactancia) advertencias.push('La hembra no tiene una lactancia abierta registrada.');
      col.valor = d.valor;
      break;
  }

  const registradoEn = d.registradoEn ?? new Date().toISOString();
  const eventoId = uuidv7();
  const datosEvento: Record<string, unknown> = { registroId: id, tipoRepro: d.tipo, ...Object.fromEntries(Object.entries(col).map(([k, v]) => [k, v ?? null])), advertencias };
  await tx.query(
    `INSERT INTO evento_animal (id, cuenta_id, finca_id, animal_id, tipo, ocurrido_en, registrado_en, datos, autor_id, motivo) VALUES ($1,$2,$3,$4,'reproduccion',$5,$6,$7,$8,$9)`,
    [eventoId, ctx.cuentaId, ctx.fincaId, a.id, d.ocurridoEn, registradoEn, JSON.stringify(datosEvento), usuarioId, d.observaciones ?? null]);
  const campos = ['id', 'cuenta_id', 'finca_id', 'animal_id', 'tipo', 'ocurrido_en', 'dia', 'registrado_en', 'autor_id', 'evento_id', 'temporada_id', 'tecnico', 'observaciones', 'operation_id', ...Object.keys(col)];
  const valores = [id, ctx.cuentaId, ctx.fincaId, a.id, d.tipo, d.ocurridoEn, hoyDia, registradoEn, usuarioId, eventoId, d.temporadaId ?? null, d.tecnico ?? null, d.observaciones ?? null, d.operationId ?? null, ...Object.values(col)];
  await tx.query(`INSERT INTO evento_reproductivo (${campos.join(', ')}) VALUES (${campos.map((_, i) => `$${i + 1}`).join(', ')})`, valores);

  const criaIds: string[] = [];
  if (d.tipo === 'parto') {
    // Crías vivas: se registran como animales nacidos en la finca, con madre y padre (si se conoce), en el lote de la madre (D-043).
    const servicio = resumen.servicioConcepcion ? (await tx.query('SELECT toro_id, reproductor_externo_id FROM evento_reproductivo WHERE id = $1', [resumen.servicioConcepcion])).rows[0] : null;
    const loteMadre = (await tx.query('SELECT lote_id FROM pertenencia_lote WHERE animal_id = $1 AND hasta IS NULL', [a.id])).rows[0]?.lote_id ?? null;
    for (const [i, c] of (d.crias ?? []).entries()) {
      let criaId: string | null = null;
      if (c.vivo) {
        if (!c.ide) throw invalido('ide_obligatorio', `Cría ${i + 1}: el IDE es obligatorio para registrar la cría.`);
        const ideN = await validarIdeDisponible(tx, ctx.cuentaId, c.ide);
        const rfid = c.rfid ? await validarRfidDisponible(tx, c.rfid) : null;
        criaId = c.id ?? uuidv7();
        await tx.query(
          `INSERT INTO animal (id, cuenta_id, finca_id, ide, ide_normalizado, idv, rfid, nombre, sexo, fecha_nacimiento, madre_id, padre_id, padre_externo_id, origen, fecha_ingreso, creado_por, raza_id, cruce)
           VALUES ($1,$2,$3,$4,$4,$5,$6,$7,$8,$9,$10,$11,$12,'nacido',$9,$13,NULL,NULL)`,
          [criaId, ctx.cuentaId, ctx.fincaId, ideN, c.idv ?? null, rfid, c.nombre ?? null, c.sexo, hoyDia, a.id, servicio?.toro_id ?? null, servicio?.reproductor_externo_id ?? null, usuarioId]);
        await tx.query(
          `INSERT INTO evento_animal (id, cuenta_id, finca_id, animal_id, tipo, ocurrido_en, registrado_en, datos, autor_id) VALUES ($1,$2,$3,$4,'alta',$5,$6,$7,$8)`,
          [uuidv7(), ctx.cuentaId, ctx.fincaId, criaId, d.ocurridoEn, registradoEn, JSON.stringify({ origen: 'nacido', partoId: id, madreIde: a.ide }), usuarioId]);
        if (c.pesoNacerKg) await registrarPesaje(tx, ctx, usuarioId, { eventoId: uuidv7(), animalId: criaId, kg: c.pesoNacerKg, metodo: 'manual', ocurridoEn: d.ocurridoEn, registradoEn });
        if (loteMadre) await ubicarEnLote(tx, ctx, usuarioId, { loteId: loteMadre, animalIds: [criaId], ocurridoEn: d.ocurridoEn, origen: 'nacimiento', motivo: `Nacida de ${a.ide}` });
        criaIds.push(criaId);
      }
      await tx.query('INSERT INTO parto_cria (parto_id, numero, sexo, vivo, peso_nacer_kg, cria_id) VALUES ($1,$2,$3,$4,$5,$6)', [id, i + 1, c.sexo, c.vivo, c.pesoNacerKg ?? null, criaId]);
    }
  }
  if (d.tipo === 'destete' && d.pesoKg) await registrarPesaje(tx, ctx, usuarioId, { eventoId: uuidv7(), animalId: a.id, kg: d.pesoKg, metodo: 'manual', ocurridoEn: d.ocurridoEn, registradoEn });

  await auditar(tx, {
    cuentaId: ctx.cuentaId, fincaId: ctx.fincaId, usuarioId, dispositivo: d.dispositivo, modulo: 'reproduccion', accion: `registrar_${d.tipo}`, entidad: 'evento_reproductivo', entidadId: id,
    nuevos: { animalId: a.id, ...col, crias: d.crias ?? undefined, criaIds }, operationId: d.operationId ?? null,
  });
  return { id, advertencias, criaIds, fechaProbableParto: (col.fecha_probable_parto as string | undefined) ?? null };
}
