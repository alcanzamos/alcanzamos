import { render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it } from "vitest";
import { App } from "../../src/App";
import { enlaceALaPolitica } from "../../src/politica";
import { json, simularApi } from "../ayudas";

// Las cinco pantallas con sesión que llevan la lista de cuenta junto al detalle (E14-GDA v0.4, 13.2) y cuál de sus
// entradas queda seleccionada en cada una. PN-73 se abre desde PN-71 y deja «Seguridad de la cuenta» seleccionada.
const API = (): void => {
  simularApi(() =>
    json(200, { ingreso_anterior: null, hogar: null, menores: [] }),
  );
};
beforeEach(API);

const actual = (container: HTMLElement) =>
  Array.from(
    container.querySelectorAll('.lista-cuenta [aria-current="page"]'),
  ).map((e) => e.textContent);

describe.each([
  ["PN-71", "/cuenta/seguridad", "Seguridad de la cuenta"],
  ["PN-73", "/cuenta/contrasena", "Seguridad de la cuenta"],
  ["PN-69", "/cuenta/borrar", "Borrar mi cuenta"],
  ["PN-63 desde el menú", "/cuenta/privacidad", "Cómo cuidamos tus datos"],
  [
    "PN-68 desde la cuenta",
    enlaceALaPolitica("/cuenta/seguridad"),
    "Política de tratamiento y consultas",
  ],
  [
    "PN-68 desde el menú de privacidad",
    enlaceALaPolitica("/cuenta/privacidad"),
    "Política de tratamiento y consultas",
  ],
])("%s", (_nombre, ruta, seleccionada) => {
  it(`lleva la lista de cuenta con «${seleccionada}» seleccionada`, () => {
    window.history.replaceState(null, "", ruta);
    const { container } = render(<App />);
    expect(container.querySelector(".lista-cuenta")).toBeInTheDocument();
    expect(actual(container)).toEqual([seleccionada]);
  });

  it("tiene un solo h1 y la navegación de la lista se llama «Perfil y ajustes»", () => {
    window.history.replaceState(null, "", ruta);
    const { container } = render(<App />);
    expect(container.querySelectorAll("h1")).toHaveLength(1);
    expect(
      screen.getByRole("navigation", { name: "Perfil y ajustes" }),
    ).toHaveClass("lista-cuenta");
  });
});

describe("sin sesión o sin esta lista", () => {
  it.each([
    ["PN-63 primer uso", "/privacidad"],
    ["PN-68 sin sesión", enlaceALaPolitica("/entrar")],
    ["PN-01", "/movimientos"],
  ])("%s no lleva la lista de cuenta", (_nombre, ruta) => {
    window.history.replaceState(null, "", ruta);
    const { container } = render(<App />);
    expect(container.querySelector(".lista-cuenta")).not.toBeInTheDocument();
  });
});

describe("PN-71 no repite en el detalle lo que ya está en la lista (desde 1024 px)", () => {
  it("las entradas y «Cerrar sesión» del detalle se ocultan desde 1024 px", () => {
    window.history.replaceState(null, "", "/cuenta/seguridad");
    const { container } = render(<App />);
    const detalle = container.querySelector("main")!;
    const nombres = [
      "Cómo cuidamos tus datos",
      "Política de tratamiento y consultas",
      "Cerrar sesión",
      "Borrar mi cuenta",
    ];
    for (const nombre of nombres) {
      const e = Array.from(detalle.querySelectorAll("a, button")).find(
        (x) => x.textContent === nombre,
      );
      expect(e, nombre).toHaveClass("boton--bajo-1024");
    }
  });
});
