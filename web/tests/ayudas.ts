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
 * Toda pantalla con la barra lateral pide `GET /api/v1/cuenta` para su bloque de cuenta: ese pedido no pasa por
 * `responder` ni entra en la lista; lo contesta `cuenta` (por omisión, una cuenta de prueba).
 */
export function simularApi(
  responder: (pedido: Pedido) => Response | Promise<Response>,
  cuenta: () => Response | Promise<Response> = () =>
    json(200, { nombre: "Lucía Gómez", correo: "lucia@ejemplo.co" }),
) {
  const pedidos: Pedido[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (ruta: string, opciones?: RequestInit) => {
      if (
        (opciones?.method ?? "GET") === "GET" &&
        ruta.endsWith("/api/v1/cuenta")
      )
        return cuenta();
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
