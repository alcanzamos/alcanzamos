import { useEffect, useRef } from "react";
import {
  corregirBorrador,
  guardarBorrador,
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
 * Al guardar, el aviso de 3.1 («Listo, registramos tu gasto de $22.000.») y «Ver en Movimientos»; con un error, el aviso
 * del registro y, si se puede repetir, «Intentar de nuevo» con la misma clave. Sin monto o sin categoría, solo «Corregir».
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

  const b = estado?.fase === "guardado" ? estado.borrador : borrador;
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
    void guardarBorrador(id, borrador);
  };
  const conGuardar =
    sePuedeGuardar(borrador) && (estado?.fase !== "error" || estado.reintentar);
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
      ) : (
        <>
          {estado?.fase === "error" && (
            <Aviso id={idDelAviso} {...estado.aviso} />
          )}
          <div className="chat__acciones">
            {conGuardar && (
              <Boton deshabilitado={guardando} alTocar={guardar}>
                {estado?.fase === "error"
                  ? textos.acciones.intentarDeNuevo
                  : c.confirmacion.guardar}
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
