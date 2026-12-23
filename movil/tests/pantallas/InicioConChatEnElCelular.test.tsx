import { fireEvent, render, screen } from '@testing-library/react-native';
import { ScrollView, StyleSheet, TextInput, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import type { TestInstance } from 'test-renderer';
import { reiniciarBorrador } from '../../src/borradorDeRegistro';
import { reiniciarChat } from '../../src/chat';
import { Navegacion } from '../../src/navegacion/Navegacion';
import { tokens } from '../../src/tokens/tokens.generated';
import { instalarAtras } from '../ayudas/atras';
import * as d from '../ayudas/chatFalso';
import { respuestaJson } from '../ayudas/fetchFalso';
import { apiFalsa, BASE } from '../ayudas/movimientosFalsos';
import { franja, pulso } from '../ayudas/pulsoFalso';
import { fijarHoy } from '../ayudas/reloj';
import type { crearSecureStoreFalso } from '../ayudas/secureStoreFalso';
import { abrirTeclado, cerrarTeclado } from '../ayudas/teclado';

jest.mock('expo-secure-store', () => jest.requireActual('../ayudas/secureStoreFalso').crearSecureStoreFalso());
const almacen = jest.requireMock('expo-secure-store') as ReturnType<typeof crearSecureStoreFalso>;

// Lo que la sesión 8 del celular encontró en el chat de Inicio y en la hoja de la burbuja: la navegación inferior sobre el
// teclado, Enter cierra el teclado, de la respuesta nueva solo se ve la primera línea y el contenido pasa por detrás de la
// barra de estado. Las condiciones del dueño (2026-12-22) van citadas en cada grupo.
const INDICACION = 'Registra o pregunta algo';
const ERROR = 'No pudimos responder ahora. Lo que escribiste sigue ahí.';
const SIN_TEXTO = 'Falta escribir el gasto o el ingreso.';
const MARGEN = tokens.espacio['4'];

let alChatear: () => Response | Promise<Response>;

async function abrir() {
  apiFalsa(respuestaJson, {
    pulso: pulso({ categorias: [franja('Arriendo', '65000000'), franja('Otras', '4000000', true)] }),
    publicar: (ruta) => (ruta === d.RUTA_DEL_CHAT ? alChatear() : respuestaJson(500, { error: 'interno' })),
  });
  await render(<Navegacion />);
  await screen.findByPlaceholderText(INDICACION);
}

const cuadro = () => screen.getAllByPlaceholderText(INDICACION).at(-1)!;
const escribir = (texto: string) => fireEvent.changeText(cuadro(), texto);
const conEnter = () => fireEvent(cuadro(), 'submitEditing');
const enviar = () => fireEvent.press(screen.getAllByRole('button', { name: 'Enviar' }).at(-1)!);
const navegacion = () => screen.queryAllByRole('tab');

// La lista que se desplaza: la de Inicio o, con la hoja abierta, la de la hoja (la última).
const desplazable = () => screen.getAllByTestId('desplazable').at(-1)!;
/** Lo que Android informa de la lista: el alto que se ve y el alto de todo lo que lleva. */
async function medidas(lista: TestInstance, visible: number, contenido: number) {
  const layout = { x: 0, y: 0, width: 360, height: visible };
  await fireEvent(lista, 'layout', { nativeEvent: { layout }, persist: () => undefined });
  await fireEvent(lista, 'contentSizeChange', 360, contenido);
}

// Los métodos del ScrollView y de la vista son `jest.fn` del preset: aquí `measureLayout` dice dónde empieza lo último
// que llegó y `scrollTo` anota cada desplazamiento de la lista que se mira.
let comienzo = 0;
let desplazar: jest.SpyInstance;
const desplazamientos = (lista: TestInstance) =>
  desplazar.mock.calls
    .filter((_, i) => (desplazar.mock.contexts[i] as { props: { onLayout?: unknown } }).props.onLayout === lista.props.onLayout)
    .map(([a]) => a);

beforeEach(() => {
  instalarAtras();
  fijarHoy(new Date('2026-12-14T15:00:00Z'));
  process.env.EXPO_PUBLIC_URL_API = BASE;
  almacen.guardado.clear();
  almacen.guardado.set('sesion', 'tk-activa');
  reiniciarBorrador();
  reiniciarChat();
  alChatear = () => respuestaJson(200, d.desglose);
  jest.mocked(useSafeAreaInsets).mockReturnValue({ top: 24, left: 0, right: 0, bottom: 16 });
  comienzo = 0;
  desplazar = jest.spyOn(ScrollView.prototype, 'scrollTo');
  jest.spyOn(ScrollView.prototype, 'getInnerViewRef').mockReturnValue({} as never);
  jest.spyOn(View.prototype, 'measureLayout').mockImplementation(((_relativa: unknown, alMedir: (...m: number[]) => void) =>
    alMedir(0, comienzo, 328, 120)) as never);
});
afterEach(async () => {
  await cerrarTeclado();
  jest.restoreAllMocks();
  jest.useRealTimers();
});

// El dueño: «mientras el teclado esté abierto, la navegación inferior se oculta, y vuelve al cerrarlo».
describe('la navegación inferior y el teclado', () => {
  it('mientras el teclado está abierto la navegación inferior se oculta; el cuadro queda; al cerrarlo, vuelve', async () => {
    await abrir();
    expect(navegacion()).toHaveLength(3);
    await abrirTeclado();
    expect(navegacion()).toHaveLength(0);
    expect(cuadro()).toBeOnTheScreen();
    expect(screen.getByRole('button', { name: 'Usar el formulario' })).toBeOnTheScreen();
    await cerrarTeclado();
    expect(navegacion().map((t) => t.props.accessibilityState?.selected)).toEqual([true, false, false]);
  });
});

describe('Enter envía y deja el teclado abierto', () => {
  // En un cuadro de una línea, Android cierra el teclado al soltar la tecla Enter (`ReactEditText.onKeyUp`) aunque el
  // cuadro siga con el foco. Si eso pasa justo después de enviar con Enter, el cuadro lo vuelve a abrir.
  it('si el teclado se cierra justo después de enviar con Enter, el cuadro lo vuelve a pedir; la navegación sigue oculta', async () => {
    await abrir();
    const foco = jest.mocked(TextInput.prototype.focus);
    const quitar = jest.mocked(TextInput.prototype.blur);
    jest.mocked(TextInput.prototype.isFocused).mockReturnValue(true);
    await abrirTeclado();
    await escribir('hola');
    foco.mockClear();
    quitar.mockClear();
    await conEnter();
    await screen.findByText(/Lo que más pesa/);
    await cerrarTeclado();
    expect(quitar.mock.contexts.map((c: { props: { placeholder?: string } }) => c.props.placeholder)).toEqual([INDICACION]);
    expect(foco.mock.contexts.map((c: { props: { placeholder?: string } }) => c.props.placeholder)).toEqual([INDICACION]);
    expect(quitar.mock.invocationCallOrder[0]).toBeLessThan(foco.mock.invocationCallOrder[0]);
  });

  it('con el cuadro vacío, Enter no envía y el error queda en el cuadro, sobre el teclado, con el teclado abierto', async () => {
    await abrir();
    const foco = jest.mocked(TextInput.prototype.focus);
    jest.mocked(TextInput.prototype.isFocused).mockReturnValue(true);
    await abrirTeclado();
    foco.mockClear();
    await conEnter();
    await cerrarTeclado();
    expect(await screen.findByText(SIN_TEXTO)).toBeOnTheScreen();
    expect(foco).toHaveBeenCalledTimes(1);
    await abrirTeclado();
    // El error va en el pie del cuadro (lo que queda sobre el teclado), no en la conversación, y la navegación no está.
    expect(navegacion()).toHaveLength(0);
    expect(screen.getByText(SIN_TEXTO)).toBeOnTheScreen();
  });

  it('cerrar el teclado sin haber enviado con Enter (el Atrás de Android) no lo vuelve a abrir', async () => {
    await abrir();
    const foco = jest.mocked(TextInput.prototype.focus);
    jest.mocked(TextInput.prototype.isFocused).mockReturnValue(true);
    await abrirTeclado();
    await escribir('hola');
    await enviar();
    await screen.findByText(/Lo que más pesa/);
    foco.mockClear();
    await cerrarTeclado();
    expect(foco).not.toHaveBeenCalled();
    expect(navegacion()).toHaveLength(3);
  });

  it('un cierre que llega más de un segundo después del Enter tampoco lo abre', async () => {
    await abrir();
    const foco = jest.mocked(TextInput.prototype.focus);
    jest.mocked(TextInput.prototype.isFocused).mockReturnValue(true);
    await abrirTeclado();
    await escribir('hola');
    await conEnter();
    await screen.findByText(/Lo que más pesa/);
    jest.setSystemTime(new Date('2026-12-14T15:00:01.100Z'));
    foco.mockClear();
    await cerrarTeclado();
    expect(foco).not.toHaveBeenCalled();
  });
});

// El dueño: «igual que en la web, sobre el cuadro se ve el comienzo de la respuesta, también «Intentar de nuevo»».
describe('al llegar una respuesta se ve su comienzo sobre el cuadro, como en la web', () => {
  it('la lista baja hasta el final cuando Android ya midió la respuesta: el error y su «Intentar de nuevo» quedan sobre el cuadro', async () => {
    await abrir();
    const lista = desplazable();
    await medidas(lista, 600, 900);
    alChatear = () => respuestaJson(500, { error: 'interno' });
    comienzo = 1000;
    await escribir('¿Cuánto me queda este mes?');
    await enviar();
    await screen.findByText(ERROR);
    // Recién medida la respuesta, Android agranda la lista; entonces se baja hasta el final, no antes (antes quedaba
    // cortada en el alto viejo y de la respuesta solo se veía la primera línea).
    await medidas(lista, 600, 1300);
    expect(desplazamientos(lista).at(-1)).toEqual({ y: 1300 - 600, animated: false });
    expect(screen.getByRole('button', { name: 'Intentar de nuevo' })).toBeOnTheScreen();
  });

  it('una respuesta más alta que lo que se ve deja su comienzo arriba, no su final', async () => {
    await abrir();
    const lista = desplazable();
    await medidas(lista, 600, 900);
    comienzo = 1000;
    await escribir('¿En qué se me fue la plata?');
    await enviar();
    await screen.findByText(/Lo que más pesa/);
    await medidas(lista, 600, 2600);
    expect(desplazamientos(lista).at(-1)).toEqual({ y: 1000 - MARGEN, animated: false });
  });

  it('si lo que se ve se achica (el teclado se abre), la respuesta sigue a la vista; después de que la persona desplaza, ya no se la sigue', async () => {
    await abrir();
    const lista = desplazable();
    await medidas(lista, 600, 900);
    comienzo = 1000;
    await escribir('hola');
    await enviar();
    await screen.findByText(/Lo que más pesa/);
    await medidas(lista, 600, 1300);
    await medidas(lista, 400, 1300);
    expect(desplazamientos(lista).at(-1)).toEqual({ y: 1300 - 400, animated: false });
    await fireEvent(lista, 'scrollBeginDrag');
    const antes = desplazamientos(lista).length;
    await medidas(lista, 600, 1500);
    expect(desplazamientos(lista)).toHaveLength(antes);
  });

  it('en la hoja de la burbuja pasa lo mismo: la respuesta nueva queda a la vista cuando Android ya la midió', async () => {
    await abrir();
    await escribir('¿En qué se me fue la plata?');
    await enviar();
    await fireEvent.press(await screen.findByRole('button', { name: 'Ver en Movimientos' }));
    await fireEvent.press(await screen.findByRole('button', { name: 'Abrir la conversación' }));
    const lista = desplazable();
    await medidas(lista, 500, 1200);
    alChatear = () => respuestaJson(200, d.queda);
    comienzo = 1250;
    await escribir('¿Cuánto me queda este mes?');
    await enviar();
    await screen.findByText('Este mes te quedan $350.000.');
    await medidas(lista, 500, 1600);
    expect(desplazamientos(lista).at(-1)).toEqual({ y: 1600 - 500, animated: false });
  });
});

describe('al desplazar, nada pasa por detrás de la barra de estado', () => {
  it('en Inicio la lista empieza bajo la barra de estado, que queda con el fondo de la página', async () => {
    await abrir();
    const lista = desplazable();
    expect(StyleSheet.flatten(lista.props.style)).toMatchObject({
      marginTop: 24,
      backgroundColor: tokens.color.fondo.pagina,
    });
    expect(StyleSheet.flatten(lista.props.contentContainerStyle).paddingTop).toBe(tokens.espacio['6']);
  });

  it('la hoja de la burbuja ya deja la barra de estado fuera de la lista', async () => {
    await abrir();
    await escribir('¿En qué se me fue la plata?');
    await enviar();
    await fireEvent.press(await screen.findByRole('button', { name: 'Ver en Movimientos' }));
    await fireEvent.press(await screen.findByRole('button', { name: 'Abrir la conversación' }));
    expect(StyleSheet.flatten(desplazable().props.style).marginTop).toBeUndefined();
    expect(StyleSheet.flatten(desplazable().props.contentContainerStyle).paddingTop).toBe(tokens.espacio['4']);
  });
});
