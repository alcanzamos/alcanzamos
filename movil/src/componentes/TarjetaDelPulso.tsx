import { StyleSheet, Text, View } from 'react-native';
import type { Pulso } from '../api/pulso';
import { formatearPesos } from '../dinero';
import { estiloDeTipografia } from '../fuentes';
import { montoHablado } from '../montoHablado';
import { cifraDelPulso, detalleDelPulso } from '../pulso';
import { formatear, textos } from '../textos/es.generated';
import { tokens } from '../tokens/tokens.generated';
import { IconoAtencion } from './Iconos';
import { Tarjeta } from './Tarjeta';
import { Texto } from './Texto';

const p = textos.inicio.pulso;

// «Tu plata este mes» (E14-PPN 4.1.2.2): Tarjeta con la cifra en grande. Con faltante, la cifra va en Atención con su
// ícono, sin rojo y sin signo menos; con saldo (también $0), en Neutro. No lleva enlace: el pulso no abre nada (4.1.2.6).
// El lector de pantalla dice los pesos, no «$» (ACC-004).
export function TarjetaDelPulso({ pulso }: { pulso: Pulso }) {
  const { estado, centavos } = cifraDelPulso(pulso);
  const faltan = estado === 'faltan';
  const frase = faltan ? p.faltan : p.quedan;
  return (
    <Tarjeta titulo={p.titulo}>
      <View style={estilos.cifra}>
        {faltan && <IconoAtencion color={tokens.color.estado.atencion.icono} />}
        <Text
          accessibilityLabel={formatear(frase, { monto: montoHablado(centavos) })}
          accessibilityHint={undefined}
          style={[estilos.monto, { color: faltan ? tokens.color.estado.atencion.texto : tokens.color.texto.principal }]}
        >
          {formatear(frase, { monto: formatearPesos(centavos) })}
        </Text>
      </View>
      <Texto variante="ayuda">{detalleDelPulso(pulso)}</Texto>
    </Tarjeta>
  );
}

const estilos = StyleSheet.create({
  cifra: { flexDirection: 'row', alignItems: 'center', gap: tokens.espacio['2'] },
  monto: { ...estiloDeTipografia('cifra-grande'), flexShrink: 1 },
});
