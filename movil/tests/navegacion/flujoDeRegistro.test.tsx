import { DateTimePickerAndroid } from '@react-native-community/datetimepicker';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react-native';
import { BackHandler } from 'react-native';
import { reiniciarBorrador } from '../../src/borradorDeRegistro';
import { Navegacion } from '../../src/navegacion/Navegacion';
import { esperarAnuncio } from '../ayudas/anuncios';
import { respuestaJson } from '../ayudas/fetchFalso';
import { cuentaDeLaura, pulso } from '../ayudas/pulsoFalso';
import { fijarHoy } from '../ayudas/reloj';
import type { crearSecureStoreFalso } from '../ayudas/secureStoreFalso';
import { buscarCampo, campo, quizasCampo } from '../ayudas/campos';

jest.mock('expo-secure-store', () => jest.requireActual('../ayudas/secureStoreFalso').crearSecureStoreFalso());
const almacen = jest.requireMock('expo-secure-store') as ReturnType<typeof crearSecureStoreFalso>;
jest.mock('@react-native-community/datetimepicker', () => ({ DateTimePickerAndroid: { open: jest.fn() } }));
const abrirSelector = DateTimePickerAndroid.open as jest.Mock;

const BASE = 'http://api.prueba:18090';

// El Atrás de Android, como en flujoDeAutorizacion.test.tsx: verdadero si la pila lo manejó, falso si la app saldría.
const suscripciones = new Set<(evento: never) => boolean | null | undefined>();
const atras = (): boolean => [...suscripciones].reverse().some((alTocar) => alTocar(undefined as never));
const tocarAtras = (esperado: boolean) =>
  act(async () => {
    expect(atras()).toBe(esperado);
  });

const catalogo = {
  gasto: [
    { id: 4, nombre: 'x', general: false },
    { id: 16, nombre: 'x', general: true },
  ],
  ingreso: [{ id: 17, nombre: 'x', general: false }],
};
const creado = { movimiento_id: 'm1', recurrente_id: null, proximas: [], pendientes: [] };
const lista = { periodo_actual: '2026-10', periodo: '2026-10', resumen: { movimientos: 0, total_centavos: null }, meses: [], categorias: [], movimientos: [] };
const INICIO = 'Tu plata este mes';
const PN01 = 'Todavía no hay movimientos';

type Pedido = { metodo: string; ruta: string; cuerpo?: string };
// El API de mentira con las cuatro rutas del flujo; `proximas` es lo que contesta el endpoint de las próximas fechas (D-165 (1)).
function api(proximas: string[] = []) {
  const pedidos: Pedido[] = [];
  global.fetch = jest.fn(async (url: string, init: RequestInit) => {
    const ruta = url.replace(BASE, '');
    pedidos.push({ metodo: String(init.method), ruta, cuerpo: init.body as string | undefined });
    if (ruta.startsWith('/api/v1/cuenta/seguridad')) return respuestaJson(200, { ingreso_anterior: null });
    if (ruta === '/api/v1/cuenta') return respuestaJson(200, cuentaDeLaura);
    if (ruta === '/api/v1/pulso') return respuestaJson(200, pulso());
    if (ruta === '/api/v1/repeticiones/pendientes') return respuestaJson(200, { pendientes: [], resumen: { total: 0, ingresos: 0, gastos: 0 } });
    if (ruta.startsWith('/api/v1/movimientos?')) return respuestaJson(200, lista);
    if (ruta === '/api/v1/categorias') return respuestaJson(200, catalogo);
    if (ruta.startsWith('/api/v1/repeticiones/proximas')) return respuestaJson(200, { proximas });
    return respuestaJson(201, creado);
  }) as unknown as typeof fetch;
  return pedidos;
}
const guardados = (pedidos: Pedido[]) => pedidos.filter((p) => p.metodo === 'POST');

describe('flujo de registrar un movimiento en Android (PN-71 → PN-01 → Registrar → PN-03)', () => {
  beforeEach(() => {
    suscripciones.clear();
    jest.spyOn(BackHandler, 'addEventListener').mockImplementation((_evento, alTocar) => {
      suscripciones.add(alTocar);
      return { remove: () => suscripciones.delete(alTocar) };
    });
    fijarHoy(new Date('2026-10-26T15:00:00Z'));
    process.env.EXPO_PUBLIC_URL_API = BASE;
    almacen.guardado.clear();
    almacen.guardado.set('sesion', 'tk-activa');
    abrirSelector.mockReset();
    reiniciarBorrador();
  });
  afterEach(() => jest.useRealTimers());

  async function abrirPN01() {
    await render(<Navegacion />);
    await screen.findByText(INICIO);
    await fireEvent.press(screen.getByRole('tab', { name: 'Movimientos' }));
    await screen.findByText(PN01);
  }

  async function abrirElFormulario() {
    await abrirPN01();
    await fireEvent.press(screen.getByRole('button', { name: 'Registrar' }));
    await buscarCampo('Monto en pesos');
  }

  // Control del número de pasos del registro (RNF-001, D-165, punto 2): sin categoría sugerida (no hay motor de reglas), un gasto en efectivo cuesta CINCO
  // interacciones desde PN-01 (D-164): «Registrar», monto, categoría, «Efectivo» y «Guardar». «Gasto» y «Hoy» ya vienen elegidos.
  it('control de pasos (RNF-001, D-165): un gasto en efectivo desde PN-01 cuesta cinco interacciones y vuelve a PN-01 con «Listo, registramos tu gasto de $45.000.»', async () => {
    const pedidos = api();
    let interacciones = 0;
    const tocar = async (accion: () => Promise<unknown> | unknown) => {
      interacciones++;
      await accion();
    };
    await abrirPN01();
    await tocar(() => fireEvent.press(screen.getByRole('button', { name: 'Registrar' })));
    await tocar(async () => fireEvent.changeText(await buscarCampo('Monto en pesos'), '45.000'));
    await tocar(() => fireEvent.press(screen.getByRole('radio', { name: 'Otros gastos' })));
    await tocar(() => fireEvent.press(screen.getByRole('radio', { name: 'Efectivo' })));
    await tocar(() => fireEvent.press(screen.getByRole('button', { name: 'Guardar' })));
    expect(await screen.findByText('Listo, registramos tu gasto de $45.000.')).toBeOnTheScreen();
    expect(interacciones).toBe(5);
    expect(screen.getByText(PN01)).toBeOnTheScreen();
    expect(quizasCampo('Monto en pesos')).not.toBeOnTheScreen();
    expect(JSON.parse(guardados(pedidos)[0]!.cuerpo!)).toEqual({
      monto_centavos: 4500000,
      tipo: 'gasto',
      fecha: '2026-10-26',
      categoria_id: 16,
      medio: 'efectivo',
    });
    // TalkBack anuncia el mensaje de estado, con el monto en pesos, sin mover el foco (ACC-004, bug 225).
    await esperarAnuncio('Listo, registramos tu gasto de 45000 pesos.');
  });

  it('ACC-004 (bug 225): al volver a PN-01 después de guardar, el aviso lo dice la región viva de PN-01', async () => {
    api();
    await abrirElFormulario();
    await fireEvent.changeText(campo('Monto en pesos'), '45.000');
    await fireEvent.press(screen.getByRole('radio', { name: 'Otros gastos' }));
    await fireEvent.press(screen.getByRole('radio', { name: 'Efectivo' }));
    await fireEvent.press(screen.getByRole('button', { name: 'Guardar' }));
    expect(await screen.findByText('Listo, registramos tu gasto de $45.000.')).toBeOnTheScreen();
    const region = await esperarAnuncio('Listo, registramos tu gasto de 45000 pesos.');
    expect(region.props.collapsable).toBe(false);
    expect(within(region.parent!).getByText(PN01)).toBeOnTheScreen();
    expect(quizasCampo('Monto en pesos')).not.toBeOnTheScreen();
  });

  it('Atrás en Registrar vuelve a PN-01 sin guardar nada', async () => {
    const pedidos = api();
    await abrirElFormulario();
    await fireEvent.changeText(campo('Monto en pesos'), '45.000');
    await tocarAtras(true);
    await waitFor(() => expect(quizasCampo('Monto en pesos')).not.toBeOnTheScreen());
    expect(screen.getByText(PN01)).toBeOnTheScreen();
    expect(guardados(pedidos)).toEqual([]);
    expect(screen.queryByText(/Listo, registramos/)).not.toBeOnTheScreen();
    // Al volver a entrar, el formulario empieza vacío (D-164; E14-PPN v1.16, 3.1).
    await fireEvent.press(screen.getByRole('button', { name: 'Registrar' }));
    expect((await buscarCampo('Monto en pesos')).props.value).toBe('');
  });

  it('después de guardar, el Atrás no vuelve al formulario: va a PN-01, luego a PN-71 y sale de la app', async () => {
    api();
    await abrirElFormulario();
    await fireEvent.changeText(campo('Monto en pesos'), '45.000');
    await fireEvent.press(screen.getByRole('radio', { name: 'Otros gastos' }));
    await fireEvent.press(screen.getByRole('radio', { name: 'Efectivo' }));
    await fireEvent.press(screen.getByRole('button', { name: 'Guardar' }));
    await screen.findByText('Listo, registramos tu gasto de $45.000.');
    await tocarAtras(true);
    await screen.findByText(INICIO);
    expect(quizasCampo('Monto en pesos')).not.toBeOnTheScreen();
    await tocarAtras(false);
  });

  it('Atrás en PN-01 vuelve a PN-71', async () => {
    api();
    await abrirPN01();
    await tocarAtras(true);
    await screen.findByText(INICIO);
  });

  it('PN-03: el Atrás vuelve al formulario sin cambiar nada y «Listo» deja «Se repite: Cada mes»', async () => {
    api(['2026-11-26', '2026-12-26', '2027-01-26']);
    await abrirElFormulario();
    await fireEvent.changeText(campo('Monto en pesos'), '45.000');
    await fireEvent.press(screen.getByRole('button', { name: 'Cambiar' }));
    await screen.findByText('Lo registras una vez. En cada fecha te pedimos confirmarlo con un toque.');
    await fireEvent.press(screen.getByRole('radio', { name: 'Cada mes' }));
    await screen.findByText('26 de noviembre de 2026', { exact: false });
    await tocarAtras(true);
    await waitFor(() => expect(screen.queryByText('Lo registras una vez.', { exact: false })).not.toBeOnTheScreen());
    // Atrás no guardó la elección: el formulario sigue como estaba, con lo escrito.
    expect(screen.getByText('No se repite')).toBeOnTheScreen();
    expect(campo('Monto en pesos').props.value).toBe('45.000');
    await fireEvent.press(screen.getByRole('button', { name: 'Cambiar' }));
    await fireEvent.press(await screen.findByRole('radio', { name: 'Cada mes' }));
    await fireEvent.press(screen.getByRole('button', { name: 'Listo' }));
    expect(await screen.findByText('Se repite: Cada mes')).toBeOnTheScreen();
    expect(campo('Monto en pesos').props.value).toBe('45.000');
  });

  // D-164 (3), D-165: el arriendo del 15 de agosto escrito el 26 de octubre, de punta a punta con la pila de verdad.
  it('el arriendo del 15 de agosto, mensual: PN-03 muestra lo que manda el API y se guarda con la fecha y la repetición', async () => {
    const pedidos = api(['2026-11-15', '2026-12-15', '2027-01-15']);
    await abrirElFormulario();
    await fireEvent.press(screen.getByRole('button', { name: 'Fecha, Hoy' }));
    await act(async () => abrirSelector.mock.calls[0][0].onValueChange({}, new Date(2026, 7, 15)));
    await fireEvent.changeText(campo('Monto en pesos'), '1.200.000');
    await fireEvent.press(screen.getByRole('radio', { name: 'Arriendo o cuota de vivienda' }));
    await fireEvent.press(screen.getByRole('radio', { name: 'Transferencia' }));
    await fireEvent.press(screen.getByRole('button', { name: 'Cambiar' }));
    await fireEvent.press(await screen.findByRole('radio', { name: 'Cada mes' }));
    expect(await screen.findByText('15 de noviembre de 2026', { exact: false })).toBeOnTheScreen();
    expect(screen.getByText('15 de diciembre de 2026', { exact: false })).toBeOnTheScreen();
    expect(screen.getByText('15 de enero de 2027', { exact: false })).toBeOnTheScreen();
    expect(pedidos.at(-1)?.ruta).toBe('/api/v1/repeticiones/proximas?periodicidad=mensual&inicio=2026-08-15');
    await fireEvent.press(screen.getByRole('button', { name: 'Listo' }));
    await screen.findByText('Se repite: Cada mes');
    await fireEvent.press(screen.getByRole('button', { name: 'Guardar' }));
    expect(await screen.findByText('Listo, registramos tu gasto de $1.200.000.')).toBeOnTheScreen();
    expect(JSON.parse(guardados(pedidos)[0]!.cuerpo!)).toEqual({
      monto_centavos: 120000000,
      tipo: 'gasto',
      fecha: '2026-08-15',
      categoria_id: 4,
      medio: 'transferencia',
      repeticion: { periodicidad: 'mensual' },
    });
  });
});
