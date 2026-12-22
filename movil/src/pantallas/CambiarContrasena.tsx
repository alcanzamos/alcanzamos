import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import { useRef, useState } from 'react';
import type { TextInputInstance } from 'react-native';
import { cambiarContrasena } from '../api/acceso';
import { useAvisarErrores } from '../anuncios';
import { Aviso } from '../componentes/Aviso';
import { Boton } from '../componentes/Boton';
import { CampoDeContrasena } from '../componentes/CampoDeContrasena';
import { Pantalla } from '../componentes/Pantalla';
import { Texto } from '../componentes/Texto';
import { seguirPorAccesoNegado } from '../navegacion/accesoNegado';
import type { Rutas } from '../navegacion/rutas';
import { avisoDeFallo, avisos, textoDeErrorDeCampo, type DatosDeAviso } from '../textos';
import { textos } from '../textos/es.generated';

// PN-73 · Cambiar la contraseña con la sesión iniciada (E14-PCP 4.15). Sin la fila del menor (solo si la cuenta es de un
// menor: llega con I11). El título lo pone la barra nativa; Atrás vuelve a PN-71.
export function CambiarContrasena({ navigation }: NativeStackScreenProps<Rutas, 'CambiarContrasena'>) {
  const [actual, setActual] = useState('');
  const [nueva, setNueva] = useState('');
  const [errores, setErrores] = useState<{ actual?: string; nueva?: string }>({});
  const [aviso, setAviso] = useState<DatosDeAviso | null>(null);
  const [enviando, setEnviando] = useState(false);
  const campoActual = useRef<TextInputInstance>(null);
  const campoNueva = useRef<TextInputInstance>(null);
  const avisarErrores = useAvisarErrores();

  async function enviar() {
    if (enviando) return;
    setEnviando(true);
    const respuesta = await cambiarContrasena({ contrasena_actual: actual, contrasena_nueva: nueva });
    setEnviando(false);
    // Las demás sesiones se cierran en el API; esta sigue abierta y el token del Keystore no cambia.
    // PN-73 solo se abre desde PN-71, que sigue en la pila sobre Inicio: se vuelve a ella con el aviso y el Atrás de PN-71 va a Inicio.
    if (respuesta.ok) return navigation.popTo('SeguridadDeLaCuenta', { llegada: 'contrasena_cambiada' }, { merge: true });
    if (seguirPorAccesoNegado(navigation, respuesta)) return;
    const delCampo: { actual?: string; nueva?: string } = {};
    if (respuesta.codigo === 'contrasena_actual_incorrecta')
      delCampo.actual = textoDeErrorDeCampo(respuesta.codigo, 'contrasenaDeAhora');
    if (respuesta.codigo === 'validacion') {
      const { contrasena_actual: deAhora, contrasena_nueva: nuevaCodigo } = respuesta.campos;
      if (deAhora) delCampo.actual = textoDeErrorDeCampo(deAhora, 'contrasenaDeAhora');
      if (nuevaCodigo) delCampo.nueva = textoDeErrorDeCampo(nuevaCodigo, 'contrasenaNueva');
    }
    setErrores(delCampo);
    setAviso(delCampo.actual || delCampo.nueva ? null : avisoDeFallo(respuesta, avisos.errorAlCambiarContrasena));
    avisarErrores([
      { error: delCampo.actual, campo: campoActual },
      { error: delCampo.nueva, campo: campoNueva },
    ]);
  }

  return (
    <Pantalla conBarra>
      <Texto>{textos.cambiarContrasena.intro}</Texto>
      {aviso && <Aviso {...aviso} />}
      <CampoDeContrasena
        ref={campoActual}
        etiqueta={textos.campos.contrasenaDeAhora.etiqueta}
        autocompletar="current-password"
        valor={actual}
        alCambiar={setActual}
        error={errores.actual}
      />
      <CampoDeContrasena
        ref={campoNueva}
        etiqueta={textos.campos.contrasenaNueva.etiquetaPropia}
        ayuda={textos.campos.contrasena.ayuda}
        autocompletar="new-password"
        valor={nueva}
        alCambiar={setNueva}
        error={errores.nueva}
      />
      <Boton ocupado={enviando} alTocar={() => void enviar()}>
        {textos.acciones.guardarLaContrasena}
      </Boton>
      <Boton variante="secundario" alTocar={() => navigation.goBack()}>
        {textos.cambiarContrasena.ahoraNo}
      </Boton>
    </Pantalla>
  );
}
