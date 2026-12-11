import type { FranjaDelApi } from "../api/pulso";
import { formatearPesos } from "../dinero";
import { franjasDelPulso } from "../pulso";
import { textos } from "../textos/es.generated";
import { Boton } from "./Boton";

// «Lo que has gastado este mes» (E14-PPN 4.1.2.1): el total y la barra apilada por categoría. Las franjas llegan del API
// (las tres de mayor gasto y «Otras»); el color va por su lugar (E14-SDD 3.4). La barra es decorativa para el lector de
// pantalla: el total va como texto y la leyenda, con nombre y monto, desde 600 px; en celular no lleva leyenda y, en su
// lugar, «Ver detalle» (`alVerDetalle`) manda la pregunta al chat, cuya respuesta es el desglose.
export function GastoPorCategoria({
  categorias,
  alVerDetalle,
}: {
  categorias: FranjaDelApi[];
  alVerDetalle?: () => void;
}) {
  const franjas = franjasDelPulso(categorias);
  const total = franjas.reduce((suma, f) => suma + f.centavos, 0n);
  return (
    <section className="tarjeta gasto" aria-labelledby="gasto-titulo">
      <h2 id="gasto-titulo" className="titulo-3">
        {textos.inicio.gastado.titulo}
      </h2>
      {franjas.length === 0 ? (
        <p>{textos.inicio.chat.desglose.sin_gastos}</p>
      ) : (
        <>
          <p className="gasto__total monto-grande cifra">
            {formatearPesos(total)}
          </p>
          <div className="gasto__barra" aria-hidden="true">
            {franjas.map((f) => (
              <span
                key={f.nombre}
                className={`gasto__franja gasto__franja--${f.clase}`}
                style={{ flexGrow: f.milesimas }}
              />
            ))}
          </div>
          <ul className="gasto__leyenda">
            {franjas.map((f) => (
              <li key={f.nombre} className="gasto__fila">
                <span
                  className={`gasto__muestra gasto__franja--${f.clase}`}
                  aria-hidden="true"
                />
                <span className="gasto__nombre">{f.nombre}</span>
                <span className="cifra">{formatearPesos(f.centavos)}</span>
              </li>
            ))}
          </ul>
          {alVerDetalle && (
            <Boton
              variante="texto"
              clase="boton--bajo-600"
              alTocar={alVerDetalle}
            >
              {textos.inicio.pulso.ver_detalle}
            </Boton>
          )}
        </>
      )}
    </section>
  );
}
