import { useCallback, useEffect, useImperativeHandle, useRef, type ReactNode, type Ref } from 'react';
import { ScrollView, StyleSheet, Text, type HostInstance, type ScrollViewInstance } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useHayHojaVisible } from '../estadoDeHojas';
import { estiloDeTipografia } from '../fuentes';
import { useLectorDePantalla } from '../lectorDePantalla';
import type { DatosDeAviso } from '../textos';
import { tokens } from '../tokens/tokens.generated';
import { Logo } from './Logo';
import { MensajeDeEstado } from './MensajeDeEstado';
import { RegionDeAnuncios } from './RegionDeAnuncios';

// La base de toda pantalla: fondo de página, desplazable (el teclado no tapa los campos) y con los márgenes de
// E14-PCP 1. El título (`tipografia.titulo-2`) es el encabezado que el lector de pantalla anuncia.
// - `estado`: el mensaje de estado de la llegada (E14-PCP 4.16 T11); va arriba de todo.
// - `conLogo`: el Logo horizontal en color arriba (PN-58, PN-60 y PN-65).
// - `conBarra`: la pantalla lleva la barra nativa (Barra superior, E14-SDD 5.10) con su título; ya cubre el borde
//   de arriba, así que no se suma el margen de la barra de estado, y la pantalla no repite el título.
// Lleva la región viva de la pantalla (los avisos de estado, ACC-004), fuera de lo que se desplaza: así no se va de la
// pantalla cuando la persona baja hasta «Guardar».
// - `ref`: `desplazarHasta(vista, alLlegar)` baja o sube lo justo para que `vista` (un hijo) quede a la vista y, ya
//   dibujada ahí, llama a `alLlegar`; así el foco de TalkBack llega a algo que se ve (`useAvisarErrores`, bug 304).
//   `mostrarLoUltimo(vista)` es para lo último que llegó a la conversación, como en la web: baja hasta el final, para que
//   lo último termine justo encima de lo fijo de abajo, pero sin que el comienzo de `vista` salga por arriba (una
//   respuesta más alta que lo que se ve muestra su comienzo). Se vuelve a hacer cuando Android termina de medir lo nuevo
//   y, otra vez, un poco después: Android puede hacer el desplazamiento antes de darle a la lista su alto nuevo, y lo
//   corta en el alto viejo (de la respuesta solo se veían una o dos líneas). Los cambios del contenido solo cuentan
//   mientras lo último se acomoda; después, lo que cambie arriba (el resumen que se recarga) no baja la lista. Cuando
//   cambia lo que se ve (el teclado), se vuelve a hacer hasta que la persona desplaza con el dedo.
// Sin `conBarra`, el margen de la barra de estado va fuera de lo que se desplaza, con el fondo de la página: al desplazar,
// nada pasa por detrás de la hora y los íconos (sesión 8 del celular). En reposo todo queda donde estaba.
// Mientras hay una hoja inferior en pantalla y TalkBack está encendido, su contenido no es importante para TalkBack (bug
// 304, `estadoDeHojas.ts`): la hoja es otra ventana y la región viva de arriba no se oculta. Con `enHoja`, la pantalla es la
// de la hoja misma (la conversación reabierta desde la burbuja) y no se oculta.
export type ControlDePantalla = {
  desplazarHasta: (vista: HostInstance, alLlegar: () => void) => void;
  mostrarLoUltimo: (vista: HostInstance) => void;
};

export function Pantalla({
  titulo,
  conLogo = false,
  conBarra = false,
  enHoja = false,
  estado,
  ref,
  children,
}: {
  titulo?: string;
  conLogo?: boolean;
  conBarra?: boolean;
  enHoja?: boolean;
  estado?: DatosDeAviso | null;
  ref?: Ref<ControlDePantalla>;
  children?: ReactNode;
}) {
  const margenes = useSafeAreaInsets();
  // Ocultar lo de atrás solo importa con un lector de pantalla encendido.
  const hayHoja = useHayHojaVisible();
  const hayLector = useLectorDePantalla();
  const ocultarElFondo = hayHoja && hayLector && !enHoja;
  const desplazable = useRef<ScrollViewInstance>(null);
  // Lo que se ve y todo lo que lleva la lista, como lo informa Android; y lo último que se sigue, si hay.
  const alto = useRef({ visible: 0, contenido: 0 });
  const siguiendo = useRef<HostInstance | null>(null);
  const acomodandose = useRef(false);
  const reintento = useRef<ReturnType<typeof setTimeout>>(undefined);
  const ventana = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(
    () => () => {
      clearTimeout(reintento.current);
      clearTimeout(ventana.current);
    },
    [],
  );
  const bajar = useCallback(() => {
    const vista = siguiendo.current;
    const interior = desplazable.current?.getInnerViewRef();
    const { visible, contenido } = alto.current;
    if (!vista || !interior || visible === 0 || contenido === 0) return;
    vista.measureLayout(
      interior,
      (_x, y) => {
        const alFinal = contenido - visible;
        desplazable.current?.scrollTo({ y: Math.max(0, Math.min(y - tokens.espacio['4'], alFinal)), animated: false });
      },
      () => undefined,
    );
  }, []);
  // Ahora y otra vez un poco después, con el alto que la lista tenga entonces.
  const seguir = useCallback(() => {
    if (!siguiendo.current) return;
    bajar();
    clearTimeout(reintento.current);
    reintento.current = setTimeout(bajar, REINTENTO_MS);
  }, [bajar]);
  useImperativeHandle(
    ref,
    () => ({
      mostrarLoUltimo(vista) {
        siguiendo.current = vista;
        acomodandose.current = true;
        clearTimeout(ventana.current);
        ventana.current = setTimeout(() => {
          acomodandose.current = false;
        }, ACOMODO_MS);
        seguir();
      },
      desplazarHasta(vista, alLlegar) {
        siguiendo.current = null;
        const interior = desplazable.current?.getInnerViewRef();
        if (!interior) return alLlegar();
        // `measureLayout` contesta cuando la vista ya tiene su lugar; sin él no hay dónde ir y el foco va igual.
        vista.measureLayout(
          interior,
          (_x, y) => {
            desplazable.current?.scrollTo({ y: Math.max(0, y - tokens.espacio['4']), animated: false });
            alLlegar();
          },
          alLlegar,
        );
      },
    }),
    [seguir],
  );
  return (
    <>
      <ScrollView
        ref={desplazable}
        testID="desplazable"
        importantForAccessibility={ocultarElFondo ? 'no-hide-descendants' : 'auto'}
        keyboardShouldPersistTaps="handled"
        onLayout={(e) => {
          alto.current.visible = e.nativeEvent.layout.height;
          seguir();
        }}
        onContentSizeChange={(_ancho, contenido) => {
          alto.current.contenido = contenido;
          if (acomodandose.current) seguir();
        }}
        onScrollBeginDrag={() => {
          siguiendo.current = null;
        }}
        style={[estilos.fondo, !conBarra && { marginTop: margenes.top }]}
        contentContainerStyle={[
          estilos.contenido,
          { paddingTop: conBarra ? tokens.espacio['4'] : tokens.espacio['6'] },
          { paddingBottom: margenes.bottom + tokens.espacio['6'] },
        ]}
      >
        {estado && <MensajeDeEstado aviso={estado} />}
        {conLogo && <Logo />}
        {titulo && (
          <Text accessibilityRole="header" style={estilos.titulo}>
            {titulo}
          </Text>
        )}
        {children}
      </ScrollView>
      <RegionDeAnuncios />
    </>
  );
}

// Cuánto después se repite el desplazamiento y cuánto dura el acomodo de lo último que llegó.
const REINTENTO_MS = 150;
const ACOMODO_MS = 1500;

const estilos = StyleSheet.create({
  fondo: { flex: 1, backgroundColor: tokens.color.fondo.pagina },
  contenido: { gap: tokens.espacio['4'], paddingHorizontal: tokens.espacio['4'] },
  titulo: { ...estiloDeTipografia('titulo-2'), color: tokens.color.texto.principal },
});
