import * as SecureStore from 'expo-secure-store';

// El token de la sesión vive solo en expo-secure-store, que en Android lo cifra con el Keystore (ADR-003, AC-3).
// Nunca en el almacenamiento común de la app (sin cifrar), en un archivo ni en una variable que sobreviva a la pantalla.
const CLAVE = 'sesion';

// Lo que es de una sesión y se borra cuando cambia: al entrar (un token nuevo) y al salir, con un 401 o al borrar la
// cuenta (el token se borra). La conversación de Inicio se suscribe aquí (chat.ts).
const alCambiar = new Set<() => void>();
export const alCambiarLaSesion = (oyente: () => void) => void alCambiar.add(oyente);
const avisar = () => alCambiar.forEach((oyente) => oyente());

export const leerToken = (): Promise<string | null> => SecureStore.getItemAsync(CLAVE);

export const guardarToken = (token: string): Promise<void> => SecureStore.setItemAsync(CLAVE, token).then(avisar);

export const borrarToken = (): Promise<void> => SecureStore.deleteItemAsync(CLAVE).then(avisar);
