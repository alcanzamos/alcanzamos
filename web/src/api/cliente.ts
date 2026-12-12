import { urlDelApi } from "../configuracion";
import { respuestaBuena } from "../sesion/sesionDeEstaPestana";

// Único lugar que llama al API (D-129): rutas bajo el origen del API que dice `/config.json` (`configuracion.ts`) y la
// cookie de sesión, que va también a ese otro origen (`credentials: "include"`; el API responde con CORS y credenciales).
// No decide nada de negocio: devuelve el estado, el código de error y los errores de campo que manda el API.
export type Respuesta<T> =
  | { ok: true; estado: number; cuerpo: T }
  | {
      ok: false;
      estado: number;
      codigo: string;
      campos: Record<string, string>;
    };

/** `estado` 0 y este código: el pedido no llegó (sin internet o el servidor no contestó). */
export const SIN_CONEXION = "sin_conexion";

type Cuerpo = Record<string, unknown>;

// Los montos en centavos son enteros de hasta 64 bits: un `number` no los guarda exactos (D-082). Los campos
// `*_centavos` se leen como texto y la pantalla los pasa a `bigint`.
const CENTAVOS = /("[a-z_]+_centavos"\s*:\s*)(-?\d+)/g;

async function leerJson(respuesta: Response): Promise<Cuerpo> {
  try {
    const cuerpo: unknown = JSON.parse(
      (await respuesta.text()).replace(CENTAVOS, '$1"$2"'),
    );
    return typeof cuerpo === "object" && cuerpo !== null
      ? (cuerpo as Cuerpo)
      : {};
  } catch {
    return {};
  }
}

function camposDe(cuerpo: Cuerpo): Record<string, string> {
  const campos = cuerpo.campos;
  if (typeof campos !== "object" || campos === null) return {};
  return Object.fromEntries(
    Object.entries(campos).filter(
      (par): par is [string, string] => typeof par[1] === "string",
    ),
  );
}

export async function pedir<T = Cuerpo>(
  metodo: "GET" | "POST" | "PUT" | "DELETE",
  ruta: string,
  cuerpo?: Cuerpo | string,
): Promise<Respuesta<T>> {
  let respuesta: Response;
  try {
    respuesta = await fetch(urlDelApi(ruta), {
      method: metodo,
      credentials: "include",
      headers: {
        Accept: "application/json",
        // Todo pedido que no es GET lleva el tipo, también sin cuerpo: el API rechaza con 415 el que no lo trae (D-175,
        // D-194, E17 3.15 (d)).
        ...(cuerpo || metodo !== "GET"
          ? { "Content-Type": "application/json" }
          : {}),
      },
      // Un cuerpo en texto ya es JSON: lo arma quien lleva un entero que no cabe exacto en un `number` (los centavos).
      body:
        typeof cuerpo === "string"
          ? cuerpo
          : cuerpo
            ? JSON.stringify(cuerpo)
            : undefined,
    });
  } catch {
    return { ok: false, estado: 0, codigo: SIN_CONEXION, campos: {} };
  }
  const datos = await leerJson(respuesta);
  if (respuesta.ok) {
    respuestaBuena(ruta);
    return { ok: true, estado: respuesta.status, cuerpo: datos as T };
  }
  return {
    ok: false,
    estado: respuesta.status,
    codigo: typeof datos.error === "string" ? datos.error : "desconocido",
    campos: camposDe(datos),
  };
}
