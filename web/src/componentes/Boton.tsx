import type { ReactNode } from "react";
import { alTocarEnlace } from "../enrutador";

type Variante = "primario" | "secundario" | "texto" | "destructivo";

// Botón de E14-SDD 5.2 y botón de texto de 48 px. Deshabilitado usa aria-disabled: el foco no se pierde
// y el botón puede seguir enlazado a su explicación con aria-describedby.
export function Boton({
  id,
  nombre,
  variante = "primario",
  tipo = "button",
  deshabilitado = false,
  descritoPor,
  expandido,
  clase,
  alTocar,
  children,
}: {
  id?: string;
  /** El nombre accesible cuando el texto visible no basta («Confirmar Salario de $1.200.000 del 16 de noviembre de 2026»). */
  nombre?: string;
  variante?: Variante;
  tipo?: "button" | "submit";
  deshabilitado?: boolean;
  descritoPor?: string;
  /** Abre o cierra algo que está justo debajo (aria-expanded). */
  expandido?: boolean;
  /** Una clase más, para decir en qué anchos se ve. */
  clase?: string;
  alTocar?: () => void;
  children: ReactNode;
}) {
  return (
    <button
      id={id}
      type={tipo}
      aria-label={nombre}
      aria-expanded={expandido}
      className={`boton boton--${variante}${clase ? ` ${clase}` : ""}`}
      aria-disabled={deshabilitado || undefined}
      aria-describedby={descritoPor}
      onClick={(evento) => {
        if (deshabilitado) evento.preventDefault();
        else alTocar?.();
      }}
    >
      {children}
    </button>
  );
}

// Un enlace con aspecto de botón: lleva a otra pantalla de la app sin recargar la página.
export function BotonEnlace({
  id,
  href,
  variante = "secundario",
  clase,
  children,
}: {
  id?: string;
  href: string;
  variante?: Variante;
  /** Una clase más, para decir en qué anchos se ve. */
  clase?: string;
  children: ReactNode;
}) {
  return (
    <a
      id={id}
      href={href}
      className={`boton boton--${variante}${clase ? ` ${clase}` : ""}`}
      onClick={alTocarEnlace(href)}
    >
      {children}
    </a>
  );
}
