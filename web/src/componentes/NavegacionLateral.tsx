import type { MouseEvent } from "react";
import { alTocarEnlace, navegar } from "../enrutador";
import { textos } from "../textos/es.generated";
import { CuentaLateral } from "./CuentaLateral";
import {
  IconoAgregar,
  IconoInicio,
  IconoMovimientos,
  IconoPerfil,
  IconoPresupuesto,
} from "./Iconos";

/** El lugar de la barra donde está la persona; sin él, la pantalla no es un destino (E14-PTU 4.0). */
export type Lugar =
  "inicio" | "registrar" | "movimientos" | "presupuesto" | "perfil";

/** Perfil y ajustes (PN-66) todavía no existe: mientras tanto, el acceso a Perfil abre PN-71 (E14-GDA v0.4, 5). */
export const RUTA_DE_PERFIL = "/cuenta/seguridad";

const PANTALLAS_PRINCIPALES = ["/inicio", "/movimientos", "/presupuesto"];

/** «Registrar» abre el chat de Inicio con el cuadro de texto listo (E14-PPN 4.1.2.9); Inicio lee y quita el `?escribir`. */
export const RUTA_DE_REGISTRAR = "/inicio?escribir";

/** Para «Registrar»: va al chat; si ya está en Inicio reemplaza la entrada del historial en vez de sumar otra. */
export function alTocarRegistrar(evento: MouseEvent) {
  if (
    evento.button !== 0 ||
    evento.metaKey ||
    evento.ctrlKey ||
    evento.shiftKey
  )
    return;
  evento.preventDefault();
  navegar(RUTA_DE_REGISTRAR, window.location.pathname === "/inicio");
}

/** Para el enlace a Perfil: navega dejando en el historial la pantalla principal de donde salió la persona. */
export function alTocarPerfil(evento: MouseEvent) {
  if (
    evento.button !== 0 ||
    evento.metaKey ||
    evento.ctrlKey ||
    evento.shiftKey
  )
    return;
  evento.preventDefault();
  navegar(RUTA_DE_PERFIL, false, { origen: window.location.pathname });
}

/** A donde vuelve el Atrás de Perfil: la pantalla principal de donde vino la persona; PN-01 si abrió Perfil directo. */
export function origenDePerfil(): string {
  const estado: unknown = window.history.state;
  const origen =
    typeof estado === "object" && estado !== null && "origen" in estado
      ? estado.origen
      : null;
  return typeof origen === "string" && PANTALLAS_PRINCIPALES.includes(origen)
    ? origen
    : "/movimientos";
}

export type Lateral = {
  activo?: Lugar;
  /** Donde la pantalla ya tiene su Botón · Primario, «Registrar» pasa a Secundario (E14-SDD 5.13). */
  registrarSecundario?: boolean;
  /** PN-01 y PN-06 piden la barra inferior, el «Registrar» fijo y el ícono Perfil bajo 600 px (E14-SDD 5.11 y 5.14). */
  barraInferior?: boolean;
};

// Los destinos de E14-SDD 5.9, en su orden, que ya existen en la web (nota del 2026-11-10 de 5.13): «Inicio» va primero
// desde su pantalla y «Presupuesto» después de «Movimientos» desde la US-77. Metas llega con su pantalla: sin ella sería
// un enlace muerto.
const destinos = [
  {
    lugar: "inicio",
    href: "/inicio",
    nombre: textos.inicio.destino,
    Icono: IconoInicio,
  },
  {
    lugar: "movimientos",
    href: "/movimientos",
    nombre: textos.movimientos.titulo,
    Icono: IconoMovimientos,
  },
  {
    lugar: "presupuesto",
    href: "/presupuesto",
    nombre: textos.presupuesto.destino,
    Icono: IconoPresupuesto,
  },
] as const;

// Navegación lateral web (E14-SDD 5.13): 240 px desde 1200 px, con «Registrar» arriba de los destinos y el bloque de
// cuenta al pie. De 600 a 1199 px es el riel de 96 px (E14-GDA v0.4, 5), con «Perfil» al pie; por debajo de 600 px no se
// ve: va la barra inferior.
// El activo lleva aria-current y las tres señales de 5.9.
export function NavegacionLateral({
  activo,
  registrarSecundario = false,
}: Lateral) {
  const actual = (lugar: Lugar) => (lugar === activo ? "page" : undefined);
  return (
    <nav className="navegacion-lateral">
      <a
        href={RUTA_DE_REGISTRAR}
        className={`boton boton--${registrarSecundario ? "secundario" : "primario"}`}
        aria-current={actual("registrar")}
        onClick={alTocarRegistrar}
      >
        <IconoAgregar />
        {textos.movimientos.registrar}
      </a>
      <ul className="navegacion-lateral__destinos">
        {destinos.map(({ lugar, href, nombre, Icono }) => (
          <li key={lugar}>
            <a
              href={href}
              className="navegacion-lateral__destino"
              aria-current={actual(lugar)}
              onClick={alTocarEnlace(href)}
            >
              <span className="navegacion-lateral__pildora">
                <Icono />
              </span>
              {nombre}
            </a>
          </li>
        ))}
      </ul>
      <a
        href={RUTA_DE_PERFIL}
        className="navegacion-lateral__destino navegacion-lateral__perfil"
        aria-current={actual("perfil")}
        onClick={alTocarPerfil}
      >
        <span className="navegacion-lateral__pildora">
          <IconoPerfil />
        </span>
        {textos.pagina.perfil}
      </a>
      <CuentaLateral
        activo={activo === "perfil"}
        href={RUTA_DE_PERFIL}
        alTocarFila={alTocarPerfil}
      />
    </nav>
  );
}
