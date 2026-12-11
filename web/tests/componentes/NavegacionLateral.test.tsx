import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { NavegacionInferior } from "../../src/componentes/NavegacionInferior";
import { NavegacionLateral } from "../../src/componentes/NavegacionLateral";
import { Pagina } from "../../src/componentes/Pagina";
import { json, simularAncho, simularApi } from "../ayudas";

const barra = () => within(screen.getByRole("navigation"));
// Los enlaces del riel y de los destinos; la fila de la cuenta, que solo se ve desde 1200 px, tiene sus propias pruebas.
const enlaces = () =>
  barra()
    .getAllByRole("link")
    .filter((e) => !e.closest(".navegacion-lateral__cuenta"));
const perfilDelRiel = () =>
  barra()
    .getAllByRole("link", { name: "Perfil" })
    .find((e) => !e.closest(".navegacion-lateral__cuenta"))!;

describe("NavegacionLateral (E14-SDD 5.13, bug 233)", () => {
  it("«Registrar» va primero, arriba de los destinos, y abre el chat de Inicio con el cuadro listo", () => {
    render(<NavegacionLateral />);
    const [registrar] = enlaces();
    expect(registrar).toHaveAccessibleName("Registrar");
    expect(registrar).toHaveAttribute("href", "/inicio?escribir");
    // El ícono Agregar acompaña al texto y no se lee.
    expect(registrar?.querySelector("svg")).toHaveAttribute(
      "aria-hidden",
      "true",
    );
  });

  it("solo lleva los destinos que ya existen, en el orden de 5.9: Inicio, Movimientos y Presupuesto, sin Metas", () => {
    render(<NavegacionLateral />);
    expect(enlaces().map((e) => e.textContent)).toEqual([
      "Registrar",
      "Inicio",
      "Movimientos",
      "Presupuesto",
      "Perfil",
    ]);
    expect(barra().getByRole("link", { name: "Inicio" })).toHaveAttribute(
      "href",
      "/inicio",
    );
    expect(barra().getByRole("link", { name: "Movimientos" })).toHaveAttribute(
      "href",
      "/movimientos",
    );
    expect(barra().getByRole("link", { name: "Presupuesto" })).toHaveAttribute(
      "href",
      "/presupuesto",
    );
    expect(barra().queryByText("Metas")).not.toBeInTheDocument();
  });

  // «Ícono / Inicio» de Penpot (E14-SDD 5.1): caja de 24, trazo de 2 redondeado, una casa.
  it("«Inicio» lleva el ícono Inicio de Penpot, que no se lee", () => {
    render(<NavegacionLateral />);
    const icono = barra()
      .getByRole("link", { name: "Inicio" })
      .querySelector("svg");
    expect(icono).toHaveAttribute("aria-hidden", "true");
    expect(icono).toHaveAttribute("viewBox", "0 0 24 24");
    expect(icono).toHaveAttribute("stroke-width", "2");
    expect(icono).toHaveAttribute("stroke-linecap", "round");
    expect(icono).toHaveAttribute("stroke-linejoin", "round");
    expect(icono?.querySelector("path")).toHaveAttribute(
      "d",
      "M3.5 11 12 3.8 20.5 11M6 9v11h12V9",
    );
  });

  it("«Activo = Inicio» marca solo a Inicio", () => {
    render(<NavegacionLateral activo="inicio" />);
    expect(
      [...document.querySelectorAll("[aria-current]")].map(
        (e) => e.textContent,
      ),
    ).toEqual(["Inicio"]);
  });

  // «Ícono/Presupuesto» de Penpot (E14-SDD v2.5, 5.1): caja de 24, trazo de 2 redondeado, un gráfico de torta.
  it("«Presupuesto» lleva el ícono Presupuesto de Penpot, que no se lee", () => {
    render(<NavegacionLateral />);
    const icono = barra()
      .getByRole("link", { name: "Presupuesto" })
      .querySelector("svg");
    expect(icono).toHaveAttribute("aria-hidden", "true");
    expect(icono).toHaveAttribute("viewBox", "0 0 24 24");
    expect(icono).toHaveAttribute("stroke-width", "2");
    expect(icono).toHaveAttribute("stroke-linecap", "round");
    expect(icono).toHaveAttribute("stroke-linejoin", "round");
    const circulo = icono?.querySelector("circle");
    expect(["cx", "cy", "r"].map((a) => circulo?.getAttribute(a))).toEqual([
      "12",
      "12",
      "9",
    ]);
    expect(icono?.querySelector("path")).toHaveAttribute("d", "M12 3v9l8.5 3");
  });

  it("«Registrar» es Primario y pasa a Secundario donde la pantalla ya tiene su Primario", () => {
    const { rerender } = render(<NavegacionLateral />);
    expect(barra().getByRole("link", { name: "Registrar" })).toHaveClass(
      "boton",
      "boton--primario",
    );
    rerender(<NavegacionLateral registrarSecundario />);
    const registrar = barra().getByRole("link", { name: "Registrar" });
    expect(registrar).toHaveClass("boton", "boton--secundario");
    expect(registrar).not.toHaveClass("boton--primario");
  });

  it("marca el destino activo con aria-current y deja los otros sin marcar", () => {
    const { rerender } = render(<NavegacionLateral activo="movimientos" />);
    expect(barra().getByRole("link", { name: "Movimientos" })).toHaveAttribute(
      "aria-current",
      "page",
    );
    expect(
      barra().getByRole("link", { name: "Registrar" }),
    ).not.toHaveAttribute("aria-current");

    rerender(<NavegacionLateral activo="presupuesto" />);
    expect(barra().getByRole("link", { name: "Presupuesto" })).toHaveAttribute(
      "aria-current",
      "page",
    );
    for (const nombre of ["Registrar", "Movimientos"])
      expect(barra().getByRole("link", { name: nombre })).not.toHaveAttribute(
        "aria-current",
      );

    rerender(<NavegacionLateral />);
    for (const enlace of enlaces())
      expect(enlace).not.toHaveAttribute("aria-current");
  });

  it("navega sin recargar la página", () => {
    render(<NavegacionLateral />);
    fireEvent.click(barra().getByRole("link", { name: "Movimientos" }));
    expect(window.location.pathname).toBe("/movimientos");
    fireEvent.click(barra().getByRole("link", { name: "Presupuesto" }));
    expect(window.location.pathname).toBe("/presupuesto");
    fireEvent.click(barra().getByRole("link", { name: "Registrar" }));
    expect(window.location.pathname + window.location.search).toBe(
      "/inicio?escribir",
    );
  });

  it("«Registrar» estando en Inicio no suma otra entrada al historial", () => {
    window.history.replaceState(null, "", "/inicio");
    const antes = window.history.length;
    render(<NavegacionLateral activo="inicio" />);
    fireEvent.click(barra().getByRole("link", { name: "Registrar" }));
    expect(window.location.search).toBe("?escribir");
    expect(window.history.length).toBe(antes);
  });

  it("un clic con Ctrl en «Registrar» lo deja al navegador", () => {
    window.history.replaceState(null, "", "/movimientos");
    render(<NavegacionLateral />);
    fireEvent.click(barra().getByRole("link", { name: "Registrar" }), {
      ctrlKey: true,
    });
    expect(window.location.pathname).toBe("/movimientos");
  });
});

// «Ícono / Perfil» de Penpot («Identidad y sistema de diseño», página 07): una persona, cabeza y hombros.
describe("Perfil (E14-GDA v0.4, 5)", () => {
  it("el riel lo lleva al pie, con la etiqueta «Perfil» y el ícono de Penpot, que no se lee", () => {
    render(<NavegacionLateral />);
    const perfil = perfilDelRiel();
    expect(perfil).toHaveAttribute("href", "/cuenta/seguridad");
    expect(enlaces().at(-1)).toBe(perfil);
    const icono = perfil.querySelector("svg");
    expect(icono).toHaveAttribute("aria-hidden", "true");
    expect(icono).toHaveAttribute("viewBox", "0 0 24 24");
    expect(icono).toHaveAttribute("stroke-width", "2");
    const circulo = icono?.querySelector("circle");
    expect(["cx", "cy", "r"].map((a) => circulo?.getAttribute(a))).toEqual([
      "12",
      "8",
      "4",
    ]);
    expect(icono?.querySelector("path")).toHaveAttribute(
      "d",
      "M4 21c0-4.5 3.5-7 8-7s8 2.5 8 7",
    );
  });

  it("«Activo = Perfil» marca solo a Perfil: el del riel y, desde 1200 px, la fila de la cuenta", () => {
    render(<NavegacionLateral activo="perfil" />);
    expect(perfilDelRiel()).toHaveAttribute("aria-current", "page");
    expect(
      [...document.querySelectorAll("[aria-current]")].map((e) =>
        e.closest(".navegacion-lateral__cuenta") ? "cuenta" : e.textContent,
      ),
    ).toEqual(["Perfil", "cuenta"]);
  });
});

describe("NavegacionInferior (E14-SDD 5.9 y 5.14)", () => {
  it("en Inicio no lleva «Registrar» fijo: el cuadro de texto del chat ya es esa acción (E14-PPN 4.1.2.9)", () => {
    render(<NavegacionInferior activo="inicio" />);
    expect(
      within(screen.getByRole("navigation"))
        .getAllByRole("link")
        .map((e) => e.textContent),
    ).toEqual(["Inicio", "Movimientos", "Presupuesto"]);
  });

  it("lleva «Registrar» fijo encima de Inicio, Movimientos y Presupuesto", () => {
    const { container } = render(<NavegacionInferior activo="movimientos" />);
    const nav = screen.getByRole("navigation");
    expect(
      within(nav)
        .getAllByRole("link")
        .map((e) => e.textContent),
    ).toEqual(["Registrar", "Inicio", "Movimientos", "Presupuesto"]);
    expect(
      within(nav).getByRole("link", { name: "Movimientos" }),
    ).toHaveAttribute("aria-current", "page");
    expect(within(nav).getByRole("link", { name: "Inicio" })).toHaveAttribute(
      "href",
      "/inicio",
    );
    const registrar = screen.getByRole("link", { name: "Registrar" });
    expect(registrar).toHaveAttribute("href", "/inicio?escribir");
    expect(registrar).toHaveClass("boton--primario");
    expect(
      registrar.compareDocumentPosition(
        within(nav).getByRole("link", { name: "Movimientos" }),
      ) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    expect(container.querySelectorAll("[aria-current]")).toHaveLength(1);
  });

  it("«Registrar» es Secundario donde la pantalla ya tiene su Primario", () => {
    render(<NavegacionInferior registrarSecundario />);
    expect(screen.getByRole("link", { name: "Registrar" })).toHaveClass(
      "boton--secundario",
    );
  });
});

describe("Pagina: orden del foco y barra inferior", () => {
  it("el riel y el acceso a Perfil van antes del contenido; la barra inferior, después", () => {
    render(
      <Pagina
        titulo="Movimientos"
        lateral={{ activo: "movimientos", barraInferior: true }}
      >
        contenido
      </Pagina>,
    );
    const main = screen.getByRole("main", { hidden: true });
    const [riel, inferior] = [...document.querySelectorAll("nav")];
    const perfil = document.querySelector(".perfil-superior a");
    const despues = Node.DOCUMENT_POSITION_FOLLOWING;
    expect(riel).toHaveClass("navegacion-lateral");
    expect(inferior).toBeDefined();
    expect(riel!.compareDocumentPosition(main) & despues).toBeTruthy();
    expect(perfil!.compareDocumentPosition(main) & despues).toBeTruthy();
    expect(main.compareDocumentPosition(inferior!) & despues).toBeTruthy();
    expect(perfil).toHaveAttribute("aria-label", "Perfil");
    expect(perfil).toHaveAttribute("href", "/cuenta/seguridad");
  });

  // E14-SDD 5.11 y 5.14: la barra inferior, el «Registrar» fijo y el ícono Perfil son de PN-01 y PN-06, que lo piden con
  // `barraInferior`; tener Movimientos o Presupuesto activo no basta (PN-02, «Confirmar todos» y PN-07 no los llevan).
  it.each(["inicio", "movimientos", "presupuesto"] as const)(
    "con `barraInferior` y %s activo lleva barra inferior, «Registrar» fijo y el ícono Perfil",
    (activo) => {
      const { container } = render(
        <Pagina titulo="Principal" lateral={{ activo, barraInferior: true }}>
          contenido
        </Pagina>,
      );
      expect(container.querySelector(".navegacion-inferior")).not.toBeNull();
      expect(container.querySelector(".perfil-superior a")).toHaveAttribute(
        "aria-label",
        "Perfil",
      );
      expect(container.firstElementChild).toHaveClass(
        "con-navegacion--inferior",
      );
    },
  );

  it.each([
    { activo: "inicio" },
    { activo: "movimientos" },
    { activo: "presupuesto" },
    { activo: "perfil" },
    {},
  ] as const)(
    "sin `barraInferior` (%j) no lleva barra inferior ni ícono Perfil, pero sí el riel",
    (lateral) => {
      const { container } = render(
        <Pagina titulo="Otra" lateral={lateral}>
          contenido
        </Pagina>,
      );
      expect(container.querySelectorAll("nav")).toHaveLength(1);
      expect(container.querySelector(".navegacion-inferior")).toBeNull();
      expect(container.querySelector(".perfil-superior")).toBeNull();
      expect(container.firstElementChild).not.toHaveClass(
        "con-navegacion--inferior",
      );
    },
  );

  it("`atrasSoloCelular` deja el enlace Atrás solo para el celular", () => {
    render(
      <Pagina titulo="Otra" atras="/movimientos" atrasSoloCelular>
        contenido
      </Pagina>,
    );
    expect(screen.getByRole("link", { name: "Atrás" })).toHaveClass(
      "barra__atras--celular",
    );
  });
});

describe("Pagina con la Navegación lateral", () => {
  it("sin `lateral` no hay navegación: las pantallas de antes de entrar no la llevan", () => {
    render(<Pagina titulo="Inicia sesión">contenido</Pagina>);
    expect(screen.queryByRole("navigation")).not.toBeInTheDocument();
  });

  it("con `lateral` la barra va antes y fuera del contenido, y recibe el destino activo", () => {
    const { container } = render(
      <Pagina titulo="Movimientos" lateral={{ activo: "movimientos" }}>
        contenido
      </Pagina>,
    );
    const nav = screen.getAllByRole("navigation")[0]!;
    const main = screen.getByRole("main");
    expect(main).not.toContainElement(nav);
    expect(
      nav.compareDocumentPosition(main) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    expect(container.firstElementChild).toHaveClass("con-navegacion");
    expect(
      within(nav).getByRole("link", { name: "Movimientos" }),
    ).toHaveAttribute("aria-current", "page");
    expect(
      within(main).getByRole("heading", { level: 1, name: "Movimientos" }),
    ).toBeInTheDocument();
  });
});

// Bloque de cuenta al pie de la barra lateral de 240 px, desde 1200 (E14-GDA v0.4, 5, «Escritorio y grande»). La
// ventana de las pruebas mide 1200 px, salvo donde se dice otro ancho.
describe("Bloque de cuenta de la barra lateral", () => {
  const unaCuenta = () =>
    json(200, { nombre: "Lucía Gómez", correo: "lucia@ejemplo.co" });
  const esCuenta = (ruta: string) => ruta.endsWith("/api/v1/cuenta");
  // `cuenta` contesta GET /api/v1/cuenta; lo demás (cerrar sesión) lo contesta `resto`.
  const api = (
    cuenta: () => Response | Promise<Response> = unaCuenta,
    resto: () => Response | Promise<Response> = () => json(204),
  ) => simularApi((p) => (esCuenta(p.ruta) ? cuenta() : resto()));
  const pedidosDeCuenta = (pedidos: { ruta: string }[]) =>
    pedidos.filter((p) => esCuenta(p.ruta)).length;
  const cuenta = () => document.querySelector(".navegacion-lateral__cuenta")!;
  const fila = () => within(cuenta() as HTMLElement).getByRole("link");
  const cerrarSesion = () =>
    within(cuenta() as HTMLElement).getByRole("button", {
      name: "Cerrar sesión",
    });
  const vaciar = () => act(() => Promise.resolve());

  it("muestra el nombre y el correo de la persona en una fila que abre PN-71, dejando el origen", async () => {
    simularAncho(1200);
    api();
    window.history.replaceState(null, "", "/presupuesto");
    render(<NavegacionLateral activo="movimientos" />);
    await waitFor(() =>
      expect(fila()).toHaveAccessibleName("Lucía Gómez lucia@ejemplo.co"),
    );
    expect(fila()).toHaveAttribute("href", "/cuenta/seguridad");
    expect(fila()).not.toHaveAttribute("aria-current");
    fireEvent.click(fila());
    expect(window.location.pathname).toBe("/cuenta/seguridad");
    expect(window.history.state).toMatchObject({ origen: "/presupuesto" });
  });

  it("«Activo = Perfil» marca la fila de la cuenta", async () => {
    simularAncho(1200);
    api(() => json(200, { nombre: "Lucía", correo: null }));
    render(<NavegacionLateral activo="perfil" />);
    await waitFor(() => expect(fila()).toHaveTextContent("Lucía"));
    expect(fila()).toHaveAttribute("aria-current", "page");
  });

  it("con el correo nulo muestra solo el nombre", async () => {
    simularAncho(1200);
    api(() => json(200, { nombre: "Lucía Gómez", correo: null }));
    render(<NavegacionLateral />);
    await waitFor(() => expect(fila()).toHaveTextContent("Lucía Gómez"));
    expect(fila()).toHaveAccessibleName("Lucía Gómez");
    expect(cuenta().querySelector(".navegacion-lateral__correo")).toBeNull();
    expect(fila().querySelectorAll("span")).toHaveLength(1);
  });

  it("un nombre de 60 caracteres y un correo largo van en una línea cada uno, completos para el lector de pantalla", async () => {
    const nombre = "María Fernanda de los Ángeles Pérez "
      .repeat(2)
      .slice(0, 60);
    const correo = `${"nombre.muy.largo".repeat(5)}@dominio-de-prueba.example.com`;
    expect(nombre).toHaveLength(60);
    simularAncho(1200);
    api(() => json(200, { nombre, correo }));
    render(<NavegacionLateral />);
    await waitFor(() =>
      expect(fila()).toHaveAccessibleName(`${nombre} ${correo}`),
    );
    const lineas = fila().querySelectorAll("span");
    expect([...lineas].map((l) => l.textContent)).toEqual([nombre, correo]);
    // El corte con puntos suspensivos es de la hoja de estilos (e2e/barraLateral.spec.ts lo mide en 240 px).
    for (const linea of lineas)
      expect(linea.className).toMatch(/navegacion-lateral__(nombre|correo)/);
  });

  it("mientras carga, la fila se llama «Perfil» y no muestra datos de nadie", async () => {
    let contestar: (r: Response) => void = () => undefined;
    simularAncho(1200);
    api(() => new Promise<Response>((r) => (contestar = r)));
    render(<NavegacionLateral />);
    expect(fila()).toHaveAccessibleName("Perfil");
    expect(fila()).toHaveAttribute("href", "/cuenta/seguridad");
    expect(fila()).toHaveTextContent("");
    contestar(unaCuenta());
    await waitFor(() => expect(fila()).toHaveTextContent("Lucía Gómez"));
  });

  it.each([
    ["con un error del API", () => json(500, { error: "error_interno" })],
    ["sin conexión", () => Promise.reject(new Error("sin red"))],
    ["con una respuesta que no es de la cuenta", () => json(200, {})],
    ["con un nombre vacío", () => json(200, { nombre: "", correo: null })],
  ])(
    "%s, sin nombre ni correo y con «Cerrar sesión» a la vista",
    async (_caso, respuesta) => {
      simularAncho(1200);
      api(respuesta as () => Response);
      render(<NavegacionLateral />);
      await waitFor(() => expect(fila()).toHaveTextContent("Perfil"));
      expect(fila()).toHaveAccessibleName("Perfil");
      expect(cuenta()).not.toHaveTextContent("Lucía");
      expect(cuenta().querySelector(".navegacion-lateral__correo")).toBeNull();
      expect(cerrarSesion()).toBeVisible();
    },
  );

  it("si el pedido de la cuenta falla, «Cerrar sesión» sigue funcionando", async () => {
    simularAncho(1200);
    const pedidos = api(() => json(500, { error: "error_interno" }));
    render(<NavegacionLateral />);
    await waitFor(() => expect(fila()).toHaveTextContent("Perfil"));
    fireEvent.click(cerrarSesion());
    await waitFor(() => expect(window.location.pathname).toBe("/entrar"));
    expect(
      pedidos.map((p) => `${p.metodo} ${p.ruta.split("/api")[1]}`),
    ).toEqual(["GET /v1/cuenta", "DELETE /v1/sesiones/actual"]);
  });

  it("si la cuenta responde 401, sigue el camino de la sesión vencida: a PN-60 con su aviso", async () => {
    simularAncho(1200);
    window.history.replaceState(null, "", "/movimientos");
    api(() => json(401, { error: "no_autenticado" }));
    render(<NavegacionLateral />);
    await waitFor(() => expect(window.location.pathname).toBe("/entrar"));
    expect(window.history.state).toEqual({ llegada: "sesion_cerrada" });
  });

  it("«Cerrar sesión» es un botón de texto del bloque: cierra la sesión y lleva a entrar", async () => {
    simularAncho(1200);
    const pedidos = api();
    render(<NavegacionLateral />);
    expect(cerrarSesion()).toHaveClass("boton--texto");
    fireEvent.click(cerrarSesion());
    await waitFor(() => expect(window.location.pathname).toBe("/entrar"));
    expect(pedidos.at(-1)).toMatchObject({
      metodo: "DELETE",
      ruta: expect.stringMatching(/\/api\/v1\/sesiones\/actual$/),
    });
  });

  it("sin conexión al cerrar sesión, avisa y se queda", async () => {
    simularAncho(1200);
    simularApi(() => {
      throw new Error("sin red");
    });
    window.history.replaceState(null, "", "/movimientos");
    render(<NavegacionLateral />);
    fireEvent.click(cerrarSesion());
    await within(cuenta() as HTMLElement).findByRole("status");
    expect(window.location.pathname).toBe("/movimientos");
  });

  it("sin conexión al cerrar sesión, el foco pasa al aviso de falta de conexión", async () => {
    simularAncho(1200);
    simularApi(() => {
      throw new Error("sin red");
    });
    render(<NavegacionLateral />);
    fireEvent.click(cerrarSesion());
    const aviso = await within(cuenta() as HTMLElement).findByRole("status");
    await waitFor(() => expect(aviso).toHaveFocus());
  });

  it("el bloque va al final de la barra, después de Perfil del riel", () => {
    simularAncho(1200);
    api(() => json(200, { nombre: "Lucía", correo: null }));
    render(<NavegacionLateral />);
    const nav = screen.getByRole("navigation", { hidden: true });
    expect(nav.lastElementChild).toBe(cuenta());
  });

  describe("GET /api/v1/cuenta solo desde 1200 px", () => {
    it.each([360, 599, 600, 1199])(
      "a %i px no se pide la cuenta",
      async (ancho) => {
        simularAncho(ancho);
        const pedidos = api();
        render(<NavegacionLateral />);
        await vaciar();
        expect(pedidos).toEqual([]);
        // Sin nombre ni correo, pero «Cerrar sesión» sigue en el árbol (la hoja de estilos oculta el bloque).
        expect(fila()).toHaveAccessibleName("Perfil");
      },
    );

    it.each([1200, 1680])("a %i px se pide una vez", async (ancho) => {
      simularAncho(ancho);
      const pedidos = api();
      render(<NavegacionLateral />);
      await waitFor(() =>
        expect(fila()).toHaveAccessibleName("Lucía Gómez lucia@ejemplo.co"),
      );
      expect(pedidosDeCuenta(pedidos)).toBe(1);
      expect(pedidos[0]).toMatchObject({ metodo: "GET", cuerpo: undefined });
    });

    it("si la ventana crece de 1199 a 1200, se pide en ese momento y una vez", async () => {
      const cambiarAncho = simularAncho(1199);
      const pedidos = api();
      render(<NavegacionLateral />);
      await vaciar();
      expect(pedidosDeCuenta(pedidos)).toBe(0);
      cambiarAncho(1200);
      await waitFor(() =>
        expect(fila()).toHaveAccessibleName("Lucía Gómez lucia@ejemplo.co"),
      );
      expect(pedidosDeCuenta(pedidos)).toBe(1);
    });

    it("de 1200 a 1199 y de vuelta a 1200 no se repite el pedido", async () => {
      const cambiarAncho = simularAncho(1200);
      const pedidos = api();
      render(<NavegacionLateral />);
      await waitFor(() => expect(fila()).toHaveTextContent("Lucía Gómez"));
      cambiarAncho(1199);
      cambiarAncho(1200);
      cambiarAncho(1199);
      cambiarAncho(1200);
      await vaciar();
      expect(pedidosDeCuenta(pedidos)).toBe(1);
      expect(fila()).toHaveAccessibleName("Lucía Gómez lucia@ejemplo.co");
    });

    it("si el pedido falló, subir de nuevo a 1200 tampoco lo repite", async () => {
      const cambiarAncho = simularAncho(1200);
      const pedidos = api(() => json(500, { error: "error_interno" }));
      render(<NavegacionLateral />);
      await waitFor(() => expect(fila()).toHaveTextContent("Perfil"));
      cambiarAncho(1199);
      cambiarAncho(1200);
      await vaciar();
      expect(pedidosDeCuenta(pedidos)).toBe(1);
    });

    it("si baja de 1200 antes de la respuesta, no pasa nada visible: ni salto ni navegación ni otro pedido", async () => {
      const cambiarAncho = simularAncho(1200);
      let contestar: (r: Response) => void = () => undefined;
      const pedidos = api(() => new Promise<Response>((r) => (contestar = r)));
      window.history.replaceState(null, "", "/movimientos");
      render(<NavegacionLateral />);
      cambiarAncho(1199);
      await act(async () => contestar(unaCuenta()));
      expect(window.location.pathname).toBe("/movimientos");
      expect(pedidosDeCuenta(pedidos)).toBe(1);
      expect(screen.queryByRole("status")).not.toBeInTheDocument();
    });

    it("si el pedido sale a 1200, la ventana baja a 1199 y el API responde 401, igual va a sesión vencida", async () => {
      const cambiarAncho = simularAncho(1200);
      let contestar: (r: Response) => void = () => undefined;
      const pedidos = api(() => new Promise<Response>((r) => (contestar = r)));
      window.history.replaceState(null, "", "/movimientos");
      render(<NavegacionLateral />);
      cambiarAncho(1199);
      await act(async () => contestar(json(401, { error: "no_autenticado" })));
      await waitFor(() => expect(window.location.pathname).toBe("/entrar"));
      expect(window.history.state).toEqual({ llegada: "sesion_cerrada" });
      expect(pedidosDeCuenta(pedidos)).toBe(1);
    });

    it("si la respuesta llega con la ventana por debajo de 1200, la guarda: al volver a 1200 muestra el nombre y el correo sin pedir otra vez", async () => {
      const cambiarAncho = simularAncho(1200);
      let contestar: (r: Response) => void = () => undefined;
      const pedidos = api(() => new Promise<Response>((r) => (contestar = r)));
      render(<NavegacionLateral />);
      cambiarAncho(1199);
      await act(async () => contestar(unaCuenta()));
      cambiarAncho(1200);
      expect(fila()).toHaveAccessibleName("Lucía Gómez lucia@ejemplo.co");
      await vaciar();
      expect(pedidosDeCuenta(pedidos)).toBe(1);
    });

    it("no guarda la cuenta entre pantallas: una pantalla nueva la pide otra vez", async () => {
      simularAncho(1200);
      const pedidos = api();
      const primera = render(<NavegacionLateral />);
      await waitFor(() => expect(fila()).toHaveTextContent("Lucía Gómez"));
      primera.unmount();
      render(<NavegacionLateral />);
      expect(fila()).toHaveAccessibleName("Perfil");
      await waitFor(() => expect(fila()).toHaveTextContent("Lucía Gómez"));
      expect(pedidosDeCuenta(pedidos)).toBe(2);
    });

    it("quien se va no deja oyentes ni responde después de desmontar", async () => {
      const cambiarAncho = simularAncho(1199);
      const pedidos = api();
      const { unmount } = render(<NavegacionLateral />);
      unmount();
      cambiarAncho(1200);
      await vaciar();
      expect(pedidosDeCuenta(pedidos)).toBe(0);
    });
  });
});

describe("«Registrar» abre el chat: no es la página del formulario", () => {
  it("en el formulario (sin destino activo) ningún enlace lleva aria-current, tampoco «Registrar», que apunta al chat", () => {
    window.history.replaceState(null, "", "/registrar");
    render(
      <Pagina titulo="Registrar" lateral={{ registrarSecundario: true }}>
        contenido
      </Pagina>,
    );
    const registrar = barra().getByRole("link", { name: "Registrar" });
    expect(registrar).toHaveAttribute("href", "/inicio?escribir");
    expect(registrar).not.toHaveAttribute("aria-current");
    expect(document.querySelectorAll("[aria-current]")).toHaveLength(0);
  });
});
