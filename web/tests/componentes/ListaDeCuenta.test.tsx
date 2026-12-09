import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { Pagina } from "../../src/componentes/Pagina";
import { enlaceALaPolitica } from "../../src/politica";
import { json, simularApi } from "../ayudas";

// La lista de cuenta junto al detalle, desde 1024 px (E14-GDA v0.4, 13.2): solo destinos construidos. Qué se ve en cada
// ancho lo prueba `e2e/listaDeCuenta.spec.ts`: aquí, qué lleva, el orden en la página y lo que hace.
const lista = (contenedor: HTMLElement) =>
  contenedor.querySelector<HTMLElement>(".lista-cuenta")!;
const entradas = (contenedor: HTMLElement) =>
  Array.from(lista(contenedor).querySelectorAll("a, button"));

describe("Lista de cuenta", () => {
  it("«Tu cuenta» agrupa tres filas; después «Cerrar sesión» y, aparte y al final, «Borrar mi cuenta»", () => {
    const { container } = render(
      <Pagina
        titulo="Hola"
        lateral={{ activo: "perfil" }}
        cuenta="seguridad"
      />,
    );
    expect(entradas(container).map((e) => e.textContent)).toEqual([
      "Seguridad de la cuenta",
      "Cómo cuidamos tus datos",
      "Política de tratamiento y consultas",
      "Cerrar sesión",
      "Borrar mi cuenta",
    ]);
    const filas = Array.from(lista(container).querySelectorAll("ul a"));
    expect(filas.map((a) => a.getAttribute("href"))).toEqual([
      "/cuenta/seguridad",
      "/cuenta/privacidad",
      enlaceALaPolitica("/cuenta/seguridad"),
    ]);
    const borrar = screen.getByRole("link", { name: "Borrar mi cuenta" });
    expect(borrar).toHaveAttribute("href", "/cuenta/borrar");
    expect(borrar).toHaveClass("boton--texto");
    expect(lista(container).querySelector("ul")).not.toContainElement(borrar);
    // «Tu cuenta» (h3) va antes de las filas y de lo demás.
    expect(Array.from(lista(container).children).map((h) => h.tagName)).toEqual(
      ["H2", "H3", "UL", "BUTTON", "A"],
    );
  });

  it.each([
    ["seguridad", "Seguridad de la cuenta"],
    ["privacidad", "Cómo cuidamos tus datos"],
    ["politica", "Política de tratamiento y consultas"],
    ["borrar", "Borrar mi cuenta"],
  ] as const)("con `%s` solo «%s» lleva aria-current", (cuenta, actual) => {
    const { container } = render(
      <Pagina titulo="Hola" lateral={{ activo: "perfil" }} cuenta={cuenta} />,
    );
    const marcadas = Array.from(
      lista(container).querySelectorAll('[aria-current="page"]'),
    );
    expect(marcadas.map((e) => e.textContent)).toEqual([actual]);
    expect(lista(container).querySelector("button")).not.toHaveAttribute(
      "aria-current",
    );
  });

  it("sin `cuenta` no hay lista; «Activo = Perfil» sigue en la barra", () => {
    const { container } = render(
      <Pagina titulo="Hola" lateral={{ activo: "perfil" }} />,
    );
    expect(container.querySelector(".lista-cuenta")).not.toBeInTheDocument();
    expect(
      container.querySelector('nav [aria-current="page"]'),
    ).toBeInTheDocument();
  });

  it("va después de la barra y antes del contenido, para que el foco siga lo que se ve", () => {
    const { container } = render(
      <Pagina titulo="Hola" lateral={{ activo: "perfil" }} cuenta="borrar" />,
    );
    const hijos = Array.from(
      container.querySelector(".con-navegacion")!.children,
    );
    expect(
      hijos.map(
        (h) => h.tagName + (h.className ? "." + h.className.split(" ")[0] : ""),
      ),
    ).toEqual(["NAV.navegacion-lateral", "NAV.lista-cuenta", "MAIN.columna"]);
  });

  it("es una zona de navegación que se llama «Perfil y ajustes», distinta de la barra", () => {
    render(
      <Pagina
        titulo="Hola"
        lateral={{ activo: "perfil" }}
        cuenta="seguridad"
      />,
    );
    const zonas = screen.getAllByRole("navigation");
    expect(zonas).toHaveLength(2);
    expect(
      screen.getByRole("navigation", { name: "Perfil y ajustes" }),
    ).toHaveClass("lista-cuenta");
    expect(zonas[0]).not.toHaveAccessibleName("Perfil y ajustes");
  });

  it("«Perfil y ajustes» es el h2 que nombra la lista y «Tu cuenta» un h3 con titulo-3; el h1 sigue siendo el título", () => {
    const { container } = render(
      <Pagina
        titulo="Hola"
        lateral={{ activo: "perfil" }}
        cuenta="seguridad"
      />,
    );
    const zona = screen.getByRole("navigation", { name: "Perfil y ajustes" });
    const h2 = screen.getByRole("heading", {
      level: 2,
      name: "Perfil y ajustes",
    });
    expect(zona).toHaveAttribute("aria-labelledby", h2.id);
    expect(zona).toContainElement(h2);
    const h3 = screen.getByRole("heading", { level: 3, name: "Tu cuenta" });
    expect(zona).toContainElement(h3);
    expect(h3).toHaveClass("titulo-3");
    expect(container.querySelectorAll("h1")).toHaveLength(1);
    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent("Hola");
  });

  it("«Cerrar sesión» de la lista cierra la sesión y lleva a entrar", async () => {
    const pedidos = simularApi(() => json(204));
    const { container } = render(
      <Pagina
        titulo="Hola"
        lateral={{ activo: "perfil" }}
        cuenta="seguridad"
      />,
    );
    const salir = lista(container).querySelector("button")!;
    expect(salir).toHaveClass("boton--secundario");
    fireEvent.click(salir);
    await waitFor(() => expect(window.location.pathname).toBe("/entrar"));
    expect(pedidos.at(-1)).toMatchObject({
      metodo: "DELETE",
      ruta: expect.stringMatching(/\/api\/v1\/sesiones\/actual$/),
    });
  });

  it("sin conexión al cerrar sesión, avisa dentro de la lista, lleva el foco al aviso y se queda", async () => {
    simularApi(() => {
      throw new Error("sin red");
    });
    window.history.replaceState(null, "", "/cuenta/seguridad");
    const { container } = render(
      <Pagina
        titulo="Hola"
        lateral={{ activo: "perfil" }}
        cuenta="seguridad"
      />,
    );
    fireEvent.click(lista(container).querySelector("button")!);
    const aviso = await waitFor(() => {
      const e = lista(container).querySelector<HTMLElement>('[role="status"]');
      expect(e).toBeInTheDocument();
      return e!;
    });
    await waitFor(() => expect(aviso).toHaveFocus());
    expect(window.location.pathname).toBe("/cuenta/seguridad");
  });
});
