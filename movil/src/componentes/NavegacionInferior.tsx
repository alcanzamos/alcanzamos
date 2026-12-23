import type { NavigationProp } from '@react-navigation/native';
import type { ComponentType } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { estiloDeTipografia } from '../fuentes';
import type { Rutas } from '../navegacion/rutas';
import { useTecladoAbierto } from '../teclado';
import { textos } from '../textos/es.generated';
import { tokens } from '../tokens/tokens.generated';
import { IconoInicio, IconoMovimientos, IconoPresupuesto } from './Iconos';

export type Destino = 'inicio' | 'movimientos' | 'presupuesto';

type Navegacion = NavigationProp<Rutas>;

// Los destinos de E14-SDD 5.9 que ya tienen pantalla en Android, en su orden. Metas se suma cuando exista su pantalla.
const destinos: { lugar: Destino; nombre: string; Icono: ComponentType<{ color: string }>; ir: (n: Navegacion) => void }[] = [
  { lugar: 'inicio', nombre: textos.inicio.destino, Icono: IconoInicio, ir: (n) => n.navigate('ResumenDelMes') },
  { lugar: 'movimientos', nombre: textos.movimientos.titulo, Icono: IconoMovimientos, ir: (n) => n.navigate('ListaDeMovimientos') },
  { lugar: 'presupuesto', nombre: textos.presupuesto.destino, Icono: IconoPresupuesto, ir: (n) => n.navigate('PresupuestoDelMes') },
];

// Navegación inferior (E14-SDD 5.9): destinos de 64 de alto que se reparten el ancho. El activo lleva las tres señales a la
// vez: el color `navegacion.activo`, la píldora `navegacion.indicador` tras el ícono y la etiqueta en seminegrita; los demás,
// `navegacion.inactivo`. Tocar el destino activo no hace nada. En Inicio no lleva «Registrar» fijo encima (E14-PPN 4.1.2.9).
// Mientras el teclado está abierto se oculta y vuelve al cerrarlo: el dueño, textual, «mientras el teclado esté abierto, la
// navegación inferior se oculta, y vuelve al cerrarlo» (2026-12-22). En la sesión 8 del celular, sobre el teclado, dejaba a la
// vista un tercio de la conversación.
export function NavegacionInferior({ activo, navigation }: { activo: Destino; navigation: Navegacion }) {
  const margenes = useSafeAreaInsets();
  const conTeclado = useTecladoAbierto();
  if (conTeclado) return null;
  return (
    <View accessibilityRole="tablist" style={[estilos.barra, { paddingBottom: margenes.bottom }]}>
      {destinos.map(({ lugar, nombre, Icono, ir }) => {
        const seleccionado = lugar === activo;
        const color = seleccionado ? tokens.color.navegacion.activo : tokens.color.navegacion.inactivo;
        return (
          <Pressable
            key={lugar}
            accessibilityRole="tab"
            accessibilityState={{ selected: seleccionado }}
            onPress={() => {
              if (!seleccionado) ir(navigation);
            }}
            style={estilos.destino}
          >
            <View style={[estilos.pildora, seleccionado && estilos.indicador]}>
              <Icono color={color} />
            </View>
            <Text style={[seleccionado ? estilos.activa : estilos.inactiva, { color }]}>{nombre}</Text>
          </Pressable>
        );
      })}
    </View>
  );
}

const estilos = StyleSheet.create({
  barra: {
    flexDirection: 'row',
    borderTopWidth: tokens['ancho-borde'].fino,
    borderTopColor: tokens.color.borde.decorativo,
    backgroundColor: tokens.color.fondo.pagina,
  },
  destino: { flex: 1, minHeight: tokens.espacio['16'], alignItems: 'center', justifyContent: 'center', gap: tokens.espacio['1'] },
  pildora: {
    paddingHorizontal: tokens.espacio['4'],
    paddingVertical: tokens.espacio['1'],
    borderRadius: tokens.radio.total,
  },
  indicador: { backgroundColor: tokens.color.navegacion.indicador },
  activa: { ...estiloDeTipografia('etiqueta') },
  inactiva: { ...estiloDeTipografia('pequeno') },
});
