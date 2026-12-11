import { render, screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { GastoPorCategoria } from "../../src/componentes/GastoPorCategoria";
import { franja } from "../datosDePulso";

const ejemplo = [
  franja("Arriendo o cuota de vivienda", "65000000"),
  franja("Alimentación", "12000000"),
  franja("Transporte", "4000000"),
  franja("Otras", "4000000", true),
];

const tarjeta = () =>
  within(screen.getByRole("region", { name: "Lo que has gastado este mes" }));
const total = () =>
  screen
    .getByRole("region", { name: "Lo que has gastado este mes" })
    .querySelector<HTMLElement>(".gasto__total");
const franjas = () =>
  Array.from(document.querySelectorAll<HTMLElement>(".gasto__franja"));

describe("GastoPorCategoria: «Lo que has gastado este mes» (E14-PPN 4.1.2.1)", () => {
  it("lleva el título, el total en texto y la leyenda con el nombre completo y el monto de cada franja", () => {
    render(<GastoPorCategoria categorias={ejemplo} />);
    expect(
      screen.getByRole("heading", {
        level: 2,
        name: "Lo que has gastado este mes",
      }),
    ).toBeInTheDocument();
    expect(total()).toHaveTextContent("$850.000");
    const leyenda = within(tarjeta().getByRole("list"));
    expect(
      leyenda.getAllByRole("listitem").map((fila) => fila.textContent),
    ).toEqual([
      "Arriendo o cuota de vivienda$650.000",
      "Alimentación$120.000",
      "Transporte$40.000",
      "Otras$40.000",
    ]);
  });

  it("la barra es decorativa para el lector de pantalla", () => {
    render(<GastoPorCategoria categorias={ejemplo} />);
    const barra = document.querySelector(".gasto__barra");
    expect(barra).toHaveAttribute("aria-hidden", "true");
    expect(within(barra as HTMLElement).queryByRole("img")).toBeNull();
  });

  it("el color va por el lugar: franja 1, 2, 3 y «Otras» al final", () => {
    render(<GastoPorCategoria categorias={ejemplo} />);
    expect(franjas().map((f) => f.className)).toEqual([
      "gasto__franja gasto__franja--franja-1",
      "gasto__franja gasto__franja--franja-2",
      "gasto__franja gasto__franja--franja-3",
      "gasto__franja gasto__franja--franja-otras",
    ]);
  });

  it("cada franja ocupa su parte del total", () => {
    render(<GastoPorCategoria categorias={ejemplo} />);
    expect(franjas().map((f) => f.style.flexGrow)).toEqual([
      "764",
      "141",
      "47",
      "47",
    ]);
  });

  it("con empate, las franjas miden igual y siguen el orden del API; «Otras» queda al final", () => {
    render(
      <GastoPorCategoria
        categorias={[
          franja("Alimentación", "10000000"),
          franja("Transporte", "10000000"),
          franja("Comunicaciones", "10000000"),
          franja("Otras", "10000000", true),
        ]}
      />,
    );
    expect(franjas().map((f) => f.style.flexGrow)).toEqual([
      "250",
      "250",
      "250",
      "250",
    ]);
    expect(
      tarjeta()
        .getAllByRole("listitem")
        .map((fila) => fila.textContent),
    ).toEqual([
      "Alimentación$100.000",
      "Transporte$100.000",
      "Comunicaciones$100.000",
      "Otras$100.000",
    ]);
    expect(total()).toHaveTextContent("$400.000");
  });

  it("sin «Otras» (tres categorías o menos) no se inventa una franja", () => {
    render(
      <GastoPorCategoria
        categorias={[
          franja("Alimentación", "30000000"),
          franja("Transporte", "10000000"),
        ]}
      />,
    );
    expect(franjas()).toHaveLength(2);
    expect(tarjeta().queryByText("Otras")).toBeNull();
  });

  it("los centavos se muestran solo si los hay y las sumas grandes son exactas", () => {
    render(
      <GastoPorCategoria
        categorias={[
          franja("Alimentación", "12025050"),
          franja("Transporte", "9223372036854775806"),
        ]}
      />,
    );
    expect(
      tarjeta()
        .getAllByRole("listitem")
        .map((f) => f.textContent),
    ).toEqual([
      "Alimentación$120.250,50",
      "Transporte$92.233.720.368.547.758,06",
    ]);
    expect(total()).toHaveTextContent("$92.233.720.368.668.008,56");
  });

  it("sin gastos no hay barra ni leyenda: dice «Este mes todavía no registras gastos.»", () => {
    render(<GastoPorCategoria categorias={[]} />);
    expect(
      tarjeta().getByText("Este mes todavía no registras gastos."),
    ).toBeInTheDocument();
    expect(franjas()).toHaveLength(0);
    expect(tarjeta().queryByRole("list")).toBeNull();
    expect(total()).toBeNull();
  });
});
