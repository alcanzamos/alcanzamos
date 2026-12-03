import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { Pagina } from "../../src/componentes/Pagina";

describe("Pagina", () => {
  it("el título es el h1 y también el título del documento", () => {
    render(<Pagina titulo="Crea tu cuenta">contenido</Pagina>);
    expect(
      screen.getByRole("heading", { level: 1, name: "Crea tu cuenta" }),
    ).toBeInTheDocument();
    expect(document.title).toBe("Crea tu cuenta · Alcanzamos");
  });

  it("`ancha` quita el ancho máximo de la columna de lectura (PN-01 en la web)", () => {
    const { container, rerender } = render(<Pagina titulo="Hola" />);
    expect(container.querySelector("main")).not.toHaveClass("columna--ancha");
    rerender(<Pagina titulo="Hola" ancha />);
    expect(container.querySelector("main")).toHaveClass("columna--ancha");
  });

  it("el logo es opcional y su texto alternativo es el nombre de la app", () => {
    const { rerender } = render(<Pagina titulo="Hola">contenido</Pagina>);
    expect(screen.queryByRole("img")).not.toBeInTheDocument();
    rerender(
      <Pagina titulo="Hola" conLogo>
        contenido
      </Pagina>,
    );
    expect(screen.getByRole("img", { name: "Alcanzamos" })).toBeInTheDocument();
  });

  it("Atrás con una dirección es un enlace; con una acción, un botón que la hace sin salir de la página", () => {
    const { rerender } = render(<Pagina titulo="Hola" atras="/movimientos" />);
    expect(screen.getByRole("link", { name: "Atrás" })).toHaveAttribute(
      "href",
      "/movimientos",
    );
    const volver = vi.fn();
    rerender(<Pagina titulo="Hola" atras={volver} />);
    expect(
      screen.queryByRole("link", { name: "Atrás" }),
    ).not.toBeInTheDocument();
    const boton = screen.getByRole("button", { name: "Atrás" });
    expect(boton).toHaveAttribute("type", "button");
    expect(boton).toHaveClass("barra__atras");
    fireEvent.click(boton);
    expect(volver).toHaveBeenCalledTimes(1);
    expect(window.location.pathname).toBe("/");
  });

  it("sin `marco` no lleva la marca; con `marco` lleva el logo y la promesa de marca", () => {
    const { container, rerender } = render(<Pagina titulo="Hola" />);
    expect(container.querySelector(".panel-marca")).not.toBeInTheDocument();
    rerender(<Pagina titulo="Hola" marco="formulario" />);
    expect(container.querySelector(".panel-marca")).toHaveClass(
      "panel-marca--formulario",
    );
    expect(
      screen.getByText("Llegar juntos a fin de mes, sin culpa."),
    ).toBeInTheDocument();
    expect(screen.getByRole("img", { name: "Alcanzamos" })).toBeInTheDocument();
    rerender(<Pagina titulo="Hola" marco="lectura" />);
    expect(container.querySelector(".panel-marca")).toHaveClass(
      "panel-marca--lectura",
    );
  });

  it("el dibujo «Camino» es decorativo: el lector de pantalla no lo anuncia y no recibe el foco", () => {
    const { container } = render(<Pagina titulo="Hola" marco="formulario" />);
    const camino = container.querySelector<HTMLImageElement>(
      ".panel-marca__camino",
    )!;
    expect(camino.getAttribute("src")).toContain("camino.svg");
    expect(camino).toHaveAttribute("aria-hidden", "true");
    expect(camino).toHaveAttribute("alt", "");
    expect(camino).not.toHaveAttribute("role");
    expect(camino).not.toHaveAttribute("tabindex");
    // El mismo dibujo se enmarca con un `viewBox` por tamaño: franja de 360, franja de 180 y panel desde 1024.
    expect(camino.getAttribute("src")).toContain("#svgView(viewBox(-180,47,");
    expect(
      container.querySelector("picture source")!.getAttribute("srcset"),
    ).toContain("#svgView(viewBox(0,0,720,440))");
    cleanup();
    const lectura = render(<Pagina titulo="Hola" marco="lectura" />);
    const franja = lectura.container.querySelector(".panel-marca__camino")!;
    expect(franja.getAttribute("src")).toContain(
      "#svgView(viewBox(-660,85,1408,330))",
    );
    expect(franja).toHaveAttribute("aria-hidden", "true");
    expect(franja).toHaveAttribute("alt", "");
    cleanup();
    render(<Pagina titulo="Hola" marco="formulario" />);
    // El árbol de accesibilidad solo tiene el logo: el dibujo no figura.
    expect(
      screen.getAllByRole("img").map((i) => i.getAttribute("alt")),
    ).toEqual(["Alcanzamos"]);
  });
});
