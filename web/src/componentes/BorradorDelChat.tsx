import { useEffect, useRef } from "react";
import {
  corregirBorrador,
  guardarBorrador,
  reintentarBorrador,
  sePuedeGuardar,
  useChat,
  type DatosDelBorrador,
} from "../chat";
import { formatearPesos } from "../dinero";
import { enfocar } from "../enfoque";
import { diaEnPalabras } from "../fechas";
import { mediosEnPalabras } from "../textosDeMovimientos";
import { formatear, textos } from "../textos/es.generated";
import { Aviso } from "./Aviso";
import { Boton } from "./Boton";
import { cifras } from "./Cifras";
import { EnlaceQueSigue } from "./PiezasDelChat";

const c = textos.inicio.chat;

/**
 * La tarjeta de confirmación (E14-PPN 4.1.2.4 y 4.1.2.5): el borrador con «Guardar» (Primario) y «Corregir» (de texto).
 * Al guardar, el aviso de 3.1 («Listo, registramos tu gasto de $22.000.») y «Ver en Movimientos». Mientras no se sabe si
 * se guardó, lo que se mandó con el aviso del registro y solo «Intentar de nuevo», que repite lo mismo (si salió del
 * formulario, lo reabre bloqueado). Si el API lo rechazó, su aviso y solo «Corregir». Sin monto o sin categoría, solo
 * «Corregir».
 */
export function BorradorDelChat({
  id,
  borrador,
  alSeguir,
}: {
  id: string;
  borrador: DatosDelBorrador;
  alSeguir: () => void;
}) {
  const estado = useChat().borradores[id];
  const idDelAviso = `borrador-${id}`;
  // Los botones que se tocan desaparecen al terminar: el foco pasa al aviso, que dice qué pasó.
  const tocado = useRef(false);
  useEffect(() => {
    if (!tocado.current || !estado || estado.fase === "guardando") return;
    tocado.current = false;
    enfocar(idDelAviso);
  }, [estado, idDelAviso]);

  const b =
    estado?.fase === "guardado"
      ? estado.borrador
      : estado && "envio" in estado
        ? estado.envio.valores
        : borrador;
  const apoyo = formatear(textos.porConfirmar.apoyoConMedio, {
    tipo:
      b.tipo === "gasto"
        ? textos.registro.tipo.gasto
        : textos.registro.tipo.ingreso,
    medio: mediosEnPalabras[b.medio],
    fecha: diaEnPalabras(b.fecha) ?? b.fecha,
  });
  const guardando = estado?.fase === "guardando";
  const guardar = () => {
    tocado.current = true;
    guardarBorrador(id, borrador);
  };
  const reintentar = () => {
    tocado.current = true;
    reintentarBorrador(id);
  };
  return (
    <div className="chat__borrador">
      {b.monto_centavos !== "0" && (
        <p className="chat__monto monto-grande">
          <span>{cifras(formatearPesos(BigInt(b.monto_centavos)))}</span>
        </p>
      )}
      {b.categoria && (
        <p>
          {b.categoria.sugerida
            ? [b.categoria.nombre, c.confirmacion.sugerida].join(" ")
            : b.categoria.nombre}
        </p>
      )}
      {b.descripcion && <p>{b.descripcion}</p>}
      <p className="ayuda">{cifras(apoyo)}</p>
      {estado?.fase === "guardado" ? (
        <>
          <Aviso id={idDelAviso} {...estado.aviso} />
          <EnlaceQueSigue
            href={`/movimientos?periodo=${b.fecha.slice(0, 7)}`}
            alSeguir={alSeguir}
          >
            {c.ver_movimientos}
          </EnlaceQueSigue>
        </>
      ) : estado?.fase === "dudoso" ? (
        <>
          <Aviso id={idDelAviso} {...estado.aviso} />
          <div className="chat__acciones">
            <Boton alTocar={reintentar}>
              {textos.acciones.intentarDeNuevo}
            </Boton>
          </div>
        </>
      ) : (
        <>
          {estado?.fase === "error" && (
            <Aviso id={idDelAviso} {...estado.aviso} />
          )}
          <div className="chat__acciones">
            {sePuedeGuardar(borrador) && estado?.fase !== "error" && (
              <Boton deshabilitado={guardando} alTocar={guardar}>
                {c.confirmacion.guardar}
              </Boton>
            )}
            <Boton
              variante="texto"
              deshabilitado={guardando}
              alTocar={() => corregirBorrador(id, borrador)}
            >
              {c.confirmacion.corregir}
            </Boton>
          </div>
        </>
      )}
    </div>
  );
}
