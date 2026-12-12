import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { PaginaNoEncontrada } from "../../src/pantallas/PaginaNoEncontrada";
import { json, simularApi } from "../ayudas";

// Página que no existe (E14-PCP 4.17): título, texto y Botón Secundario «Ir al inicio», sin navegación y sin API.
describe("Página que no existe", () => {
  it("tiene el título, el texto y «Ir al inicio», que lleva a /inicio", () => {
    render(<PaginaNoEncontrada />);
    expect(
      screen.getByRole("heading", { level: 1, name: "Esa página no está." }),
    ).toBeInTheDocument();
    expect(
      screen.getByText("Revisa la dirección o vuelve al inicio."),
    ).toBeInTheDocument();
    const boton = screen.getByRole("link", { name: "Ir al inicio" });
    expect(boton).toHaveAttribute("href", "/inicio");
    expect(boton).toHaveClass("boton", "boton--secundario");
    expect(screen.getAllByRole("link")).toHaveLength(1);
  });

  it("el título de la pestaña es el de la pantalla", () => {
    render(<PaginaNoEncontrada />);
    expect(document.title).toBe("Esa página no está. · Alcanzamos");
  });

  it("es la misma con o sin sesión: sin navegación, sin marca y sin pedir nada al API", async () => {
    const pedidos = simularApi(() => json(401, { error: "no_autenticado" }));
    const { container } = render(<PaginaNoEncontrada />);
    await new Promise((listo) => setTimeout(listo, 0));
    expect(pedidos).toEqual([]);
    expect(screen.queryByRole("navigation")).toBeNull();
    expect(container.querySelector(".panel-marca")).toBeNull();
    expect(screen.queryByRole("status")).toBeNull();
  });

  it("«Ir al inicio» navega a /inicio sin recargar la página", () => {
    window.history.replaceState(null, "", "/no-existe");
    render(<PaginaNoEncontrada />);
    fireEvent.click(screen.getByRole("link", { name: "Ir al inicio" }));
    expect(window.location.pathname).toBe("/inicio");
  });
});
