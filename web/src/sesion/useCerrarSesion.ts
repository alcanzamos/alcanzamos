import { useState } from "react";
import { SIN_CONEXION } from "../api/cliente";
import { cerrarSesion } from "../api/cuentas";
import { useFocoPendiente } from "../enfoque";
import { navegar } from "../enrutador";
import { sesionTerminada } from "./cambioDeSesion";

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
      // Salir: se borra el chat de esta pestaña y las otras se recargan.
      sesionTerminada();
      navegar("/entrar");
    }
  }

  return { sinConexion, salir };
}
