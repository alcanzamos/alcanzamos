import { fireEvent, render, screen, waitFor, within } from '@testing-library/react-native';
import { reiniciarBorrador } from '../../src/borradorDeRegistro';
import { Navegacion } from '../../src/navegacion/Navegacion';
import { enfocada, focosDeTalkBack, limpiarAnuncios } from '../ayudas/anuncios';
import { animacionesAMano, terminarAnimaciones } from '../ayudas/animacion';
import { instalarAtras } from '../ayudas/atras';
import { respuestaJson } from '../ayudas/fetchFalso';
import {
  apiFalsa,
  BASE,
  celular,
  energia,
  gastoDeAyer,
  listado,
  movimiento,
  pendiente,
  pendientes,
} from '../ayudas/movimientosFalsos';
import { fijarHoy } from '../ayudas/reloj';
import type { crearSecureStoreFalso } from '../ayudas/secureStoreFalso';
import { buscarCampo, campo, quizasCampo } from '../ayudas/campos';
import { comprobarOcupado } from '../ayudas/ocupado';

jest.mock('expo-secure-store', () => jest.requireActual('../ayudas/secureStoreFalso').crearSecureStoreFalso());
const almacen = jest.requireMock('expo-secure-store') as ReturnType<typeof crearSecureStoreFalso>;

const INICIO = 'Tu plata este mes';
const salario = pendiente();
const CONFIRMAR_SALARIO = 'Confirmar Salario de 1200000 pesos del 16 de noviembre de 2026';
const MAS_SALARIO = 'Más opciones de Salario de 1200000 pesos del 16 de noviembre de 2026';
// La sesión 3 del celular (bug 231): tres fechas de «Otros gastos» del mismo día que solo cambian en el monto.
const otros = (id: string, centavos: string) =>
  pendiente({
    recurrente_id: id,
    fecha: '2026-11-05',
    tipo: 'gasto',
    categoria_id: 16,
    medio: 'efectivo',
    monto_habitual_centavos: centavos,
  });
const tresOtros = [otros('r-a', '5500000'), otros('r-b', '3000000'), otros('r-c', '1250050')];
const MONTOS_HABLADOS = ['55000 pesos', '30000 pesos', '12500 pesos con 50 centavos'];
const TEXTO_UNA =
  'Esta fecha de un movimiento que se repite ya llegó. Confírmala con un toque, o toca «Más» si no pasó o cambió el monto.';
const TEXTO_VARIAS =
  'Estos movimientos que se repiten ya llegaron a su fecha. Confírmalos con un toque, o toca «Más» si no pasaron o cambió el monto.';

async function abrirLista() {
  await render(<Navegacion />);
  await screen.findByText(INICIO);
  await fireEvent.press(screen.getByRole('tab', { name: 'Movimientos' }));
}

// El movimiento que guarda el API al confirmar: el aviso dice su tipo y su monto.
const confirmado = (monto = '120000000', tipo: 'ingreso' | 'gasto' = 'ingreso') =>
  respuestaJson(201, movimiento({ id: 'm-nuevo', tipo, monto_centavos: monto, categoria_id: 17 }));

describe('PN-01 · «Por confirmar», Android (E14-PRR 4.1, US-60)', () => {
  beforeEach(() => {
    instalarAtras();
    fijarHoy(new Date('2026-12-14T15:00:00Z'));
    process.env.EXPO_PUBLIC_URL_API = BASE;
    almacen.guardado.clear();
    almacen.guardado.set('sesion', 'tk-activa');
    reiniciarBorrador();
  });
  afterEach(() => jest.useRealTimers());

  describe('la sección', () => {
    it('sin fechas pendientes no aparece', async () => {
      apiFalsa(respuestaJson, { lista: listado({ movimientos: [gastoDeAyer] }) });
      await abrirLista();
      await screen.findByText('Mercado', { exact: false });
      expect(screen.queryByText('Por confirmar')).not.toBeOnTheScreen();
    });

    it('ACC-004: el monto de la fila se lee «1200000 pesos» y no «$1.200.000»', async () => {
      apiFalsa(respuestaJson, { lista: listado({ movimientos: [gastoDeAyer] }), pendientes: pendientes(salario) });
      await abrirLista();
      const monto = await screen.findByText('$1.200.000');
      expect(monto.props.accessibilityLabel).toBe('1200000 pesos');
      expect(screen.queryByLabelText(/\$/)).not.toBeOnTheScreen();
    });

    it('con una fecha: título, el texto de una sola fecha (D-179), la fila y sin resumen ni «Confirmar todos»', async () => {
      apiFalsa(respuestaJson, { lista: listado({ movimientos: [gastoDeAyer] }), pendientes: pendientes(salario) });
      await abrirLista();
      expect(await screen.findByRole('header', { name: 'Por confirmar' })).toBeOnTheScreen();
      expect(screen.getByText(TEXTO_UNA)).toBeOnTheScreen();
      expect(screen.getByText('Salario')).toBeOnTheScreen();
      expect(screen.getByText('Ingreso · Transferencia · 16 de noviembre de 2026')).toBeOnTheScreen();
      expect(screen.getByText('$1.200.000')).toBeOnTheScreen();
      // La marca es texto, nunca solo color; el título es el otro «Por confirmar».
      expect(screen.getAllByText('Por confirmar')).toHaveLength(2);
      expect(screen.getByRole('button', { name: CONFIRMAR_SALARIO })).toBeOnTheScreen();
      expect(screen.getByRole('button', { name: MAS_SALARIO })).toBeOnTheScreen();
      expect(screen.queryByText('Confirmar todos')).not.toBeOnTheScreen();
      expect(screen.queryByText(/por confirmar: /)).not.toBeOnTheScreen();
    });

    it('con más de una: el texto de varias, el resumen con cada número en su forma y «Confirmar todos»', async () => {
      apiFalsa(respuestaJson, { pendientes: pendientes(energia, salario, celular) });
      await abrirLista();
      expect(await screen.findByText(TEXTO_VARIAS)).toBeOnTheScreen();
      expect(screen.getByText('3 por confirmar: 1 ingreso y 2 gastos')).toBeOnTheScreen();
      expect(screen.getByRole('button', { name: 'Confirmar todos' })).toBeOnTheScreen();
      expect(
        screen.getAllByRole('button', { name: /^Confirmar (Servicios públicos|Salario|Comunicaciones) de \d+ pesos del/ }),
      ).toHaveLength(3);
      expect(
        screen.getByRole('button', { name: 'Más opciones de Servicios públicos de 120000 pesos del 5 de noviembre de 2026' }),
      ).toBeOnTheScreen();
      expect(screen.getByText('Gasto · Efectivo · 5 de noviembre de 2026')).toBeOnTheScreen();
    });

    it('ACC-004 (bug 231): cada fila se lee como una unidad, con un solo nombre que trae el monto en pesos', async () => {
      apiFalsa(respuestaJson, { pendientes: pendientes(salario) });
      await abrirLista();
      const fila = await screen.findByLabelText(
        'Salario, Ingreso · Transferencia · 16 de noviembre de 2026, Por confirmar, 1200000 pesos',
      );
      expect(fila.props.accessible).toBe(true);
      // La unidad es la fila entera: sus textos y sus dos botones están dentro.
      expect(within(fila).getByText('Salario')).toBeOnTheScreen();
      expect(within(fila).getByText('$1.200.000')).toBeOnTheScreen();
      expect(within(fila).getByRole('button', { name: CONFIRMAR_SALARIO })).toBeOnTheScreen();
      expect(within(fila).getByRole('button', { name: MAS_SALARIO })).toBeOnTheScreen();
    });

    it('ACC-004 (bug 231): tres filas iguales salvo el monto se distinguen en la fila y en sus botones', async () => {
      apiFalsa(respuestaJson, { pendientes: pendientes(...tresOtros) });
      await abrirLista();
      const confirmar = await screen.findAllByRole('button', { name: /^Confirmar Otros gastos/ });
      const mas = screen.getAllByRole('button', { name: /^Más opciones de Otros gastos/ });
      const nombres = [...confirmar, ...mas].map((b) => b.props.accessibilityLabel as string);
      expect(nombres).toEqual([
        'Confirmar Otros gastos de 55000 pesos del 5 de noviembre de 2026',
        'Confirmar Otros gastos de 30000 pesos del 5 de noviembre de 2026',
        'Confirmar Otros gastos de 12500 pesos con 50 centavos del 5 de noviembre de 2026',
        'Más opciones de Otros gastos de 55000 pesos del 5 de noviembre de 2026',
        'Más opciones de Otros gastos de 30000 pesos del 5 de noviembre de 2026',
        'Más opciones de Otros gastos de 12500 pesos con 50 centavos del 5 de noviembre de 2026',
      ]);
      expect(new Set(nombres).size).toBe(6);
      const filas = MONTOS_HABLADOS.map((monto) =>
        screen.getByLabelText(`Otros gastos, Gasto · Efectivo · 5 de noviembre de 2026, Por confirmar, ${monto}`),
      );
      filas.forEach((fila) => expect(fila.props.accessible).toBe(true));
      expect(new Set(filas.map((f) => f.props.accessibilityLabel)).size).toBe(3);
      // Nada dice «$»: TalkBack lo lee como dólares (bug 224).
      expect(screen.queryByLabelText(/\$/)).not.toBeOnTheScreen();
    });

    it('con una categoría elegida no se muestra', async () => {
      apiFalsa(respuestaJson, {
        lista: listado({
          movimientos: [gastoDeAyer],
          categorias: [{ categoria_id: 1, movimientos: 1, oculta: false }],
        }),
        pendientes: pendientes(salario),
      });
      await abrirLista();
      await screen.findByRole('header', { name: 'Por confirmar' });
      await fireEvent.press(screen.getByRole('radio', { name: 'Alimentación' }));
      await waitFor(() => expect(screen.queryByRole('header', { name: 'Por confirmar' })).not.toBeOnTheScreen());
    });

    it('un fallo al pedir las fechas pendientes da el error de carga de la lista', async () => {
      apiFalsa(respuestaJson, { pendientes: pendientes(salario) });
      const delApi = global.fetch;
      // Inicio ya cargó con lo que contesta el API; la lista de movimientos es la que no puede pedir las fechas.
      let falla = false;
      global.fetch = jest.fn(async (url: string, init: RequestInit) =>
        falla && String(url).includes('pendientes') ? respuestaJson(500, { error: 'interno' }) : delApi(url, init),
      ) as unknown as typeof fetch;
      await render(<Navegacion />);
      await screen.findByText(INICIO);
      falla = true;
      await fireEvent.press(screen.getByRole('tab', { name: 'Movimientos' }));
      expect(await screen.findByText('No pudimos cargar tus movimientos.')).toBeOnTheScreen();
    });
  });

  describe('«Confirmar»', () => {
    it('crea el movimiento con el monto habitual, dice el aviso exacto y vuelve a pedir la lista', async () => {
      let hayPendiente = true;
      const pedidos = apiFalsa(respuestaJson, {
        pendientes: () => pendientes(...(hayPendiente ? [salario] : [])),
        publicar: () => {
          hayPendiente = false;
          return confirmado();
        },
      });
      await abrirLista();
      await fireEvent.press(await screen.findByRole('button', { name: CONFIRMAR_SALARIO }));
      expect(await screen.findByText('Listo, confirmamos tu ingreso de $1.200.000.')).toBeOnTheScreen();
      const envio = pedidos.find((p) => p.metodo === 'POST');
      expect(envio).toEqual({
        metodo: 'POST',
        ruta: '/api/v1/repeticiones/r-salario/confirmacion',
        cuerpo: '{"fecha":"2026-11-16"}',
      });
      await waitFor(() => expect(screen.queryByRole('header', { name: 'Por confirmar' })).not.toBeOnTheScreen());
      expect(pedidos.filter((p) => p.ruta === '/api/v1/repeticiones/pendientes')).toHaveLength(3);
    });

    it('ACC-004: el aviso se lee con el monto en pesos, sin «$»', async () => {
      apiFalsa(respuestaJson, { pendientes: pendientes(salario), publicar: () => confirmado() });
      await abrirLista();
      await fireEvent.press(await screen.findByRole('button', { name: CONFIRMAR_SALARIO }));
      const aviso = await screen.findByRole('alert');
      expect(aviso.props.accessibilityLabel).toBe('Listo, confirmamos tu ingreso de 1200000 pesos.');
      expect(screen.getByText('Listo, confirmamos tu ingreso de $1.200.000.')).toBeOnTheScreen();
    });

    it('un gasto dice «Listo, confirmamos tu gasto de …»', async () => {
      apiFalsa(respuestaJson, { pendientes: pendientes(energia), publicar: () => confirmado('12000000', 'gasto') });
      await abrirLista();
      await fireEvent.press(await screen.findByRole('button', { name: /^Confirmar Servicios públicos/ }));
      expect(await screen.findByText('Listo, confirmamos tu gasto de $120.000.')).toBeOnTheScreen();
    });

    it('mientras guarda no se toca dos veces', async () => {
      let soltar: (r: Response) => void = () => undefined;
      const pedidos = apiFalsa(respuestaJson, {
        pendientes: pendientes(salario),
        publicar: () => new Promise<Response>((resolver) => (soltar = resolver)),
      });
      await abrirLista();
      const boton = await screen.findByRole('button', { name: CONFIRMAR_SALARIO });
      await fireEvent.press(boton);
      await fireEvent.press(screen.getByRole('button', { name: CONFIRMAR_SALARIO }));
      comprobarOcupado({ name: CONFIRMAR_SALARIO });
      soltar(confirmado());
      await screen.findByText('Listo, confirmamos tu ingreso de $1.200.000.');
      expect(pedidos.filter((p) => p.metodo === 'POST')).toHaveLength(1);
    });

    // Bug 303 (231.3): al confirmar, la fila desaparece al recargar y Android le quitaba el foco a TalkBack, que saltaba a
    // «Navegar hacia arriba». El foco va a un lugar fijo.
    it('ACC-004 (bug 303, 231.3): al confirmar, el foco va al título «Por confirmar», que sigue ahí, y no a la fila que se va', async () => {
      let confirmada = false;
      apiFalsa(respuestaJson, {
        pendientes: () => pendientes(...(confirmada ? [energia] : [energia, salario])),
        publicar: () => {
          confirmada = true;
          return confirmado();
        },
      });
      await abrirLista();
      limpiarAnuncios();
      await fireEvent.press(await screen.findByRole('button', { name: CONFIRMAR_SALARIO }));
      expect(await screen.findByText('Listo, confirmamos tu ingreso de $1.200.000.')).toBeOnTheScreen();
      await waitFor(() => expect(enfocada()).toEqual({ rol: 'header', nombre: 'Por confirmar' }));
      await waitFor(() => expect(screen.queryByRole('button', { name: CONFIRMAR_SALARIO })).not.toBeOnTheScreen());
      expect(focosDeTalkBack()).toHaveLength(1);
    });

    it('ACC-004 (bug 303): al confirmar la última fecha, la tarjeta se va y el foco queda en «Periodo», el primer control de la lista', async () => {
      let hayPendiente = true;
      apiFalsa(respuestaJson, {
        lista: listado({ movimientos: [gastoDeAyer] }),
        pendientes: () => pendientes(...(hayPendiente ? [salario] : [])),
        publicar: () => {
          hayPendiente = false;
          return confirmado();
        },
      });
      await abrirLista();
      limpiarAnuncios();
      await fireEvent.press(await screen.findByRole('button', { name: CONFIRMAR_SALARIO }));
      await waitFor(() => expect(screen.queryByRole('header', { name: 'Por confirmar' })).not.toBeOnTheScreen());
      await waitFor(() => expect(enfocada()).toEqual({ rol: undefined, nombre: 'Periodo' }));
    });

    it('un error deja la fila como estaba y dice «No pudimos confirmar el movimiento.»', async () => {
      const pedidos = apiFalsa(respuestaJson, {
        pendientes: pendientes(salario),
        publicar: () => respuestaJson(500, { error: 'interno' }),
      });
      await abrirLista();
      await fireEvent.press(await screen.findByRole('button', { name: CONFIRMAR_SALARIO }));
      expect(await screen.findByText('No pudimos confirmar el movimiento.')).toBeOnTheScreen();
      expect(screen.getByText('Sigue por confirmar. Intenta de nuevo.')).toBeOnTheScreen();
      expect(screen.getByRole('button', { name: CONFIRMAR_SALARIO })).toBeOnTheScreen();
      expect(pedidos.filter((p) => p.ruta === '/api/v1/repeticiones/pendientes')).toHaveLength(2);
    });

    it('sin conexión dice el aviso de siempre', async () => {
      apiFalsa(respuestaJson, {
        pendientes: pendientes(salario),
        publicar: () => Promise.reject(new Error('sin red')),
      });
      await abrirLista();
      await fireEvent.press(await screen.findByRole('button', { name: CONFIRMAR_SALARIO }));
      expect(
        await screen.findByText('Sin conexión. Intenta de nuevo cuando vuelvas a tener internet.'),
      ).toBeOnTheScreen();
    });

    it('un 409 pide la lista otra vez y dice el error', async () => {
      const pedidos = apiFalsa(respuestaJson, {
        pendientes: pendientes(salario),
        publicar: () => respuestaJson(409, { error: 'fecha_no_pendiente' }),
      });
      await abrirLista();
      await fireEvent.press(await screen.findByRole('button', { name: CONFIRMAR_SALARIO }));
      expect(await screen.findByText('No pudimos confirmar el movimiento.')).toBeOnTheScreen();
      await waitFor(() => expect(pedidos.filter((p) => p.ruta === '/api/v1/repeticiones/pendientes')).toHaveLength(3));
    });

    it('un 401 lleva a PN-60', async () => {
      apiFalsa(respuestaJson, {
        pendientes: pendientes(salario),
        publicar: () => respuestaJson(401, { error: 'sin_sesion' }),
      });
      await abrirLista();
      await fireEvent.press(await screen.findByRole('button', { name: CONFIRMAR_SALARIO }));
      expect(await screen.findByText('Tu sesión se cerró', { exact: false })).toBeOnTheScreen();
    });
  });

  describe('«Más»', () => {
    async function abrirMas() {
      await fireEvent.press(await screen.findByRole('button', { name: MAS_SALARIO }));
      return screen.findByRole('header', { name: 'Salario · 16 de noviembre de 2026' });
    }

    it('abre la hoja con «Cambiar el monto» y «No pasó», y «Cerrar» la cierra', async () => {
      apiFalsa(respuestaJson, { pendientes: pendientes(salario) });
      await abrirLista();
      await abrirMas();
      expect(screen.getByRole('button', { name: 'Cambiar el monto' })).toBeOnTheScreen();
      expect(screen.getByRole('button', { name: 'No pasó' })).toBeOnTheScreen();
      await fireEvent.press(screen.getByRole('button', { name: 'Cerrar' }));
      await waitFor(() => expect(screen.queryByRole('button', { name: 'Cambiar el monto' })).not.toBeOnTheScreen());
    });

    it('«Cambiar el monto»: pregunta «¿Cuánto llegó?» con el habitual escrito y confirma con el monto nuevo', async () => {
      let hayPendiente = true;
      const pedidos = apiFalsa(respuestaJson, {
        pendientes: () => pendientes(...(hayPendiente ? [salario] : [])),
        publicar: () => {
          hayPendiente = false;
          return confirmado('110000000');
        },
      });
      await abrirLista();
      await abrirMas();
      await fireEvent.press(screen.getByRole('button', { name: 'Cambiar el monto' }));
      expect(await screen.findByRole('header', { name: '¿Cuánto llegó?' })).toBeOnTheScreen();
      const monto = campo('Monto en pesos');
      // ACC-004, opción A: el «$» es un prefijo fuera del campo.
      expect(monto.props.value).toBe('1.200.000');
      expect(screen.getByText('$')).toBeOnTheScreen();
      expect(screen.getByText('Este cambio es solo para esta fecha. Las demás siguen igual.')).toBeOnTheScreen();
      await fireEvent.changeText(monto, '1.100.000');
      await fireEvent.press(screen.getByRole('button', { name: 'Confirmar' }));
      expect(await screen.findByText('Listo, confirmamos tu ingreso de $1.100.000.')).toBeOnTheScreen();
      expect(pedidos.find((p) => p.metodo === 'POST')).toEqual({
        metodo: 'POST',
        ruta: '/api/v1/repeticiones/r-salario/confirmacion',
        cuerpo: '{"fecha":"2026-11-16","monto_centavos":110000000}',
      });
      await waitFor(() => expect(quizasCampo('Monto en pesos')).not.toBeOnTheScreen());
    });

    it('un gasto pregunta «¿Cuánto pagaste?»', async () => {
      apiFalsa(respuestaJson, { pendientes: pendientes(energia) });
      await abrirLista();
      await fireEvent.press(await screen.findByRole('button', { name: /^Más opciones de Servicios públicos/ }));
      await fireEvent.press(await screen.findByRole('button', { name: 'Cambiar el monto' }));
      expect(await screen.findByRole('header', { name: '¿Cuánto pagaste?' })).toBeOnTheScreen();
    });

    it('un monto que no se lee da el error de E14-PPN 3.1 y no manda nada; al salir del campo lo formatea', async () => {
      const pedidos = apiFalsa(respuestaJson, { pendientes: pendientes(salario) });
      await abrirLista();
      await abrirMas();
      await fireEvent.press(screen.getByRole('button', { name: 'Cambiar el monto' }));
      const monto = await buscarCampo('Monto en pesos');
      await fireEvent.changeText(monto, '');
      await fireEvent.press(screen.getByRole('button', { name: 'Confirmar' }));
      expect(await screen.findByText('Falta el monto.')).toBeOnTheScreen();
      expect(pedidos.some((p) => p.metodo === 'POST')).toBe(false);
      await fireEvent(campo('Monto en pesos'), 'focus');
      await fireEvent.changeText(campo('Monto en pesos'), '45000');
      await fireEvent(campo('Monto en pesos'), 'blur');
      expect(campo('Monto en pesos').props.value).toBe('45.000');
      await fireEvent(campo('Monto en pesos'), 'focus');
      expect(campo('Monto en pesos').props.value).toBe('45000');
      await fireEvent.changeText(campo('Monto en pesos'), 'abc');
      await fireEvent(campo('Monto en pesos'), 'blur');
      expect(campo('Monto en pesos').props.value).toBe('abc');
    });

    it('«Ahora no» cierra la hoja del monto sin mandar nada', async () => {
      const pedidos = apiFalsa(respuestaJson, { pendientes: pendientes(salario) });
      await abrirLista();
      await abrirMas();
      await fireEvent.press(screen.getByRole('button', { name: 'Cambiar el monto' }));
      await fireEvent.press(await screen.findByRole('button', { name: 'Ahora no' }));
      await waitFor(() => expect(quizasCampo('Monto en pesos')).not.toBeOnTheScreen());
      expect(pedidos.some((p) => p.metodo === 'POST')).toBe(false);
    });

    it('«No pasó» pide confirmar en su hoja, guarda la fecha omitida y dice «Listo, ya no contamos esa fecha.»', async () => {
      let hayPendiente = true;
      const pedidos = apiFalsa(respuestaJson, {
        pendientes: () => pendientes(...(hayPendiente ? [salario] : [])),
        publicar: () => {
          hayPendiente = false;
          return respuestaJson(204);
        },
      });
      await abrirLista();
      await abrirMas();
      await fireEvent.press(screen.getByRole('button', { name: 'No pasó' }));
      expect(await screen.findByRole('header', { name: '¿Esta fecha no pasó?' })).toBeOnTheScreen();
      expect(
        screen.getByText(
          'Dejamos de contarla en tu simulación. Las demás fechas siguen igual. Si después pasó, la registras a mano.',
        ),
      ).toBeOnTheScreen();
      // El botón «No pasó» de la hoja es el único que queda a la vista (la hoja «Más» se cerró).
      await fireEvent.press(screen.getByRole('button', { name: 'No pasó' }));
      expect(await screen.findByText('Listo, ya no contamos esa fecha.')).toBeOnTheScreen();
      expect(pedidos.find((p) => p.metodo === 'POST')).toEqual({
        metodo: 'POST',
        ruta: '/api/v1/repeticiones/r-salario/omision',
        cuerpo: '{"fecha":"2026-11-16"}',
      });
      await waitFor(() => expect(screen.queryByRole('header', { name: 'Por confirmar' })).not.toBeOnTheScreen());
    });

    it('«Cambiar el monto» → «Confirmar»: mientras guarda queda ocupado, un segundo toque no manda nada (bug 303)', async () => {
      let soltar: (r: Response) => void = () => undefined;
      const pedidos = apiFalsa(respuestaJson, {
        pendientes: pendientes(salario),
        publicar: () => new Promise<Response>((resolver) => (soltar = resolver)),
      });
      await abrirLista();
      await abrirMas();
      await fireEvent.press(screen.getByRole('button', { name: 'Cambiar el monto' }));
      await screen.findByRole('header', { name: '¿Cuánto llegó?' });
      await fireEvent.press(screen.getByRole('button', { name: 'Confirmar' }));
      await fireEvent.press(screen.getByRole('button', { name: 'Confirmar', busy: true }));
      comprobarOcupado({ name: 'Confirmar' });
      soltar(confirmado());
      await screen.findByText('Listo, confirmamos tu ingreso de $1.200.000.');
      expect(pedidos.filter((p) => p.metodo === 'POST')).toHaveLength(1);
    });

    it('«No pasó» de su hoja: mientras guarda queda ocupado, un segundo toque no manda nada (bug 303)', async () => {
      let soltar: (r: Response) => void = () => undefined;
      const pedidos = apiFalsa(respuestaJson, {
        pendientes: pendientes(salario),
        publicar: () => new Promise<Response>((resolver) => (soltar = resolver)),
      });
      await abrirLista();
      await abrirMas();
      await fireEvent.press(screen.getByRole('button', { name: 'No pasó' }));
      await screen.findByRole('header', { name: '¿Esta fecha no pasó?' });
      await fireEvent.press(screen.getByRole('button', { name: 'No pasó' }));
      await fireEvent.press(screen.getByRole('button', { name: 'No pasó', busy: true }));
      comprobarOcupado({ name: 'No pasó' });
      soltar(respuestaJson(204));
      await screen.findByText('Listo, ya no contamos esa fecha.');
      expect(pedidos.filter((p) => p.metodo === 'POST')).toHaveLength(1);
    });

    // Bug 303 (E14-SDD v2.5, 5.12): con la hoja saliendo, Android todavía tiene su ventana encima y el foco se perdía.
    it('ACC-004 (bug 303): «Cambiar el monto» → «Confirmar»: el foco no se pide mientras la hoja se cierra, y llega al título cuando termina', async () => {
      animacionesAMano();
      let confirmada = false;
      apiFalsa(respuestaJson, {
        pendientes: () => pendientes(...(confirmada ? [energia] : [energia, salario])),
        publicar: () => {
          confirmada = true;
          return confirmado();
        },
      });
      await abrirLista();
      await abrirMas();
      await fireEvent.press(screen.getByRole('button', { name: 'Cambiar el monto' }));
      await screen.findByRole('header', { name: '¿Cuánto llegó?' });
      limpiarAnuncios();
      await fireEvent.press(screen.getByRole('button', { name: 'Confirmar' }));
      await screen.findByText('Listo, confirmamos tu ingreso de $1.200.000.');
      expect(screen.getByRole('header', { name: '¿Cuánto llegó?' })).toBeOnTheScreen();
      await new Promise((listo) => setTimeout(listo, 100));
      expect(focosDeTalkBack()).toEqual([]);
      await terminarAnimaciones();
      await waitFor(() => expect(enfocada()).toEqual({ rol: 'header', nombre: 'Por confirmar' }));
    });

    // Verificación del 2026-11-17: con la última fecha, `Movimientos` quita toda la sección con su hoja saliendo. La hoja
    // se va sin terminar su animación: no puede quedar contada como en pantalla, ni ocultar la pantalla a TalkBack, y el
    // foco llega una sola vez a «Periodo».
    it('ACC-004 (bug 303): «Cambiar el monto» → «Confirmar» con la última fecha: la hoja se va con la sección, el foco llega a «Periodo» y la pantalla no queda oculta', async () => {
      animacionesAMano();
      let hayPendiente = true;
      apiFalsa(respuestaJson, {
        lista: listado({ movimientos: [gastoDeAyer] }),
        pendientes: () => pendientes(...(hayPendiente ? [salario] : [])),
        publicar: () => {
          hayPendiente = false;
          return confirmado();
        },
      });
      await abrirLista();
      await abrirMas();
      await fireEvent.press(screen.getByRole('button', { name: 'Cambiar el monto' }));
      await screen.findByRole('header', { name: '¿Cuánto llegó?' });
      await terminarAnimaciones();
      limpiarAnuncios();
      await fireEvent.press(screen.getByRole('button', { name: 'Confirmar' }));
      await waitFor(() => expect(screen.queryByRole('header', { name: 'Por confirmar' })).not.toBeOnTheScreen());

      await waitFor(() => expect(enfocada()).toEqual({ rol: undefined, nombre: 'Periodo' }));
      expect(screen.queryByRole('header', { name: '¿Cuánto llegó?' })).not.toBeOnTheScreen();
      expect(focosDeTalkBack()).toHaveLength(1);
      await terminarAnimaciones();
      expect(focosDeTalkBack()).toHaveLength(1);
      const ocultosConElFiltro = screen.container.queryAll(
        (vista) =>
          vista.props.importantForAccessibility === 'no-hide-descendants' &&
          vista.queryAll((hijo) => hijo.props.accessibilityLabel === 'Periodo').length > 0,
      );
      expect(ocultosConElFiltro.length).toBe(0);
    });

    it('«Ahora no» en la hoja «No pasó» no manda nada', async () => {
      const pedidos = apiFalsa(respuestaJson, { pendientes: pendientes(salario) });
      await abrirLista();
      await abrirMas();
      await fireEvent.press(screen.getByRole('button', { name: 'No pasó' }));
      await fireEvent.press(await screen.findByRole('button', { name: 'Ahora no' }));
      await waitFor(() => expect(screen.queryByRole('header', { name: '¿Esta fecha no pasó?' })).not.toBeOnTheScreen());
      expect(pedidos.some((p) => p.metodo === 'POST')).toBe(false);
    });

    it('un error al marcar «No pasó» dice «No pudimos guardar el cambio.» y la fila sigue', async () => {
      apiFalsa(respuestaJson, {
        pendientes: pendientes(salario),
        publicar: () => respuestaJson(500, { error: 'interno' }),
      });
      await abrirLista();
      await abrirMas();
      await fireEvent.press(screen.getByRole('button', { name: 'No pasó' }));
      await fireEvent.press(await screen.findByRole('button', { name: 'No pasó' }));
      expect(await screen.findByText('No pudimos guardar el cambio.')).toBeOnTheScreen();
      expect(screen.getByText('Sigue por confirmar. Intenta de nuevo.')).toBeOnTheScreen();
      expect(screen.queryByRole('header', { name: '¿Esta fecha no pasó?' })).not.toBeOnTheScreen();
      expect(screen.getByRole('button', { name: CONFIRMAR_SALARIO })).toBeOnTheScreen();
    });

    it('«Confirmar todos» abre su pantalla con la barra y su título', async () => {
      apiFalsa(respuestaJson, { pendientes: pendientes(energia, salario) });
      await abrirLista();
      await fireEvent.press(await screen.findByRole('button', { name: 'Confirmar todos' }));
      expect(await screen.findByText('2 de 2 marcados')).toBeOnTheScreen();
      expect(
        within(screen.getByRole('button', { name: 'Guardar 2 movimientos' })).getByText('Guardar 2 movimientos'),
      ).toBeOnTheScreen();
    });
  });
});
