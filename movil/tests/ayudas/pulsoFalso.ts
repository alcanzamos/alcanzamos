import type { FranjaDelApi, Pulso } from '../../src/api/pulso';
import { respuestaJson } from './fetchFalso';

/** Un pulso de Inicio con los datos de E14-PPN 4.1.2.2 (ingresos $1.200.000, gastado $850.000); cada prueba cambia lo suyo. */
export const pulso = (cambios: Partial<Pulso> = {}): Pulso => ({
  periodo: '2026-12',
  ingresos_centavos: '120000000',
  gastado_centavos: '85000000',
  por_gastar_centavos: '0',
  faltan_centavos: '0',
  quedan_centavos: '35000000',
  estado: 'quedan',
  con_presupuesto: false,
  con_movimientos: true,
  categorias: [],
  ...cambios,
});

/** Una franja de la barra tal como la manda el API. */
export const franja = (nombre: string, centavos: string, otras = false): FranjaDelApi => ({
  nombre,
  gastado_centavos: centavos,
  otras,
});

/** La cuenta de la persona que entra en las pruebas: el saludo lleva solo su primer nombre. */
export const cuentaDeLaura = { nombre: 'Laura Gómez Ruiz', correo: 'laura@ejemplo.com' };

/**
 * Lo que contesta el API a los tres pedidos con que abre Inicio, en el orden en que salen (el pulso, lo por confirmar y la
 * cuenta), para las pruebas que preparan las respuestas en fila.
 */
export const respuestasDeInicio = () => [
  respuestaJson(200, pulso()),
  respuestaJson(200, { pendientes: [], resumen: { total: 0, ingresos: 0, gastos: 0 } }),
  respuestaJson(200, cuentaDeLaura),
];

/** Los tres pedidos de Inicio cuando la cuenta aún no autorizó sus datos: los tres dicen lo mismo. */
export const respuestasSinAutorizacion = () =>
  [1, 2, 3].map(() => respuestaJson(403, { error: 'autorizacion_pendiente' }));
