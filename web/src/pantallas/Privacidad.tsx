import type { ReactElement } from "react";
import { Boton, BotonEnlace } from "../componentes/Boton";
import { IconoInformacion, IconoPropio } from "../componentes/Iconos";
import { Pagina } from "../componentes/Pagina";
import { avisoDeLlegada } from "../llegada";
import { navegar, useUbicacion } from "../enrutador";
import { enlaceALaPolitica, PRIVACIDAD_DESDE_INICIO } from "../politica";
import { textos } from "../textos/es.generated";

const t = textos.privacidad.tarjetas;

// Las ocho tarjetas, en el orden de E14-PCP 4.6 (filas 3 a 9 b); la de «Lo tuyo es solo tuyo» lleva el ícono Propio
// (E14-SDD 5.16) y la de «Cuida lo que escribes», el de Información.
const tarjetas: {
  id: string;
  tarjeta: { titulo: string; cuerpo: string };
  Icono?: () => ReactElement;
}[] = [
  { id: "que-guardamos", tarjeta: t.queGuardamos },
  { id: "para-que", tarjeta: t.paraQue },
  { id: "lo-tuyo", tarjeta: t.loTuyo, Icono: IconoPropio },
  { id: "avisos", tarjeta: t.avisos },
  { id: "cuidado", tarjeta: t.cuidado, Icono: IconoInformacion },
  { id: "derechos", tarjeta: t.derechos },
  { id: "quien-responde", tarjeta: t.quienResponde },
  { id: "donde-se-guardan", tarjeta: t.dondeSeGuardan },
];

// PN-63 · Información de privacidad (E14-PCP 4.6): solo informa, no pide nada. Dos modos, una pantalla:
// - primer uso (`/privacidad`): sin Atrás y con «Continuar» a PN-64; «Listo, confirmamos tu correo.» llega arriba como
//   mensaje de estado (4.16 T11);
// - desde el menú (`/cuenta/privacidad`): con Atrás y sin «Continuar». Mientras no exista PN-66, se abre con la entrada
//   provisional «Cómo cuidamos tus datos» de PN-71 (nota del 2026-11-08 de 4.14, bug 260), así que Atrás vuelve a PN-71.
//   Desde Inicio (`?desde=%2Finicio`, «Cómo cuidamos tus datos» a un toque, USA-003) Atrás vuelve a Inicio y «Inicio» queda
//   activo; cualquier otro valor de `desde` se ignora.
//   Solo este modo lleva la Navegación lateral web (4.6, variante web): en el primer uso todavía no se usa la app.
// «Leer la política completa» (fila 10, Secundario) abre PN-68 (D-195), antes de «Continuar»; Atrás de PN-68 vuelve aquí.
export function Privacidad({
  desdeElMenu = false,
}: { desdeElMenu?: boolean } = {}) {
  const { parametros } = useUbicacion();
  const desdeInicio =
    desdeElMenu &&
    parametros.getAll("desde").length === 1 &&
    parametros.get("desde") === "/inicio";
  return (
    <Pagina
      titulo={textos.privacidad.titulo}
      atras={
        desdeElMenu
          ? desdeInicio
            ? "/inicio"
            : "/cuenta/seguridad"
          : undefined
      }
      estado={desdeElMenu ? null : avisoDeLlegada()}
      lateral={
        desdeElMenu ? { activo: desdeInicio ? "inicio" : "perfil" } : undefined
      }
      cuenta={desdeElMenu ? "privacidad" : undefined}
      marco={desdeElMenu ? undefined : "lectura"}
    >
      <p>{textos.privacidad.intro}</p>
      {tarjetas.map(({ id, tarjeta, Icono }) => (
        <section key={id} className="tarjeta" aria-labelledby={`titulo-${id}`}>
          <h2 id={`titulo-${id}`} className="titulo-3 titulo-tarjeta">
            {Icono && <Icono />}
            {tarjeta.titulo}
          </h2>
          <p>{tarjeta.cuerpo}</p>
        </section>
      ))}
      <BotonEnlace
        href={enlaceALaPolitica(
          desdeInicio
            ? PRIVACIDAD_DESDE_INICIO
            : desdeElMenu
              ? "/cuenta/privacidad"
              : "/privacidad",
        )}
      >
        {textos.politica.entradas.leerCompleta}
      </BotonEnlace>
      {!desdeElMenu && (
        <Boton alTocar={() => navegar("/autorizacion")}>
          {textos.privacidad.continuar}
        </Boton>
      )}
    </Pagina>
  );
}
