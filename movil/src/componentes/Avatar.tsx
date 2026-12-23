import { StyleSheet, View } from 'react-native';
import { SvgXml } from 'react-native-svg';
import { simboloInverso } from '../../assets/marca/simboloInverso';
import { tokens } from '../tokens/tokens.generated';

/** El símbolo de la marca en su versión inversa (`Marca/Símbolo/Inverso`, E14-IDV 5.1), para ir sobre Monte. */
export const Simbolo = ({ tamano }: { tamano: number }) => (
  <SvgXml testID="simbolo" xml={simboloInverso} width={tamano} height={tamano} />
);

// El avatar de quien responde, «Alcanzamos» (E14-PPN 4.1.2.3): el símbolo sobre el color del botón primario, como la
// burbuja. Un círculo de 32 con el símbolo de 24, el mínimo de E14-IDV 5.5. Es decorativo: el texto ya dice todo.
export const Avatar = () => (
  <View testID="avatar" accessibilityElementsHidden importantForAccessibility="no-hide-descendants" style={estilos.avatar}>
    <Simbolo tamano={tokens.espacio['6']} />
  </View>
);

const estilos = StyleSheet.create({
  avatar: {
    width: tokens.espacio['8'],
    height: tokens.espacio['8'],
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: tokens.radio.total,
    backgroundColor: tokens.color.accion.primaria.fondo,
  },
});
