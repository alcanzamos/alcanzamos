import { act } from '@testing-library/react-native';
import { DeviceEventEmitter } from 'react-native';

// El teclado del sistema no existe sin un dispositivo: `Keyboard` escucha los eventos nativos por el emisor de eventos
// del aparato, así que las pruebas los emiten igual que Android cuando el teclado termina de abrirse o de cerrarse.
export const abrirTeclado = () =>
  act(async () => {
    DeviceEventEmitter.emit('keyboardDidShow', {
      duration: 0,
      easing: 'keyboard',
      endCoordinates: { screenX: 0, screenY: 500, width: 360, height: 300 },
    });
  });

export const cerrarTeclado = () =>
  act(async () => {
    DeviceEventEmitter.emit('keyboardDidHide', {
      duration: 0,
      easing: 'keyboard',
      endCoordinates: { screenX: 0, screenY: 800, width: 360, height: 0 },
    });
  });
