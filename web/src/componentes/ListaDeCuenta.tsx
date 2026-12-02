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

// Solo los destinos que ya existen (E14-GDA v0.4, 13.2), con los textos de E14. PN-73 no es una entrada: se abre en el
// detalle desde PN-71 y deja «Seguridad de la cuenta» seleccionada.
const entradas: { clave: EntradaDeCuenta; href: string; nombre: string }[] = [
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
  {
    clave: "borrar",
    href: "/cuenta/borrar",
    nombre: textos.borrarCuenta.borrarMiCuenta,
  },
];

/**
 * La lista de cuenta que va a la izquierda del detalle desde 1024 px (E14-GDA v0.4, 13.2); bajo ese ancho no se ve. De
 * 1024 a 1199 px incluye «Cerrar sesión»; desde 1200 queda solo en la barra lateral. Es un `aside`, no otra navegación:
 * la barra ya es la única, y E14 no le da a la lista un nombre propio con que distinguirla. Va entre la barra y el
 * detalle, para que el foco siga lo que se ve.
 */
export function ListaDeCuenta({ actual }: { actual: EntradaDeCuenta }) {
  const { sinConexion, salir } = useCerrarSesion("aviso-lista-cuenta");
  return (
    <aside className="lista-cuenta">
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
        variante="texto"
        clase="lista-cuenta__salir"
        alTocar={() => void salir()}
      >
        {textos.acciones.cerrarSesion}
      </Boton>
    </aside>
  );
}
