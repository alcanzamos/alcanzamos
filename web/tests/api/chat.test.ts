import { describe, expect, it } from "vitest";
import { enviarMensaje } from "../../src/api/chat";
import { json, simularApi } from "../ayudas";
import { desglose, lista } from "../datosDeChat";

describe("API del chat de Inicio", () => {
  it("manda el texto con POST a /api/v1/chat/mensajes", async () => {
    const pedidos = simularApi(() => json(200, desglose));
    const respuesta = await enviarMensaje("¿En qué se me fue la plata?");
    expect(pedidos).toEqual([
      {
        metodo: "POST",
        ruta: "/api/v1/chat/mensajes",
        cuerpo: { texto: "¿En qué se me fue la plata?" },
      },
    ]);
    expect(respuesta).toMatchObject({ ok: true, estado: 200 });
  });

  it("los montos de cada bloque llegan como texto: un entero de 64 bits no pasa por number (D-082)", async () => {
    simularApi(() => json(200, lista));
    const respuesta = await enviarMensaje(
      "¿Cuáles son mis últimos movimientos?",
    );
    expect(respuesta).toMatchObject({
      ok: true,
      cuerpo: { bloque: { filas: [{ monto_centavos: "2200050" }, {}] } },
    });
  });

  it("un 401 y un 500 llegan como fallo con su estado y su código, no como excepción", async () => {
    simularApi(() => json(401, { error: "sin_sesion" }));
    expect(await enviarMensaje("hola")).toMatchObject({
      ok: false,
      estado: 401,
      codigo: "sin_sesion",
    });
    simularApi(() => json(500, { error: "error_interno" }));
    expect(await enviarMensaje("hola")).toMatchObject({
      ok: false,
      estado: 500,
    });
  });
});
