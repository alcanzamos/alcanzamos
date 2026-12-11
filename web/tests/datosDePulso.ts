import type { FranjaDelApi, Pulso } from "../src/api/pulso";

/** Un pulso de Inicio con los datos de E14-PPN 4.1.2.2 (ingresos $1.200.000, gastado $850.000); cada prueba cambia lo suyo. */
export const pulso = (cambios: Partial<Pulso> = {}): Pulso => ({
  periodo: "2026-12",
  ingresos_centavos: "120000000",
  gastado_centavos: "85000000",
  por_gastar_centavos: "0",
  faltan_centavos: "0",
  quedan_centavos: "35000000",
  estado: "quedan",
  con_presupuesto: false,
  con_movimientos: true,
  categorias: [],
  ...cambios,
});

/** Una franja de la barra tal como la manda el API. */
export const franja = (
  nombre: string,
  centavos: string,
  otras = false,
): FranjaDelApi => ({ nombre, gastado_centavos: centavos, otras });
