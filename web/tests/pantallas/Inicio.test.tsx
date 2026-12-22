import {
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { App } from "../../src/App";
import type { Pulso } from "../../src/api/pulso";
import type { Pendientes } from "../../src/api/repeticiones";
import { json, porTexto, simularApi } from "../ayudas";
import { franja, pulso } from "../datosDePulso";

// Hoy es el 14 de diciembre de 2026, a las 10 a. m. en Colombia.
beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-12-14T15:00:00Z"));
});

const conGastos: Pulso = pulso({
  categorias: [
    franja("Arriendo o cuota de vivienda", "65000000"),
    franja("Alimentación", "12000000"),
    franja("Transporte", "4000000"),
    franja("Otras", "4000000", true),
  ],
});
const sinPendientes: Pendientes = {
  pendientes: [],
  resumen: { total: 0, ingresos: 0, gastos: 0 },
};
const dosPendientes: Pendientes = {
  pendientes: [
    {
      recurrente_id: "r1",
      fecha: "2026-12-01",
      tipo: "ingreso",
      categoria_id: 17,
      medio: "transferencia",
      monto_habitual_centavos: "120000000",
      periodicidad: "mensual",
    },
    {
      recurrente_id: "r2",
      fecha: "2026-12-01",
      tipo: "gasto",
      categoria_id: 4,
      medio: "transferencia",
      monto_habitual_centavos: "65000000",
      periodicidad: "mensual",
    },
  ],
  resumen: { total: 2, ingresos: 1, gastos: 1 },
};

let alPedirPulso: () => Response;
let alPedirPendientes: () => Response;
beforeEach(() => {
  alPedirPulso = () => json(200, conGastos);
  alPedirPendientes = () => json(200, sinPendientes);
});

function api() {
  return simularApi((p) => {
    if (p.ruta === "/api/v1/pulso") return alPedirPulso();
    if (p.ruta === "/api/v1/repeticiones/pendientes")
      return alPedirPendientes();
    if (p.ruta.endsWith("/confirmacion"))
      return json(200, {
        id: "m1",
        tipo: "ingreso",
        monto_centavos: "120000000",
        fecha: "2026-12-01",
      });
    throw new Error(`pedido no previsto: ${p.metodo} ${p.ruta}`);
  });
}

async function abrir() {
  window.history.replaceState(null, "", "/inicio");
  render(<App />);
  await screen.findByRole("region", { name: "Tu plata este mes" });
}

describe("Inicio (E14-PPN 4.1 y 4.1.2)", () => {
  it("es la ruta /inicio: el título es el mes de hoy en Colombia y pide la cuenta (para el saludo), el pulso y lo por confirmar", async () => {
    const pedidos = api();
    await abrir();
    expect(
      screen.getByRole("heading", { level: 1, name: "Diciembre" }),
    ).toBeInTheDocument();
    expect(document.title).toBe("Diciembre · Alcanzamos");
    expect(pedidos.map((p) => `${p.metodo} ${p.ruta}`).sort()).toEqual([
      "GET /api/v1/cuenta",
      "GET /api/v1/pulso",
      "GET /api/v1/repeticiones/pendientes",
    ]);
  });

  it("el mes del título es el de Colombia: a las 10 p. m. del 31 de diciembre allá ya es 1 de enero en UTC, pero sigue siendo diciembre", () => {
    vi.setSystemTime(new Date("2027-01-01T03:00:00Z"));
    simularApi(() => new Promise<Response>(() => undefined));
    window.history.replaceState(null, "", "/inicio");
    render(<App />);
    expect(
      screen.getByRole("heading", { level: 1, name: "Diciembre" }),
    ).toBeInTheDocument();
  });

  it("de arriba abajo: el pulso y «Lo que has gastado este mes»", async () => {
    api();
    await abrir();
    const titulos = screen
      .getAllByRole("heading", { level: 2 })
      .map((h) => h.textContent);
    expect(titulos).toEqual([
      "Tu plata este mes",
      "Lo que has gastado este mes",
    ]);
    expect(document.querySelector(".pulso__cifra")).toHaveTextContent(
      "Te quedan $350.000",
    );
    expect(document.querySelector(".gasto__total")).toHaveTextContent(
      "$850.000",
    );
  });

  it("con faltante, la tarjeta dice «Te faltan» y no hay otro faltante en la pantalla", async () => {
    alPedirPulso = () =>
      json(
        200,
        pulso({
          estado: "faltan",
          faltan_centavos: "13000000",
          quedan_centavos: "0",
          con_presupuesto: true,
        }),
      );
    api();
    await abrir();
    expect(screen.getAllByText(/Te faltan/)).toHaveLength(1);
    expect(screen.queryByText(/Te quedan/)).toBeNull();
    expect(screen.queryByRole("link", { name: "Ver por qué" })).toBeNull();
  });

  it("sin gastos, la tarjeta de gastos lo dice y no dibuja la barra", async () => {
    alPedirPulso = () => json(200, pulso({ categorias: [] }));
    api();
    await abrir();
    expect(
      screen.getByText("Este mes todavía no registras gastos."),
    ).toBeInTheDocument();
  });

  it("sin ningún movimiento: «Todavía no hay movimientos», sin pulso ni barra (E14-PPN 4.1, estado vacío)", async () => {
    alPedirPulso = () => json(200, pulso({ con_movimientos: false }));
    api();
    window.history.replaceState(null, "", "/inicio");
    render(<App />);
    expect(
      await screen.findByRole("heading", {
        name: "Todavía no hay movimientos",
      }),
    ).toBeInTheDocument();
    expect(
      screen.getByText("Registra el primero y aquí verás cómo va el mes."),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("region", { name: "Tu plata este mes" }),
    ).toBeNull();
    expect(
      screen.queryByRole("region", { name: "Lo que has gastado este mes" }),
    ).toBeNull();
  });

  it("con fechas por confirmar, «Por confirmar» va entre el pulso y lo gastado, con «Confirmar todos»", async () => {
    alPedirPendientes = () => json(200, dosPendientes);
    api();
    await abrir();
    const titulos = screen
      .getAllByRole("heading", { level: 2 })
      .map((h) => h.textContent);
    expect(titulos).toEqual([
      "Tu plata este mes",
      "Por confirmar",
      "Lo que has gastado este mes",
    ]);
    expect(
      screen.getByRole("link", { name: "Confirmar todos" }),
    ).toHaveAttribute("href", "/movimientos?confirmar=todos");
  });

  it("sin fechas por confirmar no hay sección", async () => {
    api();
    await abrir();
    expect(screen.queryByRole("heading", { name: "Por confirmar" })).toBeNull();
  });

  it("al confirmar una fecha vuelve a pedir el pulso y lo por confirmar, y avisa", async () => {
    alPedirPendientes = () => json(200, dosPendientes);
    const pedidos = api();
    await abrir();
    const antes = pedidos.filter((p) => p.ruta === "/api/v1/pulso").length;
    fireEvent.click(
      screen.getAllByRole("button", { name: /^Confirmar Salario/ })[0]!,
    );
    await screen.findByText(
      porTexto("Listo, confirmamos tu ingreso de $1.200.000."),
    );
    await waitFor(() =>
      expect(pedidos.filter((p) => p.ruta === "/api/v1/pulso")).toHaveLength(
        antes + 1,
      ),
    );
  });

  it("la navegación lleva «Inicio» activo y «Registrar», que abre el chat con el cuadro listo", async () => {
    api();
    await abrir();
    const nav = within(screen.getAllByRole("navigation")[0]!);
    expect(nav.getByRole("link", { name: "Inicio" })).toHaveAttribute(
      "aria-current",
      "page",
    );
    expect(nav.getByRole("link", { name: "Registrar" })).toHaveAttribute(
      "href",
      "/inicio?escribir",
    );
  });

  it("«Cómo cuidamos tus datos» está a un toque, después del chat, y abre PN-63 desde el menú sabiendo que viene de Inicio", async () => {
    api();
    await abrir();
    const enlace = screen.getByRole("link", {
      name: "Cómo cuidamos tus datos",
    });
    expect(enlace).toHaveAttribute(
      "href",
      "/cuenta/privacidad?desde=%2Finicio",
    );
    expect(
      screen.getByRole("textbox").compareDocumentPosition(enlace) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    fireEvent.click(enlace);
    expect(window.location.pathname).toBe("/cuenta/privacidad");
    expect(window.location.search).toBe("?desde=%2Finicio");
    expect(
      await screen.findByRole("heading", {
        level: 1,
        name: "Cómo cuidamos tus datos",
      }),
    ).toBeInTheDocument();
    fireEvent.click(screen.getByRole("link", { name: "Atrás" }));
    expect(window.location.pathname).toBe("/inicio");
  });

  it("el error de carga es un aviso de información con «Intentar de nuevo», que vuelve a pedir", async () => {
    alPedirPulso = () => json(500, { error: "error_interno" });
    api();
    window.history.replaceState(null, "", "/inicio");
    render(<App />);
    expect(
      await screen.findByText("No pudimos cargar el resumen."),
    ).toBeInTheDocument();
    expect(
      screen.getByText("Tus datos están a salvo. Intenta de nuevo."),
    ).toBeInTheDocument();
    alPedirPulso = () => json(200, conGastos);
    fireEvent.click(screen.getByRole("button", { name: "Intentar de nuevo" }));
    expect(
      await screen.findByRole("region", { name: "Tu plata este mes" }),
    ).toBeInTheDocument();
    expect(screen.queryByText("No pudimos cargar el resumen.")).toBeNull();
  });

  it("si «Por confirmar» falla, también es el error de carga", async () => {
    alPedirPendientes = () => json(500, { error: "error_interno" });
    api();
    window.history.replaceState(null, "", "/inicio");
    render(<App />);
    expect(
      await screen.findByText("No pudimos cargar el resumen."),
    ).toBeInTheDocument();
  });

  it("sin conexión muestra el aviso de siempre", async () => {
    simularApi(() => {
      throw new Error("sin red");
    });
    window.history.replaceState(null, "", "/inicio");
    render(<App />);
    expect(
      await screen.findByText(
        "Sin conexión. Intenta de nuevo cuando vuelvas a tener internet.",
      ),
    ).toBeInTheDocument();
  });

  it("un periodo que no es un mes es un error de carga: no se inventa un mes", async () => {
    alPedirPulso = () => json(200, pulso({ periodo: "2026-13" }));
    api();
    window.history.replaceState(null, "", "/inicio");
    render(<App />);
    expect(
      await screen.findByText("No pudimos cargar el resumen."),
    ).toBeInTheDocument();
  });

  it("sin sesión (401) lleva a PN-60", async () => {
    alPedirPulso = () => json(401, { error: "sin_sesion" });
    api();
    window.history.replaceState(null, "", "/inicio");
    render(<App />);
    await waitFor(() => expect(window.location.pathname).toBe("/entrar"));
  });
});
