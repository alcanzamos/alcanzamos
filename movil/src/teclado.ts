import { useEffect, useRef, useState, type RefObject } from 'react';
import { Keyboard, type TextInputInstance } from 'react-native';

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

/** Cuánto después del Enter un cierre del teclado cuenta como causado por el Enter. */
const TRAS_EL_ENTER_MS = 1000;

/**
 * Enter envía y deja el teclado abierto (sesión 8 del celular). En un cuadro de una línea, Android cierra el teclado al soltar
 * la tecla Enter (`ReactEditText.onKeyUp`) aunque el cuadro siga con el foco; `submitBehavior="submit"` no lo evita. Si el
 * teclado se cierra justo después de un Enter y el cuadro sigue con el foco, se lo vuelve a pedir: quitar y devolver el
 * foco es lo que hace que Android lo abra otra vez (`focus()` no hace nada con el foco puesto). Un cierre que no viene de un
 * Enter (el Atrás de Android, tocar fuera) se respeta. Devuelve lo que se llama al enviar con Enter.
 */
export function useTecladoAbiertoTrasEnter(cuadro: RefObject<TextInputInstance | null>) {
  const enter = useRef<number | null>(null);
  useEffect(() => {
    const alCerrar = Keyboard.addListener('keyboardDidHide', () => {
      const cuando = enter.current;
      enter.current = null;
      if (cuando === null || Date.now() - cuando > TRAS_EL_ENTER_MS || !cuadro.current?.isFocused()) return;
      cuadro.current.blur();
      cuadro.current.focus();
    });
    return () => alCerrar.remove();
  }, [cuadro]);
  return () => {
    enter.current = Date.now();
  };
}
