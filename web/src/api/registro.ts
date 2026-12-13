import { pedir } from "./cliente";

// Rutas del formulario de registro (api/README.md, «Registro de movimientos»). El API no manda textos: manda ids,
// claves del catálogo y códigos de error, y cada campo del cuerpo que falla vuelve con su código en `campos`.
export const PERIODICIDADES = [
  "semanal",
  "quincenal",
  "mensual",
  "semestral",
  "anual",
] as const;
export type Periodicidad = (typeof PERIODICIDADES)[number];
export type Tipo = "gasto" | "ingreso";
export type Medio = "efectivo" | "transferencia";

export type CategoriaDelApi = { id: number; nombre: string; general: boolean };
export type CatalogoDeCategorias = Record<Tipo, CategoriaDelApi[]>;

export type Solicitud = {
  tipo: Tipo;
  /** Centavos enteros: un `bigint`, porque el API admite hasta 2^63 − 1 y un `number` no los guarda exactos (D-082). */
  montoCentavos: bigint;
  fecha: string;
  categoriaId: number;
  medio: Medio;
  descripcion: string;
  /** `null`: no se repite. */
  periodicidad: Periodicidad | null;
};

export type ResultadoDelRegistro = {
  /** `null` si solo se guardó la repetición (fecha futura, D-164). */
  movimiento_id: string | null;
  recurrente_id: string | null;
  proximas: string[];
  pendientes: string[];
};

/** Las próximas fechas que calcula el API (E15 5.2, E17-ECO 4.7): el cliente no las calcula, las muestra. */
export type ProximasFechas = { proximas: string[] };

export const obtenerProximas = (periodicidad: Periodicidad, inicio: string) =>
  pedir<ProximasFechas>(
    "GET",
    `/api/v1/repeticiones/proximas?${new URLSearchParams({ periodicidad, inicio })}`,
  );

export const obtenerCategorias = () =>
  pedir<CatalogoDeCategorias>("GET", "/api/v1/categorias");

/**
 * El cuerpo de `POST /api/v1/movimientos`, en texto. `clave`: la clave de idempotencia (api/README.md, «Guardar un
 * movimiento»); con la misma clave y el mismo cuerpo, dos toques o un reintento dejan un solo movimiento. El borrador del
 * chat usa su `id_borrador` y «Corregir», una clave propia.
 */
export function cuerpoDelGuardado(s: Solicitud, clave?: string) {
  const resto = JSON.stringify({
    tipo: s.tipo,
    fecha: s.fecha,
    categoria_id: s.categoriaId,
    medio: s.medio,
    ...(s.descripcion.trim() ? { descripcion: s.descripcion.trim() } : {}),
    ...(s.periodicidad ? { repeticion: { periodicidad: s.periodicidad } } : {}),
    ...(clave ? { clave_idempotencia: clave } : {}),
  });
  // `JSON.stringify` no escribe un `bigint`: los centavos se pegan como dígitos, sin pasar por un `number`.
  return `{"monto_centavos":${s.montoCentavos},${resto.slice(1)}`;
}

/** Manda un cuerpo ya armado tal cual: un reintento repite el del primer intento, sin recalcular nada. */
export const enviarGuardado = (cuerpo: string) =>
  pedir<ResultadoDelRegistro>("POST", "/api/v1/movimientos", cuerpo);

export const guardarMovimiento = (s: Solicitud, clave?: string) =>
  enviarGuardado(cuerpoDelGuardado(s, clave));
