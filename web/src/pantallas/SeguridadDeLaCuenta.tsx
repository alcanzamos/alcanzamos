import { useEffect, useState } from "react";
import { ingresoAnterior } from "../api/acceso";
import { seguirPorAccesoNegado } from "../accesoNegado";
import { Aviso } from "../componentes/Aviso";
import { Boton, BotonEnlace } from "../componentes/Boton";
import { cifras } from "../componentes/Cifras";
import { origenDePerfil } from "../componentes/NavegacionLateral";
import { Pagina } from "../componentes/Pagina";
import { fechaEnPalabras } from "../fechas";
import { avisoDeLlegada } from "../llegada";
import { enlaceALaPolitica } from "../politica";
import { useCerrarSesion } from "../sesion/useCerrarSesion";
import { avisoDeFallo, avisos, type DatosDeAviso } from "../textos";
import { formatear, textos } from "../textos/es.generated";

type Estado =
  | { fase: "cargando" }
  | { fase: "error"; aviso: DatosDeAviso }
  | { fase: "listo"; ingreso: string | null };

// PN-71 · Seguridad de la cuenta: el ingreso anterior, nunca el de ahora (E14-PCP 4.14, RF-062).
// Es la pantalla de inicio provisional de quien entra con autorización, hasta que haya un Inicio. «Movimientos» es su
// entrada a PN-01 (E14-SDD 5.9), que ya trae «Registrar» (D-164): aquí no hay botón para registrar. «Presupuesto» es la
// entrada provisional a PN-06, justo después (E14-SDD v2.4), hasta que llegue la navegación (ítem 290).
// «Cerrar sesión» y «Borrar mi cuenta» (filas 7 y 8 de PN-66, que todavía no existe) viven aquí hasta que haya un
// Perfil: el borrado abre PN-69. Desde 1024 px esas entradas y «Cerrar sesión» están en la lista de cuenta (de 1024 a 1199) o en la barra lateral (desde
// 1200), y aquí se ocultan: en cada ancho hay un solo lugar para cada una.
// Arriba de «Cerrar sesión», la entrada provisional «Cómo cuidamos tus datos» abre PN-63 desde el menú (4.14, nota del
// 2026-11-08, bug 260, y 4.16 T2 ter), y a su lado la de PN-68 («Política de tratamiento y consultas», D-195);
// «Borrar mi cuenta» queda última, como en PN-66.
export function SeguridadDeLaCuenta() {
  const [estado, setEstado] = useState<Estado>({ fase: "cargando" });
  const [intento, setIntento] = useState(0);
  const [llegada] = useState(avisoDeLlegada);
  const { sinConexion, salir } = useCerrarSesion("aviso");

  useEffect(() => {
    let vigente = true;
    void ingresoAnterior().then((respuesta) => {
      if (!vigente) return;
      if (respuesta.ok) {
        const ingreso = respuesta.cuerpo.ingreso_anterior;
        setEstado(
          ingreso !== null && fechaEnPalabras(ingreso) === null
            ? { fase: "error", aviso: avisos.errorAlCargarIngreso }
            : { fase: "listo", ingreso },
        );
      } else if (!seguirPorAccesoNegado(respuesta)) {
        setEstado({
          fase: "error",
          aviso: avisoDeFallo(respuesta, avisos.errorAlCargarIngreso),
        });
      }
    });
    return () => {
      vigente = false;
    };
  }, [intento]);

  const fecha =
    estado.fase === "listo" && estado.ingreso
      ? fechaEnPalabras(estado.ingreso)
      : null;

  return (
    <Pagina
      titulo={textos.seguridadDeLaCuenta.titulo}
      estado={llegada}
      atras={origenDePerfil()}
      atrasSoloCelular
      lateral={{ activo: "perfil" }}
      cuenta="seguridad"
    >
      {sinConexion && <Aviso {...avisos.sinConexion} />}
      {estado.fase === "error" && (
        <>
          <Aviso {...estado.aviso} />
          <Boton
            variante="secundario"
            alTocar={() => {
              setEstado({ fase: "cargando" });
              setIntento(intento + 1);
            }}
          >
            {textos.acciones.intentarDeNuevo}
          </Boton>
        </>
      )}
      {estado.fase === "listo" && (
        <>
          <section className="tarjeta" aria-labelledby="titulo-ingreso">
            <h2 id="titulo-ingreso" className="titulo-3">
              {textos.seguridadDeLaCuenta.tarjeta}
            </h2>
            {fecha ? (
              <>
                <p>
                  {cifras(
                    formatear(textos.seguridadDeLaCuenta.ingresoAnterior, {
                      fecha,
                    }),
                  )}
                </p>
                <p className="ayuda">
                  {textos.seguridadDeLaCuenta.ingresoAclaracion}
                </p>
              </>
            ) : (
              <p>{textos.seguridadDeLaCuenta.primerIngreso}</p>
            )}
          </section>
          {fecha && (
            <>
              <Aviso id="aviso-ingreso" {...avisos.noReconoceElIngreso} />
              <BotonEnlace href="/cuenta/contrasena">
                {textos.seguridadDeLaCuenta.cambiarContrasena}
              </BotonEnlace>
            </>
          )}
        </>
      )}
      <BotonEnlace href="/movimientos">{textos.movimientos.titulo}</BotonEnlace>
      <BotonEnlace href="/presupuesto">
        {textos.presupuesto.destino}
      </BotonEnlace>
      <BotonEnlace
        href="/cuenta/privacidad"
        variante="texto"
        clase="boton--bajo-1024"
      >
        {textos.privacidad.titulo}
      </BotonEnlace>
      <BotonEnlace
        href={enlaceALaPolitica("/cuenta/seguridad")}
        variante="texto"
        clase="boton--bajo-1024"
      >
        {textos.politica.entradas.yConsultas}
      </BotonEnlace>
      <Boton
        variante="texto"
        clase="boton--bajo-1024"
        alTocar={() => void salir()}
      >
        {textos.acciones.cerrarSesion}
      </Boton>
      <BotonEnlace
        href="/cuenta/borrar"
        variante="texto"
        clase="boton--bajo-1024"
      >
        {textos.borrarCuenta.borrarMiCuenta}
      </BotonEnlace>
    </Pagina>
  );
}
