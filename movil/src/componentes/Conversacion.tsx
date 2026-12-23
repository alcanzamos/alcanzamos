import type { NavigationProp } from '@react-navigation/native';
import { useEffect, useRef, useState, type RefObject } from 'react';
import { StyleSheet, Text, TextInput, View, type HostInstance, type TextInputInstance } from 'react-native';
import { enviar, escribir, useChat, type Fallo } from '../chat';
import { estiloDeTipografia } from '../fuentes';
import { seguirPorAccesoNegado } from '../navegacion/accesoNegado';
import type { Rutas } from '../navegacion/rutas';
import { useTecladoAbiertoTrasEnter } from '../teclado';
import { formatear, textos } from '../textos/es.generated';
import { tokens } from '../tokens/tokens.generated';
import { Avatar } from './Avatar';
import { Boton, BotonDeTexto } from './Boton';
import { cifras } from './Cifras';
import { IconoAtencion } from './Iconos';
import type { ControlDePantalla } from './Pantalla';
import { RespuestaDelChat } from './RespuestaDelChat';

type Navegacion = NavigationProp<Rutas>;
const c = textos.inicio.chat;
const LARGO_DEL_CUADRO = 280;

/** Envía al chat; si el API niega el paso (un 401 o una cuenta sin autorizar), el manejo de siempre: otra pantalla. */
export const mandarAlChat = (navegacion: Navegacion, texto: string, fallido?: number) =>
  void enviar(texto, (fallo: Fallo) => seguirPorAccesoNegado(navegacion, fallo), fallido);

// La conversación de Inicio (E14-PPN 4.1.2.7): lo que dijo la persona, las respuestas, los tres puntos mientras llega la
// siguiente y, con la conversación vacía, el saludo con el primer nombre (sin nombre, no hay saludo) y las sugerencias:
// las dos preguntas que sí responde el chat y el ejemplo, que solo llena el cuadro y le deja el foco (E14-PPN 4.1.2.10).
// Lo que dice «Alcanzamos» (el saludo, los tres puntos y cada respuesta) lleva su avatar (4.1.2.3). Se desplaza con el
// resumen en Inicio y sola en la hoja de la burbuja; lo último que llega queda a la vista, como en la web: termina justo
// encima del cuadro, con su comienzo a la vista, también el error con «Intentar de nuevo» (sesión 8 del celular; dueño,
// 2026-12-22: «igual que en la web, sobre el cuadro se ve el comienzo de la respuesta, también «Intentar de nuevo»»).
export function Conversacion({
  navegacion,
  pantalla,
  nombre,
  cuadro,
}: {
  navegacion: Navegacion;
  pantalla: RefObject<ControlDePantalla | null>;
  nombre: string | null;
  cuadro: RefObject<TextInputInstance | null>;
}) {
  const chat = useChat();
  const ultimo = useRef<HostInstance>(null);
  const cuantos = chat.mensajes.length;
  useEffect(() => {
    if (cuantos > 0 && ultimo.current) pantalla.current?.mostrarLoUltimo(ultimo.current);
  }, [cuantos, chat.pendiente, pantalla]);

  const mandar = (texto: string, fallido?: number) => mandarAlChat(navegacion, texto, fallido);
  if (cuantos === 0)
    return (
      <>
        {nombre && (
          <View style={estilos.conAvatar}>
            <Avatar />
            <Text style={estilos.saludo}>{formatear(c.saludo, { nombre })}</Text>
          </View>
        )}
        <View style={estilos.sugerencias}>
          {[c.sugerencia.queda, c.sugerencia.gasto].map((pregunta) => (
            <Boton key={pregunta} variante="secundario" alTocar={() => mandar(pregunta)}>
              {pregunta}
            </Boton>
          ))}
          <Boton
            variante="secundario"
            alTocar={() => {
              escribir(c.sugerencia.registrar);
              cuadro.current?.focus();
            }}
          >
            {c.sugerencia.registrar}
          </Boton>
        </View>
      </>
    );
  return (
    <View accessibilityLiveRegion="polite" style={estilos.mensajes}>
      {chat.mensajes.map((m, i) => (
        <View key={m.id} ref={i === cuantos - 1 && !chat.pendiente ? ultimo : undefined}>
          {m.de === 'persona' ? (
            <Text style={estilos.persona}>{cifras(m.texto)}</Text>
          ) : (
            <RespuestaDelChat
              respuesta={m.respuesta}
              navegacion={navegacion}
              alSugerir={(pregunta) => mandar(pregunta)}
              alReintentar={() => m.reintento && mandar(m.reintento, m.id)}
            />
          )}
        </View>
      ))}
      {chat.pendiente && (
        <View ref={ultimo} accessibilityElementsHidden importantForAccessibility="no-hide-descendants" style={estilos.conAvatar}>
          <Avatar />
          <View style={estilos.puntos}>
            {[0, 1, 2].map((i) => (
              <View key={i} style={estilos.punto} />
            ))}
          </View>
        </View>
      )}
    </View>
  );
}

// El cuadro de texto, fijo abajo sobre la navegación (E14-PPN 4.1.2.1 y 4.1.2.7): hasta 280 caracteres; «Enviar» aparece
// apenas hay algo escrito, y Enter también envía y deja el teclado abierto (sesión 8 del celular, `teclado.ts`). Vacío, no
// envía y dice el error ya aprobado del cuadro de lenguaje natural (D-193), que con el teclado abierto queda encima de él.
// Debajo, «Usar el formulario» abre el formulario de registro (D-224).
export function CuadroDelChat({ navegacion, cuadro }: { navegacion: Navegacion; cuadro: RefObject<TextInputInstance | null> }) {
  const { escrito } = useChat();
  const [vacio, setVacio] = useState(false);
  const trasEnter = useTecladoAbiertoTrasEnter(cuadro);
  const alEnviar = () => {
    setVacio(escrito.trim() === '');
    mandarAlChat(navegacion, escrito);
  };
  return (
    <View style={estilos.pie}>
      <View style={[estilos.caja, vacio && estilos.cajaConError]}>
        {/* El nombre es el texto de ejemplo, como en los demás campos (ACC-004). */}
        {/* eslint-disable-next-line react-native-a11y/has-valid-accessibility-descriptors */}
        <TextInput
          ref={cuadro}
          value={escrito}
          onChangeText={(texto) => {
            setVacio(false);
            escribir(texto);
          }}
          onSubmitEditing={() => {
            trasEnter();
            alEnviar();
          }}
          submitBehavior="submit"
          returnKeyType="send"
          placeholder={c.entrada.indicacion}
          placeholderTextColor={tokens.color.texto.secundario}
          maxLength={LARGO_DEL_CUADRO}
          style={estilos.entrada}
        />
        {escrito.trim() !== '' && <Boton alTocar={alEnviar}>{c.entrada.enviar}</Boton>}
      </View>
      {vacio && (
        <View style={estilos.error}>
          <IconoAtencion color={tokens.color.estado.atencion.icono} />
          <Text style={estilos.textoDeError}>{textos.registro.cuadro.textoRequerido}</Text>
        </View>
      )}
      <BotonDeTexto alTocar={() => navegacion.navigate('FormularioDeRegistro')}>{c.entrada.formulario}</BotonDeTexto>
    </View>
  );
}

const estilos = StyleSheet.create({
  conAvatar: { flexDirection: 'row', alignItems: 'center', gap: tokens.espacio['2'] },
  saludo: { ...estiloDeTipografia('titulo-3'), flex: 1, color: tokens.color.texto.principal },
  sugerencias: { gap: tokens.espacio['2'], alignItems: 'flex-start' },
  mensajes: { gap: tokens.espacio['4'] },
  persona: {
    ...estiloDeTipografia('cuerpo'),
    alignSelf: 'flex-end',
    maxWidth: '85%',
    paddingHorizontal: tokens.espacio['4'],
    paddingVertical: tokens.espacio['2'],
    borderRadius: tokens.radio.medio,
    backgroundColor: tokens.color.fondo['marca-suave'],
    color: tokens.color.texto.principal,
  },
  puntos: { flexDirection: 'row', gap: tokens.espacio['1'] },
  punto: {
    width: tokens.espacio['2'],
    height: tokens.espacio['2'],
    borderRadius: tokens.radio.total,
    backgroundColor: tokens.color.texto.secundario,
  },
  pie: {
    gap: tokens.espacio['1'],
    paddingHorizontal: tokens.espacio['4'],
    paddingTop: tokens.espacio['2'],
    backgroundColor: tokens.color.fondo.pagina,
  },
  // 56 de alto: el campo de 48 con `espacio.1` arriba y abajo (E14-PPN 4.1.2.7).
  caja: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: tokens.espacio['2'],
    padding: tokens.espacio['1'],
    borderWidth: tokens['ancho-borde'].fino,
    borderColor: tokens.color.borde.campo,
    borderRadius: tokens.radio.medio,
    backgroundColor: tokens.color.fondo.superficie,
  },
  cajaConError: { borderWidth: tokens['ancho-borde'].grueso, borderColor: tokens.color.estado.atencion.borde },
  entrada: {
    ...estiloDeTipografia('cuerpo'),
    flex: 1,
    minWidth: 0,
    minHeight: tokens.tamano['tactil-minimo'],
    paddingHorizontal: tokens.espacio['2'],
    color: tokens.color.texto.principal,
  },
  error: { flexDirection: 'row', alignItems: 'flex-start', gap: tokens.espacio['2'] },
  textoDeError: { ...estiloDeTipografia('pequeno'), flex: 1, color: tokens.color.estado.atencion.texto },
});
