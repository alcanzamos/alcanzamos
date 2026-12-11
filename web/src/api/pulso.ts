import { pedir } from "./cliente";

// Rutas de Inicio (api/README.md, «Pulso del mes»). El API calcula el pulso y arma las franjas de la barra
// (E17-ECO 4.7); los montos llegan como texto (enteros de 64 bits, D-082).

/** Una franja de la barra apilada: una de las tres categorías de mayor gasto o «Otras» (`otras`), siempre al final. */
export type FranjaDelApi = {
  nombre: string;
  gastado_centavos: string;
  otras: boolean;
};

export type Pulso = {
  /** El mes de hoy en Colombia, AAAA-MM. */
  periodo: string;
  ingresos_centavos: string;
  gastado_centavos: string;
  por_gastar_centavos: string;
  faltan_centavos: string;
  quedan_centavos: string;
  /** Con balance 0 es `quedan`: «Te quedan $0». */
  estado: "faltan" | "quedan";
  /** Elige el detalle de la tarjeta; una cuenta de menor siempre lo trae en falso. */
  con_presupuesto: boolean;
  /** Falso si el mes no tiene ningún movimiento: Inicio muestra el estado vacío. */
  con_movimientos: boolean;
  /** Hasta cuatro franjas, de mayor a menor gasto; vacía si no hay gastos. */
  categorias: FranjaDelApi[];
};

/** El pulso del mes en curso de la persona de la sesión, con la barra por categoría (E14-PPN 4.1.2.2). */
export const leerPulso = () => pedir<Pulso>("GET", "/api/v1/pulso");
