import { describe, expect, it } from "vitest";
import {
  cifraDelPulso,
  detalleDelPulso,
  franjasDelPulso,
  mesEnMinuscula,
} from "../src/pulso";
import { franja, pulso } from "./datosDePulso";

describe("el mes en la frase del pulso (E14-PPN 4.1.2.2)", () => {
  it("va en minúscula, aunque el título del mes lleve mayúscula", () => {
    expect(mesEnMinuscula("2027-01")).toBe("enero");
    expect(mesEnMinuscula("2026-12")).toBe("diciembre");
    expect(mesEnMinuscula("2026-09")).toBe("septiembre");
  });

  it("un periodo que no es AAAA-MM no da mes", () => {
    expect(mesEnMinuscula("2026-13")).toBeNull();
    expect(mesEnMinuscula("")).toBeNull();
  });
});

describe("cifra del pulso", () => {
  it("con saldo es «quedan» con la cifra", () => {
    expect(cifraDelPulso(pulso())).toEqual({
      estado: "quedan",
      centavos: 35000000n,
    });
  });

  it("con faltante es «faltan» con la cifra, nunca negativa", () => {
    expect(
      cifraDelPulso(
        pulso({
          estado: "faltan",
          faltan_centavos: "13000000",
          quedan_centavos: "0",
        }),
      ),
    ).toEqual({ estado: "faltan", centavos: 13000000n });
  });

  it("con balance 0 es «quedan» con 0", () => {
    expect(
      cifraDelPulso(pulso({ quedan_centavos: "0", faltan_centavos: "0" })),
    ).toEqual({ estado: "quedan", centavos: 0n });
  });

  it("los centavos de 64 bits son exactos", () => {
    expect(
      cifraDelPulso(pulso({ quedan_centavos: "9223372036854775807" })).centavos,
    ).toBe(9223372036854775807n);
  });
});

describe("detalle de la tarjeta (SC-E21-29, aprobado el 2026-12-10)", () => {
  it("con presupuesto dice lo que falta del presupuesto", () => {
    expect(detalleDelPulso(pulso({ con_presupuesto: true }))).toBe(
      "Cuenta lo que entró y salió en diciembre y lo que falta de tu presupuesto. No incluye lo que tenías antes.",
    );
  });

  it("sin presupuesto (y en la cuenta de un menor) no lo menciona", () => {
    expect(detalleDelPulso(pulso({ con_presupuesto: false }))).toBe(
      "Cuenta lo que entró y salió en diciembre. No incluye lo que tenías antes.",
    );
  });

  it("el mes sale del periodo del API y va en minúscula: «en enero»", () => {
    expect(detalleDelPulso(pulso({ periodo: "2027-01" }))).toContain(
      "salió en enero.",
    );
    expect(detalleDelPulso(pulso({ periodo: "2027-01" }))).not.toContain(
      "Enero",
    );
  });
});

describe("franjas de la barra (E14-PPN 4.1.2.1, E14-SDD 3.4)", () => {
  it("el color va por el lugar: franja 1, 2 y 3, y «Otras» al final", () => {
    const franjas = franjasDelPulso([
      franja("Arriendo o cuota de vivienda", "65000000"),
      franja("Alimentación", "12000000"),
      franja("Transporte", "4000000"),
      franja("Otras", "4000000", true),
    ]);
    expect(franjas.map((f) => [f.nombre, f.clase])).toEqual([
      ["Arriendo o cuota de vivienda", "franja-1"],
      ["Alimentación", "franja-2"],
      ["Transporte", "franja-3"],
      ["Otras", "franja-otras"],
    ]);
  });

  it("el ancho es proporcional al monto, en milésimas y exacto con enteros grandes", () => {
    const franjas = franjasDelPulso([
      franja("Arriendo o cuota de vivienda", "65000000"),
      franja("Alimentación", "12000000"),
      franja("Transporte", "4000000"),
      franja("Otras", "4000000", true),
    ]);
    expect(franjas.map((f) => f.milesimas)).toEqual([764, 141, 47, 47]);
    const grandes = franjasDelPulso([
      franja("A", "9223372036854775806"),
      franja("B", "9223372036854775806"),
    ]);
    expect(grandes.map((f) => f.milesimas)).toEqual([500, 500]);
  });

  it("con empate conserva el orden que manda el API y el mismo ancho; «Otras» empatada con una categoría sigue al final", () => {
    const franjas = franjasDelPulso([
      franja("Alimentación", "10000000"),
      franja("Transporte", "10000000"),
      franja("Comunicaciones", "10000000"),
      franja("Otras", "10000000", true),
    ]);
    expect(franjas.map((f) => f.nombre)).toEqual([
      "Alimentación",
      "Transporte",
      "Comunicaciones",
      "Otras",
    ]);
    expect(new Set(franjas.map((f) => f.milesimas))).toEqual(new Set([250]));
    expect(franjas.map((f) => f.clase)).toEqual([
      "franja-1",
      "franja-2",
      "franja-3",
      "franja-otras",
    ]);
  });

  it("«Otras» lleva su color aunque haya menos de tres categorías antes", () => {
    const franjas = franjasDelPulso([
      franja("Alimentación", "30000000"),
      franja("Otras", "10000000", true),
    ]);
    expect(franjas.map((f) => f.clase)).toEqual(["franja-1", "franja-otras"]);
  });

  it("sin gastos no hay franjas", () => {
    expect(franjasDelPulso([])).toEqual([]);
  });

  it("una franja en cero no se dibuja", () => {
    expect(
      franjasDelPulso([
        franja("Alimentación", "100"),
        franja("Otras", "0", true),
      ]),
    ).toHaveLength(1);
  });
});
