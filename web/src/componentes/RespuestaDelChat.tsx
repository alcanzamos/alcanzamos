import type { MouseEvent } from "react";
import type { Bloque, Destino, RespuestaDelChat as Datos } from "../api/chat";
import { formatearPesos } from "../dinero";
import { alTocarEnlace } from "../enrutador";
import { diaEnPalabras } from "../fechas";
import { mediosEnPalabras } from "../textosDeMovimientos";
import { formatear, textos } from "../textos/es.generated";
import { Boton } from "./Boton";
import { cifras } from "./Cifras";
import { IconoAtencion } from "./Iconos";

/**
 * La ruta de la web a la que lleva el destino de una acción (el API manda la pantalla, no la ruta); `null` si la web no
 * tiene esa pantalla. Sin la del aviso de faltante (E14-PPN 4.2) no hay «Ver por qué»: no promete lo que no hay.
 */
export function rutaDelDestino({ pantalla, periodo }: Destino): string | null {
  if (pantalla === "movimientos")
    return periodo ? `/movimientos?periodo=${periodo}` : "/movimientos";
  return pantalla === "presupuesto" ? "/presupuesto" : null;
}

const dinero = (centavos: string) => formatearPesos(BigInt(centavos));

/** Lo gastado como parte de lo presupuestado o del total, en porcentaje entero y sin pasar de 100. */
function porcentaje(parte: string, todo: string) {
  const parteDelTodo =
    BigInt(todo) === 0n ? 0n : (BigInt(parte) * 100n) / BigInt(todo);
  return Number(parteDelTodo > 100n ? 100n : parteDelTodo);
}

const Barra = ({ parte, todo }: { parte: string; todo: string }) => (
  <div className="chat__barra" aria-hidden="true">
    <span style={{ width: `${porcentaje(parte, todo)}%` }} />
  </div>
);

function Contenido({ bloque }: { bloque: Bloque }) {
  switch (bloque.tipo) {
    case "cifra":
      return (
        <div className="chat__cifra">
          <p className="chat__titulo">{bloque.titulo}</p>
          <p className={`chat__monto monto-grande chat__monto--${bloque.tono}`}>
            {bloque.tono === "atencion" && <IconoAtencion />}
            <span>{cifras(dinero(bloque.monto_centavos))}</span>
          </p>
          {bloque.detalle && <p className="ayuda">{cifras(bloque.detalle)}</p>}
          {bloque.barra && (
            <Barra
              parte={bloque.barra.gastado_centavos}
              todo={bloque.barra.presupuestado_centavos}
            />
          )}
        </div>
      );
    case "desglose":
      return (
        <div className="chat__cifra">
          <p className="chat__total monto-grande">
            {cifras(dinero(bloque.total_centavos))}
          </p>
          <ul className="chat__filas">
            {bloque.filas.map((f) => (
              <li key={f.categoria}>
                <span>{f.categoria}</span>
                <span className="cifra">{dinero(f.monto_centavos)}</span>
                <Barra parte={f.monto_centavos} todo={bloque.total_centavos} />
              </li>
            ))}
          </ul>
        </div>
      );
    case "lista":
      return (
        <ul className="chat__filas chat__filas--lista">
          {bloque.filas.map((f, i) => (
            <li key={i}>
              <span>{f.categoria}</span>
              <span className="ayuda">{cifras(f.fecha_en_palabras)}</span>
              <span className="cifra">{dinero(f.monto_centavos)}</span>
            </li>
          ))}
        </ul>
      );
    case "confirmacion": {
      // Guardar y Corregir llegan con la entrega del borrador: aquí solo se ve lo que se entendió.
      const b = bloque.borrador;
      const apoyo = formatear(textos.porConfirmar.apoyoConMedio, {
        tipo:
          b.tipo === "gasto"
            ? textos.registro.tipo.gasto
            : textos.registro.tipo.ingreso,
        medio: mediosEnPalabras[b.medio],
        fecha: diaEnPalabras(b.fecha) ?? b.fecha,
      });
      return (
        <div className="chat__borrador">
          {b.monto_centavos !== "0" && (
            <p className="chat__monto monto-grande">
              <span>{cifras(dinero(b.monto_centavos))}</span>
            </p>
          )}
          {b.categoria && <p>{b.categoria.nombre}</p>}
          <p className="ayuda">{cifras(apoyo)}</p>
        </div>
      );
    }
    default:
      return null;
  }
}

/**
 * Una respuesta del chat con su formato fijo (E14-PPN 4.1.2.3 y 4.1.2.4): el texto, el bloque, el origen en letra pequeña,
 * la acción (un solo botón primario) y las sugerencias como chips. El API arma todo; aquí solo se dibuja.
 */
export function RespuestaDelChat({
  respuesta,
  alSugerir,
  alSeguir,
  alReintentar,
}: {
  respuesta: Datos;
  alSugerir: (pregunta: string) => void;
  /** Se llama al seguir la acción, antes de navegar: el chat pasa a la burbuja. */
  alSeguir: () => void;
  alReintentar: () => void;
}) {
  const { accion, bloque } = respuesta;
  const ruta = accion ? rutaDelDestino(accion.destino) : null;
  const seguir = (href: string) => (evento: MouseEvent) => {
    alTocarEnlace(href)(evento);
    if (evento.defaultPrevented) alSeguir();
  };
  return (
    <article className="tarjeta chat__respuesta">
      <p>{cifras(respuesta.texto)}</p>
      <Contenido bloque={bloque} />
      {respuesta.origen && <p className="ayuda">{cifras(respuesta.origen)}</p>}
      {accion && ruta && (
        <a className="boton boton--primario" href={ruta} onClick={seguir(ruta)}>
          {accion.texto}
        </a>
      )}
      {bloque.tipo === "error" && (
        <Boton variante="secundario" alTocar={alReintentar}>
          {textos.inicio.chat.error.reintentar}
        </Boton>
      )}
      {respuesta.sugerencias && (
        <div className="chat__sugerencias">
          {respuesta.sugerencias.map((s) => (
            <Boton key={s} variante="secundario" alTocar={() => alSugerir(s)}>
              {s}
            </Boton>
          ))}
        </div>
      )}
    </article>
  );
}
