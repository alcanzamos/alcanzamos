import { useSyncExternalStore } from "react";
import { seguirPorAccesoNegado } from "./accesoNegado";
import { enviarMensaje, type Bloque, type RespuestaDelChat } from "./api/chat";
import type { Respuesta } from "./api/cliente";
import {
  cuerpoDelGuardado,
  enviarGuardado,
  type Periodicidad,
  type Tipo,
} from "./api/registro";
import {
  borradorActual,
  cambiarBorrador,
  suscribirBorrador,
  type Borrador,
} from "./borradorDeRegistro";
import { formatearPesos } from "./dinero";
import { navegar } from "./enrutador";
import { hoyEnColombia } from "./fechas";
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

/** Un guardado con clave tal como salió: un reintento manda `cuerpo` sin recalcular nada, tampoco la fecha. */
export type Envio = {
  cuerpo: string;
  /** Lo que se mandó: lo que muestra la tarjeta y lo que anuncia el aviso. */
  valores: DatosDelBorrador;
  periodicidad: Periodicidad | null;
  /** Si salió del formulario de «Corregir», sus campos con la clave: el borrador lo reabre así, bloqueado. */
  formulario: Borrador | null;
};

/** Qué pasó con «Guardar» de un borrador; sin entrada, todavía no se tocó. */
export type EstadoDelBorrador =
  | { fase: "guardando"; envio: Envio }
  /** No se sabe si se guardó (la respuesta no llegó, el servidor o una carrera): solo se reintenta lo mismo. */
  | { fase: "dudoso"; envio: Envio; aviso: DatosDeAviso }
  /** El API lo rechazó: no se guardó nada y queda «Corregir». */
  | { fase: "error"; aviso: DatosDeAviso }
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
  /** Cuántos guardados del chat confirmó el API: Inicio vuelve a leer el pulso cuando cambia. */
  guardados: number;
};

const inicial: Estado = {
  mensajes: [],
  escrito: "",
  pendiente: false,
  burbuja: false,
  abierto: false,
  nueva: false,
  borradores: {},
  guardados: 0,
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

/**
 * El formulario abierto vacío (sin tarjeta del chat) tiene un guardado en camino o sin resolver: su borrador y su clave
 * se conservan al salir, para que al volver el formulario siga bloqueado y «Intentar de nuevo» mande lo mismo. Se suelta
 * cuando el guardado se resuelve (guardado o rechazado).
 */
const formularioRetenido = () => {
  const { clave, delChat } = borradorActual();
  const fase = clave && !delChat ? faseDe(clave) : undefined;
  return fase === "guardando" || fase === "dudoso";
};

export const useFormularioRetenido = () =>
  useSyncExternalStore((avisar) => {
    oyentes.add(avisar);
    const soltar = suscribirBorrador(avisar);
    return () => {
      oyentes.delete(avisar);
      soltar();
    };
  }, formularioRetenido);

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

/** La misma clave con otro contenido: ese borrador ya se guardó (y después cambió). Nunca es «no se guardó». */
export const yaSeGuardo = (respuesta: Respuesta<unknown>) =>
  !respuesta.ok && respuesta.codigo === "clave_idempotencia_reutilizada";

type Fallo = Extract<Respuesta<unknown>, { ok: false }>;

/** Sin conexión, el servidor, demasiados intentos o una carrera: el guardado pudo hacerse o no. */
const esDudoso = (r: Fallo) =>
  r.estado === 0 ||
  r.estado === 429 ||
  r.estado >= 500 ||
  r.codigo === "conflicto_concurrente";

export type Desenlace =
  | { tipo: "guardado"; aviso: DatosDeAviso }
  | { tipo: "dudoso"; aviso: DatosDeAviso }
  | { tipo: "rechazado"; respuesta: Fallo }
  | { tipo: "nada" };

/**
 * Manda un guardado con clave (E14-PPN 4.1.2.5 y 4.1.2.9), desde la tarjeta o desde el formulario de «Corregir». Mientras
 * guarda no manda otro. Guardado (o `409 clave_idempotencia_reutilizada`, que es que un intento anterior con este mismo
 * cuerpo sí se guardó): la tarjeta queda guardada con lo que se mandó y Inicio vuelve a leer el pulso. Sin saber si se
 * guardó, el borrador queda dudoso con su envío. Una respuesta que llega cuando ya está guardado, o después de que la
 * sesión cambió, no cambia nada.
 */
export async function mandarGuardado(
  id: string,
  envio: Envio,
  generico: DatosDeAviso,
): Promise<Desenlace> {
  const fase = faseDe(id);
  if (fase === "guardando" || fase === "guardado") return { tipo: "nada" };
  const mia = epoca;
  ponerBorrador(id, { fase: "guardando", envio });
  const respuesta = await enviarGuardado(envio.cuerpo);
  if (mia !== epoca || faseDe(id) === "guardado") return { tipo: "nada" };
  const v = envio.valores;
  if (respuesta.ok || yaSeGuardo(respuesta)) {
    const seRegistro = respuesta.ok
      ? respuesta.cuerpo.movimiento_id !== null
      : !envio.periodicidad || v.fecha <= hoyEnColombia();
    const aviso = avisoDeRegistro(
      v.tipo,
      v.fecha,
      seRegistro,
      BigInt(v.monto_centavos),
    );
    ponerBorrador(id, { fase: "guardado", borrador: v, aviso });
    poner({ guardados: estado.guardados + 1 });
    return { tipo: "guardado", aviso };
  }
  if (seguirPorAccesoNegado(respuesta)) {
    if (mia === epoca) ponerBorrador(id, null);
    return { tipo: "nada" };
  }
  if (esDudoso(respuesta)) {
    const aviso = avisoDeFallo(respuesta, generico);
    ponerBorrador(id, { fase: "dudoso", envio, aviso });
    return { tipo: "dudoso", aviso };
  }
  ponerBorrador(id, null);
  return { tipo: "rechazado", respuesta };
}

/** El API lo rechazó: queda «Corregir», con el error del campo si E14 lo tiene. */
function rechazado(respuesta: Fallo, tipo: Tipo): EstadoDelBorrador {
  const delCampo = Object.values(respuesta.campos)
    .map((codigo) => textosDeErrorDeRegistro[codigo])
    .find(Boolean);
  return {
    fase: "error",
    aviso: {
      tipo: "informacion",
      titulo: delCampo ?? avisoErrorAlGuardarMovimiento(tipo).titulo,
    },
  };
}

async function mandarDesdeLaTarjeta(id: string, envio: Envio) {
  const { tipo } = envio.valores;
  const desenlace = await mandarGuardado(
    id,
    envio,
    avisoErrorAlGuardarMovimiento(tipo),
  );
  if (desenlace.tipo === "rechazado")
    ponerBorrador(id, rechazado(desenlace.respuesta, tipo));
}

/** «Guardar» (E14-PPN 4.1.2.5): el borrador con su `id_borrador` como clave de idempotencia. */
export function guardarBorrador(id: string, b: DatosDelBorrador) {
  if (!b.categoria || faseDe(id) === "dudoso") return;
  void mandarDesdeLaTarjeta(id, {
    cuerpo: cuerpoDelGuardado(
      {
        tipo: b.tipo,
        montoCentavos: BigInt(b.monto_centavos),
        fecha: b.fecha,
        categoriaId: b.categoria.id,
        medio: b.medio,
        descripcion: b.descripcion ?? "",
        periodicidad: null,
      },
      id,
    ),
    valores: b,
    periodicidad: null,
    formulario: null,
  });
}

/**
 * «Intentar de nuevo» de un borrador dudoso: lo mismo que se mandó. Si salió del formulario, lo reabre con la misma
 * clave y lo que mandó, con los campos bloqueados; ahí «Intentar de nuevo» manda ese mismo cuerpo.
 */
export function reintentarBorrador(id: string) {
  const actual = estado.borradores[id];
  if (actual?.fase !== "dudoso") return;
  if (!actual.envio.formulario)
    return void mandarDesdeLaTarjeta(id, actual.envio);
  cambiarBorrador({ ...actual.envio.formulario, origen: null });
  navegar("/registrar");
}

/**
 * «Corregir» (E14-PPN 4.1.2.9): abre el formulario con los datos del borrador y una clave nueva, que se crea una sola
 * vez, aquí; los reintentos y los dobles toques del formulario la repiten. Nunca usa el `id_borrador`.
 */
export function corregirBorrador(id: string, b: DatosDelBorrador) {
  const fase = faseDe(id);
  if (fase === "guardando" || fase === "guardado" || fase === "dudoso") return;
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
