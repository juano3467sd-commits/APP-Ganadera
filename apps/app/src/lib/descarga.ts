/**
 * Descarga de una finca para trabajar sin conexión (§19): lo que la persona necesita en campo según sus permisos
 * (animales, lotes, potreros, catálogos, protocolos, tareas y fichas de los animales activos). Lee a través del cliente,
 * así queda en la copia local etiquetada por finca; al revocar el acceso, la copia de esa finca se purga.
 */
import type { ClienteApi, Me } from './api';

const MAX_FICHAS = 2000;

export async function descargarFinca(api: ClienteApi, me: Me, fincaId: string, progreso: (hechas: number, total: number) => void): Promise<{ leidas: number; fallidas: number; fichas: number; fichasOmitidas: number }> {
  const f = me.fincas.find((x) => x.id === fincaId);
  if (!f) throw new Error('Finca no autorizada.');
  const p = new Set(f.permisos);
  const tiene = (x: string) => p.has(x);
  const rutas = [`/fincas/${fincaId}`];
  if (tiene('animales:leer')) rutas.push(`/fincas/${fincaId}/animales?estado=activo`);
  if (tiene('potreros_lotes:leer')) rutas.push(`/fincas/${fincaId}/lotes`, `/fincas/${fincaId}/potreros`);
  if (tiene('sanidad:leer')) rutas.push(`/fincas/${fincaId}/productos-veterinarios`, `/fincas/${fincaId}/protocolos-sanitarios`, `/fincas/${fincaId}/cuarentenas`);
  if (tiene('alimentacion:leer')) rutas.push(`/fincas/${fincaId}/alimentos`, `/fincas/${fincaId}/protocolos-alimentarios`);
  if (tiene('reproduccion:leer')) rutas.push(`/fincas/${fincaId}/reproduccion/agenda?dias=60`, `/fincas/${fincaId}/montas-grupales`);
  if (tiene('movimientos:leer')) rutas.push(`/fincas/${fincaId}/movimientos?estado=pendientes`);
  if (tiene('alertas_tareas:leer')) rutas.push(`/fincas/${fincaId}/tareas?estado=abiertas`, `/fincas/${fincaId}/alertas?estado=abiertas`);
  rutas.push(`/cuentas/${f.cuentaId}/razas`);
  let hechas = 0; let fallidas = 0;
  const total0 = rutas.length;
  const leer = async (r: string) => { try { return await api.get<unknown>(r); } catch { fallidas++; return null; } finally { hechas++; } };
  const res = new Map<string, unknown>();
  for (const r of rutas) { res.set(r, await leer(r)); progreso(hechas, total0); }
  // Fichas de los animales activos y detalle de los lotes (de a 4 en paralelo)
  const animales = (res.get(`/fincas/${fincaId}/animales?estado=activo`) as { id: string }[] | null) ?? [];
  const lotes = (res.get(`/fincas/${fincaId}/lotes`) as { id: string }[] | null) ?? [];
  const extra = [...lotes.map((l) => `/lotes/${l.id}`), ...animales.slice(0, MAX_FICHAS).map((a) => `/animales/${a.id}`)];
  const total = total0 + extra.length;
  for (let i = 0; i < extra.length; i += 4) {
    await Promise.all(extra.slice(i, i + 4).map(leer));
    progreso(hechas, total);
  }
  return { leidas: hechas - fallidas, fallidas, fichas: Math.min(animales.length, MAX_FICHAS), fichasOmitidas: Math.max(0, animales.length - MAX_FICHAS) };
}
