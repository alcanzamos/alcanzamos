import { useLayoutEffect, useRef, type ReactNode } from "react";
import { alTocarEnlace, llegoNavegando } from "../enrutador";
import type { DatosDeAviso } from "../textos";
import { IconoAtras } from "./Iconos";
import { ListaDeCuenta, type EntradaDeCuenta } from "./ListaDeCuenta";
import { MensajeDeEstado } from "./MensajeDeEstado";
import { NavegacionInferior, PerfilSuperior } from "./NavegacionInferior";
import { NavegacionLateral, type Lateral } from "./NavegacionLateral";
import logo from "../../../marca/logo-horizontal-color.svg";
import logoInverso from "../../../marca/logo-horizontal-inverso.svg";
import camino from "../ilustraciones/camino.svg";
import { formatear, textos } from "../textos/es.generated";

// El dibujo «Camino» se enmarca solo con el `viewBox` que se pide en el fragmento `svgView` del mismo SVG, sin tocar
// sus trazos (el símbolo ocupa x 352 a 648 y y 117 a 396). Franja de 360: «-180 47 1116 393». Franja de 180:
// «-660 85 1408 330». Desde 1024 el panel muestra el contenido de 0 a 720 a todo su ancho.
const VISTAS_DE_LA_FRANJA: Record<Marco, string> = {
  formulario: "-180,47,1116,393",
  lectura: "-660,85,1408,330",
};
// El corte de 1024 px es el de la hoja de estilos: una consulta de medios no puede usar un token.
const CORTE_DEL_PANEL = 1024;
const DESDE_EL_PANEL = `(min-width: ${CORTE_DEL_PANEL}px)`;
const VISTA_DEL_PANEL = "0,0,720,440";
const conVista = (vista: string) => `${camino}#svgView(viewBox(${vista}))`;

/**
 * Marca de las pantallas de antes de entrar (E14-GDA v0.4, 13.1): franja arriba de 600 a 1023 px y panel a la izquierda
 * desde 1024; bajo 600 px no se ve. Lleva el logo, la promesa y el dibujo «Camino», que es decorativo: el lector de
 * pantalla no lo anuncia.
 */
function Marca({ tipo }: { tipo: Marco }) {
  return (
    <header className={`panel-marca panel-marca--${tipo}`}>
      <div className="panel-marca__texto">
        <img
          src={logoInverso}
          alt={textos.pagina.logo}
          className="panel-marca__logo"
        />
        <p className="panel-marca__promesa">{textos.pagina.promesa}</p>
      </div>
      <picture>
        <source media={DESDE_EL_PANEL} srcSet={conVista(VISTA_DEL_PANEL)} />
        <img
          src={conVista(VISTAS_DE_LA_FRANJA[tipo])}
          alt=""
          aria-hidden="true"
          className="panel-marca__camino"
        />
      </picture>
    </header>
  );
}

/** `formulario`: los seis formularios de la web (PN-58, PN-59, PN-74, PN-60, PN-61 y PN-62) (panel de la mitad). `lectura`: PN-63 primer uso, PN-64 y PN-68 sin sesión (franja baja, panel de un tercio). */
export type Marco = "formulario" | "lectura";

// Columna centrada de 560 px (E14-PCP 1). El título es el h1.
// - `estado`: el mensaje de estado de la llegada (E14-PCP 4.16 T11); va arriba de todo.
// - `conLogo`: el Logo horizontal en color de 40 px arriba (PN-58 y PN-60).
// - `ancha`: sin el ancho máximo de 560 px, para las dos columnas de PN-01 (E14-PRR 4.1, variante web).
// - `registro`: el contenedor de 960 px del formulario de registro en la web, con sus dos columnas (E14-PPN 3.1).
// - `atras`: la Barra superior de E14-SDD 5.10, con el ícono Atrás de 48 px y su nombre accesible junto al título. Con
//   una dirección es un enlace; con una acción es un botón que la hace sin cambiar de página («Revisa y confirma»).
// - `cuenta`: la lista de cuenta de E14-GDA v0.4, 13.2, entre la barra y el contenido; solo desde 1024 px.
// - `marco`: la marca de antes de entrar (franja o panel); solo en pantallas sin sesión.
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
  marco,
  cuenta,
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
  marco?: Marco;
  /** La lista de cuenta junto al detalle desde 1024 px, con esta entrada seleccionada (solo con `lateral`). */
  cuenta?: EntradaDeCuenta;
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
      className={`con-navegacion${principal ? " con-navegacion--inferior" : ""}${principal && lateral.activo === "inicio" ? " con-navegacion--sin-registrar" : ""}${cuenta ? " con-navegacion--cuenta" : ""}`}
    >
      <NavegacionLateral {...lateral} />
      {cuenta && <ListaDeCuenta actual={cuenta} />}
      {principal && <PerfilSuperior activo={lateral.activo} />}
      {contenido}
      {principal && <NavegacionInferior {...lateral} />}
    </div>
  ) : marco ? (
    <div className={`con-marca con-marca--${marco}`}>
      <Marca tipo={marco} />
      {contenido}
    </div>
  ) : (
    contenido
  );
}
