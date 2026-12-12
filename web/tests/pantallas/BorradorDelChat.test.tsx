import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { App } from "../../src/App";
import { reiniciarChat } from "../../src/chat";
import { json, porTexto, simularApi, type Pedido } from "../ayudas";
import * as d from "../datosDeChat";
import { pulso } from "../datosDePulso";

// El borrador del chat (E14-PPN 4.1.2.4, 4.1.2.5 y 4.1.2.9): «Guardar» manda el borrador a `POST /api/v1/movimientos`
// con su `id_borrador` como clave de idempotencia; «Corregir» abre el formulario con los datos y guarda con otra clave.
// Hoy es el 14 de diciembre de 2026, a las 10 a. m. en Colombia.
beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-12-14T15:00:00Z"));
  reiniciarChat();
});

const ID = d.borrador.bloque.id_borrador;
const UUID =
  /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const creado = {
  movimiento_id: "m1",
  recurrente_id: null,
  proximas: [],
  pendientes: [],
};
const catalogo = {
  gasto: [
    { id: 1, nombre: "x", general: false },
    { id: 16, nombre: "x", general: true },
  ],
  ingreso: [{ id: 25, nombre: "x", general: true }],
};
const incompleto = {
  ...d.borrador,
  texto: "Falta la categoría. Toca Corregir para completar el borrador.",
  bloque: {
    ...d.borrador.bloque,
    borrador: { ...d.borrador.bloque.borrador, categoria: null },
  },
};

let alGuardar: (pedido: Pedido) => Response | Promise<Response>;
let respuestaDelChat: object;
beforeEach(() => {
  alGuardar = () => json(201, creado);
  respuestaDelChat = d.borrador;
});

function api() {
  return simularApi((p) => {
    if (p.ruta === "/api/v1/pulso") return json(200, pulso());
    if (p.ruta === "/api/v1/repeticiones/pendientes")
      return json(200, {
        pendientes: [],
        resumen: { total: 0, ingresos: 0, gastos: 0 },
      });
    if (p.ruta === "/api/v1/chat/mensajes") return json(200, respuestaDelChat);
    if (p.ruta === "/api/v1/categorias") return json(200, catalogo);
    if (p.ruta === "/api/v1/cuenta")
      return json(200, { nombre: "Lucía Gómez", correo: "lucia@ejemplo.co" });
    if (p.metodo === "POST" && p.ruta === "/api/v1/movimientos")
      return alGuardar(p);
    return json(500, { error: "error_interno" });
  });
}

/** El cuerpo tal como viajó, en texto: un reintento lo repite carácter por carácter. */
const cuerpos = (pedidos: Pedido[]) =>
  pedidos
    .filter((p) => p.metodo === "POST" && p.ruta === "/api/v1/movimientos")
    .map((p) => JSON.stringify(p.cuerpo));
const pedidosDelPulso = (pedidos: Pedido[]) =>
  pedidos.filter((p) => p.ruta === "/api/v1/pulso").length;

const guardados = (pedidos: Pedido[]) =>
  pedidos
    .filter((p) => p.metodo === "POST" && p.ruta === "/api/v1/movimientos")
    .map((p) => p.cuerpo as Record<string, unknown>);

async function conElBorrador() {
  window.history.replaceState(null, "", "/inicio");
  render(<App />);
  const cuadro = await screen.findByRole("textbox", {
    name: "Registra o pregunta algo",
  });
  fireEvent.change(cuadro, { target: { value: "almuerzo 22 mil hoy" } });
  fireEvent.click(screen.getByRole("button", { name: "Enviar" }));
  return screen.findByText(/¿Guardamos este gasto\?|Falta la categoría/);
}

const tarjeta = () => document.querySelector<HTMLElement>(".chat__borrador")!;
const boton = (nombre: string) => screen.getByRole("button", { name: nombre });
const sinBoton = (nombre: string) =>
  expect(screen.queryByRole("button", { name: nombre })).toBeNull();
const guardadoEnLaTarjeta = async (texto: string) =>
  expect(
    await within(tarjeta()).findByText(porTexto(texto)),
  ).toBeInTheDocument();

describe("El borrador del chat: lo que muestra", () => {
  it("el monto, la categoría con «(sugerida)», la descripción, el apoyo, «Guardar» y «Corregir»", async () => {
    api();
    respuestaDelChat = {
      ...d.borrador,
      bloque: {
        ...d.borrador.bloque,
        borrador: { ...d.borrador.bloque.borrador, descripcion: "Corrientazo" },
      },
    };
    await conElBorrador();
    expect(tarjeta()).toHaveTextContent("$22.000");
    expect(
      within(tarjeta()).getByText("Alimentación (sugerida)"),
    ).toBeVisible();
    expect(within(tarjeta()).getByText("Corrientazo")).toBeVisible();
    expect(tarjeta()).toHaveTextContent(
      "Gasto · Efectivo · 14 de diciembre de 2026",
    );
    expect(boton("Guardar")).toHaveClass("boton--primario");
    expect(boton("Corregir")).toHaveClass("boton--texto");
  });

  it("sin categoría: el texto del API y solo «Corregir»", async () => {
    api();
    respuestaDelChat = incompleto;
    await conElBorrador();
    expect(
      screen.getByText(
        "Falta la categoría. Toca Corregir para completar el borrador.",
      ),
    ).toBeVisible();
    sinBoton("Guardar");
    expect(boton("Corregir")).toBeVisible();
  });
});

describe("«Guardar» en el borrador del chat", () => {
  it("manda el borrador con su id como clave; al guardar, «Listo, registramos tu gasto de $22.000.», «Ver en Movimientos» y el foco en el aviso", async () => {
    const pedidos = api();
    await conElBorrador();
    fireEvent.click(boton("Guardar"));
    await guardadoEnLaTarjeta("Listo, registramos tu gasto de $22.000.");
    expect(guardados(pedidos)).toEqual([
      {
        monto_centavos: 2200000,
        tipo: "gasto",
        fecha: "2026-12-14",
        categoria_id: 1,
        medio: "efectivo",
        clave_idempotencia: ID,
      },
    ]);
    const aviso = within(tarjeta()).getByRole("status");
    expect(aviso).toHaveClass("aviso--informacion");
    await waitFor(() => expect(aviso).toHaveFocus());
    expect(
      within(tarjeta()).getByRole("link", { name: "Ver en Movimientos" }),
    ).toHaveAttribute("href", "/movimientos?periodo=2026-12");
    sinBoton("Guardar");
    sinBoton("Corregir");
  });

  it("dos toques seguidos en «Guardar» mandan un solo pedido", async () => {
    let soltar = () => {};
    alGuardar = () =>
      new Promise((listo) => {
        soltar = () => listo(json(201, creado));
      });
    const pedidos = api();
    await conElBorrador();
    fireEvent.click(boton("Guardar"));
    fireEvent.click(boton("Guardar"));
    expect(boton("Guardar")).toHaveAttribute("aria-disabled", "true");
    await act(async () => soltar());
    await guardadoEnLaTarjeta("Listo, registramos tu gasto de $22.000.");
    expect(guardados(pedidos)).toHaveLength(1);
  });

  it.each([
    [
      "sin conexión",
      () => Promise.reject(new Error("sin red")),
      "Sin conexión. Intenta de nuevo cuando vuelvas a tener internet.",
    ],
    [
      "un 500",
      () => json(500, { error: "error_interno" }),
      "No pudimos guardar tu gasto.",
    ],
    [
      "un 409 de una carrera",
      () => json(409, { error: "conflicto_concurrente" }),
      "No pudimos guardar tu gasto.",
    ],
  ])(
    "%s: no se sabe si se guardó; solo queda «Intentar de nuevo», que manda exactamente el mismo cuerpo",
    async (_caso, falla, titulo) => {
      alGuardar = falla;
      const pedidos = api();
      await conElBorrador();
      fireEvent.click(boton("Guardar"));
      const aviso = await within(tarjeta()).findByRole("status");
      expect(aviso).toHaveTextContent(titulo);
      await waitFor(() => expect(aviso).toHaveFocus());
      sinBoton("Corregir");
      sinBoton("Guardar");

      alGuardar = () => json(201, creado);
      fireEvent.click(boton("Intentar de nuevo"));
      await guardadoEnLaTarjeta("Listo, registramos tu gasto de $22.000.");
      const [primero, segundo] = cuerpos(pedidos);
      expect(segundo).toBe(primero);
      expect(guardados(pedidos)[0]?.clave_idempotencia).toBe(ID);
    },
  );

  it("un 500 dice también «Lo que escribiste sigue ahí. Intenta de nuevo.»", async () => {
    alGuardar = () => json(500, { error: "error_interno" });
    api();
    await conElBorrador();
    fireEvent.click(boton("Guardar"));
    expect(
      await within(tarjeta()).findByText(
        "Lo que escribiste sigue ahí. Intenta de nuevo.",
      ),
    ).toBeVisible();
  });

  it("un 409 de clave reutilizada que llega tarde, después de un guardado que sí se hizo, se ve como guardado y nunca como «No pudimos guardar»", async () => {
    alGuardar = () => Promise.reject(new Error("se cortó la respuesta"));
    const pedidos = api();
    await conElBorrador();
    fireEvent.click(boton("Guardar"));
    await within(tarjeta()).findByRole("status");
    alGuardar = () => json(409, { error: "clave_idempotencia_reutilizada" });
    fireEvent.click(boton("Intentar de nuevo"));
    await guardadoEnLaTarjeta("Listo, registramos tu gasto de $22.000.");
    expect(screen.queryByText(/No pudimos guardar/)).toBeNull();
    expect(guardados(pedidos)).toHaveLength(2);
    sinBoton("Intentar de nuevo");
  });

  it("un 422 con texto de E14 muestra ese error y solo «Corregir»", async () => {
    alGuardar = () =>
      json(422, {
        error: "datos_invalidos",
        campos: { monto_centavos: "monto_no_positivo" },
      });
    api();
    await conElBorrador();
    fireEvent.click(boton("Guardar"));
    expect(await within(tarjeta()).findByRole("status")).toHaveTextContent(
      "El monto debe ser mayor que $0.",
    );
    sinBoton("Intentar de nuevo");
    sinBoton("Guardar");
    expect(boton("Corregir")).toBeVisible();
  });

  it.each([
    [
      "un 422 sin texto de E14",
      () =>
        json(422, {
          error: "datos_invalidos",
          campos: { categoria_id: "categoria_invalida" },
        }),
    ],
    ["un 400", () => json(400, { error: "solicitud_invalida" })],
  ])("%s: «No pudimos guardar tu gasto.» y solo «Corregir»", async (_c, f) => {
    alGuardar = f;
    api();
    await conElBorrador();
    fireEvent.click(boton("Guardar"));
    expect(await within(tarjeta()).findByRole("status")).toHaveTextContent(
      "No pudimos guardar tu gasto.",
    );
    sinBoton("Intentar de nuevo");
    expect(boton("Corregir")).toBeVisible();
  });

  it("un 401 lleva a /entrar", async () => {
    alGuardar = () => json(401, { error: "sin_sesion" });
    api();
    await conElBorrador();
    fireEvent.click(boton("Guardar"));
    await waitFor(() => expect(window.location.pathname).toBe("/entrar"));
  });
});

describe("«Corregir» en el borrador del chat", () => {
  const guardarFormulario = () =>
    fireEvent.click(screen.getByRole("button", { name: "Guardar" }));

  it("abre el formulario con los datos y el foco en el título; guarda con una clave nueva, vuelve a Inicio con el aviso y la tarjeta queda guardada", async () => {
    const pedidos = api();
    await conElBorrador();
    fireEvent.click(boton("Corregir"));
    await screen.findByLabelText("Monto");
    expect(window.location.pathname).toBe("/registrar");
    expect(
      screen.getByRole("heading", { level: 1, name: "Registrar" }),
    ).toHaveFocus();
    expect(screen.getByLabelText("Monto")).toHaveValue("$22.000");
    expect(screen.getByLabelText("Fecha")).toHaveValue("2026-12-14");
    expect(screen.getByRole("radio", { name: "Alimentación" })).toBeChecked();
    expect(screen.getByRole("radio", { name: "Efectivo" })).toBeChecked();

    fireEvent.change(screen.getByLabelText("Monto"), {
      target: { value: "25.000" },
    });
    guardarFormulario();
    await waitFor(() => expect(window.location.pathname).toBe("/inicio"));
    // El aviso de 3.1 arriba de Inicio, como al guardar desde «Usar el formulario».
    expect(
      await screen.findByText(
        porTexto("Listo, registramos tu gasto de $25.000."),
        { selector: "#mensaje-de-estado .aviso__titulo" },
      ),
    ).toBeVisible();
    const [cuerpo] = guardados(pedidos);
    expect(cuerpo?.clave_idempotencia).toMatch(UUID);
    expect(cuerpo?.clave_idempotencia).not.toBe(ID);
    expect(cuerpo?.monto_centavos).toBe(2500000);
    // La tarjeta del chat queda guardada con lo que se guardó: la clave del borrador ya no se puede usar.
    await screen.findByText("¿Guardamos este gasto?");
    expect(tarjeta()).toHaveTextContent("$25.000");
    expect(
      within(tarjeta()).getByText(
        porTexto("Listo, registramos tu gasto de $25.000."),
      ),
    ).toBeInTheDocument();
    sinBoton("Corregir");
    expect(screen.queryByRole("button", { name: "Guardar" })).toBeNull();
  });

  it("los reintentos y los dobles toques del formulario corregido repiten la misma clave nueva", async () => {
    alGuardar = () => Promise.reject(new Error("sin red"));
    const pedidos = api();
    await conElBorrador();
    fireEvent.click(boton("Corregir"));
    await screen.findByLabelText("Monto");
    guardarFormulario();
    await screen.findByText(/Sin conexión/);
    alGuardar = () => json(201, creado);
    fireEvent.click(screen.getByRole("button", { name: "Intentar de nuevo" }));
    await waitFor(() => expect(window.location.pathname).toBe("/inicio"));
    const claves = guardados(pedidos).map((c) => c.clave_idempotencia);
    expect(claves).toHaveLength(2);
    expect(claves[0]).toMatch(UUID);
    expect(claves[1]).toBe(claves[0]);
    expect(claves[0]).not.toBe(ID);
  });

  it("un 409 de clave reutilizada en el formulario corregido es que ya se guardó: vuelve a Inicio con el aviso", async () => {
    alGuardar = () => json(409, { error: "clave_idempotencia_reutilizada" });
    api();
    await conElBorrador();
    fireEvent.click(boton("Corregir"));
    await screen.findByLabelText("Monto");
    guardarFormulario();
    await waitFor(() => expect(window.location.pathname).toBe("/inicio"));
    // El aviso de 3.1 arriba de Inicio, como al guardar desde «Usar el formulario».
    expect(
      await screen.findByText(
        porTexto("Listo, registramos tu gasto de $22.000."),
        { selector: "#mensaje-de-estado .aviso__titulo" },
      ),
    ).toBeVisible();
    expect(screen.queryByText(/No pudimos guardar/)).toBeNull();
  });

  it("sin categoría: el formulario llega sin categoría y, con una elegida, guarda y la tarjeta queda guardada con su nombre", async () => {
    const pedidos = api();
    respuestaDelChat = incompleto;
    await conElBorrador();
    fireEvent.click(boton("Corregir"));
    await screen.findByLabelText("Monto");
    expect(screen.getByLabelText("Monto")).toHaveValue("$22.000");
    guardarFormulario();
    expect(await screen.findByText("Falta elegir la categoría.")).toBeVisible();
    fireEvent.click(screen.getByRole("radio", { name: "Otros gastos" }));
    guardarFormulario();
    await waitFor(() => expect(window.location.pathname).toBe("/inicio"));
    await screen.findByText(/Falta la categoría/);
    expect(within(tarjeta()).getByText("Otros gastos")).toBeVisible();
    expect(guardados(pedidos)[0]?.categoria_id).toBe(16);
  });

  it("Atrás del formulario vuelve a Inicio con la conversación", async () => {
    api();
    await conElBorrador();
    fireEvent.click(boton("Corregir"));
    await screen.findByLabelText("Monto");
    fireEvent.click(screen.getByRole("link", { name: "Atrás" }));
    expect(window.location.pathname).toBe("/inicio");
    expect(await screen.findByText("¿Guardamos este gasto?")).toBeVisible();
    expect(boton("Guardar")).toBeVisible();
  });
});

describe("Inicio: el saludo, el símbolo y el contador", () => {
  it("con la conversación vacía saluda «Hola, {nombre}» solo con el primer nombre y el símbolo de Alcanzamos", async () => {
    api();
    window.history.replaceState(null, "", "/inicio");
    render(<App />);
    expect(await screen.findByText("Hola, Lucía")).toBeVisible();
    const simbolo = document.querySelector<HTMLImageElement>(
      ".chat__saludo .chat__avatar img",
    );
    expect(simbolo?.getAttribute("src")).toMatch(/simbolo-inverso/);
    expect(simbolo).toHaveAttribute("alt", "");
  });

  it("cada respuesta lleva el símbolo; el saludo se va al empezar la conversación", async () => {
    api();
    await conElBorrador();
    expect(screen.queryByText("Hola, Lucía")).toBeNull();
    expect(
      document.querySelector(".chat__alcanzamos .chat__avatar img"),
    ).not.toBeNull();
  });

  it("el contador aparece desde 240 caracteres: «{usados}/280» en pantalla y «Te quedan {restantes} caracteres.» para el lector", async () => {
    api();
    window.history.replaceState(null, "", "/inicio");
    render(<App />);
    const cuadro = await screen.findByRole("textbox", {
      name: "Registra o pregunta algo",
    });
    fireEvent.change(cuadro, { target: { value: "a".repeat(239) } });
    expect(document.querySelector(".chat__contador")).toBeNull();
    expect(cuadro).not.toHaveAccessibleDescription();
    fireEvent.change(cuadro, { target: { value: "a".repeat(240) } });
    const contador = document.querySelector(".chat__contador")!;
    expect(contador).toHaveTextContent("240/280");
    expect(contador).toHaveAttribute("aria-hidden", "true");
    expect(cuadro).toHaveAccessibleDescription("Te quedan 40 caracteres.");
    fireEvent.change(cuadro, { target: { value: "a".repeat(279) } });
    expect(cuadro).toHaveAccessibleDescription("Te queda 1 carácter.");
    fireEvent.change(cuadro, { target: { value: "a".repeat(280) } });
    expect(contador).toHaveTextContent("280/280");
    expect(cuadro).toHaveAccessibleDescription("Te quedan 0 caracteres.");
  });
});

describe("Mientras no se sabe si se guardó", () => {
  const guardarFormulario = () =>
    fireEvent.click(screen.getByRole("button", { name: "Guardar" }));
  const sinRed = () => Promise.reject(new Error("se cortó la respuesta"));

  it("un 4xx que prueba que no se guardó devuelve la tarjeta a lo de siempre: «Corregir» vuelve", async () => {
    alGuardar = sinRed;
    api();
    await conElBorrador();
    fireEvent.click(boton("Guardar"));
    await within(tarjeta()).findByRole("status");
    sinBoton("Corregir");
    alGuardar = () => json(400, { error: "solicitud_invalida" });
    fireEvent.click(boton("Intentar de nuevo"));
    expect(
      await within(tarjeta()).findByText("No pudimos guardar tu gasto."),
    ).toBeVisible();
    expect(boton("Corregir")).toBeVisible();
  });

  it("un reintento después de la medianoche de Bogotá manda la misma fecha y el mismo cuerpo", async () => {
    vi.setSystemTime(new Date("2026-12-15T04:59:00Z"));
    alGuardar = sinRed;
    const pedidos = api();
    await conElBorrador();
    fireEvent.click(boton("Corregir"));
    await screen.findByLabelText("Monto");
    guardarFormulario();
    await screen.findByText(/Sin conexión/);
    vi.setSystemTime(new Date("2026-12-15T05:01:00Z"));
    alGuardar = () => json(201, creado);
    fireEvent.click(screen.getByRole("button", { name: "Intentar de nuevo" }));
    await waitFor(() => expect(window.location.pathname).toBe("/inicio"));
    const [primero, segundo] = cuerpos(pedidos);
    expect(segundo).toBe(primero);
    expect(guardados(pedidos)[1]?.fecha).toBe("2026-12-14");
  });

  it("en el formulario corregido: los campos quedan bloqueados, sin «Guardar», y solo «Intentar de nuevo» manda lo mismo", async () => {
    alGuardar = sinRed;
    const pedidos = api();
    await conElBorrador();
    fireEvent.click(boton("Corregir"));
    await screen.findByLabelText("Monto");
    fireEvent.change(screen.getByLabelText("Monto"), {
      target: { value: "25.000" },
    });
    guardarFormulario();
    await screen.findByText(/Sin conexión/);
    expect(screen.getByLabelText("Monto")).toBeDisabled();
    expect(screen.getByRole("radio", { name: "Alimentación" })).toBeDisabled();
    expect(screen.queryByRole("button", { name: "Guardar" })).toBeNull();
    alGuardar = () => json(409, { error: "clave_idempotencia_reutilizada" });
    fireEvent.click(screen.getByRole("button", { name: "Intentar de nuevo" }));
    await waitFor(() => expect(window.location.pathname).toBe("/inicio"));
    expect(
      await screen.findByText(
        porTexto("Listo, registramos tu gasto de $25.000."),
        {
          selector: "#mensaje-de-estado .aviso__titulo",
        },
      ),
    ).toBeVisible();
    const [primero, segundo] = cuerpos(pedidos);
    expect(segundo).toBe(primero);
  });

  it("si la persona deja el formulario, la tarjeta solo ofrece reabrirlo bloqueado con la misma clave y lo que mandó; queda un movimiento con el monto anunciado", async () => {
    alGuardar = sinRed;
    const pedidos = api();
    await conElBorrador();
    fireEvent.click(boton("Corregir"));
    await screen.findByLabelText("Monto");
    fireEvent.change(screen.getByLabelText("Monto"), {
      target: { value: "25.000" },
    });
    guardarFormulario();
    await screen.findByText(/Sin conexión/);
    fireEvent.click(screen.getByRole("link", { name: "Atrás" }));
    await screen.findByText("¿Guardamos este gasto?");
    sinBoton("Guardar");
    sinBoton("Corregir");
    expect(tarjeta()).toHaveTextContent("$25.000");
    fireEvent.click(boton("Intentar de nuevo"));
    await screen.findByLabelText("Monto");
    expect(window.location.pathname).toBe("/registrar");
    // Lo escrito tal cual (sin salir del campo, el monto no se reescribe como «$25.000»).
    expect(screen.getByLabelText("Monto")).toHaveValue("25.000");
    expect(screen.getByLabelText("Monto")).toBeDisabled();
    alGuardar = () => json(201, creado);
    fireEvent.click(screen.getByRole("button", { name: "Intentar de nuevo" }));
    await waitFor(() => expect(window.location.pathname).toBe("/inicio"));
    await screen.findByText("¿Guardamos este gasto?");
    expect(
      within(tarjeta()).getByText(
        porTexto("Listo, registramos tu gasto de $25.000."),
      ),
    ).toBeInTheDocument();
    const [primero, segundo] = cuerpos(pedidos);
    expect(segundo).toBe(primero);
    expect(guardados(pedidos)[0]?.clave_idempotencia).not.toBe(ID);
  });
});

describe("El pulso al guardar desde el chat", () => {
  it("cuando el API confirma el guardado, Inicio vuelve a leer el pulso y lo por confirmar", async () => {
    const pedidos = api();
    await conElBorrador();
    const antes = pedidosDelPulso(pedidos);
    fireEvent.click(boton("Guardar"));
    await guardadoEnLaTarjeta("Listo, registramos tu gasto de $22.000.");
    await waitFor(() => expect(pedidosDelPulso(pedidos)).toBe(antes + 1));
  });

  it("mientras no se sabe si se guardó, no lo pide", async () => {
    alGuardar = () => Promise.reject(new Error("sin red"));
    const pedidos = api();
    await conElBorrador();
    const antes = pedidosDelPulso(pedidos);
    fireEvent.click(boton("Guardar"));
    await within(tarjeta()).findByRole("status");
    await act(() => new Promise((listo) => setTimeout(listo, 20)));
    expect(pedidosDelPulso(pedidos)).toBe(antes);
  });

  it("si esa lectura falla, se queda el pulso anterior y no hay error encima del aviso", async () => {
    const pedidos = api();
    await conElBorrador();
    await screen.findByText(porTexto("Te quedan $350.000"));
    vi.stubGlobal(
      "fetch",
      vi.fn(async (ruta: string, opciones?: RequestInit) => {
        pedidos.push({
          metodo: opciones?.method ?? "GET",
          ruta,
          cuerpo: undefined,
        });
        if (opciones?.method === "POST") return json(201, creado);
        return json(500, { error: "error_interno" });
      }),
    );
    fireEvent.click(boton("Guardar"));
    await guardadoEnLaTarjeta("Listo, registramos tu gasto de $22.000.");
    await waitFor(() =>
      expect(pedidos.filter((p) => p.ruta === "/api/v1/pulso").length).toBe(2),
    );
    await act(() => new Promise((listo) => setTimeout(listo, 20)));
    expect(screen.getByText(porTexto("Te quedan $350.000"))).toBeVisible();
    expect(screen.queryByText("No pudimos cargar el resumen.")).toBeNull();
  });
});
