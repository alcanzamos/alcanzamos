// Si esta pestaña tuvo sesión en esta carga: algún pedido a una ruta que pide sesión salió bien, o entró una cuenta
// aquí. Solo en memoria: una pestaña nueva o recargada empieza sin saberlo. Lo usa el aviso entre pestañas para que un
// 401 avise solo cuando esta pestaña tenía sesión y la pierde (dueño, 2026-12-11). Una vez soltada en esta carga
// (al salir, con un 401 o al recibir un aviso), una respuesta buena que llega tarde ya no la vuelve a confirmar: solo
// entrar aquí (iniciar sesión o completar una cuenta) lo hace.
let confirmada = false;
let soltada = false;

/** Las rutas públicas responden bien también sin sesión: no la confirman (api/README.md, «publica»). */
const RUTAS_PUBLICAS = [
  "/api/v1/sesiones",
  "/api/v1/cuentas",
  "/api/v1/cuentas/verificacion",
  "/api/v1/cuentas/verificacion/reenvio",
  "/api/v1/recuperacion",
  "/api/v1/recuperacion/contrasena",
];

/** Una respuesta buena de `ruta`: si la ruta pide sesión y esta pestaña no soltó la suya, la tiene. */
export function respuestaBuena(ruta: string) {
  if (soltada || RUTAS_PUBLICAS.includes(ruta.split("?")[0] ?? ruta)) return;
  confirmada = true;
}

/** Entró una cuenta en esta pestaña: la sesión queda confirmada otra vez. */
export const confirmarSesion = () => {
  confirmada = true;
  soltada = false;
};

/** Devuelve si esta pestaña tenía la sesión confirmada y, desde ahora, la da por perdida. */
export function soltarSesion(): boolean {
  const tenia = confirmada;
  confirmada = false;
  soltada = true;
  return tenia;
}

/** Como una carga nueva de la pestaña (para las pruebas: cada una empieza sin sesión y sin haberla soltado). */
export function reiniciarSesionDeEstaPestana() {
  confirmada = false;
  soltada = false;
}
