import type { Page } from "@playwright/test";
import { responder, simularApi, sinPendientes } from "./ayudas";

// El API simulado de Inicio: `GET /api/v1/pulso` con los ejemplos de E14-PPN 4.1.2.2 (ingresos $1.200.000, gastado
// $850.000) y «Por confirmar». Los montos van en centavos.

type Franja = { nombre: string; gastado_centavos: string; otras: boolean };

export const franjasDeEjemplo: Franja[] = [
  {
    nombre: "Arriendo o cuota de vivienda",
    gastado_centavos: "65000000",
    otras: false,
  },
  { nombre: "Alimentación", gastado_centavos: "12000000", otras: false },
  { nombre: "Transporte", gastado_centavos: "4000000", otras: false },
  { nombre: "Otras", gastado_centavos: "4000000", otras: true },
];

export const pulsoConSaldo = {
  periodo: "2026-12",
  ingresos_centavos: "120000000",
  gastado_centavos: "85000000",
  por_gastar_centavos: "0",
  faltan_centavos: "0",
  quedan_centavos: "35000000",
  estado: "quedan",
  con_presupuesto: false,
  con_movimientos: true,
  categorias: franjasDeEjemplo,
};

/** Con presupuestos de más: ingresos $1.200.000, gastado $850.000 y $480.000 por gastar. */
export const pulsoConFaltante = {
  ...pulsoConSaldo,
  por_gastar_centavos: "48000000",
  faltan_centavos: "13000000",
  quedan_centavos: "0",
  estado: "faltan",
  con_presupuesto: true,
};

export const pulsoSinMovimientos = {
  ...pulsoConSaldo,
  ingresos_centavos: "0",
  gastado_centavos: "0",
  quedan_centavos: "0",
  con_movimientos: false,
  categorias: [],
};

const fecha = (id: string, tipo: "ingreso" | "gasto", centavos: string) => ({
  recurrente_id: id,
  fecha: "2026-12-01",
  tipo,
  categoria_id: tipo === "ingreso" ? 17 : 4,
  medio: "transferencia",
  monto_habitual_centavos: centavos,
  periodicidad: "mensual",
});

export const dosPorConfirmar = {
  pendientes: [
    fecha("r3", "ingreso", "120000000"),
    fecha("r4", "gasto", "65000000"),
  ],
  resumen: { total: 2, ingresos: 1, gastos: 1 },
};

/** Lo que pide Inicio al abrirse: el pulso y lo por confirmar. */
export function apiDeInicio(
  page: Page,
  pulso: unknown = pulsoConSaldo,
  pendientes: unknown = sinPendientes,
) {
  return simularApi(page, {
    // PN-71, a la que lleva el acceso a Perfil.
    "GET /api/v1/cuenta/seguridad": responder(200, { ingreso_anterior: null }),
    "GET /api/v1/pulso": responder(200, pulso),
    "GET /api/v1/repeticiones/pendientes": responder(200, pendientes),
  });
}
