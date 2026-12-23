import { useEffect, useState } from 'react';
import { Keyboard } from 'react-native';

/** Si el teclado del sistema está abierto; cambia cuando Android termina de abrirlo o de cerrarlo. */
export function useTecladoAbierto() {
  const [abierto, setAbierto] = useState(() => Keyboard.isVisible());
  useEffect(() => {
    const alAbrir = Keyboard.addListener('keyboardDidShow', () => setAbierto(true));
    const alCerrar = Keyboard.addListener('keyboardDidHide', () => setAbierto(false));
    return () => {
      alAbrir.remove();
      alCerrar.remove();
    };
  }, []);
  return abierto;
}
