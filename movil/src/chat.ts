import { useSyncExternalStore } from 'react';
import { enviarMensaje, esRespuestaDelChat, type RespuestaDelChat } from './api/chat';
import type { Respuesta } from './api/cliente';
import { alCambiarLaSesion } from './sesion/token';
import { textos } from './textos/es.generated';

// La conversación de Inicio (E14-PPN 4.1.2.7). Vive fuera de la pantalla para seguir igual al ir a otra pantalla y
// volver, y para reabrirla desde la burbuja. Es de la sesión: se borra, con la burbuja, al entrar, al salir, con un 401 y
// al borrar la cuenta (`alCambiarLaSesion`).
export type Mensaje =
  | { id: number; de: 'persona'; texto: string }
  /** `reintento` es lo que se envió si la respuesta fue un error: «Intentar de nuevo» lo manda otra vez. */
  | { id: number; de: 'alcanzamos'; respuesta: RespuestaDelChat; reintento: string | null };

type Estado = {
  mensajes: Mensaje[];
  /** Lo que hay en el cuadro. */
  escrito: string;
  pendiente: boolean;
  /** El chat quedó minimizado en la burbuja: se siguió la acción de una respuesta. */
  burbuja: boolean;
  /** La conversación reabierta en la hoja, sobre la pantalla de la burbuja. */
  abierto: boolean;
  /** Llegó una respuesta con el chat minimizado. */
  nueva: boolean;
};

export type Fallo = Extract<Respuesta<unknown>, { ok: false }>;

const inicial: Estado = { mensajes: [], escrito: '', pendiente: false, burbuja: false, abierto: false, nueva: false };
let estado = inicial;
// Cambia con la sesión: una respuesta que llega después ya no es de esta conversación.
let epoca = 0;
let ultimoId = 0;
const oyentes = new Set<() => void>();

function poner(cambios: Partial<Estado>) {
  estado = { ...estado, ...cambios };
  oyentes.forEach((avisar) => avisar());
}

const suscribir = (avisar: () => void) => {
  oyentes.add(avisar);
  return () => void oyentes.delete(avisar);
};
export const useChat = () => useSyncExternalStore(suscribir, () => estado);

/** Borra la conversación, lo escrito y lo que venía en camino: la siguiente persona no ve nada de la anterior. */
export function reiniciarChat() {
  epoca++;
  poner(inicial);
}
alCambiarLaSesion(reiniciarChat);

export const escribir = (escrito: string) => poner({ escrito });
export const abrirConversacion = () => poner({ abierto: true, nueva: false });
export const minimizar = () => poner({ abierto: false });
/** La acción de una respuesta lleva a otra pantalla: el chat pasa a la burbuja. */
export const llevarALaBurbuja = () => poner({ burbuja: true, abierto: false });
/** En Inicio la conversación está en la pantalla: no hay burbuja ni hoja. */
export const volverAInicio = () => poner({ burbuja: false, abierto: false, nueva: false });

/** Quita un turno que falló: la respuesta de error y lo que dijo la persona justo antes. */
function sinElTurno(mensajes: Mensaje[], id: number): Mensaje[] {
  const i = mensajes.findIndex((m) => m.id === id);
  if (i < 0) return mensajes;
  const desde = mensajes[i - 1]?.de === 'persona' ? i - 1 : i;
  return [...mensajes.slice(0, desde), ...mensajes.slice(i + 1)];
}

/**
 * Manda el texto. Si el último turno falló, el envío lo reemplaza: queda un solo turno. `fallido` es el error que
 * «Intentar de nuevo» reemplaza, esté donde esté. `alNegar` lleva a otra pantalla si el API niega el paso (un 401 o una
 * cuenta sin autorizar) y dice si lo hizo: entonces no hay mensaje de error aquí.
 */
export async function enviar(texto: string, alNegar: (fallo: Fallo) => boolean, fallido?: number) {
  const dicho = texto.trim();
  if (!dicho || estado.pendiente) return;
  const mia = epoca;
  const ultimo = estado.mensajes.at(-1);
  const reemplaza = fallido ?? (ultimo?.de === 'alcanzamos' && ultimo.reintento !== null ? ultimo.id : null);
  poner({
    pendiente: true,
    escrito: estado.escrito.trim() === dicho ? '' : estado.escrito,
    mensajes: [
      ...(reemplaza === null ? estado.mensajes : sinElTurno(estado.mensajes, reemplaza)),
      { id: ++ultimoId, de: 'persona', texto: dicho },
    ],
  });
  // Primero la época, como la web: lo que llega después de salir o de entrar con otra cuenta ni se pinta ni lleva a otra
  // pantalla. Cuenta la época de cuando llegó, antes de que un 401 de este mismo pedido borre el token y la conversación.
  let alLlegar: number | undefined;
  const respuesta = await enviarMensaje(dicho, () => (alLlegar = epoca));
  if ((alLlegar ?? epoca) !== mia) return;
  if (!respuesta.ok && alNegar(respuesta)) return void (mia === epoca && poner({ pendiente: false }));
  if (mia !== epoca) return;
  // Un 200 sin el texto o sin el bloque es un error más, con su texto y su «Intentar de nuevo».
  const cuerpo: RespuestaDelChat =
    respuesta.ok && esRespuestaDelChat(respuesta.cuerpo)
      ? respuesta.cuerpo
      : { texto: textos.inicio.chat.error.mensaje, bloque: { tipo: 'error' }, origen: null };
  const fallo = cuerpo.bloque.tipo === 'error';
  poner({
    pendiente: false,
    // Lo escrito vuelve al cuadro si falló (E14-PPN 4.1.2.7, «Error»), salvo que la persona ya haya escrito otra cosa.
    escrito: fallo && estado.escrito === '' ? dicho : estado.escrito,
    nueva: estado.burbuja && !estado.abierto,
    mensajes: [...estado.mensajes, { id: ++ultimoId, de: 'alcanzamos', respuesta: cuerpo, reintento: fallo ? dicho : null }],
  });
}
