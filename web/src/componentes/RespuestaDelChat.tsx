import type { Bloque, Destino, RespuestaDelChat as Datos } from "../api/chat";
import { formatearPesos } from "../dinero";
import { textos } from "../textos/es.generated";
import { BorradorDelChat } from "./BorradorDelChat";
import { Boton } from "./Boton";
import { cifras } from "./Cifras";
import { IconoAtencion } from "./Iconos";
import { Avatar, EnlaceQueSigue } from "./PiezasDelChat";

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

function Contenido({
  bloque,
  alSeguir,
}: {
  bloque: Bloque;
  alSeguir: () => void;
}) {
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
    case "confirmacion":
      return (
        <BorradorDelChat
          id={bloque.id_borrador}
          borrador={bloque.borrador}
          alSeguir={alSeguir}
        />
      );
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
  return (
    <div className="chat__alcanzamos">
      <Avatar />
      <article className="tarjeta chat__respuesta">
        <p>{cifras(respuesta.texto)}</p>
        <Contenido bloque={bloque} alSeguir={alSeguir} />
        {respuesta.origen && (
          <p className="ayuda">{cifras(respuesta.origen)}</p>
        )}
        {accion && ruta && (
          <EnlaceQueSigue href={ruta} alSeguir={alSeguir}>
            {accion.texto}
          </EnlaceQueSigue>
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
    </div>
  );
}
