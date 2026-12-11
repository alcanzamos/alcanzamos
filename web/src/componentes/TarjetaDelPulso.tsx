import type { Pulso } from "../api/pulso";
import { formatearPesos } from "../dinero";
import { cifraDelPulso, detalleDelPulso } from "../pulso";
import { formatear, textos } from "../textos/es.generated";
import { cifras } from "./Cifras";
import { IconoAtencion } from "./Iconos";

const p = textos.inicio.pulso;

// «Tu plata este mes» (E14-PPN 4.1.2.2): Tarjeta con Monto · Grande. Con faltante, la cifra va en Atención con su ícono,
// sin rojo y sin signo menos; con saldo (también $0), en Neutro. No lleva enlace: el pulso no abre nada (E14-PPN 4.1.2.6).
export function TarjetaDelPulso({ pulso }: { pulso: Pulso }) {
  const { estado, centavos } = cifraDelPulso(pulso);
  const monto = formatearPesos(centavos);
  const faltan = estado === "faltan";
  return (
    <section className="tarjeta pulso" aria-labelledby="pulso-titulo">
      <h2 id="pulso-titulo" className="titulo-3">
        {p.titulo}
      </h2>
      <p
        className={`pulso__cifra monto-grande pulso__cifra--${faltan ? "atencion" : "neutro"}`}
      >
        {faltan && <IconoAtencion />}
        <span>
          {cifras(formatear(faltan ? p.faltan : p.quedan, { monto }))}
        </span>
      </p>
      <p className="ayuda">{cifras(detalleDelPulso(pulso))}</p>
    </section>
  );
}
