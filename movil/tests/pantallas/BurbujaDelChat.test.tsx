import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react-native';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { DeviceEventEmitter, Platform, StyleSheet, type StyleProp, type ViewStyle } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { reiniciarBorrador } from '../../src/borradorDeRegistro';
import { reiniciarChat } from '../../src/chat';
import { Navegacion } from '../../src/navegacion/Navegacion';
import { atras, instalarAtras } from '../ayudas/atras';
import { buscarCampo, campo } from '../ayudas/campos';
import * as d from '../ayudas/chatFalso';
import { respuestaJson } from '../ayudas/fetchFalso';
import { apiFalsa, BASE, type Pedido } from '../ayudas/movimientosFalsos';
import { laura } from '../ayudas/presupuestoFalso';
import { franja, pulso } from '../ayudas/pulsoFalso';
import { fijarHoy } from '../ayudas/reloj';
import type { crearSecureStoreFalso } from '../ayudas/secureStoreFalso';

jest.mock('expo-secure-store', () => jest.requireActual('../ayudas/secureStoreFalso').crearSecureStoreFalso());
const almacen = jest.requireMock('expo-secure-store') as ReturnType<typeof crearSecureStoreFalso>;

// La burbuja y la conversación reabierta (E14-PPN 4.1.2.7): al seguir la acción de una respuesta, la pantalla a la que
// se llega lleva el chat minimizado en la burbuja; tocarla abre la misma conversación en una hoja a pantalla completa.
const INDICACION = 'Registra o pregunta algo';
const ABRIR = 'Abrir la conversación';
const NUEVA = 'Abrir la conversación. Hay una respuesta nueva.';
const SIMBOLO = readFileSync(join(__dirname, '../../../marca/simbolo-inverso.svg'), 'utf8').trim();

let alChatear: () => Response | Promise<Response>;
let pedidos: Pedido[];

async function abrir() {
  pedidos = apiFalsa(respuestaJson, {
    pulso: pulso({ categorias: [franja('Arriendo', '65000000'), franja('Otras', '4000000', true)] }),
    publicar: (ruta) => {
      if (ruta === d.RUTA_DEL_CHAT) return alChatear();
      if (ruta === '/api/v1/sesiones') return respuestaJson(200, { estado: 'activa', token: 'tk-nueva' });
      return respuestaJson(500, { error: 'interno' });
    },
  });
  await render(<Navegacion />);
  await screen.findByPlaceholderText(INDICACION);
}

/** Envía desde el cuadro que está a la vista (el de Inicio o el de la hoja). */
async function decir(texto: string) {
  const cuadros = screen.getAllByPlaceholderText(INDICACION);
  await fireEvent.changeText(cuadros.at(-1)!, texto);
  const enviar = screen.getAllByRole('button', { name: 'Enviar' });
  await fireEvent.press(enviar.at(-1)!);
}

/** Desde Inicio: pregunta por el desglose y sigue «Ver en Movimientos». */
async function irAMovimientosDesdeElChat() {
  await decir('¿En qué se me fue la plata?');
  await fireEvent.press(await screen.findByRole('button', { name: 'Ver en Movimientos' }));
  await screen.findByRole('button', { name: 'Registrar' });
}

const hoja = () => screen.getByRole('button', { name: 'Minimizar' });
const delChat = () => pedidos.filter((p) => p.ruta === d.RUTA_DEL_CHAT).map((p) => JSON.parse(String(p.cuerpo)).texto);

beforeEach(() => {
  instalarAtras();
  fijarHoy(new Date('2026-12-14T15:00:00Z'));
  process.env.EXPO_PUBLIC_URL_API = BASE;
  almacen.guardado.clear();
  almacen.guardado.set('sesion', 'tk-activa');
  reiniciarBorrador();
  reiniciarChat();
  alChatear = () => respuestaJson(200, d.desglose);
});
afterEach(() => jest.useRealTimers());

describe('La burbuja del chat (E14-PPN 4.1.2.7)', () => {
  it('al seguir «Ver en Movimientos», Movimientos lleva la burbuja «Abrir la conversación»; Inicio no la lleva', async () => {
    await abrir();
    expect(screen.queryByRole('button', { name: ABRIR })).not.toBeOnTheScreen();
    await irAMovimientosDesdeElChat();
    expect(screen.getByRole('button', { name: ABRIR })).toBeOnTheScreen();
    expect(await atras()).toBe(true);
    await screen.findByText(/Lo que más pesa es Arriendo/);
    expect(screen.queryByRole('button', { name: ABRIR })).not.toBeOnTheScreen();
  });

  it('a Movimientos por la navegación, sin seguir una respuesta, no hay burbuja', async () => {
    await abrir();
    await decir('hola');
    await screen.findByText(/Lo que más pesa/);
    await fireEvent.press(screen.getByRole('tab', { name: 'Movimientos' }));
    await screen.findByRole('button', { name: 'Registrar' });
    expect(screen.queryByRole('button', { name: ABRIR })).not.toBeOnTheScreen();
  });

  it('tocarla abre la misma conversación a pantalla completa, con «Minimizar»; «Minimizar» vuelve a Movimientos con la burbuja', async () => {
    await abrir();
    await irAMovimientosDesdeElChat();
    await fireEvent.press(screen.getByRole('button', { name: ABRIR }));
    expect(hoja()).toBeOnTheScreen();
    expect(screen.getAllByText(/Lo que más pesa es Arriendo/).length).toBeGreaterThan(0);
    expect(screen.queryByRole('button', { name: ABRIR })).not.toBeOnTheScreen();
    await fireEvent.press(hoja());
    expect(screen.queryByRole('button', { name: 'Minimizar' })).not.toBeOnTheScreen();
    expect(screen.getByRole('button', { name: 'Registrar' })).toBeOnTheScreen();
    expect(screen.getByRole('button', { name: ABRIR })).toBeOnTheScreen();
  });

  it('el Atrás de Android cierra primero la hoja y se queda en Movimientos; el siguiente vuelve a Inicio', async () => {
    await abrir();
    await irAMovimientosDesdeElChat();
    await fireEvent.press(screen.getByRole('button', { name: ABRIR }));
    await fireEvent(hoja(), 'requestClose');
    expect(screen.queryByRole('button', { name: 'Minimizar' })).not.toBeOnTheScreen();
    expect(screen.getByRole('button', { name: 'Registrar' })).toBeOnTheScreen();
    expect(await atras()).toBe(true);
    await screen.findByText(/Lo que más pesa es Arriendo/);
    expect(screen.queryByRole('button', { name: 'Registrar' })).not.toBeOnTheScreen();
  });

  it('«Usar el formulario» desde la hoja deja el chat en la burbuja: el Atrás del formulario vuelve a Movimientos sin la hoja', async () => {
    await abrir();
    await irAMovimientosDesdeElChat();
    await fireEvent.press(screen.getByRole('button', { name: ABRIR }));
    const formulario = screen.getAllByRole('button', { name: 'Usar el formulario' });
    await fireEvent.press(formulario.at(-1)!);
    await buscarCampo('Monto en pesos');
    expect(await atras()).toBe(true);
    expect(await screen.findByRole('button', { name: ABRIR })).toBeOnTheScreen();
    expect(screen.queryByRole('button', { name: 'Minimizar' })).not.toBeOnTheScreen();
    expect(screen.getByRole('button', { name: 'Registrar' })).toBeOnTheScreen();
  });

  it('lo que se dice en la hoja sigue en Inicio: es una sola conversación', async () => {
    await abrir();
    await irAMovimientosDesdeElChat();
    await fireEvent.press(screen.getByRole('button', { name: ABRIR }));
    alChatear = () => respuestaJson(200, d.noSabemos);
    await decir('¿en qué invierto?');
    expect((await screen.findAllByText(d.noSabemos.texto)).length).toBeGreaterThan(0);
    expect(delChat()).toEqual(['¿En qué se me fue la plata?', '¿en qué invierto?']);
    await fireEvent.press(hoja());
    expect(await atras()).toBe(true);
    expect(await screen.findByText(d.noSabemos.texto)).toBeOnTheScreen();
    expect(screen.getByText('¿en qué invierto?')).toBeOnTheScreen();
    expect(screen.getByText(/Lo que más pesa es Arriendo/)).toBeOnTheScreen();
  });

  it('una respuesta que llega con el chat en la burbuja la marca: «Abrir la conversación. Hay una respuesta nueva.»; al abrirla se quita', async () => {
    let responder: (r: Response) => void = () => undefined;
    await abrir();
    await irAMovimientosDesdeElChat();
    await fireEvent.press(screen.getByRole('button', { name: ABRIR }));
    alChatear = () => new Promise<Response>((listo) => (responder = listo));
    await decir('¿en qué invierto?');
    await fireEvent.press(hoja());
    expect(screen.getByRole('button', { name: ABRIR })).toBeOnTheScreen();
    await act(async () => responder(respuestaJson(200, d.noSabemos)));
    expect(await screen.findByRole('button', { name: NUEVA })).toBeOnTheScreen();
    await fireEvent.press(screen.getByRole('button', { name: NUEVA }));
    await fireEvent.press(hoja());
    expect(screen.getByRole('button', { name: ABRIR })).toBeOnTheScreen();
  });

  it('la acción de una respuesta en la hoja la cierra y lleva a su pantalla, que también lleva la burbuja', async () => {
    await abrir();
    await irAMovimientosDesdeElChat();
    await fireEvent.press(screen.getByRole('button', { name: ABRIR }));
    alChatear = () => respuestaJson(200, d.categoria);
    await decir('¿Cuánto me queda en alimentación?');
    const real = global.fetch;
    global.fetch = jest.fn((url: string, init: RequestInit) =>
      url.includes('/api/v1/presupuestos') ? Promise.resolve(respuestaJson(200, laura)) : real(url, init),
    ) as unknown as typeof fetch;
    await fireEvent.press(await screen.findByRole('button', { name: 'Ver en Presupuesto' }));
    expect(await screen.findByText('Ver mis ingresos')).toBeOnTheScreen();
    expect(screen.queryByRole('button', { name: 'Minimizar' })).not.toBeOnTheScreen();
    expect(screen.getAllByRole('button', { name: ABRIR })).toHaveLength(1);
  });

  it('un 401 en la hoja lleva a PN-60 y borra la conversación con la burbuja: al entrar otra vez no hay nada', async () => {
    await abrir();
    await irAMovimientosDesdeElChat();
    await fireEvent.press(screen.getByRole('button', { name: ABRIR }));
    alChatear = () => respuestaJson(401, { error: 'sin_sesion' });
    await decir('¿en qué invierto?');
    expect(await screen.findByText('Tu sesión se cerró. Entra de nuevo.')).toBeOnTheScreen();
    expect(screen.queryByRole('button', { name: 'Minimizar' })).not.toBeOnTheScreen();
    await fireEvent.changeText(await buscarCampo('Correo electrónico'), 'laura@ejemplo.com');
    await fireEvent.changeText(campo('Contraseña'), 'lluvia café tren azul');
    await fireEvent.press(screen.getByRole('button', { name: 'Iniciar sesión' }));
    await screen.findByPlaceholderText(INDICACION);
    expect(screen.queryByText(/Lo que más pesa/)).not.toBeOnTheScreen();
    await fireEvent.press(screen.getByRole('tab', { name: 'Movimientos' }));
    await screen.findByRole('button', { name: 'Registrar' });
    expect(screen.queryByRole('button', { name: ABRIR })).not.toBeOnTheScreen();
  });
});

// Con la navegación de tres botones, la barra de Android ocupa 48 abajo: el cuadro y «Usar el formulario» van encima.
describe('el pie de la hoja queda sobre la barra de navegación de Android', () => {
  type Nodo = { type: unknown; props: Record<string, unknown>; parent: Nodo | null };
  const ALTO_DE_PANTALLA = 800;
  const margenesReales = jest.mocked(useSafeAreaInsets).getMockImplementation();
  beforeEach(() => jest.mocked(useSafeAreaInsets).mockReturnValue({ top: 24, left: 0, right: 0, bottom: 48 }));
  afterEach(() => jest.mocked(useSafeAreaInsets).mockImplementation(margenesReales!));

  const relleno = (n: Nodo, lado: 'paddingTop' | 'paddingBottom') =>
    Number(StyleSheet.flatten(n.props.style as StyleProp<ViewStyle>)?.[lado] ?? 0);
  /** Las cajas de la hoja que llevan juntos la conversación y el pie, de adentro hacia afuera, hasta el `Modal`. */
  function cajasDeLaHoja() {
    const desplazable = screen.getAllByTestId('desplazable').at(-1)!;
    const cajas: Nodo[] = [];
    let n = (desplazable as unknown as Nodo).parent;
    for (; n && n.type !== 'Modal'; n = n.parent) cajas.push(n);
    expect(n?.type).toBe('Modal');
    expect(within(cajas[0] as never).getByPlaceholderText(INDICACION)).toBeOnTheScreen();
    expect(within(cajas[0] as never).getByRole('button', { name: 'Usar el formulario' })).toBeOnTheScreen();
    return cajas;
  }
  const suma = (cajas: Nodo[], lado: 'paddingTop' | 'paddingBottom') => cajas.reduce((t, n) => t + relleno(n, lado), 0);

  async function abrirLaHoja() {
    await abrir();
    await irAMovimientosDesdeElChat();
    await fireEvent.press(screen.getByRole('button', { name: ABRIR }));
    expect(hoja()).toBeOnTheScreen();
  }

  it('sin teclado, el pie deja abajo el margen de la barra una sola vez, y arriba el de la barra de estado', async () => {
    await abrirLaHoja();
    const cajas = cajasDeLaHoja();
    expect(suma(cajas, 'paddingBottom')).toBe(48);
    expect(suma(cajas, 'paddingTop')).toBe(24);
  });

  it('con el teclado abierto, el pie queda justo sobre el teclado, sin sumarle el margen de la barra', async () => {
    await abrirLaHoja();
    const cajas = cajasDeLaHoja();
    // Android mide la caja que evita el teclado dentro de lo que dejan las cajas de afuera.
    const evita = cajas.findIndex((n) => typeof n.props.onLayout === 'function');
    const afuera = cajas.slice(evita + 1);
    const y = suma(afuera, 'paddingTop');
    const height = ALTO_DE_PANTALLA - y - suma(afuera, 'paddingBottom');
    await act(async () => {
      (cajas[evita]!.props.onLayout as (e: unknown) => void)({
        persist: () => undefined,
        nativeEvent: { layout: { x: 0, y, width: 360, height } },
      });
    });
    await act(async () => {
      DeviceEventEmitter.emit(Platform.OS === 'ios' ? 'keyboardWillShow' : 'keyboardDidShow', {
        duration: 0,
        easing: 'keyboard',
        endCoordinates: { screenX: 0, screenY: 500, width: 360, height: 300 },
      });
    });
    expect(suma(cajasDeLaHoja(), 'paddingBottom')).toBe(300);
  });
});

describe('El avatar de Alcanzamos (E14-PPN 4.1.2.3)', () => {
  const avatares = () => screen.queryAllByTestId('avatar', { hidden: true });

  it('el saludo, los tres puntos y cada respuesta llevan el símbolo de la marca, oculto al lector de pantalla', async () => {
    let responder: (r: Response) => void = () => undefined;
    await abrir();
    await screen.findByText('Hola, Laura');
    expect(avatares()).toHaveLength(1);
    alChatear = () => new Promise<Response>((listo) => (responder = listo));
    await decir('hola');
    expect(avatares()).toHaveLength(1);
    await act(async () => responder(respuestaJson(200, d.desglose)));
    await screen.findByText(/Lo que más pesa/);
    alChatear = () => respuestaJson(200, d.noSabemos);
    await decir('¿en qué invierto?');
    await screen.findByText(d.noSabemos.texto);
    expect(avatares()).toHaveLength(2);
    for (const avatar of avatares()) {
      expect(avatar.props.importantForAccessibility).toBe('no-hide-descendants');
      expect(within(avatar).getByTestId('simbolo', { hidden: true }).props.xml).toBe(SIMBOLO);
    }
  });

  it('la burbuja lleva el mismo símbolo', async () => {
    await abrir();
    await irAMovimientosDesdeElChat();
    const burbuja = screen.getByRole('button', { name: ABRIR });
    await waitFor(() => expect(within(burbuja).getByTestId('simbolo', { hidden: true }).props.xml).toBe(SIMBOLO));
  });
});
