import { act } from "@testing-library/react";
import { vi } from "vitest";

export type Pedido = { metodo: string; ruta: string; cuerpo: unknown };

/** Una respuesta del API simulada: estado y cuerpo JSON (o ninguno). */
export const json = (estado: number, cuerpo?: unknown) =>
  new Response(cuerpo === undefined ? null : JSON.stringify(cuerpo), {
    status: estado,
    headers: { "Content-Type": "application/json" },
  });

/**
 * Simula `fetch` (la única frontera con el API). `responder` recibe cada pedido y devuelve la respuesta;
 * lanzar un error simula que no hay conexión. Devuelve la lista de pedidos hechos.
 */
export function simularApi(
  responder: (pedido: Pedido) => Response | Promise<Response>,
) {
  const pedidos: Pedido[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (ruta: string, opciones?: RequestInit) => {
      const pedido = {
        metodo: opciones?.method ?? "GET",
        ruta,
        cuerpo: opciones?.body ? JSON.parse(String(opciones.body)) : undefined,
      };
      pedidos.push(pedido);
      return responder(pedido);
    }),
  );
  return pedidos;
}

/** Para `getByText` con un texto partido en varios nodos (los números van en su propio `span`, D-123). */
export const porTexto =
  (texto: string) => (_contenido: string, elemento: Element | null) =>
    elemento?.textContent === texto &&
    !Array.from(elemento.children).some((hijo) => hijo.textContent === texto);

/** Para filtrar los enlaces de la barra lateral sin la fila de la cuenta, que solo se ve desde 1200 px. */
export const sinFilaDeCuenta = (elemento: Element) =>
  !elemento.closest(".navegacion-lateral__cuenta");

/**
 * Simula `window.matchMedia` para las consultas `(min-width: Npx)` con una ventana del ancho dado (jsdom no la trae, y
 * sin ella nada se ve «desde» ningún ancho). Devuelve la función que cambia el ancho y avisa a quien escucha.
 */
export function simularAncho(inicial: number) {
  let ancho = inicial;
  const oyentes = new Set<{
    minimo: number;
    matches: boolean;
    alCambiar: () => void;
  }>();
  vi.stubGlobal("matchMedia", (consulta: string) => {
    const minimo = Number(/min-width:\s*(\d+)px/.exec(consulta)?.[1]);
    return {
      media: consulta,
      get matches() {
        return ancho >= minimo;
      },
      addEventListener: (_tipo: string, alCambiar: () => void) =>
        oyentes.add({ minimo, matches: ancho >= minimo, alCambiar }),
      removeEventListener: (_tipo: string, alCambiar: () => void) => {
        for (const o of oyentes)
          if (o.alCambiar === alCambiar) oyentes.delete(o);
      },
    };
  });
  return (nuevo: number) => {
    ancho = nuevo;
    for (const oyente of [...oyentes]) {
      const matches = ancho >= oyente.minimo;
      if (matches === oyente.matches) continue;
      oyente.matches = matches;
      act(() => oyente.alCambiar());
    }
  };
}

/**
 * Otra pestaña del mismo navegador: oye los avisos de sesión que manda la app (`sesion/cambioDeSesion.ts`) y puede
 * mandar los suyos. Hay que cerrarla al terminar.
 */
export function otraPestana() {
  const recibidos: unknown[] = [];
  const canal = new BroadcastChannel("alcanzamos:sesion");
  canal.onmessage = (evento) => recibidos.push(evento.data);
  return {
    recibidos,
    enviar: (datos: unknown) => canal.postMessage(datos),
    cerrar: () => canal.close(),
  };
}

/** Espera a que lleguen los avisos que ya se mandaron entre pestañas (se entregan en otro turno). */
export const dejarPasarLosAvisos = () =>
  new Promise((listo) => setTimeout(listo, 50));
