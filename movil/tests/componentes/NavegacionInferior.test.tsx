import { fireEvent, render, screen } from '@testing-library/react-native';
import { NavegacionInferior } from '../../src/componentes/NavegacionInferior';
import { navegacionFalsa } from '../ayudas/pantalla';

const nav = () => navegacionFalsa() as unknown as Parameters<typeof NavegacionInferior>[0]['navigation'];

describe('NavegacionInferior (E14-SDD 5.9)', () => {
  it('los destinos van en el orden de E14: Inicio, Movimientos y Presupuesto, sin Registrar', async () => {
    await render(<NavegacionInferior activo="inicio" navigation={nav()} />);
    const destinos = screen.getAllByRole('tab');
    expect(destinos).toHaveLength(3);
    ['Inicio', 'Movimientos', 'Presupuesto'].forEach((nombre, i) => expect(destinos[i]).toHaveTextContent(nombre));
    expect(screen.queryByRole('button', { name: 'Registrar' })).not.toBeOnTheScreen();
  });

  it('el destino activo se marca como seleccionado y los otros no', async () => {
    await render(<NavegacionInferior activo="movimientos" navigation={nav()} />);
    expect(screen.getByRole('tab', { name: 'Movimientos' })).toBeSelected();
    expect(screen.getByRole('tab', { name: 'Inicio' })).not.toBeSelected();
    expect(screen.getByRole('tab', { name: 'Presupuesto' })).not.toBeSelected();
  });

  it('tocar Movimientos y Presupuesto navega a su pantalla; tocar el activo no hace nada', async () => {
    const navigation = navegacionFalsa();
    await render(<NavegacionInferior activo="inicio" navigation={navigation as unknown as ReturnType<typeof nav>} />);
    await fireEvent.press(screen.getByRole('tab', { name: 'Inicio' }));
    expect(navigation.navigate).not.toHaveBeenCalled();
    await fireEvent.press(screen.getByRole('tab', { name: 'Movimientos' }));
    expect(navigation.navigate).toHaveBeenLastCalledWith('ListaDeMovimientos');
    await fireEvent.press(screen.getByRole('tab', { name: 'Presupuesto' }));
    expect(navigation.navigate).toHaveBeenLastCalledWith('PresupuestoDelMes');
  });

  it('tocar Inicio desde otro destino vuelve a Inicio', async () => {
    const navigation = navegacionFalsa();
    await render(<NavegacionInferior activo="movimientos" navigation={navigation as unknown as ReturnType<typeof nav>} />);
    await fireEvent.press(screen.getByRole('tab', { name: 'Inicio' }));
    expect(navigation.navigate).toHaveBeenCalledWith('ResumenDelMes');
  });
});
