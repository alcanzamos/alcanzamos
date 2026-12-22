import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { BackHandler } from 'react-native';
import { Navegacion } from '../../src/navegacion/Navegacion';
import { instalarFetchFalso, respuestaJson } from '../ayudas/fetchFalso';
import { respuestasDeInicio } from '../ayudas/pulsoFalso';
import type { crearSecureStoreFalso } from '../ayudas/secureStoreFalso';
import { buscarCampo, campo, quizasCampo } from '../ayudas/campos';

jest.mock('expo-secure-store', () => jest.requireActual('../ayudas/secureStoreFalso').crearSecureStoreFalso());
const almacen = jest.requireMock('expo-secure-store') as ReturnType<typeof crearSecureStoreFalso>;

// El Atrás de Android: ver flujoDeCuenta.test.tsx.
const suscripciones = new Set<(evento: never) => boolean | null | undefined>();
const atras = (): boolean => [...suscripciones].reverse().some((alTocar) => alTocar(undefined as never));

const FECHA = 'el 1 de noviembre de 2026, a las 9:40 p. m.';

async function entrarConLaura() {
  await fireEvent.changeText(await buscarCampo('Correo electrónico'), 'laura@ejemplo.com');
  await fireEvent.changeText(campo('Contraseña'), 'lluvia café tren azul');
  await fireEvent.press(screen.getByRole('button', { name: 'Iniciar sesión' }));
}

describe('flujo de entrar, ver la seguridad, cambiar la contraseña y salir', () => {
  beforeEach(() => {
    suscripciones.clear();
    jest.spyOn(BackHandler, 'addEventListener').mockImplementation((_evento, alTocar) => {
      suscripciones.add(alTocar);
      return { remove: () => suscripciones.delete(alTocar) };
    });
    process.env.EXPO_PUBLIC_URL_API = 'http://api.prueba:18090';
    almacen.guardado.clear();
    jest.clearAllMocks();
  });

  it('entra, ve su último ingreso (el Atrás sale de la app), cambia la contraseña y sale', async () => {
    const { pedidos } = instalarFetchFalso(
      respuestaJson(200, { estado: 'activa', token: 'tk-laura' }),
      ...respuestasDeInicio(),
      respuestaJson(200, { ingreso_anterior: '2026-11-02T02:40:00Z' }),
      respuestaJson(200, { estado: 'contrasena_cambiada' }),
      respuestaJson(204),
    );
    await render(<Navegacion />);
    await entrarConLaura();

    // Inicio es la única pantalla: el Atrás no vuelve al formulario de entrar. Desde el Perfil se abre PN-71.
    expect(await screen.findByText('Tu plata este mes')).toBeOnTheScreen();
    await act(async () => {
      expect(atras()).toBe(false);
    });
    await fireEvent.press(screen.getByRole('button', { name: 'Perfil' }));

    // PN-71: el ingreso anterior, con el token en el Keystore y nunca en el texto.
    expect(await screen.findByText('Tu último ingreso')).toBeOnTheScreen();
    expect(screen.getByText(/Tu ingreso anterior fue el/)).toHaveTextContent(`Tu ingreso anterior fue ${FECHA}`);
    expect(almacen.guardado.get('sesion')).toBe('tk-laura');
    expect((pedidos[1]?.init.headers as Record<string, string>).Authorization).toBe('Bearer tk-laura');
    expect(pedidos[4]?.url).toBe('http://api.prueba:18090/api/v1/cuenta/seguridad');

    // PN-73 y de vuelta.
    await fireEvent.press(screen.getByRole('button', { name: 'Cambiar mi contraseña' }));
    await fireEvent.changeText(await buscarCampo('Tu contraseña de ahora'), 'lluvia café tren azul');
    await fireEvent.changeText(campo('Tu contraseña nueva'), 'otra frase de cuatro palabras');
    await fireEvent.press(screen.getByRole('button', { name: 'Guardar la contraseña' }));
    expect(await screen.findByText('Listo, cambiamos tu contraseña.')).toBeOnTheScreen();
    expect(screen.getByText('Cerramos tus otras sesiones. Esta sigue abierta.')).toBeOnTheScreen();
    expect(almacen.guardado.get('sesion')).toBe('tk-laura');

    // Cerrar sesión: DELETE, token borrado y de vuelta a PN-60 como única pantalla.
    await fireEvent.press(screen.getByRole('button', { name: 'Cerrar sesión' }));
    expect(await screen.findByRole('header', { name: 'Inicia sesión' })).toBeOnTheScreen();
    expect(pedidos[6]?.init.method).toBe('DELETE');
    expect(almacen.guardado.has('sesion')).toBe(false);
    await act(async () => {
      expect(atras()).toBe(false);
    });
  });

  it('después de cambiar la contraseña la pila es Inicio → PN-71: el Atrás vuelve a Inicio y de ahí sale de la app', async () => {
    instalarFetchFalso(
      respuestaJson(200, { estado: 'activa', token: 'tk-laura' }),
      ...respuestasDeInicio(),
      respuestaJson(200, { ingreso_anterior: '2026-11-02T02:40:00Z' }),
      respuestaJson(200, { estado: 'contrasena_cambiada' }),
      ...respuestasDeInicio(), // al volver, Inicio pide el pulso otra vez
    );
    await render(<Navegacion />);
    await entrarConLaura();
    await fireEvent.press(await screen.findByRole('button', { name: 'Perfil' }));
    await fireEvent.press(await screen.findByRole('button', { name: 'Cambiar mi contraseña' }));
    await fireEvent.changeText(await buscarCampo('Tu contraseña de ahora'), 'lluvia café tren azul');
    await fireEvent.changeText(campo('Tu contraseña nueva'), 'otra frase de cuatro palabras');
    await fireEvent.press(screen.getByRole('button', { name: 'Guardar la contraseña' }));
    expect(await screen.findByText('Listo, cambiamos tu contraseña.')).toBeOnTheScreen();
    await act(async () => {
      expect(atras()).toBe(true);
    });
    expect(await screen.findByText('Tu plata este mes')).toBeOnTheScreen();
    await act(async () => {
      expect(atras()).toBe(false);
    });
  });

  it('desde PN-73 el Atrás vuelve a PN-71', async () => {
    instalarFetchFalso(
      respuestaJson(200, { estado: 'activa', token: 'tk-laura' }),
      ...respuestasDeInicio(),
      respuestaJson(200, { ingreso_anterior: '2026-11-02T02:40:00Z' }),
    );
    await render(<Navegacion />);
    await entrarConLaura();
    await fireEvent.press(await screen.findByRole('button', { name: 'Perfil' }));
    await fireEvent.press(await screen.findByRole('button', { name: 'Cambiar mi contraseña' }));
    await buscarCampo('Tu contraseña de ahora');
    await act(async () => {
      expect(atras()).toBe(true);
    });
    await waitFor(() => expect(quizasCampo('Tu contraseña de ahora')).not.toBeOnTheScreen());
    expect(screen.getByText('Tu último ingreso')).toBeOnTheScreen();
  });

  it('una cuenta sin verificar no entra: se queda en PN-60 con «No pudimos entrar con esos datos.» y sin token (D-172)', async () => {
    instalarFetchFalso(respuestaJson(401, { error: 'credenciales_invalidas' }));
    await render(<Navegacion />);
    await entrarConLaura();
    expect(await screen.findByText('No pudimos entrar con esos datos.')).toBeOnTheScreen();
    expect(screen.getByRole('header', { name: 'Inicia sesión' })).toBeOnTheScreen();
    expect(almacen.guardado.has('sesion')).toBe(false);
  });

  it('una sesión que se vence mientras se usa lleva a PN-60 con «Tu sesión se cerró»', async () => {
    instalarFetchFalso(
      respuestaJson(200, { estado: 'activa', token: 'tk-laura' }),
      ...respuestasDeInicio(),
      respuestaJson(200, { ingreso_anterior: '2026-11-02T02:40:00Z' }),
      respuestaJson(401, { error: 'sin_sesion' }),
    );
    await render(<Navegacion />);
    await entrarConLaura();
    await fireEvent.press(await screen.findByRole('button', { name: 'Perfil' }));
    await fireEvent.press(await screen.findByRole('button', { name: 'Cambiar mi contraseña' }));
    await fireEvent.changeText(await buscarCampo('Tu contraseña de ahora'), 'x');
    await fireEvent.changeText(campo('Tu contraseña nueva'), 'y');
    await fireEvent.press(screen.getByRole('button', { name: 'Guardar la contraseña' }));
    expect(await screen.findByText('Tu sesión se cerró. Entra de nuevo.')).toBeOnTheScreen();
    expect(screen.getByRole('header', { name: 'Inicia sesión' })).toBeOnTheScreen();
    expect(almacen.guardado.has('sesion')).toBe(false);
  });

  it('«¿Olvidaste tu contraseña?» abre PN-61, que pide el enlace; Atrás vuelve a PN-60', async () => {
    const { pedidos } = instalarFetchFalso(respuestaJson(202, { estado: 'enlace_enviado' }));
    await render(<Navegacion />);
    await fireEvent.press(await screen.findByRole('button', { name: '¿Olvidaste tu contraseña?' }));
    await fireEvent.changeText(await buscarCampo('Correo electrónico'), 'laura@ejemplo.com');
    await fireEvent.press(screen.getByRole('button', { name: 'Enviar el enlace' }));
    expect(await screen.findByText('Si ese correo tiene una cuenta, te enviamos un enlace.')).toBeOnTheScreen();
    expect(pedidos[0]?.url).toBe('http://api.prueba:18090/api/v1/recuperacion');
    await act(async () => {
      expect(atras()).toBe(true);
    });
    await waitFor(() =>
      expect(screen.queryByText('Si ese correo tiene una cuenta, te enviamos un enlace.')).not.toBeOnTheScreen(),
    );
    expect(screen.getByRole('header', { name: 'Inicia sesión' })).toBeOnTheScreen();
  });
});
