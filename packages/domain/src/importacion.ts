/**
 * Importación de animales y pesajes desde Excel o CSV (§18).
 * Reglas puras: encabezados, lectura de celdas y validación de cada fila. La API decide duplicados contra la base
 * y aplica todo en una sola transacción: si una fila tiene errores, no se aplica nada.
 */
import { normalizarIde, validarIde, validarRfid, type ConfigIde } from './identificacion';

export type TipoImportacion = 'animales' | 'pesajes';
export interface Columna { clave: string; encabezado: string; obligatorio: boolean; ayuda: string; ejemplo: string }

export const COLUMNAS_IMPORTACION: Record<TipoImportacion, readonly Columna[]> = {
  animales: [
    { clave: 'ide', encabezado: 'IDE', obligatorio: false, ayuda: 'Número corto del chip (4 a 7 caracteres según la configuración). Obligatorio salvo animales comprados.', ejemplo: '1234' },
    { clave: 'idv', encabezado: 'IDV', obligatorio: false, ayuda: 'Identificación visual: color de chapeta, marca, etc.', ejemplo: 'Chapeta amarilla 12' },
    { clave: 'rfid', encabezado: 'RFID', obligatorio: false, ayuda: 'Código electrónico completo del chip (15 dígitos).', ejemplo: '' },
    { clave: 'nombre', encabezado: 'Nombre', obligatorio: false, ayuda: 'Opcional.', ejemplo: 'Lucero' },
    { clave: 'sexo', encabezado: 'Sexo', obligatorio: true, ayuda: 'M o H (también Macho o Hembra).', ejemplo: 'H' },
    { clave: 'fechaNacimiento', encabezado: 'Fecha de nacimiento', obligatorio: false, ayuda: 'DD/MM/AAAA.', ejemplo: '15/03/2024' },
    { clave: 'nacimientoEstimado', encabezado: 'Nacimiento estimado', obligatorio: false, ayuda: 'Sí si la fecha de nacimiento es aproximada.', ejemplo: 'No' },
    { clave: 'raza', encabezado: 'Raza', obligatorio: false, ayuda: 'Nombre de una raza del catálogo (por ejemplo Brahman, Cebú comercial).', ejemplo: 'Brahman' },
    { clave: 'cruce', encabezado: 'Cruce', obligatorio: false, ayuda: 'Texto libre para cruces.', ejemplo: '' },
    { clave: 'castrado', encabezado: 'Castrado', obligatorio: false, ayuda: 'Sí o No. Solo machos.', ejemplo: 'No' },
    { clave: 'origen', encabezado: 'Origen', obligatorio: true, ayuda: 'Nacido, Comprado o Inventario inicial.', ejemplo: 'Inventario inicial' },
    { clave: 'fechaIngreso', encabezado: 'Fecha de ingreso', obligatorio: true, ayuda: 'DD/MM/AAAA. Fecha en que el animal entró a la finca.', ejemplo: '01/12/2026' },
    { clave: 'pesoKg', encabezado: 'Peso de ingreso (kg)', obligatorio: false, ayuda: 'Se registra como pesaje en la fecha de ingreso (requiere IDE).', ejemplo: '320' },
    { clave: 'lote', encabezado: 'Lote', obligatorio: false, ayuda: 'Código de un lote activo de la finca.', ejemplo: '' },
  ],
  pesajes: [
    { clave: 'ide', encabezado: 'IDE', obligatorio: true, ayuda: 'IDE de un animal activo de la finca.', ejemplo: '1234' },
    { clave: 'fecha', encabezado: 'Fecha', obligatorio: true, ayuda: 'DD/MM/AAAA.', ejemplo: '10/12/2026' },
    { clave: 'kg', encabezado: 'Peso (kg)', obligatorio: true, ayuda: 'Kilogramos; se acepta coma decimal.', ejemplo: '345,5' },
    { clave: 'metodo', encabezado: 'Método', obligatorio: false, ayuda: 'Manual, Báscula o Cinta. Vacío = manual.', ejemplo: 'Báscula' },
  ],
};

export const MAX_FILAS_IMPORTACION = 5000;

/** Clave comparable: minúsculas, sin tildes, sin espacios ni signos. */
export function normalizarClave(s: string): string {
  return s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]/g, '');
}

/** Ubica cada columna por su encabezado (sin importar tildes, mayúsculas ni orden). */
export function mapearEncabezados(encabezados: readonly unknown[], tipo: TipoImportacion): { indices: Record<string, number>; faltantes: string[]; desconocidas: string[] } {
  const cols = COLUMNAS_IMPORTACION[tipo];
  const indices: Record<string, number> = {};
  const desconocidas: string[] = [];
  encabezados.forEach((e, i) => {
    const t = String(e ?? '').trim();
    if (!t) return;
    const c = cols.find((x) => normalizarClave(x.encabezado) === normalizarClave(t) || normalizarClave(x.clave) === normalizarClave(t));
    if (c && indices[c.clave] === undefined) indices[c.clave] = i;
    else desconocidas.push(t);
  });
  const faltantes = cols.filter((c) => c.obligatorio && indices[c.clave] === undefined).map((c) => c.encabezado);
  return { indices, faltantes, desconocidas };
}

const vacio = (v: unknown) => v === null || v === undefined || (typeof v === 'string' && v.trim() === '');
const texto = (v: unknown) => (vacio(v) ? null : (v instanceof Date ? v.toISOString().slice(0, 10) : String(v).trim()));

function fechaValida(a: number, m: number, d: number): string | null {
  const f = new Date(Date.UTC(a, m - 1, d));
  if (a < 1900 || a > 2200 || f.getUTCFullYear() !== a || f.getUTCMonth() !== m - 1 || f.getUTCDate() !== d) return null;
  return f.toISOString().slice(0, 10);
}

/** Fecha desde Excel (Date) o texto DD/MM/AAAA, D-M-AAAA o AAAA-MM-DD. Devuelve AAAA-MM-DD, null si vacía o 'invalida'. */
export function leerFecha(v: unknown): string | null | 'invalida' {
  if (vacio(v)) return null;
  if (v instanceof Date) return isNaN(v.getTime()) ? 'invalida' : fechaValida(v.getUTCFullYear(), v.getUTCMonth() + 1, v.getUTCDate()) ?? 'invalida';
  const t = String(v).trim();
  let m = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})$/.exec(t);
  if (m) return fechaValida(+m[3]!, +m[2]!, +m[1]!) ?? 'invalida';
  m = /^(\d{4})-(\d{2})-(\d{2})(T.*)?$/.exec(t);
  if (m) return fechaValida(+m[1]!, +m[2]!, +m[3]!) ?? 'invalida';
  return 'invalida';
}

/** Número con coma o punto decimal ("345,5", "345.5"). Rechaza separadores de miles ambiguos. */
export function leerNumero(v: unknown): number | null | 'invalido' {
  if (vacio(v)) return null;
  if (typeof v === 'number') return Number.isFinite(v) ? v : 'invalido';
  const t = String(v).trim().replace(/\s/g, '');
  if (!/^\d+([.,]\d+)?$/.test(t)) return 'invalido';
  return Number(t.replace(',', '.'));
}

export function leerSiNo(v: unknown): boolean | null | 'invalido' {
  if (vacio(v)) return null;
  if (typeof v === 'boolean') return v;
  const k = normalizarClave(String(v));
  if (['si', 's', 'x', '1', 'true', 'verdadero'].includes(k)) return true;
  if (['no', 'n', '0', 'false', 'falso'].includes(k)) return false;
  return 'invalido';
}

const SEXOS: Record<string, 'M' | 'H'> = { m: 'M', macho: 'M', h: 'H', hembra: 'H' };
const ORIGENES: Record<string, 'nacido' | 'comprado' | 'inventario_inicial'> = { nacido: 'nacido', nacida: 'nacido', comprado: 'comprado', comprada: 'comprado', compra: 'comprado', inventarioinicial: 'inventario_inicial', inventario: 'inventario_inicial' };
const METODOS: Record<string, 'manual' | 'bascula' | 'cinta'> = { manual: 'manual', bascula: 'bascula', cinta: 'cinta' };

export interface AnimalImportado {
  ide: string | null; idv: string | null; rfid: string | null; nombre: string | null; sexo: 'M' | 'H';
  fechaNacimiento: string | null; fechaNacimientoEstimada: boolean; raza: string | null; cruce: string | null; castrado: boolean | null;
  origen: 'nacido' | 'comprado' | 'inventario_inicial'; fechaIngreso: string; pesoKg: number | null; lote: string | null;
}
export interface PesajeImportado { ide: string; fecha: string; kg: number; metodo: 'manual' | 'bascula' | 'cinta' }

export function validarFilaAnimal(c: Record<string, unknown>, o: { hoy: string; ide: ConfigIde }): { datos: AnimalImportado | null; errores: string[] } {
  const errores: string[] = [];
  const ide = texto(c.ide);
  if (ide) { const e = validarIde(ide, o.ide); if (e) errores.push(`IDE: ${e}`); }
  const rfid = texto(c.rfid)?.replace(/\s+/g, '') ?? null;
  if (rfid) { const e = validarRfid(rfid); if (e) errores.push(e); }
  const sexoT = texto(c.sexo);
  const sexo = sexoT ? SEXOS[normalizarClave(sexoT)] : undefined;
  if (!sexoT) errores.push('Sexo: obligatorio (M o H).'); else if (!sexo) errores.push(`Sexo: "${sexoT}" no es válido (M o H).`);
  const origenT = texto(c.origen);
  const origen = origenT ? ORIGENES[normalizarClave(origenT)] : undefined;
  if (!origenT) errores.push('Origen: obligatorio.'); else if (!origen) errores.push(`Origen: "${origenT}" no es válido (Nacido, Comprado o Inventario inicial).`);
  if (!ide && origen && origen !== 'comprado') errores.push('IDE: obligatorio. Solo los animales comprados pueden quedar sin IDE temporalmente.');
  const fn = leerFecha(c.fechaNacimiento);
  if (fn === 'invalida') errores.push('Fecha de nacimiento: use DD/MM/AAAA.');
  const fi = leerFecha(c.fechaIngreso);
  if (fi === null) errores.push('Fecha de ingreso: obligatoria.'); else if (fi === 'invalida') errores.push('Fecha de ingreso: use DD/MM/AAAA.');
  else if (fi > o.hoy) errores.push('Fecha de ingreso: no puede estar en el futuro.');
  if (fn && fn !== 'invalida' && fi && fi !== 'invalida' && fn > fi) errores.push('La fecha de nacimiento es posterior a la de ingreso.');
  const est = leerSiNo(c.nacimientoEstimado);
  if (est === 'invalido') errores.push('Nacimiento estimado: use Sí o No.');
  const cast = leerSiNo(c.castrado);
  if (cast === 'invalido') errores.push('Castrado: use Sí o No.');
  if (cast === true && sexo === 'H') errores.push('Castrado: solo los machos pueden marcarse como castrados.');
  const peso = leerNumero(c.pesoKg);
  if (peso === 'invalido') errores.push('Peso de ingreso: número en kg (por ejemplo 320 o 320,5).');
  else if (peso !== null && (peso <= 0 || peso > 2000)) errores.push('Peso de ingreso: debe estar entre 0 y 2.000 kg.');
  if (peso !== null && peso !== 'invalido' && !ide) errores.push('Peso de ingreso: requiere IDE para registrarse como pesaje.');
  for (const [k, max] of [['idv', 120], ['nombre', 80], ['cruce', 120], ['raza', 80], ['lote', 40]] as const) {
    const t = texto(c[k]);
    if (t && t.length > max) errores.push(`${COLUMNAS_IMPORTACION.animales.find((x) => x.clave === k)!.encabezado}: máximo ${max} caracteres.`);
  }
  if (errores.length) return { datos: null, errores };
  return {
    errores,
    datos: {
      ide: ide ? normalizarIde(ide) : null, idv: texto(c.idv), rfid, nombre: texto(c.nombre), sexo: sexo!, fechaNacimiento: (fn as string | null),
      fechaNacimientoEstimada: est === true, raza: texto(c.raza), cruce: texto(c.cruce), castrado: cast as boolean | null, origen: origen!,
      fechaIngreso: fi as string, pesoKg: peso as number | null, lote: texto(c.lote),
    },
  };
}

export function validarFilaPesaje(c: Record<string, unknown>, o: { hoy: string }): { datos: PesajeImportado | null; errores: string[] } {
  const errores: string[] = [];
  const ide = texto(c.ide);
  if (!ide) errores.push('IDE: obligatorio.');
  const f = leerFecha(c.fecha);
  if (f === null) errores.push('Fecha: obligatoria.'); else if (f === 'invalida') errores.push('Fecha: use DD/MM/AAAA.'); else if (f > o.hoy) errores.push('Fecha: no puede estar en el futuro.');
  const kg = leerNumero(c.kg);
  if (kg === null) errores.push('Peso: obligatorio.'); else if (kg === 'invalido') errores.push('Peso: número en kg (por ejemplo 345 o 345,5).');
  else if (kg <= 0 || kg > 2000) errores.push('Peso: debe estar entre 0 y 2.000 kg.');
  const mt = texto(c.metodo);
  const metodo = mt ? METODOS[normalizarClave(mt)] : 'manual';
  if (!metodo) errores.push(`Método: "${mt}" no es válido (Manual, Báscula o Cinta).`);
  if (errores.length) return { datos: null, errores };
  return { errores, datos: { ide: normalizarIde(ide!), fecha: f as string, kg: kg as number, metodo: metodo! } };
}

/** CSV con separador ";" o "," (se detecta en el encabezado), comillas dobles y BOM. */
export function parsearCsv(contenido: string): string[][] {
  const t = contenido.replace(/^﻿/, '');
  const primera = t.split(/\r?\n/, 1)[0] ?? '';
  const sep = (primera.match(/;/g)?.length ?? 0) >= (primera.match(/,/g)?.length ?? 0) ? ';' : ',';
  const filas: string[][] = [];
  let fila: string[] = []; let campo = ''; let comillas = false;
  for (let i = 0; i < t.length; i++) {
    const ch = t[i];
    if (comillas) {
      if (ch === '"' && t[i + 1] === '"') { campo += '"'; i++; }
      else if (ch === '"') comillas = false;
      else campo += ch;
    } else if (ch === '"') comillas = true;
    else if (ch === sep) { fila.push(campo); campo = ''; }
    else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && t[i + 1] === '\n') i++;
      fila.push(campo); filas.push(fila); fila = []; campo = '';
    } else campo += ch;
  }
  if (campo !== '' || fila.length) { fila.push(campo); filas.push(fila); }
  return filas.filter((f) => f.some((x) => x.trim() !== ''));
}
