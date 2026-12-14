/** Piezas comunes del módulo sanitario (§11). */
import { View } from 'react-native';
import { NOMBRE_TIPO_SANITARIO, TIPOS_SANITARIOS, fechaDDMMAAAA, formatoNumero, type TipoSanitario } from '@ganadera/domain';
import type { MedicamentoSanitario, RegistroSanitario } from './lib/tipos';
import { Boton, Campo, Opciones, Texto } from './ui';

export const OPCIONES_TIPO = TIPOS_SANITARIOS.map((t) => ({ valor: t, texto: NOMBRE_TIPO_SANITARIO[t] }));
export const nombreTipo = (t: string) => NOMBRE_TIPO_SANITARIO[t as TipoSanitario] ?? t;

export const NOMBRE_VIA: Record<string, string> = {
  subcutanea: 'Subcutánea', intramuscular: 'Intramuscular', intravenosa: 'Intravenosa', oral: 'Oral', topica: 'Tópica',
  intramamaria: 'Intramamaria', pour_on: 'Pour-on', otra: 'Otra',
};
export const OPCIONES_VIA = Object.entries(NOMBRE_VIA).map(([valor, texto]) => ({ valor, texto }));

export const NOMBRE_ESTADO_ENFERMEDAD: Record<string, string> = { sospechada: 'Sospechada', confirmada: 'Confirmada', descartada: 'Descartada', resuelta: 'Resuelta' };

/** Medicamento en edición: texto en los campos, se convierte al enviar. */
export interface MedForm {
  productoId: string | null; nombreComercial: string; principioActivo: string; presentacion: string; dosis: string; via: string | null;
  loteProducto: string; vencimiento: string; retiroCarneDias: string; retiroLecheDias: string; costo: string;
  itemInventarioId: string | null; cantidadInventario: string;
}
export interface InsumoOpcion { id: string; nombre: string; unidad: string; productoId: string | null }
export const medVacio = (): MedForm => ({
  productoId: null, nombreComercial: '', principioActivo: '', presentacion: '', dosis: '', via: null, loteProducto: '', vencimiento: '', retiroCarneDias: '', retiroLecheDias: '', costo: '', itemInventarioId: null, cantidadInventario: '',
});

/** DD/MM/AAAA → AAAA-MM-DD (o null si está vacío; 'invalida' si no se entiende). */
export function fechaIso(t: string): string | null | 'invalida' {
  const v = t.trim();
  if (!v) return null;
  const m = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(v);
  if (!m) return 'invalida';
  const iso = `${m[3]}-${m[2]!.padStart(2, '0')}-${m[1]!.padStart(2, '0')}`;
  return Number.isNaN(Date.parse(iso)) ? 'invalida' : iso;
}

export function medAEntrada(m: MedForm, conCosto: boolean): Record<string, unknown> | string {
  if (m.nombreComercial.trim().length < 2) return 'Indique el nombre comercial de cada medicamento.';
  const venc = fechaIso(m.vencimiento);
  if (venc === 'invalida') return `Vencimiento de ${m.nombreComercial}: use DD/MM/AAAA.`;
  const ent = (t: string) => (t.trim() === '' ? null : Number(t));
  const rc = ent(m.retiroCarneDias), rl = ent(m.retiroLecheDias);
  if ((rc !== null && !(Number.isInteger(rc) && rc >= 0)) || (rl !== null && !(Number.isInteger(rl) && rl >= 0))) return 'Los días de retiro deben ser números enteros.';
  const costo = conCosto && m.costo.trim() ? Math.round(Number(m.costo.replace(/\./g, '').replace(',', '.')) * 100) : null;
  if (costo !== null && !(costo >= 0)) return 'El costo no es válido.';
  const cantInv = m.itemInventarioId ? Number(m.cantidadInventario.replace(',', '.')) : null;
  if (m.itemInventarioId && !(cantInv! > 0)) return `${m.nombreComercial}: indique la cantidad usada que se descuenta del inventario.`;
  return {
    productoId: m.productoId, nombreComercial: m.nombreComercial.trim(), principioActivo: m.principioActivo.trim() || null, presentacion: m.presentacion.trim() || null,
    dosis: m.dosis.trim() || null, via: m.via, loteProducto: m.loteProducto.trim() || null, vencimiento: venc,
    retiroCarneDias: rc, retiroLecheDias: rl, ...(costo !== null ? { costoCentavos: costo } : {}),
    ...(m.itemInventarioId ? { itemInventarioId: m.itemInventarioId, cantidadInventario: cantInv } : {}),
  };
}

export function EditorMedicamento({ m, onCambio, onQuitar, conCosto, insumos = [] }: { m: MedForm; onCambio: (m: MedForm) => void; onQuitar: () => void; conCosto: boolean; insumos?: InsumoOpcion[] }) {
  const insumo = insumos.find((x) => x.id === m.itemInventarioId);
  const c = (k: keyof MedForm) => (v: string) => onCambio({ ...m, [k]: v });
  return (
    <View style={{ borderTopWidth: 1, borderTopColor: '#e5e5e5', paddingTop: 8, marginTop: 8 }}>
      <Campo etiqueta="Nombre comercial" value={m.nombreComercial} onChangeText={c('nombreComercial')} />
      <Campo etiqueta="Principio activo (opcional)" value={m.principioActivo} onChangeText={c('principioActivo')} />
      <Campo etiqueta="Dosis indicada por el profesional" value={m.dosis} onChangeText={c('dosis')} ayuda="La aplicación no calcula ni sugiere dosis." />
      <Opciones etiqueta="Vía" opciones={OPCIONES_VIA} valor={m.via} onCambio={(v) => onCambio({ ...m, via: v })} />
      <Campo etiqueta="Lote del producto (opcional)" value={m.loteProducto} onChangeText={c('loteProducto')} />
      <Campo etiqueta="Vencimiento (DD/MM/AAAA, opcional)" value={m.vencimiento} onChangeText={c('vencimiento')} />
      <View style={{ flexDirection: 'row', gap: 8 }}>
        <View style={{ flex: 1 }}><Campo etiqueta="Retiro carne (días)" value={m.retiroCarneDias} onChangeText={c('retiroCarneDias')} keyboardType="number-pad" /></View>
        <View style={{ flex: 1 }}><Campo etiqueta="Retiro leche (días)" value={m.retiroLecheDias} onChangeText={c('retiroLecheDias')} keyboardType="number-pad" /></View>
      </View>
      {insumos.length > 0 && <Opciones etiqueta="Descontar del inventario" opciones={[{ valor: '', texto: 'No descontar' }, ...insumos.map((x) => ({ valor: x.id, texto: `${x.nombre} (${x.unidad})` }))]} valor={m.itemInventarioId ?? ''} onCambio={(v) => onCambio({ ...m, itemInventarioId: v || null })} />}
      {insumo && <Campo etiqueta={`Cantidad usada en total (${insumo.unidad})`} value={m.cantidadInventario} onChangeText={c('cantidadInventario')} keyboardType="decimal-pad" ayuda="Se descuenta del inventario de la finca; el costo se toma del costo promedio." />}
      {conCosto && !insumo && <Campo etiqueta="Costo total (COP, opcional)" value={m.costo} onChangeText={c('costo')} keyboardType="decimal-pad" />}
      <Boton texto="Quitar medicamento" variante="secundario" onPress={onQuitar} />
    </View>
  );
}

export function textoMedicamento(m: MedicamentoSanitario): string {
  return [m.nombreComercial, m.dosis, m.via ? NOMBRE_VIA[m.via] ?? m.via : null].filter(Boolean).join(' · ');
}

export function ResumenRegistro({ r }: { r: RegistroSanitario }) {
  const alcance = r.alcance === 'lote' ? `Lote ${r.lote?.codigo ?? ''} (${r.totalAnimales})` : r.alcance === 'individual' ? '1 animal' : `${r.totalAnimales} animales${r.lote ? ` del lote ${r.lote.codigo}` : ''}`;
  return (
    <View>
      <Texto negrita>{nombreTipo(r.tipo)} · {alcance}{r.estado === 'anulado' ? ' · ANULADO' : ''}</Texto>
      <Texto suave>{fechaDDMMAAAA(r.ocurridoEn)} · {r.autor.nombre}{r.protocolo ? ` · protocolo ${r.protocolo.nombre}` : ''}</Texto>
      {r.medicamentos.map((m, i) => <Texto key={i}>{textoMedicamento(m)}{m.costoCentavos != null ? ` · $ ${formatoNumero(m.costoCentavos / 100, 0)}` : ''}</Texto>)}
      {r.diagnostico ? <Texto>Diagnóstico: {r.diagnostico}</Texto> : null}
      {(r.retiroCarneHasta || r.retiroLecheHasta) && r.estado === 'vigente' && (
        <Texto>Retiro: {r.retiroCarneHasta ? `carne hasta ${fechaDDMMAAAA(r.retiroCarneHasta)}` : ''}{r.retiroCarneHasta && r.retiroLecheHasta ? ' · ' : ''}{r.retiroLecheHasta ? `leche hasta ${fechaDDMMAAAA(r.retiroLecheHasta)}` : ''}</Texto>
      )}
      {r.fechaFinTratamiento && r.estado === 'vigente' && <Texto suave>{r.finalizadoEn ? `Tratamiento finalizado el ${fechaDDMMAAAA(r.finalizadoEn)}` : `Tratamiento hasta el ${fechaDDMMAAAA(r.fechaFinTratamiento)}`}</Texto>}
      {r.advertencias.map((w) => <Texto key={w} suave>⚠ {w}</Texto>)}
    </View>
  );
}
