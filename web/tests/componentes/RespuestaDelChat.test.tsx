import { fireEvent, render, screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import type { RespuestaDelChat as Datos } from "../../src/api/chat";
import { RespuestaDelChat } from "../../src/componentes/RespuestaDelChat";
import { porTexto } from "../ayudas";
import * as d from "../datosDeChat";

// El cuerpo de la red pasa por `pedir`, que deja los montos en texto: así llegan a la pantalla.
const comoLlega = (respuesta: object): Datos =>
  JSON.parse(
    JSON.stringify(respuesta).replace(
      /("[a-z_]+_centavos":)(-?\d+)/g,
      '$1"$2"',
    ),
  ) as Datos;

function mostrar(respuesta: object, alSugerir = vi.fn(), alSeguir = vi.fn()) {
  const { container } = render(
    <RespuestaDelChat
      respuesta={comoLlega(respuesta)}
      alSugerir={alSugerir}
      alSeguir={alSeguir}
      alReintentar={vi.fn()}
    />,
  );
  return { container, alSugerir, alSeguir };
}

describe("RespuestaDelChat: los formatos fijos de E14-PPN 4.1.2.4", () => {
  it("cifra con saldo: el texto, el monto en Neutro, el detalle, el origen y la acción «Ver en Presupuesto»", () => {
    const { container } = mostrar(d.queda);
    expect(
      screen.getByText(porTexto("Este mes te quedan $350.000.")),
    ).toBeVisible();
    const cifra = container.querySelector(".chat__cifra")!;
    expect(cifra).toHaveTextContent("Tu plata este mes");
    expect(cifra).toHaveTextContent("$350.000");
    expect(cifra.querySelector(".chat__monto--atencion")).toBeNull();
    expect(screen.getByText(/No incluye lo que tenías antes/)).toBeVisible();
    expect(
      screen.getByText(porTexto("Con tus movimientos al 14 de diciembre")),
    ).toBeVisible();
    expect(
      screen.getByRole("link", { name: "Ver en Presupuesto" }),
    ).toHaveAttribute("href", "/presupuesto");
  });

  it("cifra con faltante: el monto va en Atención con su ícono y sin signo menos, y no hay «Ver por qué» mientras no exista la pantalla del aviso", () => {
    const { container } = mostrar(d.faltan);
    const monto = container.querySelector(".chat__monto--atencion")!;
    expect(monto).toHaveTextContent("$130.000");
    expect(monto.querySelector("svg")).not.toBeNull();
    expect(container).not.toHaveTextContent("-$");
    expect(screen.queryByRole("link", { name: "Ver por qué" })).toBeNull();
    expect(screen.queryByRole("link")).toBeNull();
  });

  it("cifra con barra: lo gastado contra lo presupuestado, decorativa", () => {
    const { container } = mostrar(d.categoria);
    const barra = container.querySelector<HTMLElement>(".chat__barra")!;
    expect(barra).toHaveAttribute("aria-hidden", "true");
    expect(barra.firstElementChild).toHaveStyle({ width: "40%" });
  });

  it("desglose: el total y cada categoría con su monto y su barra, sin íconos, y «Ver en Movimientos»", () => {
    const { container } = mostrar(d.desglose);
    expect(container.querySelector(".chat__total")).toHaveTextContent(
      "$850.000",
    );
    const filas = within(screen.getByRole("list")).getAllByRole("listitem");
    expect(filas.map((f) => f.textContent)).toEqual([
      "Arriendo$650.000",
      "Alimentación$120.000",
      "Transporte$40.000",
      "Otras$40.000",
    ]);
    expect(container.querySelectorAll("li svg")).toHaveLength(0);
    expect(container.querySelectorAll(".chat__barra")).toHaveLength(4);
    expect(
      screen.getByRole("link", { name: "Ver en Movimientos" }),
    ).toHaveAttribute("href", "/movimientos?periodo=2026-12");
  });

  it("lista: categoría, fecha en palabras y monto de cada movimiento, con los centavos solo si los hay", () => {
    mostrar(d.lista);
    const filas = within(screen.getByRole("list")).getAllByRole("listitem");
    expect(filas.map((f) => f.textContent)).toEqual([
      "Alimentación13 de diciembre$22.000,50",
      "Salario1 de diciembre$1.200.000",
    ]);
  });

  it("confirmación: el borrador con la categoría «(sugerida)», «Guardar» y «Corregir»", () => {
    mostrar(d.borrador);
    expect(screen.getByText("¿Guardamos este gasto?")).toBeVisible();
    const borrador = document.querySelector(".chat__borrador")!;
    expect(borrador).toHaveTextContent("$22.000");
    expect(borrador).toHaveTextContent("Alimentación (sugerida)");
    expect(borrador).toHaveTextContent(
      "Gasto · Efectivo · 14 de diciembre de 2026",
    );
    expect(screen.getAllByRole("button").map((b) => b.textContent)).toEqual([
      "Guardar",
      "Corregir",
    ]);
  });

  it("confirmación con una categoría que no es sugerida: sin «(sugerida)»", () => {
    mostrar({
      ...d.borrador,
      bloque: {
        ...d.borrador.bloque,
        borrador: {
          ...d.borrador.bloque.borrador,
          categoria: { id: 1, nombre: "Alimentación", sugerida: false },
        },
      },
    });
    expect(document.querySelector(".chat__borrador")).not.toHaveTextContent(
      "(sugerida)",
    );
  });

  it("no-sabemos y no-entendimos: el texto del API y las sugerencias como chips que envían esa pregunta", () => {
    const { alSugerir } = mostrar(d.noSabemos);
    expect(screen.getByText(/No damos consejos de inversión/)).toBeVisible();
    fireEvent.click(
      screen.getByRole("button", { name: "¿Cuánto me queda este mes?" }),
    );
    expect(alSugerir).toHaveBeenCalledWith("¿Cuánto me queda este mes?");
  });

  it("error: el texto fijo y «Intentar de nuevo»", () => {
    const alReintentar = vi.fn();
    render(
      <RespuestaDelChat
        respuesta={comoLlega(d.conError)}
        alSugerir={vi.fn()}
        alSeguir={vi.fn()}
        alReintentar={alReintentar}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Intentar de nuevo" }));
    expect(alReintentar).toHaveBeenCalledTimes(1);
  });

  it("la acción avisa antes de navegar, para que el chat quede en la burbuja", () => {
    const { alSeguir } = mostrar(d.desglose);
    fireEvent.click(screen.getByRole("link", { name: "Ver en Movimientos" }));
    expect(alSeguir).toHaveBeenCalledTimes(1);
  });

  it("la acción lleva a su pantalla sin recargar la página", () => {
    mostrar(d.desglose);
    fireEvent.click(screen.getByRole("link", { name: "Ver en Movimientos" }));
    expect(window.location.pathname + window.location.search).toBe(
      "/movimientos?periodo=2026-12",
    );
  });

  it("una acción cuyo destino la web no tiene se omite, también con otro nombre de pantalla", () => {
    mostrar({
      ...d.queda,
      accion: { texto: "Ver algo", destino: { pantalla: "metas" } },
    });
    expect(screen.queryByRole("link")).toBeNull();
  });
});
