import { act, render, screen } from '@testing-library/react-native';
import { StyleSheet, Text } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Pantalla } from '../../src/componentes/Pantalla';
import { avisos } from '../../src/textos';
import { tokens } from '../../src/tokens/tokens.generated';

describe('Pantalla', () => {
  beforeEach(() => {
    jest.mocked(useSafeAreaInsets).mockReturnValue({ top: 24, left: 0, right: 0, bottom: 16 });
  });

  it('muestra el título como encabezado y el contenido', async () => {
    await render(
      <Pantalla titulo="Crea tu cuenta">
        <Text>Solo necesitamos tres datos.</Text>
      </Pantalla>,
    );
    expect(screen.getByRole('header', { name: 'Crea tu cuenta' })).toBeOnTheScreen();
    expect(screen.getByText('Solo necesitamos tres datos.')).toBeOnTheScreen();
  });

  it('con el logo lo pone arriba; sin él, no hay imagen', async () => {
    await render(<Pantalla conLogo titulo="Inicia sesión" />);
    expect(screen.getByRole('image', { name: 'Alcanzamos' })).toBeOnTheScreen();
    await screen.rerender(<Pantalla titulo="Inicia sesión" />);
    expect(screen.queryByRole('image')).not.toBeOnTheScreen();
  });

  it('con un mensaje de estado lo muestra (región viva)', async () => {
    await render(<Pantalla titulo="Inicia sesión" estado={avisos.sesionCerrada} />);
    await act(async () => {
      await Promise.resolve();
    });
    expect(screen.getByText('Tu sesión se cerró. Entra de nuevo.')).toBeOnTheScreen();
  });

  it('sin título no dibuja encabezado (lo pone la barra nativa)', async () => {
    await render(<Pantalla conBarra />);
    expect(screen.queryByRole('header')).not.toBeOnTheScreen();
  });

  // Sesión 8 del celular: el margen de la barra de estado va fuera de la lista, no dentro de lo que se desplaza; así, al
  // desplazar, el contenido no pasa por detrás de la hora y los íconos. En reposo, todo queda donde estaba (24 + 24).
  it('deja la barra de estado fuera de la lista, con el fondo de la página, salvo con la barra nativa', async () => {
    await render(<Pantalla titulo="Sin barra" />);
    let lista = screen.getByTestId('desplazable');
    expect(StyleSheet.flatten(lista.props.style)).toMatchObject({ marginTop: 24, backgroundColor: tokens.color.fondo.pagina });
    expect(StyleSheet.flatten(lista.props.contentContainerStyle)).toMatchObject({ paddingTop: 24, paddingBottom: 40 });
    await screen.rerender(<Pantalla conBarra titulo="Con barra" />);
    lista = screen.getByTestId('desplazable');
    expect(StyleSheet.flatten(lista.props.style).marginTop).toBeUndefined();
    expect(StyleSheet.flatten(lista.props.contentContainerStyle)).toMatchObject({ paddingTop: 16, paddingBottom: 40 });
  });
});
