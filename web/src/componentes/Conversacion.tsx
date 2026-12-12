import { useEffect, useRef, useState } from "react";
import { enviar, escribir, llevarALaBurbuja, useChat } from "../chat";
import { enfocar } from "../enfoque";
import { formatear, textos } from "../textos/es.generated";
import { Boton, BotonEnlace } from "./Boton";
import { cifras } from "./Cifras";
import { IconoAtencion } from "./Iconos";
import { Avatar } from "./PiezasDelChat";
import { RespuestaDelChat } from "./RespuestaDelChat";

/** El id del cuadro de texto del chat: «Registrar» y las sugerencias lo buscan para dejar el foco ahí. */
export const CUADRO_DEL_CHAT = "chat-cuadro";
const LARGO_DEL_CUADRO = 280;
/** Desde cuántos caracteres se ve el contador (E14-PPN 4.1.2.7). */
const DESDE_EL_CONTADOR = 240;
const c = textos.inicio.chat;
// La pregunta que sí responde el chat, y el ejemplo que solo llena el cuadro (E14-PPN 4.1.2.10).
const PREGUNTAS = [c.sugerencia.queda, c.sugerencia.gasto];

// La conversación de Inicio (E14-PPN 4.1.2.7): el saludo con la conversación vacía, las respuestas, el cuadro de texto
// con «Enviar» y su contador desde 240 caracteres y, debajo, el enlace «Usar el formulario». Es la misma en la página
// de Inicio y en el panel que se reabre desde la burbuja. `nombre` es el de la cuenta; sin él no hay saludo.
export function Conversacion({ nombre = null }: { nombre?: string | null }) {
  const chat = useChat();
  const [vacio, setVacio] = useState(false);
  const usados = chat.escrito.length;
  const conContador = usados >= DESDE_EL_CONTADOR;
  const descritoPor = [
    vacio && `${CUADRO_DEL_CHAT}-error`,
    conContador && `${CUADRO_DEL_CHAT}-contador`,
  ]
    .filter(Boolean)
    .join(" ");
  const fin = useRef<HTMLDivElement>(null);
  const pie = useRef<HTMLDivElement>(null);
  // Lo último que llegó termina encima del cuadro fijo: si queda tapado, la página sube lo que falta.
  // `alFinal`: la última respuesta estaba a la vista la última vez que se miró; si es así, también se la sigue cuando
  // lo de arriba cambia de tamaño (el pulso que llega tras el primer guardado). Quien lee mensajes viejos no salta.
  const alFinal = useRef(true);
  const seguir = () => {
    if (chat.mensajes.length === 0 || !fin.current || !pie.current) return;
    const tapado =
      fin.current.getBoundingClientRect().bottom -
      pie.current.getBoundingClientRect().top;
    // En la página sube la ventana; en la hoja o el panel de la burbuja, el panel.
    const desplazable = fin.current.closest(".chat-panel") ?? window;
    if (tapado > 0) desplazable.scrollBy(0, tapado);
    alFinal.current = true;
  };
  // También cuando una tarjeta crece al guardar («Ver en Movimientos»).
  useEffect(seguir, [chat.mensajes, chat.pendiente, chat.borradores]);
  useEffect(() => {
    // Solo un gesto de la persona decide si sigue al final: el ajuste de la propia página al cambiar el diseño no cuenta.
    const alDesplazar = () =>
      setTimeout(() => {
        if (!fin.current || !pie.current) return;
        alFinal.current =
          fin.current.getBoundingClientRect().bottom <=
          pie.current.getBoundingClientRect().top + 1;
      }, 100);
    const gestos = ["wheel", "touchend", "keydown"] as const;
    const escuchar = (alta: boolean) =>
      gestos.forEach((g) =>
        alta
          ? window.addEventListener(g, alDesplazar, { passive: true })
          : window.removeEventListener(g, alDesplazar),
      );
    escuchar(true);
    const raiz = fin.current?.closest(".chat-panel") ?? document.body;
    if (typeof ResizeObserver === "undefined") return () => escuchar(false);
    const medida = new ResizeObserver(() => {
      if (alFinal.current) seguir();
    });
    medida.observe(raiz);
    return () => {
      escuchar(false);
      medida.disconnect();
    };
    // `seguir` lee el estado vivo por refs y el chat al momento: se rearma con los mensajes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [chat.mensajes.length]);

  // El botón que se toca desaparece al enviar («Enviar», las sugerencias del inicio, «Intentar de nuevo»): el foco
  // queda en el cuadro de texto y no cae al cuerpo de la página.
  const mandar = (texto: string, fallido?: number) => {
    void enviar(texto, fallido);
    enfocar(CUADRO_DEL_CHAT);
  };

  const llenarCuadro = (texto: string) => {
    escribir(texto);
    enfocar(CUADRO_DEL_CHAT);
  };
  const alEnviar = (evento: { preventDefault: () => void }) => {
    evento.preventDefault();
    setVacio(chat.escrito.trim() === "");
    mandar(chat.escrito);
  };
  return (
    <section className="chat">
      <div className="chat__mensajes" aria-live="polite">
        {chat.mensajes.map((m) =>
          m.de === "persona" ? (
            <p key={m.id} className="chat__persona">
              {cifras(m.texto)}
            </p>
          ) : (
            <RespuestaDelChat
              key={m.id}
              respuesta={m.respuesta}
              alSugerir={(pregunta) => mandar(pregunta)}
              alSeguir={llevarALaBurbuja}
              alReintentar={() => m.reintento && mandar(m.reintento, m.id)}
            />
          ),
        )}
        {chat.pendiente && (
          <div className="chat__alcanzamos" aria-hidden="true">
            <Avatar />
            <p className="chat__puntos">
              <span />
              <span />
              <span />
            </p>
          </div>
        )}
        <div ref={fin} />
      </div>
      {chat.mensajes.length === 0 && nombre && (
        <div className="chat__alcanzamos chat__saludo">
          <Avatar />
          <p>{formatear(c.saludo, { nombre })}</p>
        </div>
      )}
      {chat.mensajes.length === 0 && (
        <div className="chat__sugerencias">
          {PREGUNTAS.map((pregunta) => (
            <Boton
              key={pregunta}
              variante="secundario"
              alTocar={() => mandar(pregunta)}
            >
              {pregunta}
            </Boton>
          ))}
          <Boton
            variante="secundario"
            alTocar={() => llenarCuadro(c.sugerencia.registrar)}
          >
            {c.sugerencia.registrar}
          </Boton>
        </div>
      )}
      <div ref={pie} className="chat__pie">
        <form
          className="campo__caja chat__entrada"
          onSubmit={alEnviar}
          noValidate
        >
          <input
            id={CUADRO_DEL_CHAT}
            type="text"
            value={chat.escrito}
            maxLength={LARGO_DEL_CUADRO}
            placeholder={c.entrada.indicacion}
            aria-label={c.entrada.indicacion}
            aria-invalid={vacio || undefined}
            aria-describedby={descritoPor || undefined}
            autoComplete="off"
            onChange={(evento) => {
              setVacio(false);
              escribir(evento.target.value);
            }}
          />
          {chat.escrito.trim() !== "" && (
            <Boton tipo="submit">{c.entrada.enviar}</Boton>
          )}
        </form>
        {conContador && (
          <>
            <p className="ayuda chat__contador" aria-hidden="true">
              {cifras(
                formatear(c.entrada.contador, { usados: String(usados) }),
              )}
            </p>
            <span id={`${CUADRO_DEL_CHAT}-contador`} hidden>
              {LARGO_DEL_CUADRO - usados === 1
                ? c.entrada.contador_a11y_uno
                : formatear(c.entrada.contador_a11y, {
                    restantes: String(LARGO_DEL_CUADRO - usados),
                  })}
            </span>
          </>
        )}
        {vacio && (
          <p id={`${CUADRO_DEL_CHAT}-error`} className="campo__error">
            <IconoAtencion />
            <span>{textos.registro.cuadro.textoRequerido}</span>
          </p>
        )}
        <BotonEnlace href="/registrar" variante="texto">
          {c.entrada.formulario}
        </BotonEnlace>
      </div>
    </section>
  );
}
