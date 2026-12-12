import { useEffect, useRef } from "react";
import { abrirConversacion, minimizar, useChat } from "../chat";
import { useUbicacion } from "../enrutador";
import simbolo from "../../../marca/simbolo-inverso.svg";
import { textos } from "../textos/es.generated";
import { Boton } from "./Boton";
import { Conversacion, CUADRO_DEL_CHAT } from "./Conversacion";
import { PANTALLAS_PRINCIPALES } from "./NavegacionLateral";

const FOCALIZABLES = "button, input, a[href]";
const c = textos.inicio.chat;

// La conversación reabierta. Se cierra con Escape o «Minimizar»; el foco entra en el cuadro de texto y no sale del panel
// (Tab desde el último vuelve al primero y Mayús+Tab desde el primero va al último).
function Panel() {
  const raiz = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const panel = raiz.current;
    if (!panel) return;
    document.getElementById(CUADRO_DEL_CHAT)?.focus();
    const alTeclear = (evento: KeyboardEvent) => {
      if (evento.key === "Escape") return minimizar();
      if (evento.key !== "Tab") return;
      const lista = [...panel.querySelectorAll<HTMLElement>(FOCALIZABLES)];
      const posicion = lista.indexOf(document.activeElement as HTMLElement);
      const salta = evento.shiftKey
        ? posicion <= 0
        : posicion === lista.length - 1;
      if (!salta) return;
      evento.preventDefault();
      lista.at(evento.shiftKey ? -1 : 0)?.focus();
    };
    panel.addEventListener("keydown", alTeclear);
    return () => panel.removeEventListener("keydown", alTeclear);
  }, []);
  return (
    <div ref={raiz} className="chat-panel">
      <Boton variante="texto" alTocar={minimizar}>
        {c.panel.minimizar}
      </Boton>
      <Conversacion />
    </div>
  );
}

// Chat minimizado y conversación reabierta (E14-PPN 4.1.2.7): fuera de Inicio, después de seguir el enlace de una
// respuesta, el chat queda en una burbuja. Al tocarla la conversación se abre sobre la pantalla: hoja a pantalla completa
// donde hay navegación inferior (hasta 599 px) y panel de 420 px a la derecha desde 600 (el corte lo da la hoja de
// estilos). Al cerrarla el foco vuelve a la burbuja.
export function ChatFlotante() {
  const { ruta } = useUbicacion();
  const chat = useChat();
  const burbuja = useRef<HTMLButtonElement>(null);
  const estuvoAbierto = useRef(false);
  useEffect(() => {
    if (estuvoAbierto.current && !chat.abierto) burbuja.current?.focus();
    estuvoAbierto.current = chat.abierto;
  }, [chat.abierto]);
  if (
    !chat.burbuja ||
    ruta === "/inicio" ||
    !PANTALLAS_PRINCIPALES.includes(ruta)
  )
    return null;
  return (
    <aside className="chat-flotante">
      {chat.abierto ? (
        <Panel />
      ) : (
        <button
          ref={burbuja}
          type="button"
          className="chat-burbuja"
          aria-label={chat.nueva ? c.burbuja.nueva : c.burbuja.abrir}
          onClick={abrirConversacion}
        >
          <img src={simbolo} alt="" />
          {chat.nueva && (
            <span className="chat-burbuja__punto" aria-hidden="true" />
          )}
        </button>
      )}
    </aside>
  );
}
