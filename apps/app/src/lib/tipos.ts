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

// ------------------------------------------------------------ Sanidad (§11)
export interface MedicamentoSanitario {
  nombreComercial: string; principioActivo: string | null; presentacion: string | null; dosis: string | null; via: string | null;
  loteProducto: string | null; vencimiento: string | null; retiroCarneDias: number; retiroLecheDias: number; costoCentavos?: number | null;
}
export interface RegistroSanitario {
  id: string; fincaId: string; tipo: string; alcance: 'individual' | 'lote' | 'seleccion'; lote: { id: string; codigo: string } | null;
  protocolo: { id: string; nombre: string } | null; ocurridoEn: string; diaAplicacion: string; registradoEn: string; sincronizadoEn: string;
  autor: Persona; responsable: string | null; profesional: string | null; diagnostico: string | null; observaciones: string | null;
  fechaFinTratamiento: string | null; finalizadoEn: string | null; estado: 'vigente' | 'anulado'; anulacionMotivo: string | null; version: number;
  advertencias: string[]; medicamentos: MedicamentoSanitario[]; retiroCarneHasta: string | null; retiroLecheHasta: string | null;
  animales: { id: string; ide: string | null }[]; totalAnimales: number;
}
export interface ProductoVeterinario {
  id: string; nombreComercial: string; principioActivo: string | null; presentacion: string | null; via: string | null;
  retiroCarneDias: number; retiroLecheDias: number; activo: boolean; version: number;
}
export interface ProtocoloSanitario {
  id: string; fincaId: string; nombre: string; tipo: string; activo: boolean; version: number; frecuenciaDias: number | null; indicaciones: string | null;
  criterios: { sexo?: 'M' | 'H' | null; categorias?: string[] | null; edadMinMeses?: number | null; edadMaxMeses?: number | null; sistemas?: string[] | null };
  productos: Partial<MedicamentoSanitario>[];
}
export interface Enfermedad {
  id: string; animalId: string; nombre: string; estado: 'sospechada' | 'confirmada' | 'descartada' | 'resuelta'; detectadaEn: string;
  confirmadaEn: string | null; cerradaEn: string | null; observaciones: string | null; registroId: string | null; version: number;
}
export interface Restricciones { hoy: string; restringido: boolean; restricciones: { tipo: string; mensaje: string; hasta: string | null; referenciaId: string }[] }
export interface Candidatos {
  hoy: string; excluidos: number; sinFechaNacimiento: number;
  animales: { id: string; ide: string | null; categoria: string; loteCodigo: string | null; ultimaAplicacion: string | null; proximaFecha: string | null; pendiente: boolean }[];
}

// ------------------------------------------------------------ Cría y reproducción (§9)
export interface ResumenRepro {
  estado: 'sin_registros' | 'vacia' | 'servida' | 'prenada' | 'dudosa'; partos: number; abortos: number; ultimoParto: string | null;
  serviciosCiclo: number; ultimoServicio: string | null; servicioConcepcion: string | null; fechaProbableParto: string | null;
  diasAbiertos: number | null; diasAbiertosCerrados: boolean; enLactancia: boolean;
}
export interface EventoReproductivo {
  id: string; animalId: string; tipo: string; ocurridoEn: string; dia: string; registradoEn: string; autor: string; estado: 'vigente' | 'anulado';
  anulacionMotivo: string | null; tecnico: string | null; observaciones: string | null; metodo: string | null;
  toro: { id: string; nombre: string; externo: boolean } | null; loteSemen: string | null; resultado: string | null; metodoDiagnostico: string | null;
  diasGestacion: number | null; fechaProbableParto: string | null; tipoParto: string | null; dificultad: number | null; causa: string | null;
  pesoKg: number | null; valor: number | null;
  crias: { numero: number; sexo: string; vivo: boolean; pesoNacerKg: number | null; criaId: string | null; ide: string | null }[];
}
export interface FichaRepro { resumen: ResumenRepro | null; eventos: EventoReproductivo[]; crias: { id: string; ide: string | null; sexo: string; fechaNacimiento: string | null; estado: string }[] }
export interface ReproductorExterno { id: string; tipo: 'toro' | 'semen'; nombre: string; codigo: string | null; proveedor: string | null }
export interface ItemAgenda { animalId: string; ide: string | null; fecha: string | null; detalle: string; vencido: boolean }
export interface AgendaRepro { hoy: string; partos: ItemAgenda[]; diagnosticos: ItemAgenda[]; destetes: ItemAgenda[]; vaciasLargo: ItemAgenda[]; protocolo: ItemAgenda[] }
export interface IndicadorRepro { valor: number | null; n: number; unidad: string; limitacion: string | null; formula: string }
export interface IndicadoresRepro {
  periodo: { desde: string; hasta: string }; gestacionDias: number;
  tasaPrenez: IndicadorRepro; tasaNatalidad: IndicadorRepro; abortos: IndicadorRepro; intervaloEntrePartos: IndicadorRepro; diasAbiertos: IndicadorRepro;
  serviciosPorConcepcion: IndicadorRepro; edadPrimerServicio: IndicadorRepro; edadPrimerParto: IndicadorRepro; pesoAlNacer: IndicadorRepro;
  pesoAlDestete: IndicadorRepro; mortalidadPredestete: IndicadorRepro; kgDestetadosPorHembra: IndicadorRepro;
  toros: { toro: string; nombre: string; servicios: number; prenadas: number; crias: number; tasaPrenez: number | null }[];
}
export interface MontaGrupal { id: string; lote: { id: string; codigo: string }; toro: { id: string; nombre: string; externo: boolean } | null; desde: string; hasta: string | null; version: number }
export interface ProtocoloReproductivo { id: string; nombre: string; pasos: { dia: number; accion: string }[]; indicaciones: string | null; activo: boolean }

// ---------- Ceba (§10) ----------
export interface PesoFecha { fecha: string; kg: number }
export interface AnalisisCeba {
  diasEnCeba: number; pesoEntrada: PesoFecha | null; ultimoPeso: PesoFecha | null; ultimoPesoArrobas: number | null; gananciaKg: number | null;
  gdp: { acumulada: number; periodo: number | null } | null; gdpLimitacion: string | null; clase: { codigo: string; nombre: string } | null;
  proyeccion: { estado: string; diasParaObjetivo: number | null; fechaProyectada: string | null; pesoEnFechaObjetivo: number | null; aTiempo: boolean | null; limitacion: string | null };
  alcanzaPesoMinimoVenta: boolean | null; diasDesdeUltimoPesaje: number | null; sugerencias: string[];
}
export interface CicloCeba {
  id: string; animalId: string; ide: string | null; sexo: string; estadoAnimal: string; fechaIngreso: string; origen: string; sistemaAlimentacion: string;
  pesoObjetivoKg: number | null; fechaObjetivo: string | null; pesoMinimoVentaKg: number | null; observaciones: string | null; estado: string;
  cerradoEn: string | null; motivoCierre: string | null; detalleCierre: string | null; version: number; analisis: AnalisisCeba;
  frenteAlLote: { kgDia: number; porcentaje: number | null } | null; precioCompraCentavos: number | null; valorEstimadoCentavos: number | null;
}
export interface ClaseGdp { codigo: string; nombre: string; minExclusivo: number | null; maxInclusivo: number | null }
export interface FichaCeba { activo: CicloCeba | null; anteriores: CicloCeba[]; clases: ClaseGdp[] }
export interface PrecioMercado { id: string; fecha: string; precioKgCentavos: number; moneda: string; fuente: string; categoria: string | null }
export interface ResumenLoteCeba { n: number; nConGdp: number; gdpPromedio: number | null; pesoPromedio: number | null; porClase: Record<string, number>; limitacion: string | null; sugerencia: string | null }
export interface CebaFinca {
  clases: ClaseGdp[]; hoy: string; precioMercado: PrecioMercado | null; verFinanzas: boolean;
  lotes: { lote: { id: string; codigo: string; nombre: string } | null; resumen: ResumenLoteCeba; animales: CicloCeba[] }[];
}

// ---------- Alimentación y suplementación (§12) ----------
export interface Alimento { id: string; nombre: string; tipo: string; unidad: string; costoUnitarioCentavos: number | null; activo: boolean; version: number }
export interface FilaPlanReal { alimentoId: string; planificado: number | null; real: number; diferencia: number | null; porcentaje: number | null; costoRealCentavos: number | null; limitacion: string | null }
export interface ProtocoloAlimentario {
  id: string; nombre: string; sistema: string | null; categorias: string[]; pesoMinKg: number | null; pesoMaxKg: number | null;
  objetivo: string | null; duracionDias: number | null; condicionesCambio: string | null; observaciones: string | null; activo: boolean; creadoEn: string;
  items: { numero: number; alimentoId: string; alimento: string; unidad: string; cantidad: number; frecuencia: string; metodo: string; observaciones: string | null }[];
  animalesVigentes: { id: string; ide: string | null }[];
  comparacion: { desde: string; hasta: string; diasAnimal: number; filas: FilaPlanReal[]; gdp: { valor: number | null; n: number; total: number; limitacion: string | null } };
}
export interface RegistroAlimentacion {
  id: string; dia: string; ocurridoEn: string; alcance: string; lote: string | null; alimento: string; unidad: string; cantidadTotal: number;
  animales: number; protocolo: string | null; costoCentavos: number | null; observaciones: string | null; estado: string; anulacionMotivo: string | null; autor: string; autorId: string;
}
export interface FichaAlimentacion {
  actual: { protocoloId: string; protocolo: string; desde: string; motivo: string; autor: string } | null;
  historial: { protocolo: string; desde: string; hasta: string | null; motivo: string; autor: string }[];
  consumo30: { alimento: string; unidad: string; cantidad: number; registros: number; costoCentavos: number | null }[];
}
