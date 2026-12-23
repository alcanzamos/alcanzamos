import { useFocusEffect, useIsFocused, type NavigationProp } from '@react-navigation/native';
import { useCallback, useEffect, useRef, type ReactNode } from 'react';
import { KeyboardAvoidingView, Modal, Pressable, StyleSheet, View, type TextInputInstance } from 'react-native';
import {
  initialWindowMetrics,
  SafeAreaInsetsContext,
  SafeAreaProvider,
  useSafeAreaInsets,
  type EdgeInsets,
} from 'react-native-safe-area-context';
import { abrirConversacion, minimizar, useChat } from '../chat';
import { hojaVisible } from '../estadoDeHojas';
import type { Rutas } from '../navegacion/rutas';
import { textos } from '../textos/es.generated';
import { tokens } from '../tokens/tokens.generated';
import { Simbolo } from './Avatar';
import { BotonDeTexto } from './Boton';
import { Conversacion, CuadroDelChat } from './Conversacion';
import { Pantalla, type ControlDePantalla } from './Pantalla';

type Navegacion = NavigationProp<Rutas>;
const c = textos.inicio.chat;

// El chat minimizado y la conversación reabierta (E14-PPN 4.1.2.7), en las otras pantallas principales (Movimientos y
// Presupuesto). Después de seguir la acción de una respuesta, la pantalla lleva la burbuja abajo a la derecha, a 16 de lo
// que va fijo abajo: 64 de lado, en el color del botón primario y con el símbolo; su nombre es «Abrir la conversación» y,
// si llegó una respuesta con el chat minimizado, lleva un punto y lo dice. Tocarla abre la misma conversación en una hoja
// a pantalla completa (el teléfono está bajo el corte de 600 de E14-GDA 12), en el último mensaje y con el cuadro de
// texto abajo. «Minimizar» y el Atrás de Android la cierran y se queda en la pantalla de la burbuja. Ir a otra pantalla
// desde la hoja («Usar el formulario», como seguir la acción de una respuesta) deja el chat minimizado en la burbuja: al
// volver, la hoja no tapa la pantalla ni su aviso («Listo, registramos tu gasto…»). Solo la pantalla que está a la vista
// la dibuja: otra de la pila no abre una segunda hoja.
export function ChatFlotante({ navegacion, children }: { navegacion: Navegacion; children: ReactNode }) {
  const chat = useChat();
  const aLaVista = useIsFocused();
  useFocusEffect(useCallback(() => minimizar, []));
  const conBurbuja = chat.burbuja && aLaVista;
  return (
    <View style={estilos.contenido}>
      {children}
      {conBurbuja && !chat.abierto && (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={chat.nueva ? c.burbuja.nueva : c.burbuja.abrir}
          accessibilityHint={undefined}
          onPress={abrirConversacion}
          style={({ pressed }) => [estilos.burbuja, pressed && estilos.presionada]}
        >
          <Simbolo tamano={tokens.espacio['8']} />
          {chat.nueva && <View style={estilos.punto} />}
        </Pressable>
      )}
      {conBurbuja && chat.abierto && <HojaDelChat navegacion={navegacion} />}
    </View>
  );
}

// La hoja es otra ventana: mientras está, la pantalla de atrás no es importante para TalkBack (`estadoDeHojas.ts`).
// Se dibuja bajo la barra de navegación, así que sus márgenes los mide un `SafeAreaProvider` propio, dentro de ella: el
// de la ventana principal da 0 abajo. La conversación sigue con los de la ventana principal: el pie ya deja la barra.
function HojaDelChat({ navegacion }: { navegacion: Navegacion }) {
  const exterior = useSafeAreaInsets();
  useEffect(() => hojaVisible(), []);
  return (
    <Modal visible animationType="none" statusBarTranslucent navigationBarTranslucent onRequestClose={minimizar}>
      <SafeAreaProvider initialMetrics={initialWindowMetrics}>
        <ContenidoDeLaHoja navegacion={navegacion} exterior={exterior} />
      </SafeAreaProvider>
    </Modal>
  );
}

function ContenidoDeLaHoja({ navegacion, exterior }: { navegacion: Navegacion; exterior: EdgeInsets }) {
  const margenes = useSafeAreaInsets();
  const pantalla = useRef<ControlDePantalla>(null);
  const cuadro = useRef<TextInputInstance>(null);
  return (
    <>
      {/* Los márgenes van en una caja de afuera: `KeyboardAvoidingView` pisa su propio `paddingBottom` con el alto del
          teclado (0 si está cerrado). Así, sin teclado el pie queda sobre la barra de Android y, con él, justo encima. */}
      <View style={[estilos.hoja, { paddingTop: margenes.top, paddingBottom: margenes.bottom }]}>
        <KeyboardAvoidingView behavior="padding" style={estilos.contenido}>
          <View style={estilos.encabezado}>
            <BotonDeTexto alTocar={minimizar}>{c.panel.minimizar}</BotonDeTexto>
          </View>
          <SafeAreaInsetsContext.Provider value={exterior}>
            <Pantalla conBarra enHoja ref={pantalla}>
              <Conversacion navegacion={navegacion} pantalla={pantalla} nombre={null} cuadro={cuadro} />
            </Pantalla>
          </SafeAreaInsetsContext.Provider>
          <CuadroDelChat navegacion={navegacion} cuadro={cuadro} />
        </KeyboardAvoidingView>
      </View>
    </>
  );
}

const estilos = StyleSheet.create({
  contenido: { flex: 1 },
  burbuja: {
    position: 'absolute',
    right: tokens.espacio['4'],
    bottom: tokens.espacio['4'],
    width: tokens.espacio['16'],
    height: tokens.espacio['16'],
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: tokens.radio.total,
    backgroundColor: tokens.color.accion.primaria.fondo,
  },
  presionada: { backgroundColor: tokens.color.accion.primaria['fondo-presionado'] },
  punto: {
    position: 'absolute',
    top: tokens.espacio['2'],
    right: tokens.espacio['2'],
    width: tokens.espacio['3'],
    height: tokens.espacio['3'],
    borderWidth: tokens['ancho-borde'].grueso,
    borderColor: tokens.color.fondo.superficie,
    borderRadius: tokens.radio.total,
    backgroundColor: tokens.color.estado.atencion.icono,
  },
  hoja: { flex: 1, backgroundColor: tokens.color.fondo.pagina },
  encabezado: { flexDirection: 'row', justifyContent: 'flex-end', paddingHorizontal: tokens.espacio['4'] },
});
