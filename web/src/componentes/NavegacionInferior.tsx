import { useEffect, useRef } from "react";
import { alTocarEnlace } from "../enrutador";
import { textos } from "../textos/es.generated";
import {
  IconoAgregar,
  IconoInicio,
  IconoMovimientos,
  IconoPerfil,
  IconoPresupuesto,
} from "./Iconos";
import {
  RUTA_DE_PERFIL,
  RUTA_DE_REGISTRAR,
  alTocarPerfil,
  alTocarRegistrar,
  type Lateral,
} from "./NavegacionLateral";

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

/** El ícono Perfil de arriba a la derecha, solo en celular (E14-GDA v0.4, 5): abre PN-71 hasta que haya PN-66. */
export function PerfilSuperior({ activo }: Pick<Lateral, "activo">) {
  return (
    <header className="perfil-superior" role="banner">
      <a
        href={RUTA_DE_PERFIL}
        aria-label={textos.pagina.perfil}
        aria-current={activo === "perfil" ? "page" : undefined}
        onClick={alTocarPerfil}
      >
        <IconoPerfil />
      </a>
    </header>
  );
}

// Navegación inferior (E14-SDD 5.9) con el Botón Registrar fijo encima (5.14), solo en celular: hasta 599 px. Va después
// del contenido, para que el foco siga lo que se ve; de 600 px en adelante va con `display: none`. En Inicio no hay
// «Registrar» fijo: el cuadro de texto ya es esa acción y solo abriría el mismo chat (E14-PPN 4.1.2.9).
export function NavegacionInferior({
  activo,
  registrarSecundario = false,
}: Lateral) {
  const nav = useRef<HTMLElement>(null);
  // Lo que mide la barra (con o sin «Registrar» fijo) lo usan lo que va encima: la burbuja y el cuadro de texto del chat.
  useEffect(() => {
    const barra = nav.current;
    if (!barra || typeof ResizeObserver === "undefined") return;
    const raiz = document.documentElement.style;
    const observador = new ResizeObserver(() =>
      raiz.setProperty(
        "--alto-navegacion-inferior",
        `${barra.getBoundingClientRect().height}px`,
      ),
    );
    observador.observe(barra);
    return () => {
      observador.disconnect();
      raiz.removeProperty("--alto-navegacion-inferior");
    };
  }, []);
  return (
    <nav ref={nav} className="navegacion-inferior">
      {activo !== "inicio" && (
        <a
          href={RUTA_DE_REGISTRAR}
          className={`boton boton--${registrarSecundario ? "secundario" : "primario"}`}
          onClick={alTocarRegistrar}
        >
          <IconoAgregar />
          {textos.movimientos.registrar}
        </a>
      )}
      <ul className="navegacion-inferior__destinos">
        {destinos.map(({ lugar, href, nombre, Icono }) => (
          <li key={lugar}>
            <a
              href={href}
              className="navegacion-lateral__destino"
              aria-current={lugar === activo ? "page" : undefined}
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
    </nav>
  );
}
