import type { AlmacenCola, OperacionLocal } from './cola-tipos';
const CLAVE = 'ganadera.cola';
const leer = (): OperacionLocal[] => JSON.parse(globalThis.localStorage?.getItem(CLAVE) ?? '[]');
const escribir = (ops: OperacionLocal[]) => globalThis.localStorage?.setItem(CLAVE, JSON.stringify(ops));
export const almacenCola: AlmacenCola = {
  async listar(usuarioId) { return leer().filter((o) => o.usuarioId === usuarioId); },
  async guardar(op) { escribir([...leer().filter((o) => o.operationId !== op.operationId), op]); },
  async eliminar(id) { escribir(leer().filter((o) => o.operationId !== id)); },
};
