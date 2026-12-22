import { pedir } from './cliente';
import type { Medio, Tipo } from './registro';

// `POST /api/v1/chat/mensajes` (api/README.md, «Chat de Inicio»): la respuesta de formato fijo de E14-PPN 4.1.2.3 a
// 4.1.2.5. Los montos llegan como texto (centavos exactos, D-082) y el destino de la acción es una pantalla, no una ruta.

export type Destino = { pantalla: string; periodo?: string };

export type Bloque =
  | { tipo: 'texto' | 'no-sabemos' | 'no-entendimos' | 'error' }
  | {
      tipo: 'cifra';
      titulo: string;
      monto_centavos: string;
      tono: 'neutro' | 'logro' | 'atencion';
      detalle?: string;
      barra?: { gastado_centavos: string; presupuestado_centavos: string };
    }
  | { tipo: 'desglose'; total_centavos: string; filas: { categoria: string; monto_centavos: string }[] }
  | {
      tipo: 'lista';
      filas: { categoria: string; fecha: string; fecha_en_palabras: string; monto_centavos: string }[];
    }
  | {
      tipo: 'confirmacion';
      id_borrador: string;
      borrador: {
        tipo: Tipo;
        monto_centavos: string;
        categoria: { id: number; nombre: string; sugerida: boolean } | null;
        fecha: string;
        medio: Medio;
        descripcion: string | null;
      };
    };

export type RespuestaDelChat = {
  texto: string;
  bloque: Bloque;
  /** «Con tus movimientos al 2 de noviembre»; `null` si la respuesta no trae cifras. */
  origen: string | null;
  accion?: { texto: string; destino: Destino };
  sugerencias?: string[];
};

/**
 * Manda lo que la persona escribió (hasta 280 caracteres) y devuelve la respuesta del chat. `alLlegar` es el de `pedir`:
 * la respuesta llegó y todavía no tocó la sesión. Un 200 trae lo que dice el API; `esRespuestaDelChat` lo comprueba.
 */
export const enviarMensaje = (texto: string, alLlegar?: () => void) =>
  pedir<object>('POST', '/api/v1/chat/mensajes', { texto }, alLlegar);

/** Lo mínimo para dibujar una respuesta: el texto y un bloque con su tipo. Lo demás, si falta, no se muestra. */
export function esRespuestaDelChat(cuerpo: object): cuerpo is RespuestaDelChat {
  const { texto, bloque } = cuerpo as { texto?: unknown; bloque?: unknown };
  return (
    typeof texto === 'string' &&
    typeof bloque === 'object' &&
    bloque !== null &&
    typeof (bloque as { tipo?: unknown }).tipo === 'string'
  );
}
