// Si esta pestaña tuvo sesión en esta carga: algún pedido a una ruta que pide sesión salió bien, o entró una cuenta
// aquí. Solo en memoria: una pestaña nueva o recargada empieza sin saberlo. Lo usa el aviso entre pestañas para que un
// 401 avise solo cuando esta pestaña tenía sesión y la pierde (dueño, 2026-12-12).
let confirmada = false;

/** Las rutas públicas responden bien también sin sesión: no la confirman (api/README.md, «publica»). */
const RUTAS_PUBLICAS = [
  "/api/v1/sesiones",
  "/api/v1/cuentas",
  "/api/v1/cuentas/verificacion",
  "/api/v1/cuentas/verificacion/reenvio",
  "/api/v1/recuperacion",
  "/api/v1/recuperacion/contrasena",
];

/** Una respuesta buena de `ruta`: si la ruta pide sesión, esta pestaña la tiene. */
export function respuestaBuena(ruta: string) {
  if (!RUTAS_PUBLICAS.includes(ruta.split("?")[0] ?? ruta)) confirmada = true;
}

export const confirmarSesion = () => {
  confirmada = true;
};

/** Devuelve si esta pestaña tenía la sesión confirmada y, desde ahora, la da por perdida. */
export function soltarSesion(): boolean {
  const tenia = confirmada;
  confirmada = false;
  return tenia;
}
