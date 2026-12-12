import { useSyncExternalStore } from "react";
import { seguirPorAccesoNegado } from "./accesoNegado";
import { enviarMensaje, type RespuestaDelChat } from "./api/chat";
import { textos } from "./textos/es.generated";

// La conversación de Inicio (E14-PPN 4.1.2.7). Vive fuera de las pantallas para que siga igual al pasar de Inicio a
// otra pantalla y volver a abrirla desde la burbuja. Es de la sesión: `reiniciarChat` la borra al cerrar la sesión, con
// un 401 y cuando una cuenta entra.
export type Mensaje =
  | { id: number; de: "persona"; texto: string }
  | {
      id: number;
      de: "alcanzamos";
      respuesta: RespuestaDelChat;
      /** Lo que se envió, si la respuesta fue un error: «Intentar de nuevo» lo manda otra vez. */
      reintento: string | null;
    };

type Estado = {
  mensajes: Mensaje[];
  /** Lo que hay en el cuadro de texto. */
  escrito: string;
  pendiente: boolean;
  /** El chat está minimizado en la burbuja de otra pantalla. */
  burbuja: boolean;
  /** La conversación reabierta sobre otra pantalla (hoja o panel). */
  abierto: boolean;
  /** Llegó una respuesta con el chat minimizado. */
  nueva: boolean;
};

const inicial: Estado = {
  mensajes: [],
  escrito: "",
  pendiente: false,
  burbuja: false,
  abierto: false,
  nueva: false,
};
let estado = inicial;
let epoca = 0;
let ultimoId = 0;
const oyentes = new Set<() => void>();

function poner(cambios: Partial<Estado>) {
  estado = { ...estado, ...cambios };
  oyentes.forEach((avisar) => avisar());
}

export const useChat = () =>
  useSyncExternalStore(
    (avisar) => {
      oyentes.add(avisar);
      return () => oyentes.delete(avisar);
    },
    () => estado,
  );

/** Borra la conversación y lo que venía en camino: la siguiente persona no ve nada de la anterior. */
export function reiniciarChat() {
  epoca++;
  poner(inicial);
}

export const escribir = (escrito: string) => poner({ escrito });
export const abrirConversacion = () => poner({ abierto: true, nueva: false });
export const minimizar = () => poner({ abierto: false });
/** Una acción de una respuesta lleva a otra pantalla: el chat pasa a la burbuja. */
export const llevarALaBurbuja = () => poner({ burbuja: true, abierto: false });
/** En Inicio la conversación está en la página: no hay burbuja ni panel. */
export const volverAInicio = () =>
  poner({ burbuja: false, abierto: false, nueva: false });

/** Quita un turno que falló: la respuesta de error y lo que dijo la persona justo antes. */
function sinElTurno(mensajes: Mensaje[], id: number): Mensaje[] {
  const i = mensajes.findIndex((m) => m.id === id);
  if (i < 0) return mensajes;
  const desde = mensajes[i - 1]?.de === "persona" ? i - 1 : i;
  return [...mensajes.slice(0, desde), ...mensajes.slice(i + 1)];
}

/**
 * Manda el texto. Si el último turno falló, el envío lo reemplaza: se va el error con lo que dijo la persona y queda un
 * solo turno. `fallido` es el error que «Intentar de nuevo» reemplaza, esté donde esté.
 */
export async function enviar(texto: string, fallido?: number) {
  const dicho = texto.trim();
  if (!dicho || estado.pendiente) return;
  const mia = epoca;
  const ultimo = estado.mensajes.at(-1);
  const reemplaza =
    fallido ??
    (ultimo?.de === "alcanzamos" && ultimo.reintento !== null
      ? ultimo.id
      : null);
  poner({
    pendiente: true,
    escrito: estado.escrito.trim() === dicho ? "" : estado.escrito,
    mensajes: [
      ...(reemplaza === null
        ? estado.mensajes
        : sinElTurno(estado.mensajes, reemplaza)),
      { id: ++ultimoId, de: "persona", texto: dicho },
    ],
  });
  const respuesta = await enviarMensaje(dicho);
  if (mia !== epoca) return;
  // Un 401 (o una cuenta sin autorizar) sigue el manejo de siempre: otra pantalla, sin mensaje de error aquí.
  if (!respuesta.ok && seguirPorAccesoNegado(respuesta))
    return poner({ pendiente: false });
  const cuerpo: RespuestaDelChat = respuesta.ok
    ? respuesta.cuerpo
    : {
        texto: textos.inicio.chat.error.mensaje,
        bloque: { tipo: "error" },
        origen: null,
      };
  const fallo = cuerpo.bloque.tipo === "error";
  poner({
    pendiente: false,
    // Lo escrito sigue en el cuadro si falló (E14-PPN 4.1.2.7, «Error»), salvo que la persona ya haya escrito otra cosa.
    escrito: fallo && estado.escrito === "" ? dicho : estado.escrito,
    nueva: estado.burbuja && !estado.abierto,
    mensajes: [
      ...estado.mensajes,
      {
        id: ++ultimoId,
        de: "alcanzamos",
        respuesta: cuerpo,
        reintento: fallo ? dicho : null,
      },
    ],
  });
}
