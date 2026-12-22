import { useEffect, useRef, useState } from "react";
import { seguirPorAccesoNegado } from "../accesoNegado";
import { miCuenta } from "../api/acceso";
import { leerPulso, type Pulso } from "../api/pulso";
import { listarPendientes, type Pendientes } from "../api/repeticiones";
import { Aviso } from "../componentes/Aviso";
import { Boton, BotonEnlace } from "../componentes/Boton";
import { Conversacion, CUADRO_DEL_CHAT } from "../componentes/Conversacion";
import { GastoPorCategoria } from "../componentes/GastoPorCategoria";
import { Pagina } from "../componentes/Pagina";
import { TarjetaDelPulso } from "../componentes/TarjetaDelPulso";
import { enviar, useChat, volverAInicio } from "../chat";
import { enfocar, useFocoPendiente } from "../enfoque";
import { navegar, useUbicacion } from "../enrutador";
import { hoyEnColombia, mesEnPalabras } from "../fechas";
import { avisoDeLlegada } from "../llegada";
import { PRIVACIDAD_DESDE_INICIO } from "../politica";
import { avisoDeFallo, type DatosDeAviso } from "../textos";
import { textos } from "../textos/es.generated";
import { PorConfirmar } from "./PorConfirmar";

type Estado =
  | { fase: "cargando" }
  | { fase: "error"; aviso: DatosDeAviso }
  | { fase: "listo"; pulso: Pulso; pendientes: Pendientes };

const errorAlCargar: DatosDeAviso = {
  tipo: "informacion",
  titulo: textos.inicio.errorAlCargar.titulo,
  mensaje: textos.inicio.errorAlCargar.mensaje,
};

// «Por confirmar» abre «Confirmar todos» en Movimientos (E14-PRR 4.8), como desde PN-01.
const CONFIRMAR_TODOS = "/movimientos?confirmar=todos";

// Inicio, el «Resumen del mes» (E14-PPN 4.1 y 4.1.2): el título es el mes de hoy en Colombia; de arriba abajo, el pulso
// «Tu plata este mes», «Por confirmar» si hay fechas que ya llegaron, «Lo que has gastado este mes» (con «Ver detalle» en
// celular) y el chat con su cuadro de texto. «Registrar» llega con `?escribir`: deja el foco en el cuadro. Qué cuenta el
// pulso y cómo se parte la barra lo decide el API (E17-ECO 4.7): aquí solo se muestra. Al guardar el formulario se
// vuelve aquí con el aviso de 3.1 («Listo, registramos tu gasto de $45.000.»), y el saludo lleva el primer nombre de la
// cuenta. Al final, «Cómo cuidamos tus datos» (PN-63 desde el menú, a un toque en todos los anchos, USA-003; su Atrás
// vuelve aquí). Cuando el API confirma un guardado desde el chat, el pulso y «Por confirmar» se vuelven a leer.
export function Inicio() {
  const [estado, setEstado] = useState<Estado>({ fase: "cargando" });
  const [intento, setIntento] = useState(0);
  const [aviso, setAviso] = useState(avisoDeLlegada);
  const [nombre, setNombre] = useState<string | null>(null);
  const pedirFoco = useFocoPendiente();
  const escribir = useUbicacion().parametros.has("escribir");
  // En Inicio la conversación está en la página: la burbuja y el panel de otras pantallas se quitan.
  useEffect(() => volverAInicio(), []);
  useEffect(() => {
    if (!escribir) return;
    enfocar(CUADRO_DEL_CHAT);
    navegar("/inicio", true);
  }, [escribir]);

  // Solo el primer nombre: la primera palabra del nombre guardado. Sin él no hay saludo, y nada más cambia: un 401 lo
  // atiende el pedido del pulso.
  useEffect(() => {
    let vigente = true;
    void miCuenta().then((cuenta) => {
      const primero =
        cuenta.ok && typeof cuenta.cuerpo.nombre === "string"
          ? cuenta.cuerpo.nombre.trim().split(/\s+/)[0]
          : "";
      if (vigente && primero) setNombre(primero);
    });
    return () => {
      vigente = false;
    };
  }, []);

  useEffect(() => {
    let vigente = true;
    void Promise.all([leerPulso(), listarPendientes()]).then(
      ([pulso, pendientes]) => {
        if (!vigente) return;
        if (pulso.ok && pendientes.ok) {
          // Sin un mes que decir no se inventa uno: el API siempre manda AAAA-MM.
          setEstado(
            mesEnPalabras(pulso.cuerpo.periodo) === null
              ? { fase: "error", aviso: errorAlCargar }
              : {
                  fase: "listo",
                  pulso: pulso.cuerpo,
                  pendientes: pendientes.cuerpo,
                },
          );
          return;
        }
        const fallo = pulso.ok ? pendientes : pulso;
        if (!fallo.ok && !seguirPorAccesoNegado(fallo))
          setEstado({
            fase: "error",
            aviso: avisoDeFallo(fallo, errorAlCargar),
          });
      },
    );
    return () => {
      vigente = false;
    };
  }, [intento]);

  // Un guardado del chat que el API confirmó (nunca uno que no se sabe si se hizo): el pulso y «Por confirmar» se leen
  // otra vez. Si esa lectura falla, se queda lo anterior y no hay error encima del aviso de que se guardó.
  const { guardados } = useChat();
  const alAbrir = useRef(guardados);
  useEffect(() => {
    if (guardados === alAbrir.current) return;
    let vigente = true;
    void Promise.all([leerPulso(), listarPendientes()]).then(
      ([pulso, pendientes]) => {
        if (
          vigente &&
          pulso.ok &&
          pendientes.ok &&
          mesEnPalabras(pulso.cuerpo.periodo) !== null
        )
          setEstado({
            fase: "listo",
            pulso: pulso.cuerpo,
            pendientes: pendientes.cuerpo,
          });
      },
    );
    return () => {
      vigente = false;
    };
  }, [guardados]);

  const recargar = () => {
    setEstado({ fase: "cargando" });
    setIntento(intento + 1);
  };
  // Después de confirmar se vuelve a pedir el pulso y lo pendiente, sin vaciar la pantalla: la cifra cambia.
  const alTerminarPorConfirmar = (nuevo: DatosDeAviso) => {
    setAviso(nuevo);
    setIntento(intento + 1);
    pedirFoco("titulo-de-pagina");
  };

  const listo = estado.fase === "listo" ? estado : null;
  const periodo = listo?.pulso.periodo ?? hoyEnColombia().slice(0, 7);
  return (
    <Pagina
      titulo={mesEnPalabras(periodo) ?? ""}
      estado={aviso}
      ancha
      lateral={{ activo: "inicio", barraInferior: true }}
    >
      <div className="inicio">
        {estado.fase === "error" && (
          <>
            <Aviso {...estado.aviso} />
            <Boton variante="secundario" alTocar={recargar}>
              {textos.acciones.intentarDeNuevo}
            </Boton>
          </>
        )}
        {listo?.pulso.con_movimientos && (
          <TarjetaDelPulso pulso={listo.pulso} />
        )}
        {listo && listo.pendientes.pendientes.length > 0 && (
          <PorConfirmar
            datos={listo.pendientes}
            hrefDeTodos={CONFIRMAR_TODOS}
            alEmpezar={() => setAviso(null)}
            alTerminar={alTerminarPorConfirmar}
            refrescar={() => setIntento(intento + 1)}
          />
        )}
        {listo?.pulso.con_movimientos && (
          <GastoPorCategoria
            categorias={listo.pulso.categorias}
            alVerDetalle={() =>
              void enviar(textos.inicio.chat.sugerencia.gasto)
            }
          />
        )}
        {listo && !listo.pulso.con_movimientos && (
          <section className="tarjeta">
            <h2 className="titulo-3">
              {textos.movimientos.vacio.sinMovimientos}
            </h2>
            <p>{textos.inicio.vacio.registraElPrimero}</p>
          </section>
        )}
        <Conversacion nombre={nombre} />
        <BotonEnlace href={PRIVACIDAD_DESDE_INICIO} variante="texto">
          {textos.privacidad.titulo}
        </BotonEnlace>
      </div>
    </Pagina>
  );
}
