import { pedir } from './cliente';
import type { Medio, Periodicidad, Solicitud, Tipo } from './registro';

// Rutas de PN-01 y PN-02 (api/README.md, «Movimientos: lista, detalle, corregir y borrar»). El API no manda textos:
// manda ids, claves y códigos. Los montos llegan como texto (enteros de 64 bits, D-082): se pasan a `bigint`.
export type Recurrente = {
  recurrente_id: string;
  fecha_programada: string;
  periodicidad: Periodicidad;
  /** Al borrar el movimiento su fecha vuelve a «Por confirmar» (D-169, E15 5.2): lo decide el API. */
  vuelve_a_pendiente: boolean;
};

export type Movimiento = {
  id: string;
  tipo: Tipo | 'aporte';
  monto_centavos: string;
  fecha: string;
  /** `null` en un aporte: lleva su meta. */
  categoria_id: number | null;
  medio: Medio;
  descripcion: string | null;
  /** La marca «Compartido con el hogar» (NM-05, SEG-002). */
  compartido: boolean;
  meta: { id: string; nombre: string } | null;
  sentido: 'entrada' | 'salida' | null;
  /** Solo si es una fecha confirmada de una repetición (D-168). */
  recurrente: Recurrente | null;
};

export type Listado = {
  periodo_actual: string;
  periodo: string;
  resumen: { movimientos: number; total_centavos: string | null };
  /** Los meses con movimientos, del más reciente al más antiguo («Otro mes»). */
  meses: string[];
  /** Las del periodo, de más a menos movimientos; incluye las ocultas (RN-011). */
  categorias: { categoria_id: number; movimientos: number; oculta: boolean }[];
  movimientos: Movimiento[];
};

// Sin `URLSearchParams`: en React Native no implementa `set`.
export function listarMovimientos(periodo: string | null, categoria: number | null) {
  const consulta = [
    ...(periodo ? [`periodo=${encodeURIComponent(periodo)}`] : []),
    ...(categoria ? [`categoria=${categoria}`] : []),
  ].join('&');
  return pedir<Listado>('GET', `/api/v1/movimientos?${consulta}`);
}

export const borrarMovimiento = (id: string) => pedir('DELETE', `/api/v1/movimientos/${id}`);

/**
 * «Corregir» manda todos los campos (PUT). La fecha de un recurrente no se manda (D-168). Un aporte o un retiro no se
 * corrige en la US-52 (D-170). El cuerpo de la respuesta no se usa: PN-01 vuelve a pedir la lista.
 */
export function corregirMovimiento(s: Solicitud, original: Movimiento) {
  const resto = JSON.stringify({
    tipo: s.tipo,
    ...(original.recurrente ? {} : { fecha: s.fecha }),
    categoria_id: s.categoriaId,
    medio: s.medio,
    ...(s.descripcion.trim() ? { descripcion: s.descripcion.trim() } : {}),
  });
  // Igual que en el registro: los centavos se pegan como dígitos, sin pasar por un `number` (D-082).
  return pedir<Record<string, never>>(
    'PUT',
    `/api/v1/movimientos/${original.id}`,
    `{"monto_centavos":${s.montoCentavos},${resto.slice(1)}`,
  );
}

/** Lo que el sistema entendió de un texto: no se guarda, la persona lo revisa en «Revisa y confirma» (RN-001). */
type Propuesta = {
  tipo: Tipo;
  /** `null` si la que sugiere el motor no es una que la persona ve (RN-011): elige ella. */
  categoria: { id: number; nombre: string } | null;
  fecha: string;
  /** Solo se propone el primero (D-077). */
  varios_movimientos: boolean;
};

export type Interpretacion =
  | ({ resultado: 'propuesta'; monto_centavos: string } & Propuesta)
  | ({
      resultado: 'monto_ambiguo';
      monto_centavos: null;
      /** Ya escritas como las pide la pregunta de E14: «12.500» y «12,50». */
      lecturas_del_monto: { con_punto_de_miles: string; con_coma_decimal: string };
    } & Propuesta)
  | { resultado: 'recomendacion' | 'pregunta' | 'no_entendido' | 'tiempo_agotado' }
  /** El texto lo manda el API, el mismo del chat: es lo único que se muestra. */
  | { resultado: 'persona_en_crisis'; texto: string };

/** Interpreta con reglas (sin IA, D-075) un texto de hasta 280 caracteres. No guarda nada (api/README.md). */
export const interpretarTexto = (texto: string) =>
  pedir<Interpretacion>('POST', '/api/v1/movimientos/interpretacion', { texto });
