export interface Animal {
  id: string; fincaId: string; ide: string | null; idv: string | null; rfid: string | null; nombre: string | null;
  sexo: 'M' | 'H'; fechaNacimiento: string | null; fechaNacimientoEstimada: boolean; razaId: string | null; cruce: string | null;
  castrado: boolean; origen: string; fechaIngreso: string; estado: string; estadoMotivo: string | null; version: number;
  categoria: string; categoriaNombre: string;
  ultimoPeso: { kg: number; arrobas: number; fecha: string } | null;
  gdp: { acumulada: number; periodo: number | null } | null; gdpLimitacion: string | null;
}
export interface EventoHistorial {
  id: string; tipo: string; ocurridoEn: string; registradoEn: string; sincronizadoEn: string; datos: Record<string, unknown>;
  kg: number | null; corregido: boolean; corrigeEventoId: string | null; motivo: string | null;
}
export interface FichaAnimal extends Animal {
  madre: { id: string; ide: string | null } | null; padre: { id: string; ide: string | null } | null;
  padreExterno: { id: string; nombre: string; tipo: string } | null; ubicacion: Ubicacion | null; historial: EventoHistorial[];
}

export interface Ubicacion { loteId: string; loteCodigo: string; loteNombre: string; desde: string; potreroId: string | null; potreroCodigo: string | null; potreroNombre: string | null }
export interface Carga { animales: number; animalesConPeso: number; ugg: number | null; uggParcial: boolean }
export interface Capacidad { maximo: number; unidad: 'ugg' | 'animales'; actual: number | null; porcentaje: number | null; excede: boolean; limitacion: string | null }
export interface Rotacion { situacion: 'ocupado' | 'descanso' | 'disponible' | 'mantenimiento' | 'inactivo'; salidaSugerida: string | null; disponibleDesde: string | null; diasEnSituacion: number | null; vencida: boolean; explicacion: string }
export interface Potrero {
  id: string; fincaId: string; codigo: string; nombre: string; areaHa: number | null; tipoPasto: string | null;
  metodoCapacidad: 'ugg_ha' | 'ha_animal' | 'animales' | null; capacidadValor: number | null; diasOcupacion: number | null; diasDescanso: number | null;
  estado: 'activo' | 'mantenimiento' | 'inactivo'; observaciones: string | null; version: number;
  loteActual: { id: string; codigo: string; nombre: string; entrada: string } | null;
  carga: Carga; capacidad: Capacidad | null; capacidadLimitacion: string | null; rotacion: Rotacion;
  ultimoAforo: { id: string; fecha: string; resultados: ResultadoAforo } | null;
}
export interface ResultadoAforo { forrajeVerdeKgM2: number; materiaSecaKgHa: number; ofertaKgMs: number; consumoUggKgMsDia: number; uggDia: number; capacidadUgg: number | null; duracionDias: number | null; advertencias: string[]; uggLote?: number | null; uggLoteParcial?: boolean | null }
export interface DetallePotrero extends Potrero {
  ocupaciones: { id: string; loteId: string; loteCodigo: string; entrada: string; salida: string | null; dias: number; animalesEntrada: number; descansoPrevioDias: number | null }[];
  mantenimientos: { id: string; tipo: string; descripcion: string | null; fechaProgramada: string; fechaRealizada: string | null; responsable: string | null; estado: string; observaciones: string | null; version: number }[];
  aforos: { id: string; fecha: string; muestrasKg: number[]; areaMarcoM2: number; porcentajeMs: number; porcentajeUtilizacion: number; resultados: ResultadoAforo; observaciones: string | null }[];
}
export interface Lote {
  id: string; fincaId: string; codigo: string; nombre: string; sistema: string; estado: 'activo' | 'cerrado';
  cerradoEn: string | null; cerradoMotivo: string | null; observaciones: string | null; version: number;
  potrero: { id: string; codigo: string; nombre: string; entrada: string } | null; carga: Carga; pesoPromedioKg: number | null;
}
export interface RelacionLote { loteId: string; codigo: string; tipo: string; ocurridoEn: string }
export interface DetalleLote extends Lote {
  animales: { id: string; ide: string | null; idv: string | null; sexo: string; desde: string; ultimoPesoKg: number | null; gdpAcumulada: number | null }[];
  indicadores: { machos: number; hembras: number; conPeso: number; conGdp: number; gdpPromedio: number | null; gdpLimitacion: string | null };
  origenes: RelacionLote[]; derivados: RelacionLote[];
  ocupaciones: { potreroId: string; potreroCodigo: string; entrada: string; salida: string | null }[];
}

export interface Persona { id: string; nombre: string }
export interface Movimiento {
  id: string; fincaId: string; tipo: 'cambio_lote' | 'cambio_potrero' | 'salida_potrero' | 'retiro_lote' | 'traslado_finca';
  modalidad: 'solicitud' | 'directa'; estado: 'solicitado' | 'aprobado' | 'ejecutado' | 'rechazado' | 'cancelado'; version: number;
  loteOrigen: { id: string; codigo: string } | null; loteCompleto: boolean; loteDestino: { id: string; codigo: string } | null;
  potreroDestino: { id: string; codigo: string } | null; fincaDestino: { id: string; nombre: string } | null;
  motivoTipo: string; motivo: string | null; fechaPrevista: string | null; ocurridoEn: string | null; registradoEn: string; sincronizadoEn: string;
  solicitante: Persona; aprobador: Persona | null; aprobadoEn: string | null; autoaprobacion: boolean;
  ejecutor: Persona | null; ejecutadoEn: string | null; cerradoPor: Persona | null; cierreMotivo: string | null;
  advertenciasConfirmadas: string[]; animales: { id: string; ide: string | null; loteOrigenCodigo: string | null }[];
}
export interface Cuarentena {
  id: string; animalId: string; ide: string | null; fincaId: string; motivo: string; ingreso: string; ubicacion: string | null; responsable: string | null;
  salidaPrevista: string | null; estado: 'activa' | 'cerrada'; salidaEn: string | null; salidaObservaciones: string | null; version: number;
  seguimiento: { id: string; fecha: string; nota: string }[];
}
