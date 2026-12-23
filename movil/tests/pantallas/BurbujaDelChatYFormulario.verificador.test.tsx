import { fireEvent, render, screen, within } from '@testing-library/react-native';
import { reiniciarBorrador } from '../../src/borradorDeRegistro';
import { reiniciarChat } from '../../src/chat';
import { Navegacion } from '../../src/navegacion/Navegacion';
import { atras, instalarAtras } from '../ayudas/atras';
import { buscarCampo, campo } from '../ayudas/campos';
import * as d from '../ayudas/chatFalso';
import { respuestaJson } from '../ayudas/fetchFalso';
import { apiFalsa, BASE } from '../ayudas/movimientosFalsos';
import { fijarHoy } from '../ayudas/reloj';
import type { crearSecureStoreFalso } from '../ayudas/secureStoreFalso';

jest.mock('expo-secure-store', () => jest.requireActual('../ayudas/secureStoreFalso').crearSecureStoreFalso());
const almacen = jest.requireMock('expo-secure-store') as ReturnType<typeof crearSecureStoreFalso>;

// Prueba del verificador independiente: el formulario abierto con «Usar el formulario» desde la conversación reabierta
// (E14-PPN 4.1.2.7 y 4.1.2.9). Al guardar, la persona ve el aviso de E14-PPN 3.1: la hoja no puede quedar encima.
const INDICACION = 'Registra o pregunta algo';
const AVISO = 'Listo, registramos tu gasto de $45.000.';
const creado = { movimiento_id: 'm1', recurrente_id: null, proximas: [], pendientes: [] };

type Nodo = { type: unknown; props: Record<string, unknown>; children: (Nodo | string)[] };
function todos(nodo: Nodo, cumple: (n: Nodo) => boolean, hallados: Nodo[] = []): Nodo[] {
  if (cumple(nodo)) hallados.push(nodo);
  for (const hijo of nodo.children) if (typeof hijo !== 'string') todos(hijo, cumple, hallados);
  return hallados;
}
/** Las hojas a pantalla completa que hay dibujadas (las hojas inferiores son `transparent`). */
const hojas = () =>
  todos(screen.container as unknown as Nodo, (n) => n.type === 'Modal' && n.props.visible !== false && !n.props.transparent);

async function abrirElFormularioDesdeLaHoja() {
  apiFalsa(respuestaJson, {
    publicar: (ruta) => {
      if (ruta === d.RUTA_DEL_CHAT) return respuestaJson(200, d.desglose);
      if (ruta === '/api/v1/movimientos') return respuestaJson(201, creado);
      return respuestaJson(500, { error: 'interno' });
    },
  });
  await render(<Navegacion />);
  await fireEvent.changeText(await screen.findByPlaceholderText(INDICACION), '¿En qué se me fue la plata?');
  await fireEvent.press(screen.getByRole('button', { name: 'Enviar' }));
  await fireEvent.press(await screen.findByRole('button', { name: 'Ver en Movimientos' }));
  await screen.findByRole('button', { name: 'Registrar' });
  await fireEvent.press(screen.getByRole('button', { name: 'Abrir la conversación' }));
  expect(hojas()).toHaveLength(1);
  await fireEvent.press(within(hojas()[0] as never).getByRole('button', { name: 'Usar el formulario' }));
  await buscarCampo('Monto en pesos');
}

beforeEach(() => {
  instalarAtras();
  fijarHoy(new Date('2026-12-14T15:00:00Z'));
  process.env.EXPO_PUBLIC_URL_API = BASE;
  almacen.guardado.clear();
  almacen.guardado.set('sesion', 'tk-activa');
  reiniciarBorrador();
  reiniciarChat();
});
afterEach(() => jest.useRealTimers());

describe('«Usar el formulario» desde la conversación reabierta', () => {
  it('con el formulario abierto no queda la hoja encima', async () => {
    await abrirElFormularioDesdeLaHoja();
    expect(hojas()).toHaveLength(0);
    expect(screen.queryByRole('button', { name: 'Minimizar' })).toBeNull();
  });

  it('al guardar, la persona ve «Listo, registramos tu gasto…»: la hoja no vuelve a taparlo', async () => {
    await abrirElFormularioDesdeLaHoja();
    await fireEvent.changeText(campo('Monto en pesos'), '45.000');
    await fireEvent.press(screen.getByRole('radio', { name: 'Otros gastos' }));
    await fireEvent.press(screen.getByRole('radio', { name: 'Efectivo' }));
    await fireEvent.press(screen.getByRole('button', { name: 'Guardar' }));
    expect(await screen.findByText(AVISO)).toBeOnTheScreen();
    expect(hojas()).toHaveLength(0);
    // El chat sigue a un toque, en la burbuja, y el Atrás vuelve a Inicio con la conversación.
    expect(screen.getByRole('button', { name: 'Abrir la conversación' })).toBeOnTheScreen();
    expect(await atras()).toBe(true);
    expect(await screen.findByText(/Lo que más pesa es Arriendo/)).toBeOnTheScreen();
  });
});
