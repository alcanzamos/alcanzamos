import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { App } from "../../src/App";
import { reiniciarChat } from "../../src/chat";
import {
  dejarPasarLosAvisos,
  json,
  otraPestana,
  porTexto,
  simularApi,
  type Pedido,
} from "../ayudas";
import * as d from "../datosDeChat";
import { franja, pulso } from "../datosDePulso";

// Hoy es el 14 de diciembre de 2026, a las 10 a. m. en Colombia.
beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-12-14T15:00:00Z"));
  reiniciarChat();
});

let alChatear: (pedido: Pedido) => Response | Promise<Response>;
beforeEach(() => {
  alChatear = () => json(200, d.desglose);
});

function api() {
  return simularApi((p) => {
    if (p.ruta === "/api/v1/pulso")
      return json(
        200,
        pulso({
          categorias: [
            franja("Arriendo", "65000000"),
            franja("Otras", "4000000", true),
          ],
        }),
      );
    if (p.ruta === "/api/v1/repeticiones/pendientes")
      return json(200, {
        pendientes: [],
        resumen: { total: 0, ingresos: 0, gastos: 0 },
      });
    if (p.ruta === "/api/v1/chat/mensajes") return alChatear(p);
    if (p.ruta === "/api/v1/sesiones/actual") return json(204);
    if (p.ruta === "/api/v1/sesiones") return json(200, { estado: "activa" });
    return json(500, { error: "error_interno" });
  });
}

async function abrir(ruta = "/inicio") {
  window.history.replaceState(null, "", ruta);
  render(<App />);
  await screen.findByRole("textbox", { name: "Registra o pregunta algo" });
}

const cuadro = () =>
  screen.getByRole("textbox", { name: "Registra o pregunta algo" });
const escribir = (texto: string) =>
  fireEvent.change(cuadro(), { target: { value: texto } });
const enviar = () =>
  fireEvent.click(screen.getByRole("button", { name: "Enviar" }));
const delChat = (pedidos: Pedido[]) =>
  pedidos.filter((p) => p.ruta === "/api/v1/chat/mensajes");
const inferior = () =>
  document.querySelector<HTMLElement>(".navegacion-inferior")!;

describe("Inicio con chat: el cuadro de texto (E14-PPN 4.1.2.7)", () => {
  it("lleva el cuadro «Registra o pregunta algo», el enlace «Usar el formulario» al formulario vacío y las tres sugerencias; sin micrófono ni «Enviar» con el cuadro vacío", async () => {
    api();
    await abrir();
    expect(cuadro()).toHaveAttribute("maxlength", "280");
    expect(
      screen.getByRole("link", { name: "Usar el formulario" }),
    ).toHaveAttribute("href", "/registrar");
    expect(
      screen
        .getAllByRole("button")
        .map((b) => b.textContent)
        .filter((t) => /\?|almuerzo/.test(t ?? "")),
    ).toEqual([
      "¿Cuánto me queda este mes?",
      "¿En qué se me fue la plata?",
      "almuerzo 22 mil hoy",
    ]);
    expect(screen.queryByRole("button", { name: "Enviar" })).toBeNull();
    expect(screen.queryByRole("button", { name: /audio|imagen/i })).toBeNull();
  });

  it("al escribir aparece «Enviar»; enviar manda el texto, muestra lo que dijo la persona y la respuesta, y vacía el cuadro", async () => {
    const pedidos = api();
    await abrir();
    escribir("¿En qué se me fue la plata?");
    enviar();
    expect(
      await screen.findByText(/Lo que más pesa es Arriendo/),
    ).toBeVisible();
    expect(delChat(pedidos).map((p) => p.cuerpo)).toEqual([
      { texto: "¿En qué se me fue la plata?" },
    ]);
    expect(
      within(document.querySelector(".chat__mensajes")!).getAllByText(
        "¿En qué se me fue la plata?",
      ),
    ).toHaveLength(1);
    expect(cuadro()).toHaveValue("");
    expect(screen.queryByRole("button", { name: "Enviar" })).toBeNull();
  });

  it("un cuadro vacío no envía nada y dice «Falta escribir el gasto o el ingreso.»", async () => {
    const pedidos = api();
    await abrir();
    fireEvent.submit(cuadro().closest("form")!);
    expect(
      await screen.findByText("Falta escribir el gasto o el ingreso."),
    ).toBeVisible();
    expect(cuadro()).toHaveAttribute("aria-invalid", "true");
    expect(delChat(pedidos)).toHaveLength(0);
  });

  it("una sugerencia envía su pregunta; «almuerzo 22 mil hoy» solo llena el cuadro y no envía nada", async () => {
    const pedidos = api();
    await abrir();
    fireEvent.click(
      screen.getByRole("button", { name: "almuerzo 22 mil hoy" }),
    );
    expect(cuadro()).toHaveValue("almuerzo 22 mil hoy");
    expect(cuadro()).toHaveFocus();
    expect(delChat(pedidos)).toHaveLength(0);

    escribir("");
    fireEvent.click(
      screen.getByRole("button", { name: "¿Cuánto me queda este mes?" }),
    );
    await screen.findByText(/Lo que más pesa es Arriendo/);
    expect(delChat(pedidos).map((p) => p.cuerpo)).toEqual([
      { texto: "¿Cuánto me queda este mes?" },
    ]);
  });

  it("las sugerencias de una respuesta son chips que envían esa pregunta", async () => {
    const pedidos = api();
    await abrir();
    escribir("hola");
    enviar();
    await screen.findByText(/Lo que más pesa/);
    alChatear = () => json(200, d.queda);
    fireEvent.click(
      within(document.querySelector(".chat__mensajes")!).getByRole("button", {
        name: "¿Cuánto me queda este mes?",
      }),
    );
    expect(
      await screen.findByText(porTexto("Este mes te quedan $350.000.")),
    ).toBeVisible();
    expect(delChat(pedidos).at(-1)?.cuerpo).toEqual({
      texto: "¿Cuánto me queda este mes?",
    });
  });
});

describe("Inicio con chat: «Ver detalle» (E14-PPN 4.1.2.1)", () => {
  it("bajo la barra, envía «¿En qué se me fue la plata?» y la respuesta es el desglose", async () => {
    const pedidos = api();
    await abrir();
    const tarjeta = await screen.findByRole("region", {
      name: "Lo que has gastado este mes",
    });
    fireEvent.click(
      within(tarjeta).getByRole("button", { name: "Ver detalle" }),
    );
    expect(await screen.findByText("Otras")).toBeVisible();
    expect(delChat(pedidos).map((p) => p.cuerpo)).toEqual([
      { texto: "¿En qué se me fue la plata?" },
    ]);
    expect(document.querySelector(".chat__total")).toHaveTextContent(
      "$850.000",
    );
  });
});

describe("Inicio con chat: errores", () => {
  it.each([
    ["sin conexión", () => Promise.reject(new Error("sin red"))],
    ["un 500", () => json(500, { error: "error_interno" })],
  ])(
    "%s: el texto de E14, lo escrito sigue en el cuadro y «Intentar de nuevo» lo envía otra vez sin repetir la burbuja",
    async (_caso, falla) => {
      const pedidos = api();
      alChatear = falla;
      await abrir();
      escribir("¿Cuánto me queda este mes?");
      enviar();
      expect(
        await screen.findByText(
          "No pudimos responder ahora. Lo que escribiste sigue ahí.",
        ),
      ).toBeVisible();
      expect(cuadro()).toHaveValue("¿Cuánto me queda este mes?");

      alChatear = () => json(200, d.queda);
      fireEvent.click(
        screen.getByRole("button", { name: "Intentar de nuevo" }),
      );
      expect(
        await screen.findByText(porTexto("Este mes te quedan $350.000.")),
      ).toBeVisible();
      expect(delChat(pedidos)).toHaveLength(2);
      expect(
        screen.queryByText(/No pudimos responder ahora/),
      ).not.toBeInTheDocument();
      const mensajes = document.querySelector<HTMLElement>(".chat__mensajes")!;
      expect(
        within(mensajes).getAllByText("¿Cuánto me queda este mes?"),
      ).toHaveLength(1);
      expect(cuadro()).toHaveValue("");
    },
  );

  it("el bloque `error` del API también ofrece «Intentar de nuevo»", async () => {
    api();
    alChatear = () => json(200, d.conError);
    await abrir();
    escribir("registra algo");
    enviar();
    expect(
      await screen.findByRole("button", { name: "Intentar de nuevo" }),
    ).toBeVisible();
  });

  it("un 401 sigue el manejo de la sesión: lleva a /entrar con «Tu sesión se cerró»", async () => {
    api();
    alChatear = () => json(401, { error: "sin_sesion" });
    await abrir();
    escribir("hola");
    enviar();
    await waitFor(() => expect(window.location.pathname).toBe("/entrar"));
    expect(screen.queryByText(/No pudimos responder ahora/)).toBeNull();
  });
});

describe("Inicio con chat: formatos y enlaces", () => {
  it("la confirmación se ve sin «Guardar»; «Usar el formulario» sigue ahí como único camino al formulario", async () => {
    api();
    alChatear = () => json(200, d.borrador);
    await abrir();
    escribir("almuerzo 22 mil hoy");
    enviar();
    expect(await screen.findByText("¿Guardamos este gasto?")).toBeVisible();
    expect(screen.queryByRole("button", { name: "Guardar" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Corregir" })).toBeNull();
    expect(
      screen.getByRole("link", { name: "Usar el formulario" }),
    ).toBeVisible();
  });

  it("«Ver en Movimientos» lleva a Movimientos del mes de la respuesta", async () => {
    api();
    await abrir();
    escribir("¿En qué se me fue la plata?");
    enviar();
    fireEvent.click(
      await screen.findByRole("link", { name: "Ver en Movimientos" }),
    );
    expect(window.location.pathname + window.location.search).toBe(
      "/movimientos?periodo=2026-12",
    );
  });

  it("con faltante muestra «Te faltan» en Atención y no ofrece «Ver por qué»: la pantalla del aviso todavía no existe", async () => {
    api();
    alChatear = () => json(200, d.faltan);
    await abrir();
    escribir("¿Cuánto me queda este mes?");
    enviar();
    expect(
      await screen.findByText(porTexto("Este mes te faltan $130.000.")),
    ).toBeVisible();
    expect(document.querySelector(".chat__monto--atencion")).toHaveTextContent(
      "$130.000",
    );
    expect(screen.queryByRole("link", { name: "Ver por qué" })).toBeNull();
    expect(screen.queryByRole("link", { name: /Ver en/ })).toBeNull();
  });

  it("«Ver en Movimientos» lleva a Movimientos y el chat queda en la burbuja «Abrir la conversación»", async () => {
    api();
    await abrir();
    expect(
      screen.queryByRole("button", { name: "Abrir la conversación" }),
    ).toBeNull();
    escribir("¿En qué se me fue la plata?");
    enviar();
    fireEvent.click(
      await screen.findByRole("link", { name: "Ver en Movimientos" }),
    );
    expect(window.location.pathname + window.location.search).toBe(
      "/movimientos?periodo=2026-12",
    );
    expect(
      await screen.findByRole("button", { name: "Abrir la conversación" }),
    ).toBeVisible();
  });

  it("la burbuja reabre la conversación en el último mensaje; «Minimizar» y Escape la cierran y el foco vuelve a la burbuja", async () => {
    api();
    await abrir();
    escribir("¿En qué se me fue la plata?");
    enviar();
    fireEvent.click(
      await screen.findByRole("link", { name: "Ver en Movimientos" }),
    );
    const burbuja = await screen.findByRole("button", {
      name: "Abrir la conversación",
    });
    fireEvent.click(burbuja);
    const panel = document.querySelector<HTMLElement>(".chat-panel")!;
    expect(
      within(panel).getByText(/Lo que más pesa es Arriendo/),
    ).toBeVisible();
    expect(
      within(panel).getByRole("textbox", { name: "Registra o pregunta algo" }),
    ).toHaveFocus();

    fireEvent.click(within(panel).getByRole("button", { name: "Minimizar" }));
    expect(document.querySelector(".chat-panel")).toBeNull();
    expect(
      screen.getByRole("button", { name: "Abrir la conversación" }),
    ).toHaveFocus();

    fireEvent.click(
      screen.getByRole("button", { name: "Abrir la conversación" }),
    );
    fireEvent.keyDown(document.querySelector(".chat-panel")!, {
      key: "Escape",
    });
    expect(document.querySelector(".chat-panel")).toBeNull();
    expect(
      screen.getByRole("button", { name: "Abrir la conversación" }),
    ).toHaveFocus();
  });

  it("una respuesta que llega con el chat minimizado pone el punto en la burbuja; al abrirla se quita", async () => {
    api();
    await abrir();
    escribir("¿En qué se me fue la plata?");
    enviar();
    fireEvent.click(
      await screen.findByRole("link", { name: "Ver en Movimientos" }),
    );
    fireEvent.click(
      await screen.findByRole("button", { name: "Abrir la conversación" }),
    );
    let contestar: (r: Response) => void = () => undefined;
    alChatear = () => new Promise<Response>((r) => (contestar = r));
    escribir("¿Cuánto me queda este mes?");
    enviar();
    fireEvent.click(screen.getByRole("button", { name: "Minimizar" }));
    await act(async () => contestar(json(200, d.queda)));
    const burbuja = screen.getByRole("button", {
      name: "Abrir la conversación. Hay una respuesta nueva.",
    });
    fireEvent.click(burbuja);
    expect(
      within(document.querySelector<HTMLElement>(".chat-panel")!).getByText(
        porTexto("Este mes te quedan $350.000."),
      ),
    ).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "Minimizar" }));
    expect(
      screen.getByRole("button", { name: "Abrir la conversación" }),
    ).toBeVisible();
  });

  it("sin haber seguido un enlace no hay burbuja en Movimientos", async () => {
    api();
    window.history.replaceState(null, "", "/movimientos");
    render(<App />);
    await screen.findAllByRole("link", { name: "Registrar" });
    expect(
      screen.queryByRole("button", { name: /Abrir la conversación/ }),
    ).toBeNull();
  });
});

// La conversación es de quien tiene la sesión: se borra al cerrar la sesión, con un 401 y cuando una cuenta entra, y
// nunca solo por pasar por /entrar.
describe("Inicio con chat: la conversación y la sesión", () => {
  let pestana: ReturnType<typeof otraPestana>;
  beforeEach(() => {
    pestana = otraPestana();
  });
  afterEach(() => pestana.cerrar());
  const ir = (ruta: string) =>
    act(() => {
      window.history.pushState(null, "", ruta);
      window.dispatchEvent(new Event("alcanzamos:navegacion"));
    });
  const atras = (ruta: string) =>
    act(() => {
      window.history.replaceState(null, "", ruta);
      window.dispatchEvent(new PopStateEvent("popstate"));
    });
  const conversacionVacia = () =>
    expect(
      document.querySelectorAll(
        ".chat__persona, .chat__respuesta, .chat__puntos",
      ),
    ).toHaveLength(0);
  async function conUnaRespuesta() {
    await abrir();
    escribir("¿En qué se me fue la plata?");
    enviar();
    await screen.findByText(/Lo que más pesa es Arriendo/);
  }
  async function volverAInicio() {
    ir("/inicio");
    await screen.findByRole("textbox", { name: "Registra o pregunta algo" });
  }

  it("Atrás hasta /entrar con la sesión viva no la borra: al volver a Inicio sigue ahí, con lo escrito", async () => {
    api();
    await conUnaRespuesta();
    escribir("nota sin enviar");
    atras("/entrar");
    await screen.findByRole("button", { name: "Iniciar sesión" });
    await volverAInicio();
    expect(screen.getByText(/Lo que más pesa es Arriendo/)).toBeVisible();
    expect(cuadro()).toHaveValue("nota sin enviar");
  });

  it("«Cerrar sesión» la borra", async () => {
    const pedidos = api();
    await conUnaRespuesta();
    fireEvent.click(
      screen.getAllByRole("button", { name: "Cerrar sesión" })[0]!,
    );
    await waitFor(() => expect(window.location.pathname).toBe("/entrar"));
    expect(pedidos.map((p) => `${p.metodo} ${p.ruta}`)).toContain(
      "DELETE /api/v1/sesiones/actual",
    );
    // Las otras pestañas se enteran y se recargan; el aviso lleva solo el tipo de cambio.
    await waitFor(() =>
      expect(pestana.recibidos).toEqual([{ cambio: "salio" }]),
    );
    await volverAInicio();
    conversacionVacia();
    expect(cuadro()).toHaveValue("");
  });

  it("un 401 la borra y, como esta pestaña tenía sesión y la pierde, avisa «salio» a las otras", async () => {
    api();
    await conUnaRespuesta();
    alChatear = () => json(401, { error: "sin_sesion" });
    escribir("¿Cuánto me queda este mes?");
    enviar();
    await waitFor(() => expect(window.location.pathname).toBe("/entrar"));
    await waitFor(() =>
      expect(pestana.recibidos).toEqual([{ cambio: "salio" }]),
    );
    // Sin sesión, volver a Inicio da otro 401, que ya no avisa: la sesión ya se había perdido.
    simularApi(() => json(401, { error: "sin_sesion" }));
    ir("/inicio");
    await waitFor(() => expect(window.location.pathname).toBe("/entrar"));
    await dejarPasarLosAvisos();
    expect(pestana.recibidos).toEqual([{ cambio: "salio" }]);
    expect(
      document.querySelectorAll(".chat__persona, .chat__respuesta"),
    ).toHaveLength(0);
  });

  it("una pestaña que arrancó sin sesión: su 401 lleva a /entrar sin avisar a las otras", async () => {
    simularApi(() => json(401, { error: "sin_sesion" }));
    window.history.replaceState(null, "", "/inicio");
    render(<App />);
    await waitFor(() => expect(window.location.pathname).toBe("/entrar"));
    await dejarPasarLosAvisos();
    expect(pestana.recibidos).toEqual([]);
  });

  it("borrar la cuenta la borra: sin entrar y sin conexión, volver a Inicio no muestra la conversación ni lo escrito de la cuenta borrada", async () => {
    let sinConexion = false;
    simularApi((p) => {
      if (sinConexion) throw new Error("sin red");
      if (p.ruta === "/api/v1/pulso")
        return json(
          200,
          pulso({ categorias: [franja("Arriendo", "65000000")] }),
        );
      if (p.ruta === "/api/v1/repeticiones/pendientes")
        return json(200, {
          pendientes: [],
          resumen: { total: 0, ingresos: 0, gastos: 0 },
        });
      if (p.ruta === "/api/v1/chat/mensajes") return json(200, d.desglose);
      if (p.ruta === "/api/v1/cuenta/borrado")
        return p.metodo === "GET"
          ? json(200, { hogar: null, menores: [] })
          : json(204);
      return json(500, { error: "error_interno" });
    });
    await conUnaRespuesta();
    escribir("nota sin enviar");

    ir("/cuenta/borrar");
    fireEvent.change(await screen.findByLabelText("Tu contraseña"), {
      target: { value: "lluvia café tren azul" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Borrar mi cuenta" }));
    await waitFor(() => expect(window.location.pathname).toBe("/entrar"));

    await waitFor(() =>
      expect(pestana.recibidos).toEqual([{ cambio: "salio" }]),
    );
    sinConexion = true;
    await volverAInicio();
    conversacionVacia();
    expect(cuadro()).toHaveValue("");
  });
});

describe("«Registrar» abre el chat con el cuadro listo", () => {
  it("desde Movimientos lleva a Inicio y deja el foco en el cuadro de texto", async () => {
    api();
    window.history.replaceState(null, "", "/movimientos");
    render(<App />);
    const registrar = (
      await screen.findAllByRole("link", { name: "Registrar" })
    )[0]!;
    expect(registrar).toHaveAttribute("href", "/inicio?escribir");
    fireEvent.click(registrar);
    await screen.findByRole("textbox", { name: "Registra o pregunta algo" });
    await waitFor(() => expect(cuadro()).toHaveFocus());
    expect(window.location.pathname + window.location.search).toBe("/inicio");
  });

  it("desde Inicio, en tablet y escritorio, también enfoca el cuadro", async () => {
    api();
    await abrir();
    screen.getByRole("link", { name: "Usar el formulario" }).focus();
    fireEvent.click(
      within(
        document.querySelector<HTMLElement>(".navegacion-lateral")!,
      ).getByRole("link", { name: "Registrar" }),
    );
    await waitFor(() => expect(cuadro()).toHaveFocus());
  });

  it("en Inicio, bajo 600 px, la navegación inferior no lleva «Registrar» (el cuadro de texto ya es esa acción); en las demás pantallas sí", async () => {
    api();
    await abrir();
    expect(
      within(inferior()).queryByRole("link", { name: "Registrar" }),
    ).toBeNull();
    expect(
      within(inferior())
        .getAllByRole("link")
        .map((a) => a.textContent),
    ).toEqual(["Inicio", "Movimientos", "Presupuesto"]);
    fireEvent.click(
      within(inferior()).getByRole("link", { name: "Presupuesto" }),
    );
    await waitFor(() =>
      expect(
        within(inferior()).getByRole("link", { name: "Registrar" }),
      ).toBeVisible(),
    );
  });
});
describe("Inicio con chat: reenviar tras un error y lo que es de una persona", () => {
  const ir = (ruta: string) =>
    act(() => {
      window.history.pushState(null, "", ruta);
      window.dispatchEvent(new Event("alcanzamos:navegacion"));
    });

  it("tras un error, reenviar con «Enviar» lo que quedó en el cuadro no repite lo que dijo la persona ni deja el error viejo", async () => {
    const pedidos = api();
    alChatear = () => json(500, { error: "error_interno" });
    await abrir();
    escribir("¿Cuánto me queda este mes?");
    enviar();
    await screen.findByText(
      "No pudimos responder ahora. Lo que escribiste sigue ahí.",
    );
    expect(cuadro()).toHaveValue("¿Cuánto me queda este mes?");

    alChatear = () => json(200, d.queda);
    enviar();
    expect(
      await screen.findByText(porTexto("Este mes te quedan $350.000.")),
    ).toBeVisible();
    expect(delChat(pedidos)).toHaveLength(2);
    expect(
      screen.queryByText(/No pudimos responder ahora/),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Intentar de nuevo" }),
    ).not.toBeInTheDocument();
    const mensajes = document.querySelector<HTMLElement>(".chat__mensajes")!;
    expect(
      within(mensajes).getAllByText("¿Cuánto me queda este mes?"),
    ).toHaveLength(1);
  });

  it("si entra otra cuenta en el mismo navegador, no ve la conversación de la anterior: ni una respuesta que venía en camino ni lo escrito sin enviar", async () => {
    const pestana = otraPestana();
    const pedidos = api();
    let soltar!: (respuesta: Response) => void;
    alChatear = () => new Promise<Response>((listo) => (soltar = listo));
    await abrir();
    escribir("¿Cuánto me queda este mes?");
    enviar();
    await waitFor(() => expect(delChat(pedidos)).toHaveLength(1));
    escribir("nota sin enviar");

    // La otra persona vuelve a /entrar (sin cerrar la sesión) y entra con su cuenta.
    ir("/entrar");
    fireEvent.change(await screen.findByLabelText("Correo electrónico"), {
      target: { value: "otra@correo.co" },
    });
    fireEvent.change(screen.getByLabelText("Contraseña", { exact: true }), {
      target: { value: "OtraContrasena-2026" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Iniciar sesión" }));
    await waitFor(() => expect(window.location.pathname).toBe("/inicio"));
    await waitFor(() =>
      expect(pestana.recibidos).toEqual([{ cambio: "entro" }]),
    );
    pestana.cerrar();
    await screen.findByRole("textbox", { name: "Registra o pregunta algo" });
    await act(async () => {
      soltar(json(200, d.queda));
      await new Promise((listo) => setTimeout(listo, 0));
    });

    expect(cuadro()).toHaveValue("");
    expect(
      document.querySelectorAll(
        ".chat__persona, .chat__respuesta, .chat__puntos",
      ),
    ).toHaveLength(0);
    // Quien entra puede enviar: no quedó una respuesta «en curso» colgada.
    alChatear = () => json(200, d.desglose);
    escribir("¿En qué se me fue la plata?");
    enviar();
    expect(
      await screen.findByText(/Lo que más pesa es Arriendo/),
    ).toBeVisible();
  });
});
