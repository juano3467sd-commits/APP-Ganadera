// Tokens de sesión en el almacén seguro del sistema (Keychain / Keystore).
import * as SecureStore from 'expo-secure-store';
export const almacenSeguro = {
  obtener: (k: string) => SecureStore.getItemAsync(k),
  guardar: (k: string, v: string) => SecureStore.setItemAsync(k, v),
  borrar: (k: string) => SecureStore.deleteItemAsync(k),
};
