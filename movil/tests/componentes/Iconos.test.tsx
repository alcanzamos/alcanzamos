import { render, screen } from '@testing-library/react-native';
import {
  IconoAtencion,
  IconoCalendario,
  IconoCerrar,
  IconoCheck,
  IconoCompartido,
  IconoHogar,
  IconoInformacion,
  IconoInicio,
  IconoLogro,
  IconoMovimientos,
  IconoOcultar,
  IconoPerfil,
  IconoPresupuesto,
  IconoPropio,
  IconoSiguiente,
  IconoVer,
} from '../../src/componentes/Iconos';

describe('Iconos (E14-SDD 5.1)', () => {
  it.each([
    ['Información', IconoInformacion],
    ['Atención', IconoAtencion],
    ['Logro', IconoLogro],
    ['Ver', IconoVer],
    ['Ocultar', IconoOcultar],
    ['Calendario', IconoCalendario],
    ['Cerrar', IconoCerrar],
    ['Check', IconoCheck],
    ['Propio', IconoPropio],
    ['Compartido', IconoCompartido],
    ['Hogar', IconoHogar],
    ['Siguiente', IconoSiguiente],
    ['Inicio', IconoInicio],
    ['Movimientos', IconoMovimientos],
    ['Presupuesto', IconoPresupuesto],
    ['Perfil', IconoPerfil],
  ])('el ícono %s se dibuja y el lector de pantalla lo salta', async (_nombre, Icono) => {
    await render(<Icono color="red" />);
    expect(screen.toJSON()).not.toBeNull();
    expect(screen.queryByRole('button')).not.toBeOnTheScreen();
    expect(JSON.stringify(screen.toJSON())).toContain('no-hide-descendants');
  });
});
