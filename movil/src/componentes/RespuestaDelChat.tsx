import type { NavigationProp } from '@react-navigation/native';
import { StyleSheet, Text, View } from 'react-native';
import type { Bloque, Destino, RespuestaDelChat as Datos } from '../api/chat';
import { llevarALaBurbuja } from '../chat';
import { formatearPesos } from '../dinero';
import { diaEnPalabras } from '../fechas';
import { estiloDeTipografia } from '../fuentes';
import { montoHablado } from '../montoHablado';
import type { Rutas } from '../navegacion/rutas';
import { mediosEnPalabras } from '../textosDeMovimientos';
import { formatear, textos } from '../textos/es.generated';
import { tokens } from '../tokens/tokens.generated';
import { Avatar } from './Avatar';
import { Boton } from './Boton';
import { cifras } from './Cifras';
import { IconoAtencion } from './Iconos';
import { Texto } from './Texto';

/**
 * Lo que hace la acción de una respuesta (el API manda la pantalla, no la ruta); `null` si la app no tiene esa pantalla.
 * Sin la del aviso de faltante (E14-PPN 4.2) no hay «Ver por qué»: no promete lo que no hay. Al seguirla, el chat pasa a
 * la burbuja de esa pantalla (E14-PPN 4.1.2.7).
 */
function seguir(navegacion: NavigationProp<Rutas>, { pantalla, periodo }: Destino) {
  const ir =
    pantalla === 'movimientos'
      ? () => navegacion.navigate('ListaDeMovimientos', periodo ? { periodo } : undefined)
      : pantalla === 'presupuesto'
        ? () => navegacion.navigate('PresupuestoDelMes')
        : null;
  return (
    ir &&
    (() => {
      llevarALaBurbuja();
      ir();
    })
  );
}

/** Lo gastado como parte de lo presupuestado o del total, en porcentaje entero y sin pasar de 100. */
function porcentaje(parte: string, todo: string) {
  const deCien = BigInt(todo) === 0n ? 0n : (BigInt(parte) * 100n) / BigInt(todo);
  return Number(deCien > 100n ? 100n : deCien);
}

// La barra es decorativa: la cifra ya va como texto.
const Barra = ({ parte, todo }: { parte: string; todo: string }) => (
  <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants" style={estilos.pista}>
    <View testID="barra-llena" style={[estilos.progreso, { width: `${porcentaje(parte, todo)}%` }]} />
  </View>
);

// El lector de pantalla dice los pesos, no «$» (ACC-004).
const Monto = ({ centavos, atencion = false }: { centavos: string; atencion?: boolean }) => (
  <View style={estilos.cifra}>
    {atencion && <IconoAtencion color={tokens.color.estado.atencion.icono} />}
    <Text
      accessibilityLabel={montoHablado(BigInt(centavos))}
      accessibilityHint={undefined}
      style={[estilos.monto, atencion && estilos.atencion]}
    >
      {formatearPesos(BigInt(centavos))}
    </Text>
  </View>
);

const Fila = ({ nombre, centavos, dia }: { nombre: string; centavos: string; dia?: string }) => (
  <View style={estilos.fila}>
    <Text style={estilos.nombre}>{cifras(nombre)}</Text>
    {dia && <Texto variante="ayuda">{dia}</Texto>}
    <Text style={estilos.valor}>{formatearPesos(BigInt(centavos))}</Text>
  </View>
);

function Contenido({ bloque }: { bloque: Bloque }) {
  switch (bloque.tipo) {
    case 'cifra':
      return (
        <View style={estilos.bloque}>
          <Text style={estilos.titulo}>{cifras(bloque.titulo)}</Text>
          <Monto centavos={bloque.monto_centavos} atencion={bloque.tono === 'atencion'} />
          {bloque.detalle && <Texto variante="ayuda">{bloque.detalle}</Texto>}
          {bloque.barra && <Barra parte={bloque.barra.gastado_centavos} todo={bloque.barra.presupuestado_centavos} />}
        </View>
      );
    case 'desglose':
      return (
        <View style={estilos.bloque}>
          <Monto centavos={bloque.total_centavos} />
          {bloque.filas.map((f) => (
            <View key={f.categoria} style={estilos.bloque}>
              <Fila nombre={f.categoria} centavos={f.monto_centavos} />
              <Barra parte={f.monto_centavos} todo={bloque.total_centavos} />
            </View>
          ))}
        </View>
      );
    case 'lista':
      return (
        <View style={estilos.bloque}>
          {bloque.filas.map((f, i) => (
            <Fila key={i} nombre={f.categoria} centavos={f.monto_centavos} dia={f.fecha_en_palabras} />
          ))}
        </View>
      );
    case 'confirmacion': {
      // «Guardar» y «Corregir» llegan con la entrega del borrador: aquí solo se ve lo que se entendió.
      const b = bloque.borrador;
      const apoyo = formatear(textos.porConfirmar.apoyoConMedio, {
        tipo: b.tipo === 'gasto' ? textos.registro.tipo.gasto : textos.registro.tipo.ingreso,
        medio: mediosEnPalabras[b.medio],
        fecha: diaEnPalabras(b.fecha) ?? b.fecha,
      });
      return (
        <View style={estilos.bloque}>
          {b.monto_centavos !== '0' && <Monto centavos={b.monto_centavos} />}
          {b.categoria && <Texto>{b.categoria.nombre}</Texto>}
          <Texto variante="ayuda">{apoyo}</Texto>
        </View>
      );
    }
    default:
      return null;
  }
}

/**
 * Una respuesta del chat con su formato fijo (E14-PPN 4.1.2.3 y 4.1.2.4): el texto, el bloque, el origen en letra pequeña,
 * la acción (un solo botón primario) y las sugerencias, que envían su pregunta, con el avatar de «Alcanzamos» a la
 * izquierda. El API arma todo; aquí solo se dibuja.
 */
export function RespuestaDelChat({
  respuesta,
  navegacion,
  alSugerir,
  alReintentar,
}: {
  respuesta: Datos;
  navegacion: NavigationProp<Rutas>;
  alSugerir: (pregunta: string) => void;
  alReintentar: () => void;
}) {
  const { accion, bloque } = respuesta;
  const alSeguir = accion ? seguir(navegacion, accion.destino) : null;
  return (
    <View style={estilos.conAvatar}>
      <Avatar />
      <View style={estilos.respuesta}>
        <Texto>{respuesta.texto}</Texto>
        <Contenido bloque={bloque} />
        {respuesta.origen && <Texto variante="ayuda">{respuesta.origen}</Texto>}
        {accion && alSeguir && <Boton alTocar={alSeguir}>{accion.texto}</Boton>}
        {bloque.tipo === 'error' && (
          <Boton variante="secundario" alTocar={alReintentar}>
            {textos.inicio.chat.error.reintentar}
          </Boton>
        )}
        {respuesta.sugerencias?.map((s) => (
          <Boton key={s} variante="secundario" alTocar={() => alSugerir(s)}>
            {s}
          </Boton>
        ))}
      </View>
    </View>
  );
}

const estilos = StyleSheet.create({
  conAvatar: { flexDirection: 'row', alignItems: 'flex-start', gap: tokens.espacio['2'] },
  respuesta: {
    flex: 1,
    minWidth: 0,
    gap: tokens.espacio['2'],
    padding: tokens.espacio['4'],
    borderWidth: tokens['ancho-borde'].fino,
    borderColor: tokens.color.borde.decorativo,
    borderRadius: tokens.radio.grande,
    backgroundColor: tokens.color.fondo.superficie,
  },
  bloque: { gap: tokens.espacio['1'] },
  titulo: { ...estiloDeTipografia('etiqueta'), color: tokens.color.texto.principal },
  cifra: { flexDirection: 'row', alignItems: 'center', gap: tokens.espacio['2'] },
  monto: { ...estiloDeTipografia('cifra-grande'), flexShrink: 1, color: tokens.color.texto.principal },
  atencion: { color: tokens.color.estado.atencion.texto },
  fila: { flexDirection: 'row', alignItems: 'baseline', gap: tokens.espacio['3'] },
  nombre: { ...estiloDeTipografia('cuerpo'), flex: 1, color: tokens.color.texto.principal },
  valor: { ...estiloDeTipografia('cifra'), color: tokens.color.texto.principal },
  pista: {
    height: tokens.espacio['2'],
    overflow: 'hidden',
    borderRadius: tokens.radio.pequeno,
    backgroundColor: tokens.color.grafico.pista,
  },
  progreso: { height: '100%', backgroundColor: tokens.color.grafico.progreso },
});
