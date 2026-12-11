import type { ReactNode } from "react";

// Íconos de E14-SDD 5.1: trazo de 2, extremos redondeados, el color lo da el componente que los usa.
// Siempre acompañan a un texto o al nombre accesible de su botón.
function Icono({ children }: { children: ReactNode }) {
  return (
    <svg
      className="icono"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
    >
      {children}
    </svg>
  );
}

export const IconoInformacion = () => (
  <Icono>
    <circle cx="12" cy="12" r="9" />
    <path d="M12 11v5M12 8h.01" />
  </Icono>
);

export const IconoAtencion = () => (
  <Icono>
    <circle cx="12" cy="12" r="9" />
    <path d="M12 7v6M12 16h.01" />
  </Icono>
);

export const IconoLogro = () => (
  <Icono>
    <circle cx="12" cy="12" r="9" />
    <path d="m8 12.5 3 3 5-6" />
  </Icono>
);

export const IconoCheck = () => (
  <Icono>
    <path d="m5 12.5 4.5 4.5L19 7.5" />
  </Icono>
);

export const IconoVer = () => (
  <Icono>
    <path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12Z" />
    <circle cx="12" cy="12" r="3" />
  </Icono>
);

export const IconoOcultar = () => (
  <Icono>
    <path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12Z" />
    <circle cx="12" cy="12" r="3" />
    <path d="m4 4 16 16" />
  </Icono>
);

export const IconoAtras = () => (
  <Icono>
    <path d="M19 12H5M11 6l-6 6 6 6" />
  </Icono>
);

// Agregar, de «Registrar» (E14-SDD 5.1 y 5.13; «Ícono / Agregar» del archivo de Penpot): una cruz.
export const IconoAgregar = () => (
  <Icono>
    <path d="M12 5v14M5 12h14" />
  </Icono>
);

// Inicio, del destino de la navegación (E14-SDD 5.1 y 5.9; «Ícono / Inicio» de Penpot): una casa.
export const IconoInicio = () => (
  <Icono>
    <path d="M3.5 11 12 3.8 20.5 11M6 9v11h12V9" />
  </Icono>
);

// Movimientos, del destino de la navegación (E14-SDD 5.1 y 5.9; «Ícono / Movimientos» de Penpot): una lista.
export const IconoMovimientos = () => (
  <Icono>
    <path d="M9 7h11M9 12h11M9 17h11M4.5 7h.01M4.5 12h.01M4.5 17h.01" />
  </Icono>
);

// Presupuesto, del destino de la navegación (E14-SDD 5.1 y 5.9; «Ícono/Presupuesto» de Penpot): un gráfico de torta.
export const IconoPresupuesto = () => (
  <Icono>
    <circle cx="12" cy="12" r="9" />
    <path d="M12 3v9l8.5 3" />
  </Icono>
);

// Perfil, de la navegación (E14-GDA v0.4, 5): una persona, cabeza y hombros. Es el componente «Ícono / Perfil» de Penpot
// («Identidad y sistema de diseño», página 07), de 24 × 24 con trazo de 2.
export const IconoPerfil = () => (
  <Icono>
    <circle cx="12" cy="8" r="4" />
    <path d="M4 21c0-4.5 3.5-7 8-7s8 2.5 8 7" />
  </Icono>
);

// Cerrar, de la Hoja inferior (E14-SDD 5.12): una equis.
export const IconoCerrar = () => (
  <Icono>
    <path d="M6 6l12 12M18 6 6 18" />
  </Icono>
);

// Propio, de la Marca de propiedad (E14-SDD 5.16): una persona dentro de un círculo.
export const IconoPropio = () => (
  <Icono>
    <circle cx="12" cy="12" r="9" />
    <circle cx="12" cy="10" r="3" />
    <path d="M6.5 18.5c1.2-2.4 3.2-3.5 5.5-3.5s4.3 1.1 5.5 3.5" />
  </Icono>
);

// Compartido, de la Marca de propiedad (E14-SDD 5.16): dos personas.
export const IconoCompartido = () => (
  <Icono>
    <circle cx="9" cy="9" r="3" />
    <circle cx="17" cy="10" r="2.5" />
    <path d="M3.5 19c.9-2.8 2.9-4 5.5-4s4.6 1.2 5.5 4M15 15.3c.7-.2 1.4-.3 2-.3 2 0 3.3 1 4 3.5" />
  </Icono>
);

// Hogar (E14-SDD 5.1; «Ícono / Hogar» del archivo de Penpot): dos personas, la de adelante más grande.
export const IconoHogar = () => (
  <Icono>
    <circle cx="9" cy="8" r="3.5" />
    <circle cx="16.5" cy="8.5" r="2.5" />
    <path d="M3 20c0-3.5 2.5-5.5 6-5.5s6 2 6 5.5M16 14.5c3 0 5 1.8 5 5" />
  </Icono>
);
