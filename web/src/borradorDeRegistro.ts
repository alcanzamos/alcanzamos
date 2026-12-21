import { useSyncExternalStore } from "react";
import type { Movimiento } from "./api/movimientos";
import type { Medio, Periodicidad, Tipo } from "./api/registro";
import { formatearPesos } from "./dinero";

// Lo que la persona lleva escrito en el formulario de registro mientras elige «Se repite» en PN-03, que es otra
// pantalla. Vive en memoria: no se guarda en el navegador y se pierde al recargar (son datos financieros).
// Regla (E14-PPN v1.16, 3.1): solo existe mientras la persona está en el formulario o en PN-03. En cualquier otra pantalla se vacía
// (`App`), así que abrir el formulario desde PN-01 (D-164) empieza vacío y cerrar la sesión, por la salida que sea, no
// deja nada escrito. «Corregir» (PN-02) no lo usa: lleva su propio estado, para que corregir no deje nada en el borrador.
export const RUTAS_DEL_BORRADOR = ["/registrar", "/registrar/se-repite"];
export type Borrador = {
  tipo: Tipo;
  /** El texto del campo, tal como lo escribió la persona. */
  monto: string;
  /** `null` es «Hoy»; la cadena vacía es un campo sin fecha. */
  fecha: string | null;
  categoriaId: number | null;
  medio: Medio | null;
  descripcion: string;
  /** `null`: «No se repite». */
  periodicidad: Periodicidad | null;
  /** Lo que la persona escribió en el cuadro de lenguaje natural (E14-PPN 3.1, fila 3). */
  texto: string;
  /** El cuadro llenó el formulario: nada se guarda sin «Revisa y confirma» (RN-001, RF-004). */
  delCuadro: boolean;
  /** El texto traía más de un movimiento y solo se propuso el primero (D-077). */
  variosMovimientos: boolean;
  /** La clave de idempotencia del guardado: se crea una sola vez al abrir el formulario (`claveDelFormulario`). */
  clave: string | null;
  /** El `id_borrador` del chat que «Corregir» abrió: al guardar, esa tarjeta queda guardada. */
  delChat: string | null;
  /** A donde vuelve el Atrás del formulario; `null` hasta que el formulario lo toma al abrirse. */
  origen: string | null;
};

const vacio: Borrador = {
  tipo: "gasto",
  monto: "",
  fecha: null,
  categoriaId: null,
  medio: null,
  descripcion: "",
  periodicidad: null,
  texto: "",
  delCuadro: false,
  variosMovimientos: false,
  clave: null,
  delChat: null,
  origen: null,
};

/** Los campos de «Corregir» de PN-02, llenos con lo que ya tiene el movimiento (E14-PRR 4.2). */
export const borradorDeMovimiento = (m: Movimiento): Borrador => ({
  tipo: m.tipo === "aporte" ? "gasto" : m.tipo,
  monto: formatearPesos(BigInt(m.monto_centavos)),
  fecha: m.fecha,
  categoriaId: m.categoria_id,
  medio: m.medio,
  descripcion: m.descripcion ?? "",
  periodicidad: null,
  texto: "",
  delCuadro: false,
  variosMovimientos: false,
  clave: null,
  delChat: null,
  origen: null,
});

let actual = vacio;
const oyentes = new Set<() => void>();

const suscribir = (oyente: () => void) => {
  oyentes.add(oyente);
  return () => oyentes.delete(oyente);
};

export function cambiarBorrador(cambio: Partial<Borrador>) {
  actual = { ...actual, ...cambio };
  oyentes.forEach((oyente) => oyente());
}

export const reiniciarBorrador = () => cambiarBorrador({ ...vacio });

/**
 * La clave de idempotencia del formulario abierto: la que ya tiene («Corregir» del chat la crea antes de abrirlo) o una
 * nueva, que se guarda al momento. Se vacía con el borrador, así que un formulario que se abre otra vez trae otra.
 */
export function claveDelFormulario(): string {
  if (actual.clave === null) cambiarBorrador({ clave: crypto.randomUUID() });
  return actual.clave!;
}

/** Lo que hay ahora en el borrador, para quien no se vuelve a pintar con cada cambio. */
export const borradorActual = () => actual;
export const suscribirBorrador = suscribir;

export const useBorrador = () => useSyncExternalStore(suscribir, () => actual);
