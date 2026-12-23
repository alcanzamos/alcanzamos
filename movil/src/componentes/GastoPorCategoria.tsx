import { StyleSheet, Text, View } from 'react-native';
import type { FranjaDelApi } from '../api/pulso';
import { formatearPesos } from '../dinero';
import { estiloDeTipografia } from '../fuentes';
import { montoHablado } from '../montoHablado';
import { franjasDelPulso } from '../pulso';
import { textos } from '../textos/es.generated';
import { tokens } from '../tokens/tokens.generated';
import { BotonDeTexto } from './Boton';
import { Tarjeta } from './Tarjeta';
import { Texto } from './Texto';

// «Lo que has gastado este mes» (E14-PPN 4.1.2.1): el total y la barra apilada por categoría. Las franjas llegan del API
// (las tres de mayor gasto y «Otras»); el color va por su lugar, de mayor a menor (tokens `color.grafico.franja-*`), y
// las separa una línea blanca de 2. En celular la barra va sola, sin leyenda: es decorativa para el lector de pantalla y el
// total va como texto (4.1.2.1, «Barra sin leyenda»). En lugar de la leyenda, «Ver detalle» (`alVerDetalle`) manda la
// pregunta al chat, cuya respuesta es el desglose. Sin gastos, el texto del desglose vacío.
export function GastoPorCategoria({ categorias, alVerDetalle }: { categorias: FranjaDelApi[]; alVerDetalle: () => void }) {
  const franjas = franjasDelPulso(categorias);
  const total = franjas.reduce((suma, f) => suma + f.centavos, 0n);
  return (
    <Tarjeta titulo={textos.inicio.gastado.titulo}>
      {franjas.length === 0 ? (
        <Texto>{textos.inicio.chat.desglose.sin_gastos}</Texto>
      ) : (
        <>
          <Text accessibilityLabel={montoHablado(total)} accessibilityHint={undefined} style={estilos.total}>
            {formatearPesos(total)}
          </Text>
          <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants" style={estilos.barra}>
            {franjas.map((f, i) => (
              <View
                key={f.nombre}
                testID={f.clase}
                style={[
                  { flexGrow: f.milesimas, backgroundColor: tokens.color.grafico[f.clase] },
                  estilos.franja,
                  i > 0 && estilos.separador,
                ]}
              />
            ))}
          </View>
          <BotonDeTexto alTocar={alVerDetalle}>{textos.inicio.pulso.ver_detalle}</BotonDeTexto>
        </>
      )}
    </Tarjeta>
  );
}

const estilos = StyleSheet.create({
  total: { ...estiloDeTipografia('cifra-grande'), color: tokens.color.texto.principal },
  barra: { flexDirection: 'row', height: tokens.espacio['6'], overflow: 'hidden', borderRadius: tokens.radio.pequeno },
  franja: { flexBasis: 0, minWidth: 0 },
  separador: { borderLeftWidth: tokens['ancho-borde'].grueso, borderLeftColor: tokens.color.grafico.separador },
});
