import { reiniciarChat } from "../chat";
import { confirmarSesion, soltarSesion } from "./sesionDeEstaPestana";

// Aviso entre pestañas del mismo navegador (dueño, 2026-12-11): cuando una pestaña cierra la sesión o entra una cuenta,
// las demás se recargan y arrancan limpias con la sesión que haya, como una pestaña nueva (sin sesión, el 401 de siempre
// las lleva a /entrar). Un 401 avisa solo si esta pestaña tenía sesión y la pierde; una pestaña que se recarga por un
// aviso o que arrancó sin sesión nunca avisa, así no se forma un ciclo de recargas. Va por BroadcastChannel y no guarda nada: ni la conversación ni datos de la cuenta, y el mensaje
// lleva solo el tipo de cambio. La pestaña que avisa no recibe su propio mensaje, así que no se recarga. Sin
// BroadcastChannel no hay aviso: no se usa `localStorage` para suplirlo, porque eso sería guardar algo.
const CANAL = "alcanzamos:sesion";
type Cambio = "salio" | "entro";

let canal: BroadcastChannel | null = null;
function elCanal(): BroadcastChannel | null {
  if (!canal && typeof BroadcastChannel === "function")
    canal = new BroadcastChannel(CANAL);
  return canal;
}

const esCambio = (datos: unknown): boolean =>
  typeof datos === "object" &&
  datos !== null &&
  ((datos as { cambio?: unknown }).cambio === "salio" ||
    (datos as { cambio?: unknown }).cambio === "entro");

function avisar(cambio: Cambio) {
  // La conversación es de esta sesión: se borra aquí y las otras pestañas la pierden al recargarse.
  reiniciarChat();
  elCanal()?.postMessage({ cambio });
}

/** La sesión de esta pestaña terminó: cerró la sesión o borró la cuenta. */
export function sesionTerminada() {
  soltarSesion();
  avisar("salio");
}

/** Empezó una sesión en esta pestaña: entró una cuenta o se completó una nueva. */
export function sesionEmpezada() {
  confirmarSesion();
  avisar("entro");
}

/** Un 401: borra el chat y avisa a las otras pestañas solo si esta tenía sesión (y, así, una sola vez). */
export function sesionPerdida() {
  if (soltarSesion()) avisar("salio");
  else reiniciarChat();
}

/** Escucha los avisos de las otras pestañas; con uno, recarga esta. Devuelve cómo dejar de escuchar. */
export function escucharOtrasPestanas(
  alCambiar: () => void = () => window.location.reload(),
): () => void {
  const c = elCanal();
  if (!c) return () => undefined;
  const oir = (evento: MessageEvent) => {
    if (!esCambio(evento.data)) return;
    // Mientras se recarga, un 401 de esta pestaña ya no avisa a nadie.
    soltarSesion();
    alCambiar();
  };
  c.addEventListener("message", oir);
  return () => c.removeEventListener("message", oir);
}

/** Cierra el canal de esta pestaña (para las pruebas: cada una empieza con uno nuevo). */
export function cerrarAvisoEntrePestanas() {
  canal?.close();
  canal = null;
}
