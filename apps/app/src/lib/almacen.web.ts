// Web (computador): sessionStorage, se borra al cerrar la pestaña. La web funciona con conexión en v1 (D-003).
export const almacenSeguro = {
  obtener: async (k: string) => globalThis.sessionStorage?.getItem(k) ?? null,
  guardar: async (k: string, v: string) => { globalThis.sessionStorage?.setItem(k, v); },
  borrar: async (k: string) => { globalThis.sessionStorage?.removeItem(k); },
};
