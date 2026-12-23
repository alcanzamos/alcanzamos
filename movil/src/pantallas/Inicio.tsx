import { useFocusEffect } from '@react-navigation/native';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Pressable, StyleSheet, Text, View, type TextInputInstance } from 'react-native';
import { miCuenta } from '../api/acceso';
import { leerPulso, type Pulso } from '../api/pulso';
import { listarPendientes, type Pendientes } from '../api/repeticiones';
import { volverAInicio } from '../chat';
import { Aviso } from '../componentes/Aviso';
import { Boton, BotonDeTexto } from '../componentes/Boton';
import { Conversacion, CuadroDelChat, mandarAlChat } from '../componentes/Conversacion';
import { GastoPorCategoria } from '../componentes/GastoPorCategoria';
import { IconoPerfil } from '../componentes/Iconos';
import { NavegacionInferior } from '../componentes/NavegacionInferior';
import { Pantalla, type ControlDePantalla } from '../componentes/Pantalla';
import { Tarjeta } from '../componentes/Tarjeta';
import { TarjetaDelPulso } from '../componentes/TarjetaDelPulso';
import { Texto } from '../componentes/Texto';
import { hoyEnColombia, mesEnPalabras } from '../fechas';
import { estiloDeTipografia } from '../fuentes';
import { seguirPorAccesoNegado } from '../navegacion/accesoNegado';
import type { Rutas } from '../navegacion/rutas';
import { avisoDeFallo, type DatosDeAviso } from '../textos';
import { textos } from '../textos/es.generated';
import { tokens } from '../tokens/tokens.generated';
import { PorConfirmar } from './PorConfirmar';

type Estado =
  | { fase: 'cargando' }
  | { fase: 'error'; aviso: DatosDeAviso }
  | { fase: 'listo'; pulso: Pulso; pendientes: Pendientes; aviso?: DatosDeAviso };

const errorAlCargar: DatosDeAviso = {
  tipo: 'informacion',
  titulo: textos.inicio.errorAlCargar.titulo,
  mensaje: textos.inicio.errorAlCargar.mensaje,
};

// Inicio, el «Resumen del mes» (E14-PPN 4.1 y 4.1.2) y la primera pantalla de quien entra con sesión y autorización. El
// título es el mes de hoy en Colombia; de arriba abajo, el pulso «Tu plata este mes», «Por confirmar» si hay fechas que ya
// llegaron, «Lo que has gastado este mes» (con «Ver detalle», que pregunta al chat), «Cómo cuidamos tus datos» y la
// conversación, que vacía empieza por el saludo con el primer nombre de la cuenta (la primera palabra del nombre guardado);
// todo se desplaza junto y el cuadro de texto queda fijo abajo, sobre la navegación. Sin movimientos, el estado vacío en lugar del pulso y la barra. Qué cuenta el pulso y cómo se parte la barra
// lo decide el API (E17-ECO 4.7): aquí solo se muestra. Sin «Registrar» fijo en 360 px (4.1.2.9); la navegación inferior
// lleva a Movimientos y Presupuesto y el ícono de arriba a la derecha abre PN-71 (E14-GDA 5), que es el Perfil hasta que
// haya PN-66. Esta pantalla hace de sonda de la sesión: un 401 lleva a PN-60 y una cuenta sin autorización, a PN-63 o PN-64
// (`seguirPorAccesoNegado`). Al volver de otra pantalla se pide el pulso otra vez, y la burbuja de esa pantalla se quita: aquí
// la conversación está en la pantalla.
export function Inicio({ navigation }: NativeStackScreenProps<Rutas, 'ResumenDelMes'>) {
  const [estado, setEstado] = useState<Estado>({ fase: 'cargando' });
  const [aviso, setAviso] = useState<DatosDeAviso | null>(null);
  const [nombre, setNombre] = useState<string | null>(null);
  const pantalla = useRef<ControlDePantalla>(null);
  const cuadro = useRef<TextInputInstance>(null);

  // Cada pedido lleva su número: solo el último pinta.
  const ultimo = useRef(0);
  const cargar = useCallback(() => {
    const numero = ++ultimo.current;
    void Promise.all([leerPulso(), listarPendientes()]).then(([pulso, pendientes]) => {
      if (numero !== ultimo.current) return;
      if (pulso.ok && pendientes.ok) {
        // Sin un mes que decir no se inventa uno: el API siempre manda AAAA-MM.
        setEstado(
          mesEnPalabras(pulso.cuerpo.periodo) === null
            ? { fase: 'error', aviso: errorAlCargar }
            : { fase: 'listo', pulso: pulso.cuerpo, pendientes: pendientes.cuerpo },
        );
        return;
      }
      const fallo = pulso.ok ? pendientes : pulso;
      if (!fallo.ok && !seguirPorAccesoNegado(navigation, fallo)) {
        const aviso = avisoDeFallo(fallo, errorAlCargar);
        // Lo ya cargado se queda a la vista, con el aviso encima.
        setEstado((antes) => (antes.fase === 'listo' ? { ...antes, aviso } : { fase: 'error', aviso }));
      }
    });
  }, [navigation]);
  useFocusEffect(cargar);
  useFocusEffect(useCallback(() => volverAInicio(), []));

  // Solo el primer nombre, después del pulso: el pulso es el que sabe si la sesión vale. Sin el nombre no hay saludo y nada
  // más cambia: un 401 lo atiende el pedido del pulso.
  useEffect(() => {
    let vigente = true;
    void miCuenta().then((cuenta) => {
      const primero = cuenta.ok && typeof cuenta.cuerpo.nombre === 'string' ? cuenta.cuerpo.nombre.trim().split(/\s+/)[0] : '';
      if (vigente && primero) setNombre(primero);
    });
    return () => {
      vigente = false;
    };
  }, []);

  const listo = estado.fase === 'listo' ? estado : null;
  const avisoDeCarga = estado.fase === 'error' ? estado.aviso : listo?.aviso;
  const periodo = listo?.pulso.periodo ?? hoyEnColombia().slice(0, 7);
  return (
    <View style={estilos.pantalla}>
      <Pantalla estado={aviso} ref={pantalla}>
        <View style={estilos.encabezado}>
          <Text accessibilityRole="header" style={estilos.titulo}>
            {mesEnPalabras(periodo) ?? ''}
          </Text>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={textos.pagina.perfil}
            accessibilityHint={undefined}
            onPress={() => navigation.navigate('SeguridadDeLaCuenta')}
            style={estilos.perfil}
          >
            <IconoPerfil color={tokens.color.texto.principal} />
          </Pressable>
        </View>
        {avisoDeCarga && (
          <>
            <Aviso {...avisoDeCarga} />
            <Boton
              variante="secundario"
              alTocar={() => {
                // Con el resumen a la vista no se esconde mientras se vuelve a pedir.
                if (!listo) setEstado({ fase: 'cargando' });
                cargar();
              }}
            >
              {textos.acciones.intentarDeNuevo}
            </Boton>
          </>
        )}
        {listo?.pulso.con_movimientos && <TarjetaDelPulso pulso={listo.pulso} />}
        {listo && listo.pendientes.pendientes.length > 0 && (
          <PorConfirmar
            datos={listo.pendientes}
            navigation={navigation}
            alEmpezar={() => setAviso(null)}
            alTerminar={(nuevo) => {
              setAviso(nuevo);
              cargar();
            }}
            refrescar={cargar}
          />
        )}
        {listo?.pulso.con_movimientos && (
          <GastoPorCategoria
            categorias={listo.pulso.categorias}
            alVerDetalle={() => mandarAlChat(navigation, textos.inicio.chat.sugerencia.gasto)}
          />
        )}
        {listo && !listo.pulso.con_movimientos && (
          <Tarjeta titulo={textos.movimientos.vacio.sinMovimientos}>
            <Texto>{textos.inicio.vacio.registraElPrimero}</Texto>
          </Tarjeta>
        )}
        <BotonDeTexto alTocar={() => navigation.navigate('InformacionDePrivacidad', { desdeElMenu: true })}>
          {textos.privacidad.titulo}
        </BotonDeTexto>
        <Conversacion navegacion={navigation} pantalla={pantalla} nombre={nombre} cuadro={cuadro} />
      </Pantalla>
      <CuadroDelChat navegacion={navigation} cuadro={cuadro} />
      <NavegacionInferior activo="inicio" navigation={navigation} />
    </View>
  );
}

const estilos = StyleSheet.create({
  pantalla: { flex: 1, backgroundColor: tokens.color.fondo.pagina },
  encabezado: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: tokens.espacio['4'] },
  titulo: { ...estiloDeTipografia('titulo-2'), flex: 1, color: tokens.color.texto.principal },
  perfil: {
    width: tokens.tamano['tactil-minimo'],
    height: tokens.tamano['tactil-minimo'],
    alignItems: 'center',
    justifyContent: 'center',
  },
});
