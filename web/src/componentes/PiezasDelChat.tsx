import type { MouseEvent, ReactNode } from "react";
import simbolo from "../../../marca/simbolo-inverso.svg";
import { alTocarEnlace } from "../enrutador";

/**
 * El avatar de quien responde, «Alcanzamos» (E14-PPN 4.1.2.3): el símbolo de la marca (`marca/`, D-152) sobre el color
 * del botón primario, como la burbuja. Es decorativo: el texto de la respuesta ya dice todo.
 */
export const Avatar = () => (
  <span className="chat__avatar" aria-hidden="true">
    <img src={simbolo} alt="" />
  </span>
);

/** La acción de una respuesta (Botón · Primario): lleva a su pantalla y el chat pasa a la burbuja. */
export function EnlaceQueSigue({
  href,
  alSeguir,
  children,
}: {
  href: string;
  /** Se llama al seguir el enlace, antes de navegar. */
  alSeguir: () => void;
  children: ReactNode;
}) {
  const seguir = (evento: MouseEvent) => {
    alTocarEnlace(href)(evento);
    if (evento.defaultPrevented) alSeguir();
  };
  return (
    <a className="boton boton--primario" href={href} onClick={seguir}>
      {children}
    </a>
  );
}
