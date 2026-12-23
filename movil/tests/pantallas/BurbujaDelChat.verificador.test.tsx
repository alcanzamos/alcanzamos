import { act, fireEvent, render, renderHook, screen, within } from '@testing-library/react-native';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { AccessibilityInfo, StyleSheet, type StyleProp, type ViewStyle } from 'react-native';
import { cerrarSesion } from '../../src/api/cuentas';
import { reiniciarBorrador } from '../../src/borradorDeRegistro';
import { reiniciarChat, useChat } from '../../src/chat';
import { Navegacion } from '../../src/navegacion/Navegacion';
import { guardarToken } from '../../src/sesion/token';
import { tokens } from '../../src/tokens/tokens.generated';
import { atras, instalarAtras } from '../ayudas/atras';
import * as d from '../ayudas/chatFalso';
import { respuestaJson } from '../ayudas/fetchFalso';
import { apiFalsa, BASE, type Pedido } from '../ayudas/movimientosFalsos';
import { laura } from '../ayudas/presupuestoFalso';
import { fijarHoy } from '../ayudas/reloj';
import type { crearSecureStoreFalso } from '../ayudas/secureStoreFalso';

jest.mock('expo-secure-store', () => jest.requireActual('../ayudas/secureStoreFalso').crearSecureStoreFalso());
const almacen = jest.requireMock('expo-secure-store') as ReturnType<typeof crearSecureStoreFalso>;

// Pruebas del verificador independiente de la burbuja y de la conversación reabierta (E14-PPN 4.1.2.7) y del avatar
// (E14-PPN 4.1.2.3, E14-IDV 5.5), escritas desde E14 y no desde el componente.
const INDICACION = 'Registra o pregunta algo';
const ABRIR = 'Abrir la conversación';
const NUEVA = 'Abrir la conversación. Hay una respuesta nueva.';
const MINIMIZAR = 'Minimizar';
const SIMBOLO = readFileSync(join(__dirname, '../../../marca/simbolo-inverso.svg'), 'utf8').trim();

type Nodo = { type: unknown; props: Record<string, unknown>; parent: Nodo | null; children: (Nodo | string)[] };

let alChatear: () => Response | Promise<Response>;
let pedidos: Pedido[];
let chat: () => ReturnType<typeof useChat>;

async function abrir() {
  pedidos = apiFalsa(respuestaJson, {
    publicar: (ruta) => (ruta === d.RUTA_DEL_CHAT ? alChatear() : respuestaJson(500, { error: 'interno' })),
  });
  const real = global.fetch;
  global.fetch = jest.fn((url: string, init: RequestInit) =>
    url.includes('/api/v1/presupuestos') ? Promise.resolve(respuestaJson(200, laura)) : real(url, init),
  ) as unknown as typeof fetch;
  const { result } = await renderHook(() => useChat());
  chat = () => result.current;
  await render(<Navegacion />);
  await screen.findByPlaceholderText(INDICACION);
}

function todos(nodo: Nodo, cumple: (n: Nodo) => boolean, hallados: Nodo[] = []): Nodo[] {
  if (cumple(nodo)) hallados.push(nodo);
  for (const hijo of nodo.children) if (typeof hijo !== 'string') todos(hijo, cumple, hallados);
  return hallados;
}
const raiz = () => screen.container as unknown as Nodo;
/** Las hojas a pantalla completa que hay dibujadas (las hojas inferiores son `transparent`). */
const hojas = () => todos(raiz(), (n) => n.type === 'Modal' && n.props.visible !== false && !n.props.transparent);
const hoja = () => {
  expect(hojas()).toHaveLength(1);
  return hojas()[0] as unknown as Parameters<typeof within>[0];
};
const burbujas = () => screen.queryAllByRole('button', { name: /^Abrir la conversación/ });
const estilo = (nodo: { props: Record<string, unknown> }) => StyleSheet.flatten(nodo.props.style as StyleProp<ViewStyle>);
const desplazables = (nodo: Nodo) => todos(nodo, (n) => n.props.keyboardShouldPersistTaps === 'handled');

/** Envía desde el cuadro que está a la vista: el de la hoja si está abierta, si no el de Inicio. */
async function decir(texto: string) {
  const donde = hojas().length ? within(hoja()) : screen;
  await fireEvent.changeText(donde.getAllByPlaceholderText(INDICACION).at(-1)!, texto);
  await fireEvent.press(donde.getAllByRole('button', { name: 'Enviar' }).at(-1)!);
}

async function seguirDesdeInicio(respuesta: unknown, accion: string, alLlegar: () => Promise<unknown>) {
  alChatear = () => respuestaJson(200, respuesta);
  await decir('una pregunta');
  await fireEvent.press(await screen.findByRole('button', { name: accion }));
  await alLlegar();
}
const enMovimientos = () => screen.findByRole('button', { name: 'Registrar' });
const enPresupuesto = () => screen.findByText('Ver mis ingresos');
const irAMovimientos = () => seguirDesdeInicio(d.desglose, 'Ver en Movimientos', enMovimientos);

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

describe('La burbuja (E14-PPN 4.1.2.7, paso 2)', () => {
  it.each<[string, unknown, string, () => Promise<unknown>]>([
    ['Movimientos', d.desglose, 'Ver en Movimientos', enMovimientos],
    ['Presupuesto', d.queda, 'Ver en Presupuesto', enPresupuesto],
  ])('en %s va abajo a la derecha, a 16 del borde y a 16 sobre lo que queda fijo abajo: 64 de lado, del color del botón primario, con el símbolo', async (_pantalla, respuesta, accion, alLlegar) => {
    await abrir();
    expect(burbujas()).toHaveLength(0);
    await seguirDesdeInicio(respuesta, accion, alLlegar);
    expect(burbujas()).toHaveLength(1);
    const burbuja = screen.getByRole('button', { name: ABRIR });
    expect(estilo(burbuja)).toMatchObject({
      position: 'absolute',
      right: 16,
      bottom: 16,
      width: 64,
      height: 64,
      borderRadius: tokens.radio.total,
      backgroundColor: tokens.color.accion.primaria.fondo,
    });
    const simbolo = within(burbuja).getByTestId('simbolo', { hidden: true });
    expect(simbolo.props).toMatchObject({ xml: SIMBOLO, width: 32, height: 32 });
    // Sin punto mientras no llegue una respuesta nueva: el símbolo es lo único que lleva.
    expect((burbuja as unknown as Nodo).children).toHaveLength(1);
    // «Sobre» lo fijo: su caja es la del contenido, y «Registrar» va en la caja siguiente, la que queda fija abajo.
    const contenido = (burbuja as unknown as Nodo).parent!;
    const registrar = screen.getByRole('button', { name: 'Registrar' });
    expect(estilo(contenido)).toMatchObject({ flex: 1 });
    expect(within(contenido as never).queryByRole('button', { name: 'Registrar' })).toBeNull();
    const hermanos = contenido.parent!.children as Nodo[];
    const fijo = hermanos[hermanos.indexOf(contenido) + 1];
    expect(within(fijo as never).getByRole('button', { name: 'Registrar' })).toBe(registrar);
  });

  it.each(['Movimientos', 'Presupuesto'])('a %s por la navegación inferior, con una conversación en curso, no hay burbuja', async (destino) => {
    await abrir();
    await decir('hola');
    await screen.findByText(/Lo que más pesa/);
    await fireEvent.press(screen.getByRole('tab', { name: destino }));
    await (destino === 'Movimientos' ? enMovimientos() : enPresupuesto());
    expect(burbujas()).toHaveLength(0);
    expect(hojas()).toHaveLength(0);
    expect(chat()).toMatchObject({ burbuja: false, abierto: false, nueva: false });
  });

  it('el punto de la respuesta nueva: 12 de lado, arriba a la derecha, en el color de Atención; con él cambia el nombre', async () => {
    let responder: (r: Response) => void = () => undefined;
    await abrir();
    await irAMovimientos();
    await fireEvent.press(screen.getByRole('button', { name: ABRIR }));
    alChatear = () => new Promise<Response>((listo) => (responder = listo));
    await decir('¿en qué invierto?');
    await fireEvent.press(within(hoja()).getByRole('button', { name: MINIMIZAR }));
    await act(async () => responder(respuestaJson(200, d.noSabemos)));
    const burbuja = await screen.findByRole('button', { name: NUEVA });
    expect(screen.queryByRole('button', { name: ABRIR })).toBeNull();
    const hijos = (burbuja as unknown as Nodo).children as Nodo[];
    expect(hijos).toHaveLength(2);
    expect(estilo(hijos[1])).toMatchObject({
      position: 'absolute',
      top: 8,
      right: 8,
      width: 12,
      height: 12,
      borderRadius: tokens.radio.total,
      backgroundColor: tokens.color.estado.atencion.icono,
    });
    // Al abrirla se ve la respuesta y la marca se quita.
    await fireEvent.press(burbuja);
    expect(within(hoja()).getByText(d.noSabemos.texto)).toBeOnTheScreen();
    await fireEvent.press(within(hoja()).getByRole('button', { name: MINIMIZAR }));
    expect(screen.getByRole('button', { name: ABRIR })).toBeOnTheScreen();
    expect(screen.queryByRole('button', { name: NUEVA })).toBeNull();
  });

  it('un error que llega con el chat minimizado también la marca; al abrir están el error, «Intentar de nuevo» y lo escrito', async () => {
    let responder: (r: Response) => void = () => undefined;
    await abrir();
    await irAMovimientos();
    await fireEvent.press(screen.getByRole('button', { name: ABRIR }));
    alChatear = () => new Promise<Response>((listo) => (responder = listo));
    await decir('almuerzo 22 mil hoy');
    await fireEvent.press(within(hoja()).getByRole('button', { name: MINIMIZAR }));
    await act(async () => responder(respuestaJson(500, { error: 'interno' })));
    await fireEvent.press(await screen.findByRole('button', { name: NUEVA }));
    const abierta = within(hoja());
    expect(abierta.getByText('No pudimos responder ahora. Lo que escribiste sigue ahí.')).toBeOnTheScreen();
    expect(abierta.getByRole('button', { name: 'Intentar de nuevo' })).toBeOnTheScreen();
    expect(abierta.getByPlaceholderText(INDICACION).props.value).toBe('almuerzo 22 mil hoy');
  });

  it('volver a Inicio la quita, con su marca: la respuesta nueva está en la pantalla y, al seguir otra vez, la burbuja no trae punto', async () => {
    let responder: (r: Response) => void = () => undefined;
    await abrir();
    await irAMovimientos();
    await fireEvent.press(screen.getByRole('button', { name: ABRIR }));
    alChatear = () => new Promise<Response>((listo) => (responder = listo));
    await decir('¿en qué invierto?');
    await fireEvent.press(within(hoja()).getByRole('button', { name: MINIMIZAR }));
    await act(async () => responder(respuestaJson(200, d.noSabemos)));
    await screen.findByRole('button', { name: NUEVA });
    expect(await atras()).toBe(true);
    expect(await screen.findByText(d.noSabemos.texto)).toBeOnTheScreen();
    expect(burbujas()).toHaveLength(0);
    expect(chat()).toMatchObject({ burbuja: false, abierto: false, nueva: false });
    // Por la navegación, después de volver a Inicio, ya no hay burbuja.
    await fireEvent.press(screen.getByRole('tab', { name: 'Presupuesto' }));
    await enPresupuesto();
    expect(burbujas()).toHaveLength(0);
    expect(await atras()).toBe(true);
    await fireEvent.press((await screen.findAllByRole('button', { name: 'Ver en Movimientos' })).at(-1)!);
    await enMovimientos();
    expect(screen.getByRole('button', { name: ABRIR })).toBeOnTheScreen();
    expect(screen.queryByRole('button', { name: NUEVA })).toBeNull();
  });
});

describe('La conversación reabierta (E14-PPN 4.1.2.7, paso 3)', () => {
  it('es una hoja a pantalla completa, una sola: «Minimizar», la conversación, el cuadro de texto y «Usar el formulario»; sin burbuja mientras está abierta', async () => {
    await abrir();
    await irAMovimientos();
    expect(hojas()).toHaveLength(0);
    await fireEvent.press(screen.getByRole('button', { name: ABRIR }));
    const ventana = hojas()[0];
    expect(hojas()).toHaveLength(1);
    // Opaca y de borde a borde: cubre la barra de estado y la de navegación del sistema.
    expect(ventana.props).toMatchObject({ visible: true, statusBarTranslucent: true, navigationBarTranslucent: true });
    expect(ventana.props.transparent).toBeFalsy();
    expect(typeof ventana.props.onRequestClose).toBe('function');
    const abierta = within(hoja());
    expect(abierta.getByRole('button', { name: MINIMIZAR })).toBeOnTheScreen();
    expect(abierta.getByText(/Lo que más pesa es Arriendo/)).toBeOnTheScreen();
    expect(abierta.getByText('una pregunta')).toBeOnTheScreen();
    expect(abierta.getByPlaceholderText(INDICACION)).toBeOnTheScreen();
    expect(abierta.getByRole('button', { name: 'Usar el formulario' })).toBeOnTheScreen();
    expect(abierta.queryByText(/^Hola,/)).toBeNull();
    expect(burbujas()).toHaveLength(0);
    expect(chat()).toMatchObject({ burbuja: true, abierto: true });
  });

  it('el Atrás de Android cierra primero la hoja y deja la burbuja; el siguiente Atrás vuelve a Inicio, ya sin burbuja', async () => {
    await abrir();
    await irAMovimientos();
    await fireEvent.press(screen.getByRole('button', { name: ABRIR }));
    await fireEvent(hoja(), 'requestClose');
    expect(hojas()).toHaveLength(0);
    expect(chat()).toMatchObject({ burbuja: true, abierto: false });
    expect(screen.getByRole('button', { name: 'Registrar' })).toBeOnTheScreen();
    expect(screen.getByRole('button', { name: ABRIR })).toBeOnTheScreen();
    expect(await atras()).toBe(true);
    await screen.findByText(/Lo que más pesa es Arriendo/);
    expect(screen.queryByRole('button', { name: 'Registrar' })).toBeNull();
    expect(burbujas()).toHaveLength(0);
    expect(chat()).toMatchObject({ burbuja: false, abierto: false, nueva: false });
  });

  it('con Movimientos y Presupuesto en la pila hay una sola hoja y una sola burbuja', async () => {
    await abrir();
    await irAMovimientos();
    await fireEvent.press(screen.getByRole('button', { name: ABRIR }));
    alChatear = () => respuestaJson(200, d.categoria);
    await decir('¿Cuánto me queda en alimentación?');
    await fireEvent.press(await within(hoja()).findByRole('button', { name: 'Ver en Presupuesto' }));
    await enPresupuesto();
    expect(hojas()).toHaveLength(0);
    expect(burbujas()).toHaveLength(1);
    await fireEvent.press(screen.getByRole('button', { name: ABRIR }));
    expect(hojas()).toHaveLength(1);
    expect(screen.getAllByRole('button', { name: MINIMIZAR })).toHaveLength(1);
    expect(burbujas()).toHaveLength(0);
    // El Atrás cierra la hoja; el siguiente vuelve a Movimientos, con su burbuja y sin hoja.
    await fireEvent(hoja(), 'requestClose');
    expect(await atras()).toBe(true);
    await enMovimientos();
    expect(hojas()).toHaveLength(0);
    expect(burbujas()).toHaveLength(1);
  });

  it('una acción hacia la misma pantalla, seguida desde la hoja, la cierra, aplica el mes y no apila otra pantalla', async () => {
    await abrir();
    await irAMovimientos();
    await fireEvent.press(screen.getByRole('button', { name: ABRIR }));
    alChatear = () =>
      respuestaJson(200, { ...d.lista, accion: { texto: 'Ver en Movimientos', destino: { pantalla: 'movimientos', periodo: '2026-11' } } });
    await decir('mis últimos movimientos');
    await within(hoja()).findByText(d.lista.texto);
    const antes = pedidos.length;
    await fireEvent.press(within(hoja()).getAllByRole('button', { name: 'Ver en Movimientos' }).at(-1)!);
    await enMovimientos();
    expect(hojas()).toHaveLength(0);
    expect(burbujas()).toHaveLength(1);
    expect(pedidos.slice(antes).map((p) => p.ruta)).toContain('/api/v1/movimientos?periodo=2026-11');
    expect(await atras()).toBe(true);
    await screen.findByText(d.lista.texto);
    expect(screen.queryByRole('button', { name: 'Registrar' })).toBeNull();
  });

  it.each<[string, () => Promise<unknown>]>([
    ['cerrar sesión', cerrarSesion],
    ['entrar con otra cuenta', () => guardarToken('tk-otra')],
  ])('%s con la hoja abierta la quita, con la burbuja y la conversación', async (_caso, cambio) => {
    await abrir();
    await irAMovimientos();
    await fireEvent.press(screen.getByRole('button', { name: ABRIR }));
    await act(async () => void (await cambio()));
    expect(hojas()).toHaveLength(0);
    expect(burbujas()).toHaveLength(0);
    expect(chat()).toEqual({ mensajes: [], escrito: '', pendiente: false, burbuja: false, abierto: false, nueva: false });
  });

  it('con TalkBack, la pantalla de atrás no es importante mientras la hoja está abierta; la de la hoja sí', async () => {
    jest.mocked(AccessibilityInfo.isScreenReaderEnabled).mockResolvedValue(true);
    try {
      await abrir();
      await irAMovimientos();
      const fondo = () => {
        const pantalla = todos(raiz(), (n) => n.type === 'RNSScreen' && String(n.props.screenId).startsWith('ListaDeMovimientos'))[0];
        return desplazables(pantalla).filter((n) => !todos(hojas()[0] ?? ({ children: [] } as never), (m) => m === n).length);
      };
      expect(fondo().map((n) => n.props.importantForAccessibility)).toEqual(['auto']);
      await fireEvent.press(screen.getByRole('button', { name: ABRIR }));
      await act(async () => undefined);
      expect(fondo().map((n) => n.props.importantForAccessibility)).toEqual(['no-hide-descendants']);
      expect(desplazables(hojas()[0]).map((n) => n.props.importantForAccessibility)).toEqual(['auto']);
      await fireEvent.press(screen.getByRole('button', { name: MINIMIZAR, hidden: true }));
      expect(fondo().map((n) => n.props.importantForAccessibility)).toEqual(['auto']);
    } finally {
      jest.mocked(AccessibilityInfo.isScreenReaderEnabled).mockResolvedValue(false);
    }
  });
});

describe('El avatar de Alcanzamos (E14-PPN 4.1.2.3, E14-IDV 5.5)', () => {
  const avatares = (donde: { queryAllByTestId: typeof screen.queryAllByTestId } = screen) => donde.queryAllByTestId('avatar', { hidden: true });

  it('es el símbolo de la marca a 24 (el mínimo de E14-IDV 5.5) en un círculo de 32 del color del botón primario, y es decorativo', async () => {
    await abrir();
    await screen.findByText('Hola, Laura');
    const [avatar] = avatares();
    expect(avatares()).toHaveLength(1);
    expect(estilo(avatar)).toMatchObject({
      width: 32,
      height: 32,
      borderRadius: tokens.radio.total,
      backgroundColor: tokens.color.accion.primaria.fondo,
    });
    expect(avatar.props.importantForAccessibility).toBe('no-hide-descendants');
    expect(avatar.props.accessibilityElementsHidden).toBe(true);
    const simbolo = within(avatar).getByTestId('simbolo', { hidden: true });
    expect(simbolo.props.xml).toBe(SIMBOLO);
    expect(Number(simbolo.props.width)).toBeGreaterThanOrEqual(24);
    expect(simbolo.props).toMatchObject({ width: 24, height: 24 });
  });

  it('lo lleva cada cosa que dice Alcanzamos (los tres puntos, cada respuesta y el error), no lo que dice la persona; también en la hoja', async () => {
    let responder: (r: Response) => void = () => undefined;
    await abrir();
    await irAMovimientos();
    await fireEvent.press(screen.getByRole('button', { name: ABRIR }));
    const abierta = within(hoja());
    expect(avatares(abierta)).toHaveLength(1);
    alChatear = () => new Promise<Response>((listo) => (responder = listo));
    await decir('¿en qué invierto?');
    // La respuesta anterior y los tres puntos.
    expect(avatares(abierta)).toHaveLength(2);
    await act(async () => responder(respuestaJson(500, { error: 'interno' })));
    await abierta.findByRole('button', { name: 'Intentar de nuevo' });
    expect(avatares(abierta)).toHaveLength(2);
    for (const avatar of avatares(abierta)) expect(within(avatar).getByTestId('simbolo', { hidden: true }).props.xml).toBe(SIMBOLO);
    // Lo que dijo la persona no lleva avatar.
    for (const dicho of abierta.getAllByText(/^(una pregunta|¿en qué invierto\?)$/))
      expect(within((dicho as unknown as Nodo).parent as never).queryAllByTestId('avatar', { hidden: true })).toHaveLength(0);
  });
});
