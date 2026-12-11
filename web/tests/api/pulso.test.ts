import { describe, expect, it, vi } from "vitest";
import { leerPulso } from "../../src/api/pulso";
import { json, simularApi } from "../ayudas";

describe("API del pulso (Inicio)", () => {
  it("pide el pulso del mes con GET, sin parámetros ni cuerpo", async () => {
    const pedidos = simularApi(() => json(200, {}));
    const respuesta = await leerPulso();
    expect(pedidos).toEqual([
      { metodo: "GET", ruta: "/api/v1/pulso", cuerpo: undefined },
    ]);
    expect(respuesta).toMatchObject({ ok: true, estado: 200 });
    expect(vi.mocked(fetch).mock.calls.at(-1)?.[1]).toMatchObject({
      credentials: "include",
    });
  });

  it("los montos y los de cada franja llegan como texto: un entero de 64 bits no pasa por number (D-082)", async () => {
    simularApi(
      () =>
        new Response(
          '{"periodo":"2026-12","ingresos_centavos":9223372036854775807,"gastado_centavos":9223372036854775806,"por_gastar_centavos":0,"faltan_centavos":0,"quedan_centavos":1,"estado":"quedan","con_presupuesto":false,"con_movimientos":true,"categorias":[{"nombre":"Alimentación","gastado_centavos":9223372036854775806,"otras":false}]}',
        ),
    );
    const respuesta = await leerPulso();
    expect(respuesta).toMatchObject({
      ok: true,
      cuerpo: {
        ingresos_centavos: "9223372036854775807",
        gastado_centavos: "9223372036854775806",
        por_gastar_centavos: "0",
        quedan_centavos: "1",
        categorias: [{ gastado_centavos: "9223372036854775806" }],
      },
    });
  });

  it("un 401 llega como fallo con su código, no como excepción", async () => {
    simularApi(() => json(401, { error: "sin_sesion" }));
    expect(await leerPulso()).toMatchObject({
      ok: false,
      estado: 401,
      codigo: "sin_sesion",
    });
  });

  it("sin conexión devuelve el fallo sin_conexion", async () => {
    simularApi(() => {
      throw new Error("sin red");
    });
    expect(await leerPulso()).toMatchObject({
      ok: false,
      estado: 0,
      codigo: "sin_conexion",
    });
  });
});
