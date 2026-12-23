import { act, renderHook } from '@testing-library/react-native';
import { cambiarContrasena, iniciarSesion } from '../src/api/acceso';
import { rechazar } from '../src/api/autorizaciones';
import { borrarLaCuenta, cerrarSesion } from '../src/api/cuentas';
import { descargarMisDatos } from '../src/api/descarga';
import { leerPulso } from '../src/api/pulso';
import { abrirConversacion, enviar, escribir, llevarALaBurbuja, reiniciarChat, useChat, type Fallo } from '../src/chat';
import { guardarToken, leerToken } from '../src/sesion/token';
import * as d from './ayudas/chatFalso';
import { respuestaJson } from './ayudas/fetchFalso';
import type { crearSecureStoreFalso } from './ayudas/secureStoreFalso';

jest.mock('expo-secure-store', () => jest.requireActual('./ayudas/secureStoreFalso').crearSecureStoreFalso());
const almacen = jest.requireMock('expo-secure-store') as ReturnType<typeof crearSecureStoreFalso>;
jest.mock('expo-file-system', () => ({ Paths: { cache: 'file:///cache' }, File: class {} }));
jest.mock('expo-sharing', () => ({ shareAsync: jest.fn() }));

// La conversación de Inicio es de la sesión (E14-PPN 4.1.2.7): se borra solo al entrar, al salir, con un 401 y al borrar la cuenta,
// y nada de lo que venía en camino aparece después. Aquí se prueba contra cada función que guarda o borra el token.
const BASE = 'https://api.prueba';
type Contesta = () => Response | Promise<Response>;
let contestar: Contesta;
const delChat: string[] = [];
const nunca = () => false;
const sinRed: Contesta = () => Promise.reject(new Error('sin red'));
const VACIA = { mensajes: [], escrito: '', pendiente: false, burbuja: false, abierto: false, nueva: false };

async function conversacion() {
  const { result } = await renderHook(() => useChat());
  return () => result.current;
}

/** Deja un turno contestado, algo escrito sin enviar y la conversación reabierta desde la burbuja. */
async function sembrar() {
  contestar = () => respuestaJson(200, d.desglose);
  await act(async () => {
    await enviar('hola', nunca);
    escribir('sin enviar');
    llevarALaBurbuja();
    abrirConversacion();
  });
}

/** Una respuesta que la prueba suelta cuando quiere. */
function enCamino() {
  let soltar: (r: Response) => void = () => undefined;
  const promesa = new Promise<Response>((listo) => (soltar = listo));
  return { promesa, soltar: (r: Response) => soltar(r) };
}

beforeEach(() => {
  process.env.EXPO_PUBLIC_URL_API = BASE;
  almacen.guardado.clear();
  almacen.guardado.set('sesion', 'tk-activa');
  delChat.length = 0;
  reiniciarChat();
  contestar = () => respuestaJson(200, d.desglose);
  global.fetch = jest.fn(async (url: string) => {
    if (url.endsWith(d.RUTA_DEL_CHAT)) delChat.push(url);
    return contestar();
  }) as unknown as typeof fetch;
});

describe('la conversación se borra solo cuando cambia la sesión', () => {
  const borrado = () => borrarLaCuenta({ contrasena: 'x', confirma_menores: false, menores: [] });
  const entrar = () => iniciarSesion({ identificador: 'laura@ejemplo.com', contrasena: 'x' });

  it.each<[string, () => Promise<unknown>, Contesta, string | null]>([
    ['cerrar sesión con 204', cerrarSesion, () => respuestaJson(204), null],
    ['cerrar sesión con 401', cerrarSesion, () => respuestaJson(401, { error: 'sin_sesion' }), null],
    ['cerrar sesión con 500', cerrarSesion, () => respuestaJson(500, { error: 'interno' }), null],
    ['borrar la cuenta con 200', borrado, () => respuestaJson(200, {}), null],
    ['«No autorizo» con 200', rechazar, () => respuestaJson(200, {}), null],
    ['la descarga con 401 sin_sesion', descargarMisDatos, () => respuestaJson(401, { error: 'sin_sesion' }), null],
    ['un 401 sin_sesion de cualquier pedido', leerPulso, () => respuestaJson(401, { error: 'sin_sesion' }), null],
    ['entrar, aunque el token anterior siga guardado', entrar, () => respuestaJson(200, { estado: 'activa', token: 'tk-otra' }), 'tk-otra'],
  ])('%s: se borra, con lo escrito', async (_caso, accion, respuesta, token) => {
    const estado = await conversacion();
    await sembrar();
    contestar = respuesta;
    await act(async () => void (await accion()));
    expect(estado()).toEqual(VACIA);
    expect(await leerToken()).toBe(token);
  });

  it.each<[string, () => Promise<unknown>, Contesta]>([
    ['cerrar sesión sin conexión', cerrarSesion, sinRed],
    ['borrar la cuenta sin conexión', borrado, sinRed],
    ['borrar la cuenta con 422', borrado, () => respuestaJson(422, { error: 'validacion', campos: { contrasena: 'contrasena_incorrecta' } })],
    ['«No autorizo» sin conexión', rechazar, sinRed],
    ['«No autorizo» con 403 ya_autorizada', rechazar, () => respuestaJson(403, { error: 'ya_autorizada' })],
    ['la descarga con 500', descargarMisDatos, () => respuestaJson(500, { error: 'interno' })],
    ['la descarga sin conexión', descargarMisDatos, sinRed],
    ['el pulso con 403 autorizacion_pendiente', leerPulso, () => respuestaJson(403, { error: 'autorizacion_pendiente' })],
    ['el pulso con 500', leerPulso, () => respuestaJson(500, { error: 'interno' })],
    ['cambiar la contraseña con 200', () => cambiarContrasena({ contrasena_actual: 'a', contrasena_nueva: 'b' }), () => respuestaJson(200, { estado: 'contrasena_cambiada' })],
    ['entrar con credenciales inválidas', entrar, () => respuestaJson(401, { error: 'credenciales_invalidas' })],
    ['leer el token', leerToken, sinRed],
  ])('%s: la sesión sigue y la conversación también', async (_caso, accion, respuesta) => {
    const estado = await conversacion();
    await sembrar();
    contestar = respuesta;
    await act(async () => void (await accion()));
    expect(estado().mensajes).toHaveLength(2);
    expect(estado().escrito).toBe('sin enviar');
    expect(estado()).toMatchObject({ burbuja: true, abierto: true });
    expect(await leerToken()).toBe('tk-activa');
  });
});

describe('lo que llega después de un cambio de sesión no se pinta', () => {
  it.each<[string, () => Response]>([
    ['un 200', () => respuestaJson(200, d.desglose)],
    ['un 500', () => respuestaJson(500, { error: 'interno' })],
    ['un bloque error', () => respuestaJson(200, d.conError)],
  ])('%s de la sesión anterior: ni mensaje, ni error, ni lo que escribió la otra persona en el cuadro', async (_caso, tardia) => {
    const estado = await conversacion();
    const vieja = enCamino();
    contestar = () => vieja.promesa;
    let envio: Promise<void> = Promise.resolve();
    await act(async () => {
      envio = enviar('lo de la anterior', nunca);
    });
    expect(estado().pendiente).toBe(true);
    await act(async () => void (await guardarToken('tk-otra')));
    expect(estado()).toEqual(VACIA);
    await act(async () => {
      vieja.soltar(tardia());
      await envio;
    });
    expect(estado()).toEqual(VACIA);
  });

  it.each<[string, () => Response]>([
    ['un 200', () => respuestaJson(200, d.queda)],
    ['un 403 que lleva a otra pantalla', () => respuestaJson(403, { error: 'autorizacion_pendiente' })],
  ])('%s tardío de la sesión anterior no toca el envío en curso de la nueva', async (_caso, tardia) => {
    const estado = await conversacion();
    const anterior = enCamino();
    const nueva = enCamino();
    const cola = [anterior.promesa, nueva.promesa];
    contestar = () => cola.shift() as Promise<Response>;
    const alNegar = (fallo: Fallo) => fallo.estado === 403;
    let primero: Promise<void> = Promise.resolve();
    let segundo: Promise<void> = Promise.resolve();
    await act(async () => {
      primero = enviar('de la anterior', alNegar);
    });
    await act(async () => void (await guardarToken('tk-otra')));
    await act(async () => {
      segundo = enviar('de la nueva', alNegar);
    });
    await act(async () => {
      anterior.soltar(tardia());
      await primero;
    });
    expect(estado().pendiente).toBe(true);
    expect(estado().mensajes).toHaveLength(1);
    await act(async () => {
      nueva.soltar(respuestaJson(200, d.desglose));
      await segundo;
    });
    expect(estado().pendiente).toBe(false);
    expect(JSON.stringify(estado().mensajes)).not.toMatch(/de la anterior|350\.000/);
  });
});

describe('un 401 sin_sesion del chat (como la web: primero la época)', () => {
  it.each<[string, () => Promise<unknown>, string | null]>([
    ['después de «Cerrar sesión»', cerrarSesion, null],
    ['después de entrar con otra cuenta', () => guardarToken('tk-otra'), 'tk-otra'],
  ])('que llega tarde, %s, no lleva a entrar ni borra el token de ahora', async (_caso, cambio, token) => {
    const estado = await conversacion();
    const tarde = enCamino();
    contestar = () => tarde.promesa;
    const alNegar = jest.fn(() => true);
    let envio: Promise<void> = Promise.resolve();
    await act(async () => {
      envio = enviar('hola', alNegar);
    });
    contestar = () => respuestaJson(204);
    await act(async () => void (await cambio()));
    await act(async () => {
      tarde.soltar(respuestaJson(401, { error: 'sin_sesion' }));
      await envio;
    });
    expect(alNegar).not.toHaveBeenCalled();
    expect(estado()).toEqual(VACIA);
    expect(await leerToken()).toBe(token);
  });

  it('de la sesión de ahora sí lleva a entrar, una vez, y borra la conversación y el token', async () => {
    const estado = await conversacion();
    await sembrar();
    contestar = () => respuestaJson(401, { error: 'sin_sesion' });
    const alNegar = jest.fn(() => true);
    await act(async () => void (await enviar('otra', alNegar)));
    expect(alNegar.mock.calls).toEqual([[{ ok: false, estado: 401, codigo: 'sin_sesion', campos: {} }]]);
    expect(estado()).toEqual(VACIA);
    expect(await leerToken()).toBeNull();
  });

  it('de la sesión de ahora, aunque no lleve a otra pantalla, no pinta el error en la conversación que ya se borró', async () => {
    const estado = await conversacion();
    await sembrar();
    contestar = () => respuestaJson(401, { error: 'sin_sesion' });
    await act(async () => void (await enviar('otra', nunca)));
    expect(estado()).toEqual(VACIA);
  });

  it('un 403 de la sesión de ahora que lleva a autorizar deja de esperar, sin error y con la conversación', async () => {
    const estado = await conversacion();
    await sembrar();
    contestar = () => respuestaJson(403, { error: 'autorizacion_pendiente' });
    await act(async () => void (await enviar('otra', () => true)));
    expect(estado().pendiente).toBe(false);
    expect(estado().mensajes.map((m) => m.de)).toEqual(['persona', 'alcanzamos', 'persona']);
    expect(estado().escrito).toBe('sin enviar');
    expect(await leerToken()).toBe('tk-activa');
  });
});

describe('un 200 que no trae la respuesta completa', () => {
  it.each<[string, unknown]>([
    ['sin cuerpo JSON', 'no es json'],
    ['vacío', {}],
    ['sin bloque', { texto: 'Hola', origen: null }],
    ['con el bloque nulo', { texto: 'Hola', bloque: null, origen: null }],
    ['con el bloque como texto', { texto: 'Hola', bloque: 'cifra', origen: null }],
    ['con el bloque sin tipo', { texto: 'Hola', bloque: {}, origen: null }],
    ['sin texto', { bloque: { tipo: 'texto' }, origen: null }],
  ])('%s: es el error de siempre, sin quedarse esperando, y lo escrito vuelve al cuadro', async (_caso, cuerpo) => {
    const estado = await conversacion();
    contestar = () => respuestaJson(200, cuerpo);
    await act(async () => {
      escribir('hola');
      await enviar('hola', nunca);
    });
    expect(estado().pendiente).toBe(false);
    expect(estado().escrito).toBe('hola');
    expect(estado().mensajes.at(-1)).toEqual({
      id: expect.any(Number),
      de: 'alcanzamos',
      respuesta: { texto: 'No pudimos responder ahora. Lo que escribiste sigue ahí.', bloque: { tipo: 'error' }, origen: null },
      reintento: 'hola',
    });
    // Sin nada en camino, el siguiente envío sale y reemplaza el turno que falló.
    contestar = () => respuestaJson(200, d.desglose);
    await act(async () => void (await enviar('hola', nunca)));
    expect(delChat).toHaveLength(2);
    expect(estado().mensajes).toHaveLength(2);
  });
});

describe('el envío', () => {
  it('con una respuesta en camino no manda otra', async () => {
    const estado = await conversacion();
    const lenta = enCamino();
    contestar = () => lenta.promesa;
    let primero: Promise<void> = Promise.resolve();
    await act(async () => {
      primero = enviar('uno', nunca);
    });
    await act(async () => void (await enviar('dos', nunca)));
    expect(delChat).toHaveLength(1);
    await act(async () => {
      lenta.soltar(respuestaJson(200, d.desglose));
      await primero;
    });
    expect(estado().mensajes).toHaveLength(2);
  });

  it('si falla y la persona ya escribió otra cosa, lo nuevo no se pisa', async () => {
    const estado = await conversacion();
    const lenta = enCamino();
    contestar = () => lenta.promesa;
    let envio: Promise<void> = Promise.resolve();
    await act(async () => {
      escribir('uno');
      envio = enviar('uno', nunca);
    });
    expect(estado().escrito).toBe('');
    await act(async () => escribir('otra cosa'));
    await act(async () => {
      lenta.soltar(respuestaJson(500, { error: 'interno' }));
      await envio;
    });
    expect(estado().escrito).toBe('otra cosa');
    expect(estado().mensajes.at(-1)).toMatchObject({ de: 'alcanzamos', reintento: 'uno' });
  });
});
