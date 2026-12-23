import { fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { StyleSheet } from 'react-native';
import { reiniciarBorrador } from '../../src/borradorDeRegistro';
import { Navegacion } from '../../src/navegacion/Navegacion';
import { atras, instalarAtras } from '../ayudas/atras';
import { respuestaJson } from '../ayudas/fetchFalso';
import { apiFalsa, BASE, energia, movimiento, pendiente, pendientes } from '../ayudas/movimientosFalsos';
import { franja, pulso } from '../ayudas/pulsoFalso';
import { fijarHoy } from '../ayudas/reloj';
import type { crearSecureStoreFalso } from '../ayudas/secureStoreFalso';

jest.mock('expo-secure-store', () => jest.requireActual('../ayudas/secureStoreFalso').crearSecureStoreFalso());
const almacen = jest.requireMock('expo-secure-store') as ReturnType<typeof crearSecureStoreFalso>;

const PN71 = 'Este es tu primer ingreso.';
const conGastos = pulso({
  categorias: [
    franja('Arriendo o cuota de vivienda', '65000000'),
    franja('Alimentación', '12000000'),
    franja('Transporte', '4000000'),
    franja('Otras', '4000000', true),
  ],
});

// Hoy es el 14 de diciembre de 2026, a las 10 a. m. en Colombia.
async function abrir(opciones: Parameters<typeof apiFalsa>[1] = {}) {
  const pedidos = apiFalsa(respuestaJson, { pulso: conGastos, ...opciones });
  await render(<Navegacion />);
  return pedidos;
}

describe('Inicio, la primera pantalla de quien entra (E14-PPN 4.1 y 4.1.2)', () => {
  beforeEach(() => {
    instalarAtras();
    fijarHoy(new Date('2026-12-14T15:00:00Z'));
    process.env.EXPO_PUBLIC_URL_API = BASE;
    almacen.guardado.clear();
    almacen.guardado.set('sesion', 'tk-activa');
    reiniciarBorrador();
  });
  afterEach(() => jest.useRealTimers());

  it('con la sesión guardada es la primera pantalla, no PN-71, y pide la cuenta, el pulso y lo por confirmar', async () => {
    const pedidos = await abrir();
    expect(await screen.findByText('Tu plata este mes')).toBeOnTheScreen();
    expect(screen.queryByText(PN71)).not.toBeOnTheScreen();
    expect(pedidos.map((p) => `${p.metodo} ${p.ruta}`).sort()).toEqual([
      'GET /api/v1/cuenta',
      'GET /api/v1/pulso',
      'GET /api/v1/repeticiones/pendientes',
    ]);
    // Es la única pantalla de la pila: el Atrás sale de la app.
    expect(await atras()).toBe(false);
  });

  it('el título es el mes de hoy en Colombia, también a las 10 p. m. del 31 de diciembre, cuando en UTC ya es enero', async () => {
    jest.setSystemTime(new Date('2027-01-01T03:00:00Z'));
    apiFalsa(respuestaJson, { pulso: () => new Promise<Response>(() => undefined) as unknown as Response });
    await render(<Navegacion />);
    expect(await screen.findByRole('header', { name: 'Diciembre' })).toBeOnTheScreen();
  });

  it('el saludo lleva solo el primer nombre del nombre guardado', async () => {
    await abrir();
    expect(await screen.findByText('Hola, Laura')).toBeOnTheScreen();
    expect(screen.queryByText(/Gómez/)).not.toBeOnTheScreen();
  });

  it('si la cuenta no contesta no hay saludo, y el pulso se ve igual', async () => {
    await abrir({ cuenta: () => respuestaJson(500, { error: 'interno' }) });
    expect(await screen.findByText('Te quedan $350.000')).toBeOnTheScreen();
    expect(screen.queryByText(/Hola,/)).not.toBeOnTheScreen();
  });

  describe('el pulso del mes', () => {
    it('con saldo dice «Te quedan», con el detalle sin presupuesto y sin nada de faltante', async () => {
      await abrir();
      expect(await screen.findByText('Te quedan $350.000')).toBeOnTheScreen();
      expect(
        screen.getByText('Cuenta lo que entró y salió en diciembre. No incluye lo que tenías antes.'),
      ).toBeOnTheScreen();
      expect(screen.queryByText(/Te faltan/)).not.toBeOnTheScreen();
      // El lector de pantalla dice los pesos, no «$».
      expect(screen.getByLabelText('Te quedan 350000 pesos')).toBeOnTheScreen();
    });

    it('con faltante dice «Te faltan», con el detalle con presupuesto, y no hay otra cifra de saldo', async () => {
      await abrir({
        pulso: pulso({ estado: 'faltan', faltan_centavos: '13000000', quedan_centavos: '0', con_presupuesto: true }),
      });
      expect(await screen.findByText('Te faltan $130.000')).toBeOnTheScreen();
      expect(
        screen.getByText(
          'Cuenta lo que entró y salió en diciembre y lo que falta de tu presupuesto. No incluye lo que tenías antes.',
        ),
      ).toBeOnTheScreen();
      expect(screen.queryByText(/Te quedan/)).not.toBeOnTheScreen();
      expect(screen.queryByText(/Ver por qué/)).not.toBeOnTheScreen();
    });

    it('con balance 0 dice «Te quedan $0»', async () => {
      await abrir({ pulso: pulso({ quedan_centavos: '0' }) });
      expect(await screen.findByText('Te quedan $0')).toBeOnTheScreen();
    });

    it('en la cuenta de un menor (sin presupuesto) el detalle no habla de presupuesto', async () => {
      await abrir({ pulso: pulso({ con_presupuesto: false, quedan_centavos: '2500000' }) });
      expect(await screen.findByText('Te quedan $25.000')).toBeOnTheScreen();
      expect(screen.queryByText(/presupuesto/)).not.toBeOnTheScreen();
    });

    it('muestra los centavos exactos de un entero de 64 bits', async () => {
      await abrir({ pulso: pulso({ quedan_centavos: '9223372036854775807' }) });
      expect(await screen.findByText('Te quedan $92.233.720.368.547.758,07')).toBeOnTheScreen();
    });

    it('sin ningún movimiento: «Todavía no hay movimientos», sin pulso ni barra', async () => {
      await abrir({ pulso: pulso({ con_movimientos: false }) });
      expect(await screen.findByText('Todavía no hay movimientos')).toBeOnTheScreen();
      expect(screen.getByText('Registra el primero y aquí verás cómo va el mes.')).toBeOnTheScreen();
      expect(screen.queryByText('Tu plata este mes')).not.toBeOnTheScreen();
      expect(screen.queryByText('Lo que has gastado este mes')).not.toBeOnTheScreen();
    });
  });

  describe('«Lo que has gastado este mes»', () => {
    it('muestra el total como texto y la barra por lugar, de mayor a menor, con «Otras» al final y sin leyenda', async () => {
      await abrir();
      expect(await screen.findByText('Lo que has gastado este mes')).toBeOnTheScreen();
      expect(screen.getByText('$850.000')).toBeOnTheScreen();
      const franjas = screen.getAllByTestId(/^franja-/, { hidden: true });
      expect(franjas.map((f) => f.props.testID)).toEqual(['franja-1', 'franja-2', 'franja-3', 'franja-otras']);
      expect(franjas.map((f) => StyleSheet.flatten(f.props.style).flexGrow)).toEqual([764, 141, 47, 47]);
      expect(screen.queryByText('Alimentación')).not.toBeOnTheScreen();
    });

    it('sin gastos lo dice y no dibuja la barra', async () => {
      await abrir({ pulso: pulso({ categorias: [] }) });
      expect(await screen.findByText('Este mes todavía no registras gastos.')).toBeOnTheScreen();
      expect(screen.queryAllByTestId(/^franja-/, { hidden: true })).toHaveLength(0);
    });
  });

  describe('«Por confirmar»', () => {
    it('con fechas que ya llegaron va entre el pulso y lo gastado', async () => {
      await abrir({ pendientes: pendientes(energia, pendiente()) });
      expect(await screen.findByText('Confirmar todos')).toBeOnTheScreen();
      const titulos = screen
        .getAllByRole('header')
        .map((h) => h.props.children)
        .flat()
        .filter((t) => ['Tu plata este mes', 'Por confirmar', 'Lo que has gastado este mes'].includes(t));
      expect(titulos).toEqual(['Tu plata este mes', 'Por confirmar', 'Lo que has gastado este mes']);
    });

    it('«Confirmar» registra la fecha, dice el aviso y vuelve a pedir el pulso y lo por confirmar', async () => {
      let hayPendiente = true;
      let quedan = '35000000';
      const pedidos = await abrir({
        pendientes: () => pendientes(...(hayPendiente ? [pendiente()] : [])),
        pulso: () => respuestaJson(200, pulso({ quedan_centavos: quedan })),
        publicar: () => {
          hayPendiente = false;
          quedan = '155000000';
          return respuestaJson(201, movimiento({ id: 'm-nuevo', tipo: 'ingreso', monto_centavos: '120000000', categoria_id: 17 }));
        },
      });
      await fireEvent.press(
        await screen.findByRole('button', { name: 'Confirmar Salario de 1200000 pesos del 16 de noviembre de 2026' }),
      );
      expect(await screen.findByText('Listo, confirmamos tu ingreso de $1.200.000.')).toBeOnTheScreen();
      expect(await screen.findByText('Te quedan $1.550.000')).toBeOnTheScreen();
      expect(screen.queryByText('Por confirmar')).not.toBeOnTheScreen();
      expect(pedidos.filter((p) => p.ruta === '/api/v1/pulso')).toHaveLength(2);
    });

    it('«Confirmar todos» abre su pantalla sobre Inicio y, al guardar, lleva a Movimientos con el aviso (como la web); el Atrás vuelve a Inicio', async () => {
      await abrir({
        pendientes: pendientes(energia, pendiente()),
        publicar: () =>
          respuestaJson(200, { movimientos: [], omitidas: [], siguen_pendientes: 0, resumen: { guardados: 2, omitidas: 0 } }),
      });
      await fireEvent.press(await screen.findByRole('button', { name: 'Confirmar todos' }));
      await fireEvent.press(await screen.findByRole('button', { name: 'Guardar 2 movimientos' }));
      expect(await screen.findByText('Listo, guardamos 2 movimientos.')).toBeOnTheScreen();
      expect(await screen.findByRole('button', { name: 'Registrar' })).toBeOnTheScreen();
      expect(await atras()).toBe(true);
      expect(await screen.findByText('Tu plata este mes')).toBeOnTheScreen();
      expect(await atras()).toBe(false);
    });

    it('sin fechas por confirmar no hay sección', async () => {
      await abrir();
      await screen.findByText('Tu plata este mes');
      expect(screen.queryByText('Por confirmar')).not.toBeOnTheScreen();
    });
  });

  describe('si el API niega el paso o falla', () => {
    it('un 401 lleva a PN-60 con «Tu sesión se cerró» y borra el token', async () => {
      await abrir({ pulso: () => respuestaJson(401, { error: 'sin_sesion' }) });
      expect(await screen.findByText('Tu sesión se cerró. Entra de nuevo.')).toBeOnTheScreen();
      expect(screen.getByRole('header', { name: 'Inicia sesión' })).toBeOnTheScreen();
      expect(almacen.guardado.has('sesion')).toBe(false);
    });

    it('una cuenta sin autorización llega a PN-63', async () => {
      await abrir({ pulso: () => respuestaJson(403, { error: 'autorizacion_pendiente' }) });
      expect(await screen.findByRole('header', { name: 'Cómo cuidamos tus datos' })).toBeOnTheScreen();
    });

    it('un error del servidor muestra el aviso de carga y «Intentar de nuevo» vuelve a pedir', async () => {
      let falla = true;
      await abrir({ pulso: () => (falla ? respuestaJson(500, { error: 'interno' }) : respuestaJson(200, conGastos)) });
      expect(await screen.findByText('No pudimos cargar el resumen.')).toBeOnTheScreen();
      expect(screen.getByText('Tus datos están a salvo. Intenta de nuevo.')).toBeOnTheScreen();
      expect(screen.queryByText('Tu plata este mes')).not.toBeOnTheScreen();
      falla = false;
      await fireEvent.press(screen.getByRole('button', { name: 'Intentar de nuevo' }));
      expect(await screen.findByText('Te quedan $350.000')).toBeOnTheScreen();
      expect(screen.queryByText('No pudimos cargar el resumen.')).not.toBeOnTheScreen();
    });

    describe('sin red al volver, con el resumen ya cargado', () => {
      const SIN_CONEXION = 'Sin conexión. Intenta de nuevo cuando vuelvas a tener internet.';
      const sinRed = () => Promise.reject(new TypeError('Network request failed')) as unknown as Response;

      // Carga el resumen, va a Movimientos, se va la red y vuelve a Inicio.
      async function volverSinRed(estadoDeLaRed: { conRed: boolean; quedan: string }) {
        const pedidos = await abrir({
          pulso: () => (estadoDeLaRed.conRed ? respuestaJson(200, pulso({ quedan_centavos: estadoDeLaRed.quedan })) : sinRed()),
        });
        expect(await screen.findByText('Te quedan $350.000')).toBeOnTheScreen();
        await fireEvent.press(screen.getByRole('tab', { name: 'Movimientos' }));
        await screen.findByRole('button', { name: 'Registrar' });
        estadoDeLaRed.conRed = false;
        expect(await atras()).toBe(true);
        expect(await screen.findByText(SIN_CONEXION)).toBeOnTheScreen();
        return pedidos;
      }
      const pedidosDelPulso = (pedidos: { ruta: string }[]) => pedidos.filter((p) => p.ruta === '/api/v1/pulso').length;

      it('el resumen sigue a la vista, con el aviso «Sin conexión» y «Intentar de nuevo»', async () => {
        await volverSinRed({ conRed: true, quedan: '35000000' });
        expect(screen.getByText('Te quedan $350.000')).toBeOnTheScreen();
        expect(screen.getByText('Lo que has gastado este mes')).toBeOnTheScreen();
        expect(screen.getByRole('button', { name: 'Intentar de nuevo' })).toBeOnTheScreen();
      });

      it('con la red de vuelta, «Intentar de nuevo» quita el aviso y muestra el resumen al día', async () => {
        const red = { conRed: true, quedan: '35000000' };
        await volverSinRed(red);
        red.conRed = true;
        red.quedan = '30000000';
        await fireEvent.press(screen.getByRole('button', { name: 'Intentar de nuevo' }));
        expect(await screen.findByText('Te quedan $300.000')).toBeOnTheScreen();
        expect(screen.queryByText(SIN_CONEXION)).not.toBeOnTheScreen();
        expect(screen.queryByRole('button', { name: 'Intentar de nuevo' })).not.toBeOnTheScreen();
      });

      it('todavía sin red, «Intentar de nuevo» vuelve a pedir y el resumen no se va', async () => {
        const pedidos = await volverSinRed({ conRed: true, quedan: '35000000' });
        const antes = pedidosDelPulso(pedidos);
        await fireEvent.press(screen.getByRole('button', { name: 'Intentar de nuevo' }));
        expect(screen.getByText('Te quedan $350.000')).toBeOnTheScreen();
        await waitFor(() => expect(pedidosDelPulso(pedidos)).toBe(antes + 1));
        expect(await screen.findByText(SIN_CONEXION)).toBeOnTheScreen();
        expect(screen.getByText('Te quedan $350.000')).toBeOnTheScreen();
        expect(screen.getByRole('button', { name: 'Intentar de nuevo' })).toBeOnTheScreen();
      });

      it('sin nada cargado antes, sin red se ve solo el aviso y «Intentar de nuevo», como hasta ahora', async () => {
        await abrir({ pulso: sinRed });
        expect(await screen.findByText(SIN_CONEXION)).toBeOnTheScreen();
        expect(screen.getByRole('button', { name: 'Intentar de nuevo' })).toBeOnTheScreen();
        expect(screen.queryByText('Tu plata este mes')).not.toBeOnTheScreen();
      });

      it('con el resumen cargado, un 401 al volver lleva a PN-60, como hasta ahora', async () => {
        let sesion = true;
        await abrir({
          pulso: () => (sesion ? respuestaJson(200, conGastos) : respuestaJson(401, { error: 'sin_sesion' })),
        });
        expect(await screen.findByText('Te quedan $350.000')).toBeOnTheScreen();
        await fireEvent.press(screen.getByRole('tab', { name: 'Movimientos' }));
        await screen.findByRole('button', { name: 'Registrar' });
        sesion = false;
        await atras();
        expect(await screen.findByText('Tu sesión se cerró. Entra de nuevo.')).toBeOnTheScreen();
        expect(screen.getByRole('header', { name: 'Inicia sesión' })).toBeOnTheScreen();
        expect(almacen.guardado.has('sesion')).toBe(false);
      });
    });
  });

  describe('la navegación', () => {
    it('Inicio va primero y seleccionado en la navegación inferior', async () => {
      await abrir();
      await screen.findByText('Tu plata este mes');
      const destinos = screen.getAllByRole('tab');
      ['Inicio', 'Movimientos', 'Presupuesto'].forEach((nombre, i) => expect(destinos[i]).toHaveTextContent(nombre));
      expect(destinos[0]).toBeSelected();
    });

    it('en Inicio no hay «Registrar» fijo; Movimientos sí lo conserva', async () => {
      await abrir();
      await screen.findByText('Tu plata este mes');
      expect(screen.queryByRole('button', { name: 'Registrar' })).not.toBeOnTheScreen();
      await fireEvent.press(screen.getByRole('tab', { name: 'Movimientos' }));
      expect(await screen.findByRole('button', { name: 'Registrar' })).toBeOnTheScreen();
      await fireEvent.press(screen.getByRole('button', { name: 'Registrar' }));
      expect(await screen.findByRole('button', { name: 'Guardar' })).toBeOnTheScreen();
    });

    it('al volver de otra pantalla vuelve a pedir el pulso', async () => {
      let quedan = '35000000';
      await abrir({ pulso: () => respuestaJson(200, pulso({ quedan_centavos: quedan })) });
      expect(await screen.findByText('Te quedan $350.000')).toBeOnTheScreen();
      await fireEvent.press(screen.getByRole('tab', { name: 'Movimientos' }));
      await screen.findByRole('button', { name: 'Registrar' });
      quedan = '30000000';
      expect(await atras()).toBe(true);
      expect(await screen.findByText('Te quedan $300.000')).toBeOnTheScreen();
    });

    it('«Cómo cuidamos tus datos» está en Inicio, a un toque, y abre la información de privacidad sin «Continuar»', async () => {
      await abrir();
      await fireEvent.press(await screen.findByRole('button', { name: 'Cómo cuidamos tus datos' }));
      expect(await screen.findByText('Antes de seguir, esto es lo que hacemos con tu información.')).toBeOnTheScreen();
      expect(screen.queryByRole('button', { name: 'Continuar' })).not.toBeOnTheScreen();
    });

    it('Perfil abre PN-71 como hasta ahora, con su Atrás a Inicio y su «Cerrar sesión»', async () => {
      await abrir();
      await screen.findByText('Tu plata este mes');
      await fireEvent.press(screen.getByRole('button', { name: 'Perfil' }));
      expect(await screen.findByText(PN71)).toBeOnTheScreen();
      expect(screen.getByRole('button', { name: 'Movimientos' })).toBeOnTheScreen();
      expect(screen.getByRole('button', { name: 'Presupuesto' })).toBeOnTheScreen();
      expect(screen.getByRole('button', { name: 'Cerrar sesión' })).toBeOnTheScreen();
      expect(await atras()).toBe(true);
      await waitFor(() => expect(screen.queryByText(PN71)).not.toBeOnTheScreen());
      expect(screen.getByText('Tu plata este mes')).toBeOnTheScreen();
    });
  });
});
