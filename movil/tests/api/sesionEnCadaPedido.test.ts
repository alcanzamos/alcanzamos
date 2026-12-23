import * as acceso from '../../src/api/acceso';
import * as autorizaciones from '../../src/api/autorizaciones';
import { enviarMensaje } from '../../src/api/chat';
import { pedir, SIN_CONEXION, SIN_CONFIGURACION } from '../../src/api/cliente';
import * as cuentas from '../../src/api/cuentas';
import * as movimientos from '../../src/api/movimientos';
import * as presupuesto from '../../src/api/presupuesto';
import { leerPulso } from '../../src/api/pulso';
import * as registro from '../../src/api/registro';
import * as repeticiones from '../../src/api/repeticiones';
import { alCambiarLaSesion } from '../../src/sesion/token';
import { respuestaJson } from '../ayudas/fetchFalso';
import type { crearSecureStoreFalso } from '../ayudas/secureStoreFalso';

jest.mock('expo-secure-store', () => jest.requireActual('../ayudas/secureStoreFalso').crearSecureStoreFalso());
const almacen = jest.requireMock('expo-secure-store') as ReturnType<typeof crearSecureStoreFalso>;

// Todo pedido pasa por `pedir` (D-129), así que la regla de la sesión vale igual para cada función del API: solo un
// `401 sin_sesion` toca el token, y solo si el token guardado sigue siendo el que se mandó. Quedan fuera las tres que
// además borran el token por su cuenta (cerrar sesión, borrar la cuenta y «No autorizo»), que tienen sus pruebas.
// Una función nueva de `src/api` que llame a `pedir` se agrega aquí.
const solicitud: registro.Solicitud = {
  tipo: 'gasto',
  montoCentavos: 2200000n,
  fecha: '2026-12-14',
  categoriaId: 1,
  medio: 'efectivo',
  descripcion: 'almuerzo',
  periodicidad: null,
};
const original = { id: 'm1', recurrente: null } as movimientos.Movimiento;

const funciones: [string, () => Promise<unknown>][] = [
  ['pedir GET', () => pedir('GET', '/api/v1/x')],
  ['pedir POST', () => pedir('POST', '/api/v1/x', { a: 1 })],
  ['pedir PUT', () => pedir('PUT', '/api/v1/x', '{"a":1}')],
  ['pedir DELETE', () => pedir('DELETE', '/api/v1/x')],
  ['iniciarSesion', () => acceso.iniciarSesion({ identificador: 'laura@ejemplo.com', contrasena: 'x' })],
  ['ingresoAnterior', () => acceso.ingresoAnterior()],
  ['cambiarContrasena', () => acceso.cambiarContrasena({ contrasena_actual: 'a', contrasena_nueva: 'b' })],
  ['pedirRecuperacion', () => acceso.pedirRecuperacion('laura@ejemplo.com')],
  ['miCuenta', () => acceso.miCuenta()],
  ['obtenerCatalogo', () => autorizaciones.obtenerCatalogo()],
  ['autorizar', () => autorizaciones.autorizar(['tratamiento'], '1.0')],
  ['crearCuenta', () => cuentas.crearCuenta({ correo: 'laura@ejemplo.com', mayor_de_edad: true })],
  ['reenviarCorreo', () => cuentas.reenviarCorreo('laura@ejemplo.com')],
  ['resumenDeBorrado', () => cuentas.resumenDeBorrado()],
  ['enviarMensaje', () => enviarMensaje('hola')],
  ['listarMovimientos', () => movimientos.listarMovimientos('2026-12', 3)],
  ['borrarMovimiento', () => movimientos.borrarMovimiento('m1')],
  ['corregirMovimiento', () => movimientos.corregirMovimiento(solicitud, original)],
  ['interpretarTexto', () => movimientos.interpretarTexto('almuerzo 22 mil hoy')],
  ['leerPresupuesto', () => presupuesto.leerPresupuesto()],
  ['ponerPresupuesto', () => presupuesto.ponerPresupuesto('2026-12', 1, 30000000n)],
  ['corregirPresupuesto', () => presupuesto.corregirPresupuesto('p1', 30000000n)],
  ['quitarPresupuesto', () => presupuesto.quitarPresupuesto('p1')],
  ['dejarEnCero', () => presupuesto.dejarEnCero('2026-12')],
  ['listarIngresos', () => presupuesto.listarIngresos('2026-12')],
  ['leerPulso', () => leerPulso()],
  ['obtenerProximas', () => registro.obtenerProximas('mensual', '2026-12-01')],
  ['obtenerCategorias', () => registro.obtenerCategorias()],
  ['guardarMovimiento', () => registro.guardarMovimiento(solicitud)],
  ['listarPendientes', () => repeticiones.listarPendientes()],
  ['confirmarFecha', () => repeticiones.confirmarFecha('r1', '2026-12-01', 100n)],
  ['omitirFecha', () => repeticiones.omitirFecha('r1', '2026-12-01')],
  ['decidir', () => repeticiones.decidir([{ recurrenteId: 'r1', fecha: '2026-12-01' }])],
];

let cambios = 0;
alCambiarLaSesion(() => void cambios++);

/** Contesta lo dicho; `durante` es el token que otra parte de la app deja guardado mientras el pedido viaja. */
function contestar(respuesta: () => Response | Promise<Response>, durante?: string | null) {
  global.fetch = jest.fn(async () => {
    if (durante === null) almacen.guardado.delete('sesion');
    else if (durante) almacen.guardado.set('sesion', durante);
    return respuesta();
  }) as unknown as typeof fetch;
}
const sinSesion = () => respuestaJson(401, { error: 'sin_sesion' });
const borrados = () => almacen.llamadas.filter((l) => l.metodo === 'delete').length;

beforeEach(() => {
  process.env.EXPO_PUBLIC_URL_API = 'https://api.prueba';
  almacen.guardado.clear();
  almacen.guardado.set('sesion', 'tk-de-antes');
  almacen.llamadas.length = 0;
  cambios = 0;
});

describe.each(funciones)('la sesión en cada pedido: %s', (_nombre, llamar) => {
  it('un 401 sin_sesion con el token que se mandó lo borra, una vez, y avisa del cambio de sesión', async () => {
    contestar(sinSesion);
    expect(await llamar()).toEqual({ ok: false, estado: 401, codigo: 'sin_sesion', campos: {} });
    expect(almacen.guardado.has('sesion')).toBe(false);
    expect([borrados(), cambios]).toEqual([1, 1]);
  });

  it.each<[string, string | null]>([
    ['otra cuenta ya entró', 'tk-de-otra'],
    ['la persona ya salió', null],
  ])('un 401 sin_sesion que llega cuando %s no borra nada ni avisa, y devuelve el mismo fallo', async (_caso, durante) => {
    contestar(sinSesion, durante);
    expect(await llamar()).toEqual({ ok: false, estado: 401, codigo: 'sin_sesion', campos: {} });
    expect(almacen.guardado.get('sesion') ?? null).toBe(durante);
    expect([borrados(), cambios]).toEqual([0, 0]);
  });

  it.each<[string, () => Response | Promise<Response>, object]>([
    ['un 200', () => respuestaJson(200, {}), { ok: true, estado: 200, cuerpo: {} }],
    ['un 401 que no es sin_sesion', () => respuestaJson(401, { error: 'credenciales_invalidas' }), { ok: false, estado: 401, codigo: 'credenciales_invalidas', campos: {} }],
    ['un 403', () => respuestaJson(403, { error: 'autorizacion_pendiente' }), { ok: false, estado: 403, codigo: 'autorizacion_pendiente', campos: {} }],
    ['un 500', () => respuestaJson(500, { error: 'interno' }), { ok: false, estado: 500, codigo: 'interno', campos: {} }],
    ['sin conexión', () => Promise.reject(new TypeError('Network request failed')), { ok: false, estado: 0, codigo: SIN_CONEXION, campos: {} }],
  ])('%s no toca el token ni la sesión', async (_caso, respuesta, esperado) => {
    contestar(respuesta);
    expect(await llamar()).toEqual(esperado);
    expect(almacen.guardado.get('sesion')).toBe('tk-de-antes');
    expect(almacen.llamadas.filter((l) => l.metodo !== 'get')).toEqual([]);
    expect(cambios).toBe(0);
  });
});

describe('pedir: `alLlegar`', () => {
  it.each<[string, () => Response, string | null]>([
    ['un 200', () => respuestaJson(200, {}), 'tk-de-antes'],
    ['un 200 que trae un token', () => respuestaJson(200, { estado: 'activa', token: 'tk-nueva' }), 'tk-nueva'],
    ['un 401 sin_sesion', sinSesion, null],
    ['un 500', () => respuestaJson(500, { error: 'interno' }), 'tk-de-antes'],
  ])('con %s se llama una vez, con la respuesta leída y antes de guardar o borrar el token', async (_caso, respuesta, despues) => {
    contestar(respuesta);
    const alLlegar = jest.fn(() => {
      expect(almacen.guardado.get('sesion')).toBe('tk-de-antes');
      expect(cambios).toBe(0);
    });
    await pedir('POST', '/api/v1/x', { a: 1 }, alLlegar);
    expect(alLlegar).toHaveBeenCalledTimes(1);
    expect(almacen.guardado.get('sesion') ?? null).toBe(despues);
  });

  it('sin respuesta (sin conexión o sin la dirección del API) no se llama', async () => {
    const alLlegar = jest.fn();
    contestar(() => Promise.reject(new TypeError('Network request failed')));
    expect(await pedir('GET', '/api/v1/x', undefined, alLlegar)).toMatchObject({ codigo: SIN_CONEXION });
    delete process.env.EXPO_PUBLIC_URL_API;
    expect(await pedir('GET', '/api/v1/x', undefined, alLlegar)).toMatchObject({ codigo: SIN_CONFIGURACION });
    expect(alLlegar).not.toHaveBeenCalled();
  });
});
