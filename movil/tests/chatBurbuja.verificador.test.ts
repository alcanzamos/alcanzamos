import { act, renderHook } from '@testing-library/react-native';
import { cerrarSesion } from '../src/api/cuentas';
import {
  abrirConversacion,
  enviar,
  escribir,
  llevarALaBurbuja,
  minimizar,
  reiniciarChat,
  useChat,
  volverAInicio,
} from '../src/chat';
import { guardarToken } from '../src/sesion/token';
import * as d from './ayudas/chatFalso';
import { respuestaJson } from './ayudas/fetchFalso';
import type { crearSecureStoreFalso } from './ayudas/secureStoreFalso';

jest.mock('expo-secure-store', () => jest.requireActual('./ayudas/secureStoreFalso').crearSecureStoreFalso());
const almacen = jest.requireMock('expo-secure-store') as ReturnType<typeof crearSecureStoreFalso>;

// Pruebas del verificador independiente: el chat minimizado en la burbuja, la conversación reabierta y la marca de
// respuesta nueva (E14-PPN 4.1.2.7), en la conversación de la sesión.
const BASE = 'https://api.prueba';
type Contesta = () => Response | Promise<Response>;
let contestar: Contesta;
const nunca = () => false;
const siempre = () => true;
const MARCAS_EN_CERO = { burbuja: false, abierto: false, nueva: false };

async function conversacion() {
  const { result } = await renderHook(() => useChat());
  return () => result.current;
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
  reiniciarChat();
  contestar = () => respuestaJson(200, d.desglose);
  global.fetch = jest.fn(async () => contestar()) as unknown as typeof fetch;
});

describe('la burbuja en la conversación de la sesión (E14-PPN 4.1.2.7)', () => {
  it('empieza sin burbuja, sin hoja y sin respuesta nueva', async () => {
    const estado = await conversacion();
    expect(estado()).toMatchObject(MARCAS_EN_CERO);
  });

  it('seguir una acción deja la burbuja con la hoja cerrada; abrir, minimizar y volver a Inicio', async () => {
    const estado = await conversacion();
    await act(async () => llevarALaBurbuja());
    expect(estado()).toMatchObject({ burbuja: true, abierto: false, nueva: false });
    await act(async () => abrirConversacion());
    expect(estado()).toMatchObject({ burbuja: true, abierto: true, nueva: false });
    await act(async () => minimizar());
    expect(estado()).toMatchObject({ burbuja: true, abierto: false, nueva: false });
    await act(async () => abrirConversacion());
    // Seguir una acción desde la hoja la cierra y deja la burbuja.
    await act(async () => llevarALaBurbuja());
    expect(estado()).toMatchObject({ burbuja: true, abierto: false, nueva: false });
    await act(async () => volverAInicio());
    expect(estado()).toMatchObject(MARCAS_EN_CERO);
    // En Inicio no hay hoja, aunque hubiera quedado abierta (por ejemplo, al salir de ella hacia otra pantalla).
    await act(async () => (llevarALaBurbuja(), abrirConversacion(), volverAInicio()));
    expect(estado()).toMatchObject(MARCAS_EN_CERO);
  });

  it('abrir, minimizar, pasar a la burbuja y volver a Inicio no tocan la conversación ni lo escrito', async () => {
    const estado = await conversacion();
    await act(async () => {
      await enviar('hola', nunca);
      escribir('sin enviar');
    });
    const { mensajes } = estado();
    expect(mensajes).toHaveLength(2);
    for (const paso of [llevarALaBurbuja, abrirConversacion, minimizar, volverAInicio]) {
      await act(async () => paso());
      expect(estado().mensajes).toBe(mensajes);
      expect(estado().escrito).toBe('sin enviar');
      expect(estado().pendiente).toBe(false);
    }
  });

  it.each<[string, () => void, boolean]>([
    ['en Inicio, sin burbuja', () => undefined, false],
    ['con el chat minimizado en la burbuja', () => llevarALaBurbuja(), true],
    ['con la hoja abierta', () => (llevarALaBurbuja(), abrirConversacion()), false],
    ['después de volver a Inicio', () => (llevarALaBurbuja(), volverAInicio()), false],
  ])('una respuesta que llega %s', async (_caso, preparar, nueva) => {
    const estado = await conversacion();
    const respuesta = enCamino();
    contestar = () => respuesta.promesa;
    let envio: Promise<void> = Promise.resolve();
    await act(async () => {
      envio = enviar('¿En qué se me fue la plata?', nunca);
      preparar();
    });
    expect(estado().nueva).toBe(false);
    await act(async () => {
      respuesta.soltar(respuestaJson(200, d.desglose));
      await envio;
    });
    expect(estado().mensajes).toHaveLength(2);
    expect(estado().nueva).toBe(nueva);
  });

  it.each<[string, Contesta]>([
    ['un 500', () => respuestaJson(500, { error: 'interno' })],
    ['sin conexión', () => Promise.reject(new Error('sin red'))],
    ['un 200 sin bloque', () => respuestaJson(200, { texto: 'hola' })],
  ])('el error de una respuesta (%s) con el chat minimizado también marca la burbuja, y lo escrito vuelve al cuadro', async (_caso, respuesta) => {
    const estado = await conversacion();
    contestar = respuesta;
    await act(async () => {
      llevarALaBurbuja();
      await enviar('almuerzo 22 mil hoy', nunca);
    });
    expect(estado()).toMatchObject({ burbuja: true, abierto: false, nueva: true, escrito: 'almuerzo 22 mil hoy', pendiente: false });
    expect(estado().mensajes.at(-1)).toMatchObject({ de: 'alcanzamos', reintento: 'almuerzo 22 mil hoy' });
  });

  it('si el API niega el paso con el chat minimizado, no hay respuesta ni marca', async () => {
    const estado = await conversacion();
    contestar = () => respuestaJson(403, { error: 'autorizacion_pendiente' });
    await act(async () => {
      llevarALaBurbuja();
      await enviar('hola', siempre);
    });
    expect(estado()).toMatchObject({ burbuja: true, abierto: false, nueva: false, pendiente: false });
    expect(estado().mensajes).toHaveLength(1);
  });

  it('abrir la conversación quita la marca; una respuesta con la hoja abierta no la pone al minimizar', async () => {
    const estado = await conversacion();
    await act(async () => {
      llevarALaBurbuja();
      await enviar('uno', nunca);
    });
    expect(estado().nueva).toBe(true);
    await act(async () => abrirConversacion());
    expect(estado()).toMatchObject({ burbuja: true, abierto: true, nueva: false });
    await act(async () => {
      await enviar('dos', nunca);
    });
    expect(estado().nueva).toBe(false);
    await act(async () => minimizar());
    expect(estado()).toMatchObject({ burbuja: true, abierto: false, nueva: false });
    expect(estado().mensajes).toHaveLength(4);
  });

  it('volver a Inicio quita la marca', async () => {
    const estado = await conversacion();
    await act(async () => {
      llevarALaBurbuja();
      await enviar('uno', nunca);
    });
    expect(estado().nueva).toBe(true);
    await act(async () => volverAInicio());
    expect(estado()).toMatchObject(MARCAS_EN_CERO);
    expect(estado().mensajes).toHaveLength(2);
  });

  it.each<[string, () => Promise<unknown>, Contesta]>([
    ['cerrar sesión', cerrarSesion, () => respuestaJson(204)],
    ['entrar con otra cuenta', () => guardarToken('tk-otra'), () => respuestaJson(200, {})],
  ])('%s quita la burbuja, la hoja y la marca, con la conversación', async (_caso, cambio, respuesta) => {
    const estado = await conversacion();
    await act(async () => {
      llevarALaBurbuja();
      await enviar('uno', nunca);
    });
    expect(estado()).toMatchObject({ burbuja: true, nueva: true });
    contestar = respuesta;
    await act(async () => void (await cambio()));
    expect(estado()).toEqual({ mensajes: [], escrito: '', pendiente: false, ...MARCAS_EN_CERO });
  });

  it('una respuesta que venía en camino no marca la burbuja de la sesión siguiente', async () => {
    const estado = await conversacion();
    const respuesta = enCamino();
    contestar = () => respuesta.promesa;
    let envio: Promise<void> = Promise.resolve();
    await act(async () => {
      envio = enviar('de la sesión anterior', nunca);
      llevarALaBurbuja();
    });
    await act(async () => guardarToken('tk-otra'));
    // La persona nueva ya siguió una acción suya: tiene su propia burbuja.
    await act(async () => llevarALaBurbuja());
    await act(async () => {
      respuesta.soltar(respuestaJson(200, d.desglose));
      await envio;
    });
    expect(estado()).toEqual({ mensajes: [], escrito: '', pendiente: false, burbuja: true, abierto: false, nueva: false });
  });
});
