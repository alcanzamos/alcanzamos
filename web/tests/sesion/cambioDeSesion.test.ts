import { afterEach, describe, expect, it, vi } from "vitest";
import { escribir, useChat } from "../../src/chat";
import { pedir } from "../../src/api/cliente";
import {
  escucharOtrasPestanas,
  sesionEmpezada,
  sesionPerdida,
  sesionTerminada,
} from "../../src/sesion/cambioDeSesion";
import { renderHook, act } from "@testing-library/react";
import { dejarPasarLosAvisos, json, otraPestana, simularApi } from "../ayudas";

let pestana: ReturnType<typeof otraPestana>;
afterEach(() => pestana?.cerrar());

describe("aviso de sesión entre pestañas", () => {
  it("al terminar la sesión avisa a las otras pestañas solo el tipo de cambio, «salio», y borra el chat de esta", async () => {
    pestana = otraPestana();
    const chat = renderHook(useChat).result;
    act(() => escribir("nota sin enviar"));
    act(() => sesionTerminada());
    await vi.waitFor(() =>
      expect(pestana.recibidos).toEqual([{ cambio: "salio" }]),
    );
    expect(chat.current.escrito).toBe("");
  });

  it("al empezar una sesión avisa «entro» y borra el chat de esta", async () => {
    pestana = otraPestana();
    const chat = renderHook(useChat).result;
    act(() => escribir("nota sin enviar"));
    act(() => sesionEmpezada());
    await vi.waitFor(() =>
      expect(pestana.recibidos).toEqual([{ cambio: "entro" }]),
    );
    expect(chat.current.escrito).toBe("");
  });

  it("no guarda nada en el navegador: ni localStorage, ni sessionStorage, ni cookies", async () => {
    pestana = otraPestana();
    act(() => escribir("nota sin enviar"));
    sesionTerminada();
    sesionEmpezada();
    await vi.waitFor(() => expect(pestana.recibidos).toHaveLength(2));
    expect(localStorage).toHaveLength(0);
    expect(sessionStorage).toHaveLength(0);
    expect(document.cookie).toBe("");
  });

  it("cuando otra pestaña avisa «salio» o «entro», esta se recarga (una vez por aviso)", async () => {
    const recargar = vi.fn();
    const dejar = escucharOtrasPestanas(recargar);
    pestana = otraPestana();
    pestana.enviar({ cambio: "salio" });
    await vi.waitFor(() => expect(recargar).toHaveBeenCalledTimes(1));
    pestana.enviar({ cambio: "entro" });
    await vi.waitFor(() => expect(recargar).toHaveBeenCalledTimes(2));
    dejar();
  });

  it("un mensaje que no es un cambio de sesión no recarga", async () => {
    const recargar = vi.fn();
    const dejar = escucharOtrasPestanas(recargar);
    pestana = otraPestana();
    for (const raro of [{ cambio: "otro" }, "salio", null, { tipo: "salio" }])
      pestana.enviar(raro);
    await dejarPasarLosAvisos();
    expect(recargar).not.toHaveBeenCalled();
    dejar();
  });

  it("la pestaña que avisa no se recarga a sí misma", async () => {
    const recargar = vi.fn();
    const dejar = escucharOtrasPestanas(recargar);
    pestana = otraPestana();
    sesionTerminada();
    sesionEmpezada();
    await vi.waitFor(() => expect(pestana.recibidos).toHaveLength(2));
    await dejarPasarLosAvisos();
    expect(recargar).not.toHaveBeenCalled();
    dejar();
  });

  it("después de dejar de escuchar, un aviso ya no recarga", async () => {
    const recargar = vi.fn();
    escucharOtrasPestanas(recargar)();
    pestana = otraPestana();
    pestana.enviar({ cambio: "salio" });
    await dejarPasarLosAvisos();
    expect(recargar).not.toHaveBeenCalled();
  });

  it("sin BroadcastChannel en el navegador no avisa ni escucha, y no falla", () => {
    vi.stubGlobal("BroadcastChannel", undefined);
    expect(() => {
      sesionTerminada();
      sesionEmpezada();
      escucharOtrasPestanas(vi.fn())();
    }).not.toThrow();
  });

  describe("un 401 avisa solo si esta pestaña tenía sesión y la pierde", () => {
    const conSesion = async () => {
      simularApi(() => json(200, {}));
      await pedir("GET", "/api/v1/pulso");
    };

    it("con una respuesta de una ruta con sesión, la pérdida avisa «salio» una sola vez y borra el chat", async () => {
      pestana = otraPestana();
      await conSesion();
      const chat = renderHook(useChat).result;
      act(() => escribir("nota sin enviar"));
      act(() => sesionPerdida());
      act(() => sesionPerdida());
      await vi.waitFor(() =>
        expect(pestana.recibidos).toEqual([{ cambio: "salio" }]),
      );
      await dejarPasarLosAvisos();
      expect(pestana.recibidos).toHaveLength(1);
      expect(chat.current.escrito).toBe("");
    });

    it("una pestaña que arrancó sin sesión no avisa, aunque haya usado rutas públicas o recibido errores", async () => {
      pestana = otraPestana();
      simularApi((p) =>
        p.ruta.endsWith("/pulso")
          ? json(401, { error: "sin_sesion" })
          : json(200, {}),
      );
      await pedir("POST", "/api/v1/recuperacion", { correo: "a@b.co" });
      await pedir("POST", "/api/v1/cuentas", { correo: "a@b.co" });
      await pedir("GET", "/api/v1/pulso");
      const chat = renderHook(useChat).result;
      act(() => escribir("nota sin enviar"));
      act(() => sesionPerdida());
      await dejarPasarLosAvisos();
      expect(pestana.recibidos).toEqual([]);
      expect(chat.current.escrito).toBe("");
    });

    it("después de entrar en esta pestaña, perder la sesión avisa", async () => {
      sesionEmpezada();
      pestana = otraPestana();
      sesionPerdida();
      await vi.waitFor(() =>
        expect(pestana.recibidos).toEqual([{ cambio: "salio" }]),
      );
    });

    it("después de cerrar la sesión, un 401 ya no avisa otra vez", async () => {
      await conSesion();
      sesionTerminada();
      pestana = otraPestana();
      sesionPerdida();
      await dejarPasarLosAvisos();
      expect(pestana.recibidos).toEqual([]);
    });

    it("una pestaña que recibe un aviso no avisa con un 401 mientras se recarga", async () => {
      await conSesion();
      const recargar = vi.fn();
      const dejar = escucharOtrasPestanas(recargar);
      pestana = otraPestana();
      pestana.enviar({ cambio: "salio" });
      await vi.waitFor(() => expect(recargar).toHaveBeenCalledTimes(1));
      sesionPerdida();
      await dejarPasarLosAvisos();
      expect(pestana.recibidos).toEqual([]);
      dejar();
    });

    it("una respuesta buena que llega tarde, cuando la pestaña ya recibió un aviso y se está recargando, no hace que el 401 siguiente avise", async () => {
      await conSesion();
      const recargar = vi.fn();
      const dejar = escucharOtrasPestanas(recargar);
      pestana = otraPestana();
      pestana.enviar({ cambio: "salio" });
      await vi.waitFor(() => expect(recargar).toHaveBeenCalledTimes(1));
      // Un pedido hecho antes del cierre responde bien después del aviso; otro ya recibe el 401.
      await conSesion();
      sesionPerdida();
      await dejarPasarLosAvisos();
      expect(pestana.recibidos).toEqual([]);
      dejar();
    });

    it("una respuesta buena que llega tarde, después de cerrar la sesión en esta pestaña, no hace que el 401 siguiente avise", async () => {
      await conSesion();
      sesionTerminada();
      pestana = otraPestana();
      await conSesion();
      sesionPerdida();
      await dejarPasarLosAvisos();
      expect(pestana.recibidos).toEqual([]);
    });

    it("después de soltarla, solo entrar en esta pestaña la confirma otra vez: el 401 siguiente sí avisa", async () => {
      await conSesion();
      sesionTerminada();
      await conSesion();
      sesionEmpezada();
      pestana = otraPestana();
      sesionPerdida();
      await vi.waitFor(() =>
        expect(pestana.recibidos).toEqual([{ cambio: "salio" }]),
      );
    });
  });
});
