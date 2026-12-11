import { useState } from "react";
import { SIN_CONEXION } from "../api/cliente";
import { cerrarSesion } from "../api/cuentas";
import { useFocoPendiente } from "../enfoque";
import { reiniciarChat } from "../chat";
import { navegar } from "../enrutador";

/**
 * Cerrar la sesión, igual en la barra lateral y en PN-71 para que no se separen. Un 401 es que la sesión ya no existía:
 * igual se sale, y al salir de las pantallas del formulario `App` vacía el borrador. Solo la falta de conexión se queda:
 * `sinConexion` muestra el aviso y el foco pasa a él (`idDelAviso`).
 */
export function useCerrarSesion(idDelAviso: string) {
  const [sinConexion, setSinConexion] = useState(false);
  const pedirFoco = useFocoPendiente();

  async function salir() {
    const respuesta = await cerrarSesion();
    if (!respuesta.ok && respuesta.codigo === SIN_CONEXION) {
      setSinConexion(true);
      pedirFoco(idDelAviso);
    } else {
      // La conversación del chat es de esta sesión: la siguiente persona no la ve.
      reiniciarChat();
      navegar("/entrar");
    }
  }

  return { sinConexion, salir };
}
