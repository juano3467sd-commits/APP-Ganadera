/**
 * Alertas y tareas (§16, §21.3). Catálogo de tipos de alerta, reglas de visibilidad y de estados.
 * Una alerta avisa; una tarea es trabajo asignado a una persona (puede nacer de una alerta).
 * Nada se ejecuta solo: ninguna alerta mueve animales ni aprueba operaciones.
 */
import type { Permiso } from './permisos';

export const CATEGORIAS_ALERTA = ['reproduccion', 'ceba', 'sanidad', 'alimentacion', 'potreros', 'movimientos', 'finanzas_inventarios', 'tareas', 'cambios_sensibles', 'calidad_datos'] as const;
export type CategoriaAlerta = (typeof CATEGORIAS_ALERTA)[number];
export const NOMBRE_CATEGORIA_ALERTA: Record<CategoriaAlerta, string> = {
  reproduccion: 'Reproducción', ceba: 'Ceba', sanidad: 'Sanidad', alimentacion: 'Alimentación', potreros: 'Potreros', movimientos: 'Movimientos',
  finanzas_inventarios: 'Finanzas e inventarios', tareas: 'Tareas', cambios_sensibles: 'Cambios sensibles', calidad_datos: 'Calidad de datos',
};
export const PRIORIDADES = ['critica', 'importante', 'informativa'] as const;
export type Prioridad = (typeof PRIORIDADES)[number];
export const NOMBRE_PRIORIDAD: Record<Prioridad, string> = { critica: 'Crítica', importante: 'Importante', informativa: 'Informativa' };

/**
 * Función: a quién (además de la dirección) le corresponde ver la alerta general.
 * 'tecnica' = veterinario (quien edita protocolos); 'direccion' = solo dirección; 'finanzas' y 'auditoria' exigen ese permiso;
 * 'calidad' = solo quien ve la calidad de datos (propietario y administradores, §24.1).
 */
export type FuncionAlerta = 'tecnica' | 'direccion' | 'finanzas' | 'auditoria' | 'calidad';

export interface TipoAlerta {
  tipo: string; categoria: CategoriaAlerta; prioridad: Prioridad; funcion: FuncionAlerta; nombre: string;
  /** Obligatoria: no se puede desactivar (§16: alertas críticas obligatorias). */
  obligatoria: boolean;
  /** Días de anticipación o de espera, configurables por finca; null si no aplica. */
  anticipacion: number | null; anticipacionTexto: string | null;
}
const t = (tipo: string, categoria: CategoriaAlerta, prioridad: Prioridad, funcion: FuncionAlerta, nombre: string, anticipacion: number | null = null, anticipacionTexto: string | null = null): TipoAlerta =>
  ({ tipo, categoria, prioridad, funcion, nombre, obligatoria: prioridad === 'critica', anticipacion, anticipacionTexto });

export const TIPOS_ALERTA: readonly TipoAlerta[] = [
  t('parto_proximo', 'reproduccion', 'importante', 'tecnica', 'Parto probable cercano', 7, 'Días antes de la fecha probable'),
  t('parto_vencido', 'reproduccion', 'importante', 'tecnica', 'Fecha probable de parto pasada sin parto registrado'),
  t('diagnostico_pendiente', 'reproduccion', 'informativa', 'tecnica', 'Diagnóstico de preñez pendiente'),
  t('destete_vencido', 'reproduccion', 'informativa', 'tecnica', 'Destete sugerido vencido'),
  t('gdp_baja', 'ceba', 'importante', 'direccion', 'Animal en ceba con GDP baja'),
  t('ceba_sin_pesaje', 'ceba', 'informativa', 'direccion', 'Animal en ceba sin pesaje reciente', 45, 'Días sin pesaje'),
  t('enfermedad_activa', 'sanidad', 'critica', 'tecnica', 'Enfermedad activa sin resolver'),
  t('tratamiento_termina', 'sanidad', 'informativa', 'tecnica', 'Tratamiento que termina pronto', 2, 'Días antes del fin'),
  t('cuarentena_vencida', 'sanidad', 'importante', 'tecnica', 'Cuarentena con salida prevista vencida'),
  t('alimento_agotado', 'alimentacion', 'critica', 'direccion', 'Alimento o suplemento agotado'),
  t('insumo_agotado', 'finanzas_inventarios', 'critica', 'direccion', 'Insumo agotado'),
  t('stock_bajo', 'finanzas_inventarios', 'importante', 'direccion', 'Insumo en o bajo el stock mínimo'),
  t('venta_programada_vencida', 'finanzas_inventarios', 'importante', 'finanzas', 'Venta programada con fecha pasada'),
  t('potrero_sobrecarga', 'potreros', 'importante', 'direccion', 'Potrero por encima de su capacidad'),
  t('rotacion_vencida', 'potreros', 'importante', 'direccion', 'Rotación sugerida vencida'),
  t('movimiento_por_aprobar', 'movimientos', 'importante', 'direccion', 'Solicitud de movimiento sin aprobar', 1, 'Días de espera'),
  t('movimiento_por_ejecutar', 'movimientos', 'importante', 'direccion', 'Movimiento aprobado sin ejecutar', 1, 'Días de espera'),
  t('tarea_vencida', 'tareas', 'importante', 'direccion', 'Tarea vencida sin resolver'),
  t('cambio_sensible', 'cambios_sensibles', 'informativa', 'auditoria', 'Cambio sensible registrado', 7, 'Días hacia atrás'),
  t('calidad_error_critico', 'calidad_datos', 'critica', 'calidad', 'Error crítico de calidad de datos'),
  { ...t('calidad_informe_disponible', 'calidad_datos', 'informativa', 'calidad', 'Informe de calidad de datos disponible (cada 14 días)'), obligatoria: true },
];
export const TIPO_ALERTA: Record<string, TipoAlerta> = Object.fromEntries(TIPOS_ALERTA.map((x) => [x.tipo, x]));

/** Configuración de una finca: una alerta obligatoria no se puede desactivar. */
export function validarConfiguracionAlerta(tipo: string, activa: boolean, anticipacion: number | null): string | null {
  const x = TIPO_ALERTA[tipo];
  if (!x) return 'Tipo de alerta desconocido.';
  if (!activa && x.obligatoria) return `La alerta "${x.nombre}" es crítica y obligatoria: no se puede desactivar.`;
  if (anticipacion !== null && (x.anticipacion === null || !Number.isInteger(anticipacion) || anticipacion < 0 || anticipacion > 365)) {
    return x.anticipacion === null ? 'Esta alerta no usa días de anticipación.' : 'La anticipación debe ser un número entero de 0 a 365 días.';
  }
  return null;
}

/** ¿Puede esta persona ver una alerta? Ver no autoriza a resolver (§16). */
export function puedeVerAlerta(permisos: Iterable<Permiso | string>, usuarioId: string, a: { funcion: FuncionAlerta; destinatarioId: string | null }): boolean {
  const p = new Set(permisos);
  if (!p.has('alertas_tareas:leer')) return false;
  if (a.funcion === 'calidad') return p.has('calidad_datos:leer');
  if (a.destinatarioId === usuarioId) return true;
  if (a.funcion === 'finanzas') return p.has('alertas_tareas:editar') && p.has('finanzas:leer');
  if (a.funcion === 'auditoria') return p.has('alertas_tareas:editar') && p.has('auditoria:leer');
  if (p.has('alertas_tareas:editar')) return true;
  return a.funcion === 'tecnica' && p.has('protocolos:editar');
}

export const ESTADOS_ALERTA = ['pendiente', 'vista', 'en_proceso', 'resuelta', 'descartada'] as const;
export type EstadoAlerta = (typeof ESTADOS_ALERTA)[number];
export const ESTADOS_ABIERTOS: readonly EstadoAlerta[] = ['pendiente', 'vista', 'en_proceso'];

/**
 * Transición de estado de una alerta. Marcar "vista" lo puede cualquiera que la vea; atenderla, resolverla o
 * descartarla exige `alertas_tareas:editar` o ser su destinatario. Descartar y resolver piden motivo.
 */
export function transicionAlerta(actual: EstadoAlerta, nuevo: EstadoAlerta, o: { puedeGestionar: boolean; motivo?: string | null }): string | null {
  if (!ESTADOS_ABIERTOS.includes(actual)) return 'La alerta ya está cerrada.';
  if (nuevo === actual) return 'La alerta ya está en ese estado.';
  if (nuevo === 'pendiente') return 'Una alerta no vuelve a pendiente.';
  if (nuevo === 'vista') return actual === 'pendiente' ? null : 'La alerta ya fue vista.';
  if (!o.puedeGestionar) return 'Puede ver esta alerta, pero no tiene autorización para atenderla o cerrarla.';
  if ((nuevo === 'resuelta' || nuevo === 'descartada') && (!o.motivo || o.motivo.trim().length < 3)) return 'Indique cómo se resolvió o por qué se descarta.';
  return null;
}

export const ESTADOS_TAREA = ['pendiente', 'en_proceso', 'resuelta', 'descartada'] as const;
export type EstadoTarea = (typeof ESTADOS_TAREA)[number];
/**
 * Transición de una tarea: el responsable la inicia y la resuelve; quien gestiona tareas (dirección) además la descarta.
 * Resolver o descartar exige una nota.
 */
export function transicionTarea(actual: EstadoTarea, nuevo: EstadoTarea, o: { esResponsable: boolean; puedeGestionar: boolean; nota?: string | null }): string | null {
  if (actual === 'resuelta' || actual === 'descartada') return 'La tarea ya está cerrada.';
  if (nuevo === actual || nuevo === 'pendiente') return 'Cambio de estado no válido.';
  if (nuevo === 'descartada' && !o.puedeGestionar) return 'Solo quien gestiona las tareas puede descartarlas.';
  if (!o.esResponsable && !o.puedeGestionar) return 'Solo el responsable o quien gestiona las tareas puede cambiar su estado.';
  if ((nuevo === 'resuelta' || nuevo === 'descartada') && (!o.nota || o.nota.trim().length < 3)) return 'Agregue una nota de cierre.';
  return null;
}
