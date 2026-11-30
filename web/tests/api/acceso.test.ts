import { describe, expect, it } from "vitest";
import {
  cambiarContrasena,
  elegirContrasena,
  ingresoAnterior,
  iniciarSesion,
  miCuenta,
  pedirRecuperacion,
} from "../../src/api/acceso";
import { json, simularApi } from "../ayudas";

describe("la propia cuenta", () => {
  it("pide GET /api/v1/cuenta sin cuerpo y devuelve el nombre y el correo", async () => {
    const pedidos = simularApi(() =>
      json(200, { nombre: "Laura", correo: null }),
    );
    const respuesta = await miCuenta();
    expect(pedidos).toEqual([
      { metodo: "GET", ruta: "/api/v1/cuenta", cuerpo: undefined },
    ]);
    expect(respuesta).toEqual({
      ok: true,
      estado: 200,
      cuerpo: { nombre: "Laura", correo: null },
    });
  });
});

describe("pedidos de acceso", () => {
  it("cada función llama a su ruta del contrato", async () => {
    const pedidos = simularApi(() => json(200, {}));
    await iniciarSesion({ identificador: "a@b.co", contrasena: "x" });
    await pedirRecuperacion("a@b.co");
    await elegirContrasena("tok", "nueva");
    await ingresoAnterior();
    await cambiarContrasena({ contrasena_actual: "a", contrasena_nueva: "b" });
    expect(pedidos).toEqual([
      {
        metodo: "POST",
        ruta: "/api/v1/sesiones",
        cuerpo: { identificador: "a@b.co", contrasena: "x" },
      },
      {
        metodo: "POST",
        ruta: "/api/v1/recuperacion",
        cuerpo: { correo: "a@b.co" },
      },
      {
        metodo: "POST",
        ruta: "/api/v1/recuperacion/contrasena",
        cuerpo: { token: "tok", contrasena: "nueva" },
      },
      { metodo: "GET", ruta: "/api/v1/cuenta/seguridad", cuerpo: undefined },
      {
        metodo: "POST",
        ruta: "/api/v1/cuenta/contrasena",
        cuerpo: { contrasena_actual: "a", contrasena_nueva: "b" },
      },
    ]);
  });
});
