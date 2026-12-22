import type { crearSecureStoreFalso } from '../ayudas/secureStoreFalso';
import { instalarFetchFalso, respuestaJson } from '../ayudas/fetchFalso';
import { miCuenta } from '../../src/api/acceso';
import { leerPulso } from '../../src/api/pulso';

jest.mock('expo-secure-store', () => jest.requireActual('../ayudas/secureStoreFalso').crearSecureStoreFalso());
const almacen = jest.requireMock('expo-secure-store') as ReturnType<typeof crearSecureStoreFalso>;

describe('API del pulso y de la cuenta (Inicio)', () => {
  beforeEach(() => {
    process.env.EXPO_PUBLIC_URL_API = 'http://api.prueba:18090';
    almacen.guardado.clear();
    almacen.guardado.set('sesion', 'tk-sesion');
  });

  it('leerPulso pide GET /api/v1/pulso con el Bearer, sin cuerpo', async () => {
    const { pedidos } = instalarFetchFalso(respuestaJson(200, {}));
    expect(await leerPulso()).toMatchObject({ ok: true, estado: 200 });
    expect(pedidos[0]?.url).toBe('http://api.prueba:18090/api/v1/pulso');
    expect(pedidos[0]?.init.method).toBe('GET');
    expect(pedidos[0]?.init.body).toBeUndefined();
    expect((pedidos[0]?.init.headers as Record<string, string>).Authorization).toBe('Bearer tk-sesion');
  });

  it('los montos y los de cada franja llegan como texto: un entero de 64 bits no pasa por number', async () => {
    instalarFetchFalso(
      respuestaJson(
        200,
        '{"periodo":"2026-12","quedan_centavos":9223372036854775807,"categorias":[{"nombre":"Alimentación","gastado_centavos":9223372036854775806,"otras":false}]}',
      ),
    );
    expect(await leerPulso()).toMatchObject({
      ok: true,
      cuerpo: {
        quedan_centavos: '9223372036854775807',
        categorias: [{ gastado_centavos: '9223372036854775806' }],
      },
    });
  });

  it('un 401 llega como fallo con su código y sin sesión no queda token', async () => {
    instalarFetchFalso(respuestaJson(401, { error: 'sin_sesion' }));
    expect(await leerPulso()).toMatchObject({ ok: false, estado: 401, codigo: 'sin_sesion' });
    expect(almacen.guardado.has('sesion')).toBe(false);
  });

  it('sin conexión devuelve el fallo sin_conexion', async () => {
    instalarFetchFalso(new Error('sin red'));
    expect(await leerPulso()).toMatchObject({ ok: false, estado: 0, codigo: 'sin_conexion' });
  });

  it('miCuenta pide GET /api/v1/cuenta y trae el nombre guardado', async () => {
    const { pedidos } = instalarFetchFalso(respuestaJson(200, { nombre: 'Laura Gómez Ruiz', correo: null }));
    expect(await miCuenta()).toMatchObject({ ok: true, cuerpo: { nombre: 'Laura Gómez Ruiz' } });
    expect(pedidos[0]?.url).toBe('http://api.prueba:18090/api/v1/cuenta');
    expect(pedidos[0]?.init.method).toBe('GET');
  });
});
