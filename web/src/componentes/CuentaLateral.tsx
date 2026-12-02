import { useEffect, useRef, useState, type MouseEvent } from "react";
import { miCuenta } from "../api/acceso";
import { seguirPorAccesoNegado } from "../accesoNegado";
import { useCerrarSesion } from "../sesion/useCerrarSesion";
import { avisos } from "../textos";
import { textos } from "../textos/es.generated";
import { Aviso } from "./Aviso";
import { Boton } from "./Boton";

type Estado =
  | { fase: "cargando" }
  | { fase: "error" }
  | { fase: "lista"; nombre: string; correo: string | null };

// El ancho desde el que se ve la barra lateral y, con ella, este bloque (el mismo corte de la hoja de estilos).
const ANCHO_DE_LA_BARRA_LATERAL = 1200;
const DESDE_1200 = `(min-width: ${ANCHO_DE_LA_BARRA_LATERAL}px)`;

// Solo lo que trae la propia cuenta; cualquier otra forma de respuesta es un error, nunca datos a medias.
function cuentaDe(cuerpo: unknown): Estado {
  if (typeof cuerpo !== "object" || cuerpo === null) return { fase: "error" };
  const { nombre, correo } = cuerpo as Record<string, unknown>;
  if (typeof nombre !== "string" || nombre === "") return { fase: "error" };
  if (correo !== null && typeof correo !== "string") return { fase: "error" };
  return { fase: "lista", nombre, correo };
}

/**
 * El bloque de cuenta al pie de la barra lateral de 240 px, desde 1200 px (E14-GDA v0.4, 5, «Escritorio y grande»): una
 * fila con el nombre y el correo que abre PN-71 hasta que haya PN-66, y «Cerrar sesión» como botón de texto. La fila
 * mide siempre lo mismo: cargando o con error no muestra datos y se llama «Perfil»; el texto largo se corta con puntos
 * suspensivos en una línea, pero el lector de pantalla lo lee completo.
 */
export function CuentaLateral({
  activo,
  href,
  alTocarFila,
}: {
  activo: boolean;
  /** A donde lleva la fila: Perfil, o PN-71 hasta que exista. */
  href: string;
  alTocarFila: (evento: MouseEvent) => void;
}) {
  const [estado, setEstado] = useState<Estado>({ fase: "cargando" });
  const { sinConexion, salir } = useCerrarSesion("aviso-cuenta-lateral");

  const pedida = useRef(false);
  const montado = useRef(false);

  // La cuenta se pide solo con la barra a la vista: al montar si ya son 1200 px y, si no, cuando la ventana llega a
  // 1200. Una vez por pantalla: bajar de 1200 y volver a subir no repite el pedido, y nada se guarda entre pantallas.
  useEffect(() => {
    montado.current = true;
    const medida =
      typeof window.matchMedia === "function"
        ? window.matchMedia(DESDE_1200)
        : null;
    if (!medida) return;

    function pedirUnaVez() {
      if (pedida.current) return;
      pedida.current = true;
      void miCuenta().then((respuesta) => {
        if (!montado.current) return;
        // Un 401 siempre sigue el camino de la sesión vencida, se vea o no el bloque.
        if (
          !respuesta.ok &&
          respuesta.estado === 401 &&
          seguirPorAccesoNegado(respuesta)
        )
          return;
        // Los datos se guardan aunque la ventana ya haya bajado de 1200: al volver a verse el bloque, ahí están.
        setEstado(
          respuesta.ok ? cuentaDe(respuesta.cuerpo) : { fase: "error" },
        );
      });
    }
    function alCambiar() {
      if (medida!.matches) pedirUnaVez();
    }

    alCambiar();
    medida.addEventListener("change", alCambiar);
    return () => {
      montado.current = false;
      medida.removeEventListener("change", alCambiar);
    };
  }, []);

  return (
    <div className="navegacion-lateral__cuenta">
      <a
        href={href}
        className="navegacion-lateral__fila-cuenta"
        aria-label={
          estado.fase === "cargando" ? textos.pagina.perfil : undefined
        }
        aria-current={activo ? "page" : undefined}
        onClick={alTocarFila}
      >
        <span className="navegacion-lateral__nombre">
          {estado.fase === "lista"
            ? estado.nombre
            : estado.fase === "error"
              ? textos.pagina.perfil
              : null}
        </span>
        {estado.fase === "lista" && estado.correo !== null && (
          <>
            {" "}
            <span className="navegacion-lateral__correo">{estado.correo}</span>
          </>
        )}
      </a>
      {sinConexion && (
        <Aviso id="aviso-cuenta-lateral" {...avisos.sinConexion} />
      )}
      <Boton variante="texto" alTocar={() => void salir()}>
        {textos.acciones.cerrarSesion}
      </Boton>
    </div>
  );
}
