import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { reiniciarBorrador } from '../../src/borradorDeRegistro';
import { reiniciarChat } from '../../src/chat';
import { Navegacion } from '../../src/navegacion/Navegacion';
import { atras, instalarAtras } from '../ayudas/atras';
import * as d from '../ayudas/chatFalso';
import { respuestaJson } from '../ayudas/fetchFalso';
import { apiFalsa, BASE, type Pedido } from '../ayudas/movimientosFalsos';
import { franja, pulso } from '../ayudas/pulsoFalso';
import { fijarHoy } from '../ayudas/reloj';
import type { crearSecureStoreFalso } from '../ayudas/secureStoreFalso';

jest.mock('expo-secure-store', () => jest.requireActual('../ayudas/secureStoreFalso').crearSecureStoreFalso());
const almacen = jest.requireMock('expo-secure-store') as ReturnType<typeof crearSecureStoreFalso>;

const INDICACION = 'Registra o pregunta algo';
let alChatear: () => Response | Promise<Response>;
let alCerrar: () => Response | Promise<Response>;

async function abrir() {
  const pedidos = apiFalsa(respuestaJson, {
    pulso: pulso({ categorias: [franja('Arriendo', '65000000'), franja('Otras', '4000000', true)] }),
    publicar: (ruta) => (ruta === d.RUTA_DEL_CHAT ? alChatear() : respuestaJson(500, { error: 'interno' })),
    borrar: () => alCerrar(),
  });
  await render(<Navegacion />);
  await screen.findByPlaceholderText(INDICACION);
  return pedidos;
}
const cuadro = () => screen.getByPlaceholderText(INDICACION);
const delChat = (pedidos: Pedido[]) => pedidos.filter((p) => p.ruta === d.RUTA_DEL_CHAT);
async function decir(texto: string, respuesta: unknown) {
  alChatear = () => respuestaJson(200, respuesta);
  await fireEvent.changeText(cuadro(), texto);
  await fireEvent.press(screen.getByRole('button', { name: 'Enviar' }));
}

/** Los textos de la pantalla y el cuadro, en el orden en que se dibujan. */
function enOrden(): string[] {
  const salida: string[] = [];
  const andar = (nodo: unknown) => {
    if (typeof nodo === 'string') return void salida.push(nodo);
    if (Array.isArray(nodo)) return nodo.forEach(andar);
    if (nodo && typeof nodo === 'object') {
      const n = nodo as { props?: { placeholder?: string }; children?: unknown[] | null };
      if (n.props?.placeholder) salida.push(n.props.placeholder);
      n.children?.forEach(andar);
    }
  };
  andar(screen.toJSON());
  return salida;
}

beforeEach(() => {
  instalarAtras();
  fijarHoy(new Date('2026-12-14T15:00:00Z'));
  process.env.EXPO_PUBLIC_URL_API = BASE;
  almacen.guardado.clear();
  almacen.guardado.set('sesion', 'tk-activa');
  reiniciarBorrador();
  reiniciarChat();
  alChatear = () => respuestaJson(200, d.desglose);
  alCerrar = () => respuestaJson(204);
});
afterEach(() => jest.useRealTimers());

describe('Inicio con chat: el resumen arriba y la conversación debajo (E14-PPN 4.1.2.1)', () => {
  it('de arriba abajo: el pulso, la barra con «Ver detalle», «Cómo cuidamos tus datos», el saludo, las sugerencias, el cuadro, «Usar el formulario» y la navegación', async () => {
    await abrir();
    await screen.findByText('Hola, Laura');
    const textos = enOrden();
    const lugares = [
      'Tu plata este mes',
      'Lo que has gastado este mes',
      'Ver detalle',
      'Cómo cuidamos tus datos',
      'Hola, Laura',
      '¿Cuánto me queda este mes?',
      'almuerzo 22 mil hoy',
      INDICACION,
      'Usar el formulario',
      'Movimientos',
    ].map((texto) => textos.indexOf(texto));
    expect(lugares).not.toContain(-1);
    expect([...lugares].sort((a, b) => a - b)).toEqual(lugares);
  });

  it('«Cómo cuidamos tus datos» sigue a un toque (USA-003) y su Atrás vuelve a Inicio con la conversación y lo escrito', async () => {
    await abrir();
    await decir('hola', d.desglose);
    await screen.findByText(/Lo que más pesa/);
    await fireEvent.changeText(cuadro(), 'sin enviar');
    await fireEvent.press(screen.getByRole('button', { name: 'Cómo cuidamos tus datos' }));
    await waitFor(() => expect(screen.queryByPlaceholderText(INDICACION)).not.toBeOnTheScreen());
    expect(await atras()).toBe(true);
    expect((await screen.findByPlaceholderText(INDICACION)).props.value).toBe('sin enviar');
    expect(screen.getByText(/Lo que más pesa/)).toBeOnTheScreen();
  });

  it('con una respuesta en camino, otra sugerencia y «Ver detalle» no mandan otro pedido', async () => {
    let soltar: (r: Response) => void = () => undefined;
    const pedidos = await abrir();
    alChatear = () => new Promise<Response>((listo) => (soltar = listo));
    await fireEvent.press(screen.getByRole('button', { name: '¿Cuánto me queda este mes?' }));
    await fireEvent.press(screen.getByRole('button', { name: 'Ver detalle' }));
    expect(delChat(pedidos)).toHaveLength(1);
    await act(async () => soltar(respuestaJson(200, d.queda)));
    expect(await screen.findByText('Este mes te quedan $350.000.')).toBeOnTheScreen();
  });
});

describe('Inicio con chat: la app dibuja solo lo que arma el API (E14-PPN 4.1.2.3 a 4.1.2.5)', () => {
  it('un borrador incompleto muestra el texto del API y lo que se entendió, sin «$0», «Guardar» ni «Corregir»', async () => {
    await abrir();
    const texto = 'Falta la categoría. Toca Corregir para completar el borrador.';
    const borrador = { tipo: 'ingreso', monto_centavos: 0, categoria: null, fecha: '2026-12-14', medio: 'efectivo', descripcion: null };
    await decir('me pagaron', { texto, bloque: { tipo: 'confirmacion', id_borrador: d.borrador.bloque.id_borrador, borrador }, origen: null });
    expect(await screen.findByText(texto)).toBeOnTheScreen();
    expect(screen.getByText('Ingreso · Efectivo · 14 de diciembre de 2026')).toBeOnTheScreen();
    expect(screen.queryByText('$0')).not.toBeOnTheScreen();
    expect(screen.queryByRole('button', { name: /Guardar|Corregir/ })).not.toBeOnTheScreen();
  });

  it('un bloque que la app no conoce y un destino que no tiene: el texto y el origen, sin botón y sin caerse', async () => {
    await abrir();
    await decir('hola', {
      texto: 'Tu meta va bien.',
      bloque: { tipo: 'meta', nombre: 'Viaje' },
      origen: 'Con tus movimientos al 14 de diciembre',
      accion: { texto: 'Ver en Metas', destino: { pantalla: 'metas' } },
    });
    expect(await screen.findByText('Tu meta va bien.')).toBeOnTheScreen();
    expect(screen.getByText('Con tus movimientos al 14 de diciembre')).toBeOnTheScreen();
    expect(screen.queryByRole('button', { name: 'Ver en Metas' })).not.toBeOnTheScreen();
    expect(screen.queryByRole('button', { name: 'Intentar de nuevo' })).not.toBeOnTheScreen();
  });

  it('un monto de más de 53 bits se ve exacto (D-082)', async () => {
    await abrir();
    const cuerpo = '{"texto":"t","bloque":{"tipo":"cifra","titulo":"x","monto_centavos":9007199254740993,"tono":"neutro"},"origen":null}';
    alChatear = () => respuestaJson(200, cuerpo);
    await fireEvent.changeText(cuadro(), 'hola');
    await fireEvent.press(screen.getByRole('button', { name: 'Enviar' }));
    expect(await screen.findByText('$90.071.992.547.409,93')).toBeOnTheScreen();
  });
});

describe('Inicio con chat: «Cerrar sesión» sin conexión no es salir', () => {
  it('la persona sigue dentro con su token, su conversación y lo escrito', async () => {
    let cierres = 0;
    await abrir();
    await decir('hola', d.desglose);
    await screen.findByText(/Lo que más pesa/);
    await fireEvent.changeText(cuadro(), 'sin enviar');
    alCerrar = () => {
      cierres++;
      return Promise.reject(new Error('sin red'));
    };
    await fireEvent.press(screen.getByRole('button', { name: 'Perfil' }));
    await fireEvent.press(await screen.findByRole('button', { name: 'Cerrar sesión' }));
    await waitFor(() => expect(cierres).toBe(1));
    expect(almacen.guardado.get('sesion')).toBe('tk-activa');
    expect(await atras()).toBe(true);
    expect((await screen.findByPlaceholderText(INDICACION)).props.value).toBe('sin enviar');
    expect(screen.getByText(/Lo que más pesa/)).toBeOnTheScreen();
  });
});
