import {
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
import { json, simularApi } from "../ayudas";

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
  it("«Registrar» va primero, arriba de los destinos, y abre el formulario", () => {
    render(<NavegacionLateral />);
    const [registrar] = enlaces();
    expect(registrar).toHaveAccessibleName("Registrar");
    expect(registrar).toHaveAttribute("href", "/registrar");
    // El ícono Agregar acompaña al texto y no se lee.
    expect(registrar?.querySelector("svg")).toHaveAttribute(
      "aria-hidden",
      "true",
    );
  });

  it("solo lleva los destinos que ya existen, en el orden de 5.9: Movimientos y Presupuesto, sin Inicio ni Metas", () => {
    render(<NavegacionLateral />);
    expect(enlaces().map((e) => e.textContent)).toEqual([
      "Registrar",
      "Movimientos",
      "Presupuesto",
      "Perfil",
    ]);
    expect(barra().getByRole("link", { name: "Movimientos" })).toHaveAttribute(
      "href",
      "/movimientos",
    );
    expect(barra().getByRole("link", { name: "Presupuesto" })).toHaveAttribute(
      "href",
      "/presupuesto",
    );
    for (const destino of ["Inicio", "Metas"])
      expect(barra().queryByText(destino)).not.toBeInTheDocument();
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

    rerender(<NavegacionLateral activo="registrar" registrarSecundario />);
    expect(barra().getByRole("link", { name: "Registrar" })).toHaveAttribute(
      "aria-current",
      "page",
    );
    expect(
      barra().getByRole("link", { name: "Movimientos" }),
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
    expect(window.location.pathname).toBe("/registrar");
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
  it("lleva «Registrar» fijo encima de Movimientos y Presupuesto", () => {
    const { container } = render(<NavegacionInferior activo="movimientos" />);
    const nav = screen.getByRole("navigation");
    expect(
      within(nav)
        .getAllByRole("link")
        .map((e) => e.textContent),
    ).toEqual(["Registrar", "Movimientos", "Presupuesto"]);
    expect(
      within(nav).getByRole("link", { name: "Movimientos" }),
    ).toHaveAttribute("aria-current", "page");
    const registrar = screen.getByRole("link", { name: "Registrar" });
    expect(registrar).toHaveAttribute("href", "/registrar");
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
  it.each(["movimientos", "presupuesto"] as const)(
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
    { activo: "movimientos" },
    { activo: "presupuesto" },
    { activo: "perfil" },
    { activo: "registrar" },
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

// Bloque de cuenta al pie de la barra lateral de 240 px, desde 1200 (E14-GDA v0.4, 5, «Escritorio y grande»).
describe("Bloque de cuenta de la barra lateral", () => {
  const sinPedidos = () => {
    throw new Error("pedido no previsto");
  };
  const cuenta = () => document.querySelector(".navegacion-lateral__cuenta")!;
  const fila = () => within(cuenta() as HTMLElement).getByRole("link");

  it("muestra el nombre y el correo de la persona en una fila que abre PN-71, dejando el origen", async () => {
    simularApi(sinPedidos);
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
    simularApi(sinPedidos, () => json(200, { nombre: "Lucía", correo: null }));
    render(<NavegacionLateral activo="perfil" />);
    await waitFor(() => expect(fila()).toHaveTextContent("Lucía"));
    expect(fila()).toHaveAttribute("aria-current", "page");
  });

  it("sin correo muestra solo el nombre", async () => {
    simularApi(sinPedidos, () =>
      json(200, { nombre: "Lucía Gómez", correo: null }),
    );
    render(<NavegacionLateral />);
    await waitFor(() => expect(fila()).toHaveTextContent("Lucía Gómez"));
    expect(fila()).toHaveAccessibleName("Lucía Gómez");
    expect(cuenta().querySelector(".navegacion-lateral__correo")).toBeNull();
  });

  it("un nombre de 60 caracteres y un correo largo van en una línea cada uno, completos para el lector de pantalla", async () => {
    const nombre = "María Fernanda de los Ángeles Pérez "
      .repeat(2)
      .slice(0, 60);
    const correo = `${"nombre.muy.largo".repeat(5)}@dominio-de-prueba.example.com`;
    expect(nombre).toHaveLength(60);
    simularApi(sinPedidos, () => json(200, { nombre, correo }));
    render(<NavegacionLateral />);
    await waitFor(() =>
      expect(fila()).toHaveAccessibleName(`${nombre} ${correo}`),
    );
    const lineas = fila().querySelectorAll("span");
    expect([...lineas].map((l) => l.textContent)).toEqual([nombre, correo]);
    for (const linea of lineas)
      expect(linea.className).toMatch(/navegacion-lateral__(nombre|correo)/);
  });

  it("mientras carga y si falla, la fila se llama «Perfil» y no muestra datos de nadie", async () => {
    let contestar: (r: Response) => void = () => undefined;
    simularApi(sinPedidos, () => new Promise<Response>((r) => (contestar = r)));
    render(<NavegacionLateral />);
    expect(fila()).toHaveAccessibleName("Perfil");
    expect(fila()).toHaveAttribute("href", "/cuenta/seguridad");
    contestar(json(500, { error: "error_interno" }));
    await waitFor(() => expect(fila()).toHaveTextContent("Perfil"));
    expect(fila()).toHaveAccessibleName("Perfil");
  });

  it.each([
    ["sin conexión", () => Promise.reject(new Error("sin red"))],
    ["con una respuesta que no es de la cuenta", () => json(200, {})],
    ["con un nombre vacío", () => json(200, { nombre: "", correo: null })],
  ])("%s, solo «Perfil»", async (_caso, respuesta) => {
    simularApi(sinPedidos, respuesta as () => Response);
    render(<NavegacionLateral />);
    await waitFor(() => expect(fila()).toHaveTextContent("Perfil"));
    expect(fila()).toHaveAccessibleName("Perfil");
  });

  it("«Cerrar sesión» es un botón de texto del bloque: cierra la sesión y lleva a entrar", async () => {
    const pedidos = simularApi(() => json(204));
    render(<NavegacionLateral />);
    const boton = within(cuenta() as HTMLElement).getByRole("button", {
      name: "Cerrar sesión",
    });
    expect(boton).toHaveClass("boton--texto");
    fireEvent.click(boton);
    await waitFor(() => expect(window.location.pathname).toBe("/entrar"));
    expect(pedidos).toMatchObject([
      { metodo: "DELETE", ruta: "/api/v1/sesiones/actual" },
    ]);
  });

  it("sin conexión al cerrar sesión, avisa y se queda", async () => {
    simularApi(() => {
      throw new Error("sin red");
    });
    window.history.replaceState(null, "", "/movimientos");
    render(<NavegacionLateral />);
    fireEvent.click(screen.getByRole("button", { name: "Cerrar sesión" }));
    await within(cuenta() as HTMLElement).findByRole("status");
    expect(window.location.pathname).toBe("/movimientos");
  });

  it("el bloque va al final de la barra, después de Perfil del riel", () => {
    simularApi(sinPedidos, () => json(200, { nombre: "Lucía", correo: null }));
    render(<NavegacionLateral />);
    const nav = screen.getByRole("navigation", { hidden: true });
    expect(nav.lastElementChild).toBe(cuenta());
  });
});
