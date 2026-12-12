import { useSyncExternalStore } from "react";
import { seguirPorAccesoNegado } from "./accesoNegado";
import { enviarMensaje, type Bloque, type RespuestaDelChat } from "./api/chat";
import type { Respuesta } from "./api/cliente";
import { guardarMovimiento, type Tipo } from "./api/registro";
import { cambiarBorrador } from "./borradorDeRegistro";
import { formatearPesos } from "./dinero";
import { navegar } from "./enrutador";
import {
  avisoDeFallo,
  avisoDeRegistro,
  avisoErrorAlGuardarMovimiento,
  textosDeErrorDeRegistro,
  type DatosDeAviso,
} from "./textos";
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

/** Lo que trae la tarjeta de confirmación (E14-PPN 4.1.2.5). */
export type DatosDelBorrador = Extract<
  Bloque,
  { tipo: "confirmacion" }
>["borrador"];

/** Qué pasó con «Guardar» de un borrador; sin entrada, todavía no se tocó. */
export type EstadoDelBorrador =
  | { fase: "guardando" }
  | { fase: "error"; aviso: DatosDeAviso; reintentar: boolean }
  /** `borrador` es lo que quedó guardado: lo del chat o lo que la persona cambió en «Corregir». */
  | { fase: "guardado"; borrador: DatosDelBorrador; aviso: DatosDeAviso };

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
  /** Por `id_borrador`. */
  borradores: Record<string, EstadoDelBorrador>;
};

const inicial: Estado = {
  mensajes: [],
  escrito: "",
  pendiente: false,
  burbuja: false,
  abierto: false,
  nueva: false,
  borradores: {},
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

const faseDe = (id: string) => estado.borradores[id]?.fase;

function ponerBorrador(id: string, nuevo: EstadoDelBorrador | null) {
  const borradores = { ...estado.borradores };
  if (nuevo) borradores[id] = nuevo;
  else delete borradores[id];
  poner({ borradores });
}

/** Un borrador sin monto o sin categoría no se puede guardar: solo ofrece «Corregir» (E14-PPN 4.1.2.5). */
export const sePuedeGuardar = (b: DatosDelBorrador) =>
  b.monto_centavos !== "0" && b.categoria !== null;

/** La tarjeta queda guardada con lo que se guardó: ya no ofrece «Guardar» ni «Corregir», así su clave no se usa más. */
export const marcarGuardado = (
  id: string,
  borrador: DatosDelBorrador,
  aviso: DatosDeAviso,
) => ponerBorrador(id, { fase: "guardado", borrador, aviso });

/** La misma clave con otro contenido: ese borrador ya se guardó (y después cambió). Nunca es «no se guardó». */
export const yaSeGuardo = (respuesta: Respuesta<unknown>) =>
  !respuesta.ok && respuesta.codigo === "clave_idempotencia_reutilizada";

function errorAlGuardar(
  respuesta: Extract<Respuesta<unknown>, { ok: false }>,
  tipo: Tipo,
): EstadoDelBorrador {
  const generico = avisoErrorAlGuardarMovimiento(tipo);
  // Sin conexión, el servidor, demasiados intentos o una carrera: se reintenta con la misma clave, sin duplicar.
  if (
    respuesta.estado === 0 ||
    respuesta.estado === 429 ||
    respuesta.estado >= 500 ||
    respuesta.codigo === "conflicto_concurrente"
  )
    return {
      fase: "error",
      aviso: avisoDeFallo(respuesta, generico),
      reintentar: true,
    };
  // Lo que el API rechaza no cambia al repetirlo: queda «Corregir», con el error del campo si E14 lo tiene.
  const delCampo = Object.values(respuesta.campos)
    .map((codigo) => textosDeErrorDeRegistro[codigo])
    .find(Boolean);
  return {
    fase: "error",
    aviso: { tipo: "informacion", titulo: delCampo ?? generico.titulo },
    reintentar: false,
  };
}

/**
 * «Guardar» (E14-PPN 4.1.2.5): manda el borrador con su `id_borrador` como clave de idempotencia. Mientras guarda no
 * manda otro pedido, y un reintento repite la misma clave: queda un solo movimiento. Una respuesta que llega cuando el
 * borrador ya quedó guardado, o cuando la sesión ya cambió, no cambia nada.
 */
export async function guardarBorrador(id: string, b: DatosDelBorrador) {
  const fase = faseDe(id);
  if (fase === "guardando" || fase === "guardado" || !b.categoria) return;
  const mia = epoca;
  ponerBorrador(id, { fase: "guardando" });
  const centavos = BigInt(b.monto_centavos);
  const respuesta = await guardarMovimiento(
    {
      tipo: b.tipo,
      montoCentavos: centavos,
      fecha: b.fecha,
      categoriaId: b.categoria.id,
      medio: b.medio,
      descripcion: b.descripcion ?? "",
      periodicidad: null,
    },
    id,
  );
  if (mia !== epoca || faseDe(id) === "guardado") return;
  if (respuesta.ok || yaSeGuardo(respuesta))
    return marcarGuardado(
      id,
      b,
      avisoDeRegistro(b.tipo, b.fecha, true, centavos),
    );
  if (seguirPorAccesoNegado(respuesta)) {
    if (mia === epoca) ponerBorrador(id, null);
    return;
  }
  ponerBorrador(id, errorAlGuardar(respuesta, b.tipo));
}

/**
 * «Corregir» (E14-PPN 4.1.2.9): abre el formulario con los datos del borrador y una clave nueva, que se crea una sola
 * vez, aquí; los reintentos y los dobles toques del formulario la repiten. Nunca usa el `id_borrador`.
 */
export function corregirBorrador(id: string, b: DatosDelBorrador) {
  const fase = faseDe(id);
  if (fase === "guardando" || fase === "guardado") return;
  cambiarBorrador({
    tipo: b.tipo,
    monto:
      b.monto_centavos === "0" ? "" : formatearPesos(BigInt(b.monto_centavos)),
    fecha: b.fecha,
    categoriaId: b.categoria?.id ?? null,
    medio: b.medio,
    descripcion: b.descripcion ?? "",
    periodicidad: null,
    texto: "",
    delCuadro: false,
    variosMovimientos: false,
    clave: crypto.randomUUID(),
    delChat: id,
    origen: null,
  });
  navegar("/registrar");
}
