import type { FranjaDelApi, Pulso } from "./api/pulso";
import { mesEnPalabras } from "./fechas";
import { formatear, textos } from "./textos/es.generated";

// Lo que Inicio muestra del pulso (E14-PPN 4.1.2.2). El API calcula el pulso y arma las franjas (E17-ECO 4.7); aquí solo
// se eligen textos y se reparten anchos. Los montos son centavos exactos, en `bigint` (D-082).

/** El mes de la frase de la tarjeta, en minúscula: «en enero», aunque el título del mes diga «Enero». `null` si no es AAAA-MM. */
export const mesEnMinuscula = (periodo: string): string | null =>
  mesEnPalabras(periodo)?.toLowerCase() ?? null;

/** La cifra de la tarjeta: lo que falta o lo que queda. Con balance 0 es «quedan» con 0; nunca es negativa. */
export function cifraDelPulso(pulso: Pulso) {
  return pulso.estado === "faltan"
    ? { estado: "faltan" as const, centavos: BigInt(pulso.faltan_centavos) }
    : { estado: "quedan" as const, centavos: BigInt(pulso.quedan_centavos) };
}

/**
 * El detalle de la tarjeta, aprobado el 2026-12-10 (SC-E21-29): con presupuesto o sin él según `con_presupuesto`, que
 * decide el API; el menor, que no tiene presupuesto, usa el segundo. El API no manda este texto.
 */
export function detalleDelPulso(pulso: Pulso): string {
  const mes = mesEnMinuscula(pulso.periodo);
  if (mes === null) throw new Error(`Periodo inválido: ${pulso.periodo}`);
  return formatear(
    pulso.con_presupuesto
      ? textos.inicio.pulso.detalle_con_presupuesto
      : textos.inicio.pulso.detalle_sin_presupuesto,
    { mes },
  );
}

/** El color va por el lugar de la franja, de mayor a menor, y no por categoría; «Otras» va siempre en neutro. */
export type ClaseDeFranja =
  "franja-1" | "franja-2" | "franja-3" | "franja-otras";

export type Franja = {
  nombre: string;
  centavos: bigint;
  clase: ClaseDeFranja;
  /** Su parte del total en milésimas (mínimo 1): el `flex-grow` de la franja. */
  milesimas: number;
};

const POR_LUGAR = ["franja-1", "franja-2", "franja-3"] as const;

/**
 * Las franjas de la barra apilada en el orden que manda el API (mayor a menor; con empate, el de «Por categoría»). El
 * ancho es proporcional al monto, calculado con enteros; una franja en cero no se dibuja.
 */
export function franjasDelPulso(categorias: FranjaDelApi[]): Franja[] {
  const con = categorias
    .map((c) => ({
      nombre: c.nombre,
      centavos: BigInt(c.gastado_centavos),
      otras: c.otras,
    }))
    .filter((c) => c.centavos > 0n);
  const total = con.reduce((suma, c) => suma + c.centavos, 0n);
  let lugar = 0;
  return con.map((c) => ({
    nombre: c.nombre,
    centavos: c.centavos,
    clase: c.otras
      ? "franja-otras"
      : (POR_LUGAR[Math.min(lugar++, POR_LUGAR.length - 1)] ?? "franja-3"),
    milesimas: Math.max(1, Number((c.centavos * 1000n) / total)),
  }));
}
