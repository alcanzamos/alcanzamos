import { useId } from "react";
import { alTocarEnlace } from "../enrutador";
import { enlaceALaPolitica } from "../politica";
import { useCerrarSesion } from "../sesion/useCerrarSesion";
import { avisos } from "../textos";
import { textos } from "../textos/es.generated";
import { Aviso } from "./Aviso";
import { Boton } from "./Boton";

/** Las pantallas de cuenta que están en la lista; cada una marca su entrada como la actual. */
export type EntradaDeCuenta =
  "seguridad" | "privacidad" | "politica" | "borrar";

// Las filas de «Tu cuenta» (E14-PCP 4.9, PN-66, filas 5 a 8): solo destinos que ya existen (E14-GDA v0.4, 13.2), con los
// textos de E14. PN-73 no es una fila: se abre en el detalle desde PN-71 y deja «Seguridad de la cuenta» seleccionada.
// «Borrar mi cuenta» no es una fila: va aparte, al final.
const entradas: {
  clave: Exclude<EntradaDeCuenta, "borrar">;
  href: string;
  nombre: string;
}[] = [
  {
    clave: "seguridad",
    href: "/cuenta/seguridad",
    nombre: textos.seguridadDeLaCuenta.titulo,
  },
  {
    clave: "privacidad",
    href: "/cuenta/privacidad",
    nombre: textos.privacidad.titulo,
  },
  {
    clave: "politica",
    href: enlaceALaPolitica("/cuenta/seguridad"),
    nombre: textos.politica.entradas.yConsultas,
  },
];

/**
 * La lista de cuenta que va a la izquierda del detalle desde 1024 px (E14-GDA v0.4, 13.2); bajo ese ancho no se ve. De
 * 1024 a 1199 px incluye «Cerrar sesión»; desde 1200 queda solo en la barra lateral. Es una zona de navegación que
 * «Perfil y ajustes» (h2) nombra con `aria-labelledby`, para distinguirla de la barra (E14-PCP 4.9, PN-66, fila 1); «Tu
 * cuenta» (h3) rotula las filas (fila 5), seguidas de «Cerrar sesión» (secundario) y, al final, «Borrar mi cuenta» como botón
 * de texto (filas 6 a 8). El h1 sigue siendo el título del detalle. Va entre la barra y el detalle,
 * para que el foco siga lo que se ve.
 */
export function ListaDeCuenta({ actual }: { actual: EntradaDeCuenta }) {
  const { sinConexion, salir } = useCerrarSesion("aviso-lista-cuenta");
  const idDelTitulo = useId();
  return (
    <nav className="lista-cuenta" aria-labelledby={idDelTitulo}>
      <h2 id={idDelTitulo} className="titulo">
        {textos.pagina.perfilYAjustes}
      </h2>
      <h3 className="titulo-3">{textos.pagina.tuCuenta}</h3>
      <ul className="lista-cuenta__entradas">
        {entradas.map(({ clave, href, nombre }) => (
          <li key={clave}>
            <a
              href={href}
              className="lista-cuenta__entrada"
              aria-current={clave === actual ? "page" : undefined}
              onClick={alTocarEnlace(href)}
            >
              {nombre}
            </a>
          </li>
        ))}
      </ul>
      {sinConexion && <Aviso id="aviso-lista-cuenta" {...avisos.sinConexion} />}
      <Boton
        variante="secundario"
        clase="lista-cuenta__salir"
        alTocar={() => void salir()}
      >
        {textos.acciones.cerrarSesion}
      </Boton>
      {/* Un botón de texto aparte, sin color de alarma (PN-71, tablero «PN-71 · Seguridad de la cuenta · Tablet 1024»). */}
      <a
        href="/cuenta/borrar"
        className="boton boton--texto lista-cuenta__borrar"
        aria-current={actual === "borrar" ? "page" : undefined}
        onClick={alTocarEnlace("/cuenta/borrar")}
      >
        {textos.borrarCuenta.borrarMiCuenta}
      </a>
    </nav>
  );
}
