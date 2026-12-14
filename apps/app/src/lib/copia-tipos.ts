/** Copia local de lecturas para trabajar sin conexión (§19): por persona, etiquetada por finca para poder purgarla. */
export interface EntradaCopia { json: string; guardadoEn: string }
export interface ResumenCopia { fincaId: string | null; registros: number; bytes: number; ultima: string }
export interface AlmacenCopia {
  obtener(usuarioId: string, ruta: string): Promise<EntradaCopia | null>;
  guardar(usuarioId: string, ruta: string, fincaId: string | null, json: string): Promise<void>;
  /** Borra lo de fincas que ya no están autorizadas (o todo, con null). */
  purgar(usuarioId: string, fincasVigentes: string[] | null): Promise<number>;
  resumen(usuarioId: string): Promise<ResumenCopia[]>;
}
