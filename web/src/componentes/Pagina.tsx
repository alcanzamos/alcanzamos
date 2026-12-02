import { useLayoutEffect, useRef, type ReactNode } from "react";
import { alTocarEnlace, llegoNavegando } from "../enrutador";
import type { DatosDeAviso } from "../textos";
import { IconoAtras } from "./Iconos";
import { MensajeDeEstado } from "./MensajeDeEstado";
import { NavegacionInferior, PerfilSuperior } from "./NavegacionInferior";
import { NavegacionLateral, type Lateral } from "./NavegacionLateral";
import logo from "../../../marca/logo-horizontal-color.svg";
import { formatear, textos } from "../textos/es.generated";

// Columna centrada de 560 px (E14-PCP 1). El título es el h1.
// - `estado`: el mensaje de estado de la llegada (E14-PCP 4.16 T11); va arriba de todo.
// - `conLogo`: el Logo horizontal en color de 40 px arriba (PN-58 y PN-60).
// - `ancha`: sin el ancho máximo de 560 px, para las dos columnas de PN-01 (E14-PRR 4.1, variante web).
// - `registro`: el contenedor de 960 px del formulario de registro en la web, con sus dos columnas (E14-PPN 3.1).
// - `atras`: la Barra superior de E14-SDD 5.10, con el ícono Atrás de 48 px y su nombre accesible junto al título. Con
//   una dirección es un enlace; con una acción es un botón que la hace sin cambiar de página («Revisa y confirma»).
// - `lateral`: la Navegación lateral web de E14-SDD 5.13, solo en las pantallas con sesión; va antes del contenido.
// Al llegar por una navegación el foco pasa al título, para que el lector de pantalla anuncie la pantalla nueva.
export function Pagina({
  titulo,
  conLogo = false,
  atras,
  estado,
  ancha = false,
  registro = false,
  atrasSoloCelular = false,
  lateral,
  children,
}: {
  titulo: string;
  conLogo?: boolean;
  atras?: string | (() => void);
  estado?: DatosDeAviso | null;
  /** Dos columnas, sin el ancho máximo de la columna de lectura (PN-01 en la web). */
  ancha?: boolean;
  registro?: boolean;
  /** El enlace Atrás solo se ve bajo 600 px (PN-71: de 600 en adelante la navegación ya lleva a PN-01). */
  atrasSoloCelular?: boolean;
  lateral?: Lateral;
  children?: ReactNode;
}) {
  const encabezado = useRef<HTMLHeadingElement>(null);
  // En el commit, no después: así el título de la pestaña cambia junto con el h1 y nunca muestra otro mes.
  useLayoutEffect(() => {
    document.title = formatear(textos.pagina.titulo_del_documento, { titulo });
    if (llegoNavegando()) encabezado.current?.focus();
  }, [titulo]);
  const h1 = (
    <h1 id="titulo-de-pagina" ref={encabezado} tabIndex={-1} className="titulo">
      {titulo}
    </h1>
  );
  const contenido = (
    <main
      className={`columna${ancha ? " columna--ancha" : ""}${registro ? " columna--registro" : ""}`}
    >
      {estado && <MensajeDeEstado aviso={estado} />}
      {conLogo && <img src={logo} alt={textos.pagina.logo} className="logo" />}
      {atras ? (
        <header className="barra">
          {typeof atras === "string" ? (
            <a
              href={atras}
              className={`barra__atras${atrasSoloCelular ? " barra__atras--celular" : ""}`}
              aria-label={textos.pagina.atras}
              onClick={alTocarEnlace(atras)}
            >
              <IconoAtras />
            </a>
          ) : (
            <button
              type="button"
              className="barra__atras"
              aria-label={textos.pagina.atras}
              onClick={atras}
            >
              <IconoAtras />
            </button>
          )}
          {h1}
        </header>
      ) : (
        h1
      )}
      {children}
    </main>
  );
  // El riel o la barra lateral y el ícono Perfil van antes del contenido; la barra inferior, después (E14-GDA v0.4, 5).
  // Bajo 600 px solo PN-01 y PN-06 llevan la barra inferior, el «Registrar» fijo y el ícono Perfil (E14-SDD 5.11 y
  // 5.14), y lo piden con `barraInferior`; las demás pantallas llevan Barra superior con Atrás o nada.
  const principal = lateral?.barraInferior === true;
  return lateral ? (
    <div
      className={`con-navegacion${principal ? " con-navegacion--inferior" : ""}`}
    >
      <NavegacionLateral {...lateral} />
      {principal && <PerfilSuperior activo={lateral.activo} />}
      {contenido}
      {principal && <NavegacionInferior {...lateral} />}
    </div>
  ) : (
    contenido
  );
}
