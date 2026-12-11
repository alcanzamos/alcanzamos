import { BotonEnlace } from "../componentes/Boton";
import { Pagina } from "../componentes/Pagina";
import { textos } from "../textos/es.generated";

const t = textos.paginaNoEncontrada;

// Página que no existe (E14-PCP 4.17): una dirección que la app no tiene. Se queda en la dirección escrita y no pide
// nada al API, así que es la misma con sesión y sin ella: sin navegación y sin la marca de antes de entrar. El título es
// el h1 de la pantalla (no un Aviso, que lo repetiría). «Ir al inicio» lleva siempre a /inicio; sin sesión, Inicio recibe
// el 401 de siempre y sigue a /entrar.
export function PaginaNoEncontrada() {
  return (
    <Pagina titulo={t.titulo}>
      <p>{t.mensaje}</p>
      <BotonEnlace href="/inicio">{t.irAlInicio}</BotonEnlace>
    </Pagina>
  );
}
