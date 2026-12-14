// Web: localStorage (la web es principalmente en línea, D-003; la copia ayuda ante cortes breves). Si se llena, no guarda.
import type { AlmacenCopia } from './copia-tipos';
type Mapa = Record<string, { f: string | null; j: string; t: string }>;
const clave = (u: string) => `ganadera.copia.${u}`;
const leer = (u: string): Mapa => JSON.parse(globalThis.localStorage?.getItem(clave(u)) ?? '{}');
const escribir = (u: string, m: Mapa) => { try { globalThis.localStorage?.setItem(clave(u), JSON.stringify(m)); } catch { /* sin espacio: se omite */ } };
export const almacenCopia: AlmacenCopia = {
  async obtener(u, ruta) { const e = leer(u)[ruta]; return e ? { json: e.j, guardadoEn: e.t } : null; },
  async guardar(u, ruta, fincaId, json) { const m = leer(u); m[ruta] = { f: fincaId, j: json, t: new Date().toISOString() }; escribir(u, m); },
  async purgar(u, vigentes) {
    if (vigentes === null) { const n = Object.keys(leer(u)).length; globalThis.localStorage?.removeItem(clave(u)); return n; }
    const m = leer(u); let n = 0;
    for (const [k, e] of Object.entries(m)) if (e.f && !vigentes.includes(e.f)) { delete m[k]; n++; }
    escribir(u, m); return n;
  },
  async resumen(u) {
    const r = new Map<string | null, { registros: number; bytes: number; ultima: string }>();
    for (const e of Object.values(leer(u))) {
      const x = r.get(e.f) ?? { registros: 0, bytes: 0, ultima: '' };
      r.set(e.f, { registros: x.registros + 1, bytes: x.bytes + e.j.length, ultima: e.t > x.ultima ? e.t : x.ultima });
    }
    return [...r.entries()].map(([fincaId, x]) => ({ fincaId, ...x }));
  },
};
