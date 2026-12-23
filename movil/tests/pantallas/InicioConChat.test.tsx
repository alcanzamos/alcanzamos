import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { StyleSheet, TextInput } from 'react-native';
import { borrarLaCuenta } from '../../src/api/cuentas';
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

const INDICACION = 'Registra o pregunta algo';
const ERROR = 'No pudimos responder ahora. Lo que escribiste sigue ahí.';

// Lo que contesta el chat en cada prueba; por defecto, el desglose del mes.
let alChatear: () => Response | Promise<Response>;

// Hoy es el 14 de diciembre de 2026, a las 10 a. m. en Colombia. Entrar da una sesión nueva; borrar la cuenta, un 200.
async function abrir() {
  const pedidos = apiFalsa(respuestaJson, {
    pulso: pulso({ categorias: [franja('Arriendo', '65000000'), franja('Otras', '4000000', true)] }),
    publicar: (ruta) => {
      if (ruta === d.RUTA_DEL_CHAT) return alChatear();
      if (ruta === '/api/v1/sesiones') return respuestaJson(200, { estado: 'activa', token: 'tk-nueva' });
      if (ruta === '/api/v1/cuenta/borrado') return respuestaJson(200, {});
      return respuestaJson(500, { error: 'interno' });
    },
  });
  await render(<Navegacion />);
  await screen.findByPlaceholderText(INDICACION);
  return pedidos;
}

const cuadro = () => screen.getByPlaceholderText(INDICACION);
const escribir = (texto: string) => fireEvent.changeText(cuadro(), texto);
const enviar = () => fireEvent.press(screen.getByRole('button', { name: 'Enviar' }));
const delChat = (pedidos: Pedido[]) =>
  pedidos.filter((p) => p.ruta === d.RUTA_DEL_CHAT).map((p) => JSON.parse(String(p.cuerpo)));

async function entrarDeNuevo() {
  await fireEvent.changeText(await buscarCampo('Correo electrónico'), 'laura@ejemplo.com');
  await fireEvent.changeText(campo('Contraseña'), 'lluvia café tren azul');
  await fireEvent.press(screen.getByRole('button', { name: 'Iniciar sesión' }));
  await screen.findByPlaceholderText(INDICACION);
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
});
afterEach(() => jest.useRealTimers());

describe('Inicio con chat: el cuadro de texto (E14-PPN 4.1.2.7)', () => {
  it('lleva el cuadro «Registra o pregunta algo» de hasta 280 caracteres, «Usar el formulario» y las tres sugerencias; sin «Enviar», micrófono ni imagen con el cuadro vacío', async () => {
    await abrir();
    expect(cuadro().props.maxLength).toBe(280);
    expect(screen.getByRole('button', { name: 'Usar el formulario' })).toBeOnTheScreen();
    const sugerencias = ['¿Cuánto me queda este mes?', '¿En qué se me fue la plata?', 'almuerzo 22 mil hoy'];
    sugerencias.forEach((s) => expect(screen.getByRole('button', { name: s })).toBeOnTheScreen());
    expect(screen.getAllByText(/^¿|^almuerzo/).map((t) => t.props.children)).toEqual(sugerencias);
    expect(screen.queryByRole('button', { name: 'Enviar' })).not.toBeOnTheScreen();
    expect(screen.queryByRole('button', { name: /audio|imagen/i })).not.toBeOnTheScreen();
  });

  it('al escribir aparece «Enviar»; enviar manda el texto, muestra lo que dijo la persona y la respuesta, y vacía el cuadro', async () => {
    const pedidos = await abrir();
    await escribir('¿En qué se me fue la plata?');
    await enviar();
    expect(await screen.findByText(/Lo que más pesa es Arriendo/)).toBeOnTheScreen();
    expect(delChat(pedidos)).toEqual([{ texto: '¿En qué se me fue la plata?' }]);
    // Lo dijo una vez y las sugerencias del inicio ya no están.
    expect(screen.getAllByText('¿En qué se me fue la plata?')).toHaveLength(1);
    expect(screen.queryByText('almuerzo 22 mil hoy')).not.toBeOnTheScreen();
    expect(cuadro().props.value).toBe('');
    expect(screen.queryByRole('button', { name: 'Enviar' })).not.toBeOnTheScreen();
  });

  it('el Enter del teclado también envía', async () => {
    const pedidos = await abrir();
    await escribir('hola');
    await fireEvent(cuadro(), 'submitEditing');
    await screen.findByText(/Lo que más pesa/);
    expect(delChat(pedidos)).toEqual([{ texto: 'hola' }]);
  });

  it('un cuadro vacío no envía nada y dice «Falta escribir el gasto o el ingreso.»; al escribir se quita', async () => {
    const pedidos = await abrir();
    await escribir('   ');
    await fireEvent(cuadro(), 'submitEditing');
    expect(await screen.findByText('Falta escribir el gasto o el ingreso.')).toBeOnTheScreen();
    expect(delChat(pedidos)).toHaveLength(0);
    await escribir('hola');
    expect(screen.queryByText('Falta escribir el gasto o el ingreso.')).not.toBeOnTheScreen();
  });

  it('una sugerencia envía su pregunta; «almuerzo 22 mil hoy» solo llena el cuadro y no envía nada', async () => {
    const pedidos = await abrir();
    await fireEvent.press(screen.getByRole('button', { name: 'almuerzo 22 mil hoy' }));
    expect(cuadro().props.value).toBe('almuerzo 22 mil hoy');
    expect(delChat(pedidos)).toHaveLength(0);

    await escribir('');
    await fireEvent.press(screen.getByRole('button', { name: '¿Cuánto me queda este mes?' }));
    await screen.findByText(/Lo que más pesa es Arriendo/);
    expect(delChat(pedidos)).toEqual([{ texto: '¿Cuánto me queda este mes?' }]);
  });

  it('«almuerzo 22 mil hoy» deja el foco en el cuadro, listo para seguir escribiendo, como la web', async () => {
    await abrir();
    const foco = jest.mocked(TextInput.prototype.focus);
    foco.mockClear();
    await fireEvent.press(screen.getByRole('button', { name: 'almuerzo 22 mil hoy' }));
    expect(foco.mock.contexts.map((c: { props: { placeholder?: string } }) => c.props.placeholder)).toEqual([INDICACION]);
  });

  it('el saludo va solo con la conversación vacía, como las sugerencias (E14-PPN 4.1.2.7, «Vacío»)', async () => {
    await abrir();
    expect(await screen.findByText('Hola, Laura')).toBeOnTheScreen();
    await escribir('hola');
    await enviar();
    await screen.findByText(/Lo que más pesa/);
    expect(screen.queryByText('Hola, Laura')).not.toBeOnTheScreen();
  });

  it('las sugerencias de una respuesta envían esa pregunta', async () => {
    const pedidos = await abrir();
    await escribir('hola');
    await enviar();
    await screen.findByText(/Lo que más pesa/);
    alChatear = () => respuestaJson(200, d.queda);
    await fireEvent.press(screen.getByRole('button', { name: '¿Cuánto me queda este mes?' }));
    expect(await screen.findByText('Este mes te quedan $350.000.')).toBeOnTheScreen();
    expect(delChat(pedidos).at(-1)).toEqual({ texto: '¿Cuánto me queda este mes?' });
  });

  it('«Usar el formulario» abre el formulario de registro', async () => {
    await abrir();
    await fireEvent.press(screen.getByRole('button', { name: 'Usar el formulario' }));
    expect(await screen.findByRole('button', { name: 'Guardar' })).toBeOnTheScreen();
  });
});

describe('Inicio con chat: «Ver detalle» (E14-PPN 4.1.2.1)', () => {
  it('bajo la barra, envía «¿En qué se me fue la plata?» y la respuesta es el desglose con su total y sus filas', async () => {
    const pedidos = await abrir();
    await fireEvent.press(screen.getByRole('button', { name: 'Ver detalle' }));
    expect(await screen.findByText('Otras')).toBeOnTheScreen();
    expect(delChat(pedidos)).toEqual([{ texto: '¿En qué se me fue la plata?' }]);
    expect(screen.getByLabelText('850000 pesos')).toBeOnTheScreen();
    expect(screen.getByText('$650.000')).toBeOnTheScreen();
    expect(screen.getByText('Con tus movimientos al 14 de diciembre')).toBeOnTheScreen();
  });

  it('sin gastos no hay «Ver detalle»', async () => {
    apiFalsa(respuestaJson, { pulso: pulso({ categorias: [] }) });
    await render(<Navegacion />);
    await screen.findByText('Este mes todavía no registras gastos.');
    expect(screen.queryByRole('button', { name: 'Ver detalle' })).not.toBeOnTheScreen();
  });
});

describe('Inicio con chat: errores', () => {
  it.each([
    ['sin conexión', () => Promise.reject(new Error('sin red'))],
    ['un 500', () => respuestaJson(500, { error: 'interno' })],
  ])(
    '%s: el texto de E14, lo escrito sigue en el cuadro y «Intentar de nuevo» lo envía otra vez sin repetirlo',
    async (_caso, falla) => {
      const pedidos = await abrir();
      alChatear = falla as () => Response;
      await escribir('¿Cuánto me queda este mes?');
      await enviar();
      expect(await screen.findByText(ERROR)).toBeOnTheScreen();
      expect(cuadro().props.value).toBe('¿Cuánto me queda este mes?');

      alChatear = () => respuestaJson(200, d.queda);
      await fireEvent.press(screen.getByRole('button', { name: 'Intentar de nuevo' }));
      expect(await screen.findByText('Este mes te quedan $350.000.')).toBeOnTheScreen();
      expect(delChat(pedidos)).toHaveLength(2);
      expect(screen.queryByText(ERROR)).not.toBeOnTheScreen();
      expect(screen.getAllByText('¿Cuánto me queda este mes?')).toHaveLength(1);
      expect(cuadro().props.value).toBe('');
    },
  );

  it('tras un error, enviar de nuevo con «Enviar» deja un solo turno', async () => {
    const pedidos = await abrir();
    alChatear = () => respuestaJson(500, { error: 'interno' });
    await escribir('hola');
    await enviar();
    await screen.findByText(ERROR);
    alChatear = () => respuestaJson(200, d.desglose);
    await enviar();
    await screen.findByText(/Lo que más pesa/);
    expect(delChat(pedidos)).toHaveLength(2);
    expect(screen.getAllByText('hola')).toHaveLength(1);
    expect(screen.queryByText(ERROR)).not.toBeOnTheScreen();
  });

  it('el bloque `error` del API también ofrece «Intentar de nuevo»', async () => {
    await abrir();
    alChatear = () => respuestaJson(200, d.conError);
    await escribir('registra algo');
    await enviar();
    expect(await screen.findByRole('button', { name: 'Intentar de nuevo' })).toBeOnTheScreen();
  });

  it('un 401 lleva a PN-60 con «Tu sesión se cerró», sin el error del chat, y al entrar otra vez la conversación no está', async () => {
    await abrir();
    await escribir('primero');
    await enviar();
    await screen.findByText(/Lo que más pesa/);
    alChatear = () => respuestaJson(401, { error: 'sin_sesion' });
    await escribir('hola');
    await enviar();
    expect(await screen.findByText('Tu sesión se cerró. Entra de nuevo.')).toBeOnTheScreen();
    expect(screen.queryByText(ERROR)).not.toBeOnTheScreen();
    await entrarDeNuevo();
    expect(screen.queryByText('primero')).not.toBeOnTheScreen();
    expect(screen.queryByText(/Lo que más pesa/)).not.toBeOnTheScreen();
    expect(cuadro().props.value).toBe('');
  });
});

describe('Inicio con chat: un 401 que llega tarde, de la sesión anterior', () => {
  it.each([
    ['después de «Cerrar sesión», PN-60 no dice «Tu sesión se cerró»', false],
    ['después de entrar con otra cuenta, esa cuenta sigue en Inicio con su token', true],
  ])('%s', async (_caso, entra) => {
    let responder: (r: Response) => void = () => undefined;
    await abrir();
    alChatear = () => new Promise<Response>((listo) => (responder = listo));
    await escribir('hola');
    await enviar();
    await fireEvent.press(screen.getByRole('button', { name: 'Perfil' }));
    await fireEvent.press(await screen.findByRole('button', { name: 'Cerrar sesión' }));
    await screen.findByRole('button', { name: 'Iniciar sesión' });
    if (entra) await entrarDeNuevo();
    await act(async () => responder(respuestaJson(401, { error: 'sin_sesion' })));
    expect(screen.queryByText('Tu sesión se cerró. Entra de nuevo.')).not.toBeOnTheScreen();
    if (entra) {
      expect(cuadro()).toBeOnTheScreen();
      expect(almacen.guardado.get('sesion')).toBe('tk-nueva');
    } else {
      expect(screen.getByRole('button', { name: 'Iniciar sesión' })).toBeOnTheScreen();
      expect(almacen.guardado.has('sesion')).toBe(false);
    }
  });
});

describe('Inicio con chat: los formatos de la respuesta (E14-PPN 4.1.2.4)', () => {
  it('el borrador se ve con su monto, su categoría, el tipo, el medio y el día, sin «Guardar» ni «Corregir»', async () => {
    await abrir();
    alChatear = () => respuestaJson(200, d.borrador);
    await escribir('almuerzo 22 mil hoy');
    await enviar();
    expect(await screen.findByText('¿Guardamos este gasto?')).toBeOnTheScreen();
    expect(screen.getByText('$22.000')).toBeOnTheScreen();
    expect(screen.getByText('Alimentación')).toBeOnTheScreen();
    expect(screen.getByText('Gasto · Efectivo · 14 de diciembre de 2026')).toBeOnTheScreen();
    expect(screen.queryByRole('button', { name: 'Guardar' })).not.toBeOnTheScreen();
    expect(screen.queryByRole('button', { name: 'Corregir' })).not.toBeOnTheScreen();
  });

  it('con faltante muestra el monto con «Te faltan» y no ofrece «Ver por qué»: la pantalla del aviso todavía no existe', async () => {
    await abrir();
    alChatear = () => respuestaJson(200, d.faltan);
    await escribir('¿Cuánto me queda este mes?');
    await enviar();
    expect(await screen.findByText('Este mes te faltan $130.000.')).toBeOnTheScreen();
    expect(screen.getByText('$130.000')).toBeOnTheScreen();
    expect(screen.queryByRole('button', { name: 'Ver por qué' })).not.toBeOnTheScreen();
    expect(screen.queryByRole('button', { name: /^Ver en/ })).not.toBeOnTheScreen();
  });

  it('la cifra de una categoría lleva su título, su monto y su barra; «Ver en Presupuesto» abre Presupuesto', async () => {
    await abrir();
    alChatear = () => respuestaJson(200, d.categoria);
    await escribir('¿Cuánto me queda en alimentación?');
    await enviar();
    expect(await screen.findByText('$180.000')).toBeOnTheScreen();
    expect(screen.getByText('Alimentación')).toBeOnTheScreen();
    expect(StyleSheet.flatten(screen.getByTestId('barra-llena', { hidden: true }).props.style).width).toBe('40%');
    const real = global.fetch;
    global.fetch = jest.fn((url: string, init: RequestInit) =>
      url.includes('/api/v1/presupuestos') ? Promise.resolve(respuestaJson(200, laura)) : real(url, init),
    ) as unknown as typeof fetch;
    await fireEvent.press(screen.getByRole('button', { name: 'Ver en Presupuesto' }));
    expect(await screen.findByText('Ver mis ingresos')).toBeOnTheScreen();
  });

  it('la lista lleva cada movimiento con su categoría, su día en palabras y su monto exacto', async () => {
    await abrir();
    alChatear = () => respuestaJson(200, d.lista);
    await escribir('¿Cuáles son mis últimos movimientos?');
    await enviar();
    expect(await screen.findByText('Estos son tus últimos movimientos.')).toBeOnTheScreen();
    expect(screen.getByText('13 de diciembre')).toBeOnTheScreen();
    expect(screen.getByText('$22.000,50')).toBeOnTheScreen();
    expect(screen.getByText('Salario')).toBeOnTheScreen();
    expect(screen.getByText('$1.200.000')).toBeOnTheScreen();
  });

  it('«no sabemos» muestra su texto y su sugerencia', async () => {
    await abrir();
    alChatear = () => respuestaJson(200, d.noSabemos);
    await escribir('¿en qué invierto?');
    await enviar();
    expect(await screen.findByText(d.noSabemos.texto)).toBeOnTheScreen();
    expect(screen.getByRole('button', { name: '¿Cuánto me queda este mes?' })).toBeOnTheScreen();
  });

  it('«Ver en Movimientos» abre Movimientos del mes de la respuesta; Atrás vuelve a Inicio con la conversación y lo escrito', async () => {
    const pedidos = await abrir();
    await escribir('¿En qué se me fue la plata?');
    await enviar();
    await fireEvent.press(await screen.findByRole('button', { name: 'Ver en Movimientos' }));
    expect(await screen.findByRole('button', { name: 'Registrar' })).toBeOnTheScreen();
    expect(pedidos.some((p) => p.ruta.startsWith('/api/v1/movimientos?') && p.ruta.includes('periodo=2026-12'))).toBe(
      true,
    );
    expect(await atras()).toBe(true);
    expect(await screen.findByText(/Lo que más pesa es Arriendo/)).toBeOnTheScreen();
    await escribir('sin enviar');
    await fireEvent.press(screen.getByRole('tab', { name: 'Movimientos' }));
    await screen.findByRole('button', { name: 'Registrar' });
    expect(await atras()).toBe(true);
    expect((await screen.findByPlaceholderText(INDICACION)).props.value).toBe('sin enviar');
  });
});

describe('Inicio con chat: la conversación es de la sesión', () => {
  it('«Cerrar sesión» la borra, también lo escrito y una respuesta que venía en camino; la cuenta que entra no ve nada', async () => {
    let responder: (r: Response) => void = () => undefined;
    await abrir();
    alChatear = () => new Promise<Response>((listo) => (responder = listo));
    await escribir('hola');
    await enviar();
    await escribir('sin enviar');
    await fireEvent.press(screen.getByRole('button', { name: 'Perfil' }));
    await fireEvent.press(await screen.findByRole('button', { name: 'Cerrar sesión' }));
    await entrarDeNuevo();
    await act(async () => responder(respuestaJson(200, d.desglose)));
    expect(screen.queryByText('hola')).not.toBeOnTheScreen();
    expect(screen.queryByText(/Lo que más pesa/)).not.toBeOnTheScreen();
    expect(cuadro().props.value).toBe('');
    // Sin nada en camino, el cuadro envía de nuevo.
    alChatear = () => respuestaJson(200, d.desglose);
    await escribir('otra vez');
    await enviar();
    expect(await screen.findByText(/Lo que más pesa/)).toBeOnTheScreen();
  });

  it('borrar la cuenta la borra', async () => {
    await abrir();
    await escribir('hola');
    await enviar();
    await screen.findByText(/Lo que más pesa/);
    await act(async () => {
      await borrarLaCuenta({ contrasena: 'lluvia café tren azul', confirma_menores: false, menores: [] });
    });
    await waitFor(() => expect(screen.queryByText(/Lo que más pesa/)).not.toBeOnTheScreen());
    expect(screen.queryByText('hola')).not.toBeOnTheScreen();
  });
});
