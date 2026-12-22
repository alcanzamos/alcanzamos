import { cifraDelPulso, detalleDelPulso, franjasDelPulso } from '../src/pulso';
import { franja, pulso } from './ayudas/pulsoFalso';

describe('la cifra del pulso (E14-PPN 4.1.2.2)', () => {
  it('con saldo es «quedan» con la cifra', () => {
    expect(cifraDelPulso(pulso())).toEqual({ estado: 'quedan', centavos: 35000000n });
  });

  it('con faltante es «faltan» con la cifra, nunca negativa', () => {
    expect(
      cifraDelPulso(pulso({ estado: 'faltan', faltan_centavos: '13000000', quedan_centavos: '0' })),
    ).toEqual({ estado: 'faltan', centavos: 13000000n });
  });

  it('con balance 0 es «quedan» con 0', () => {
    expect(cifraDelPulso(pulso({ quedan_centavos: '0', faltan_centavos: '0' }))).toEqual({
      estado: 'quedan',
      centavos: 0n,
    });
  });

  it('los centavos de 64 bits son exactos', () => {
    expect(cifraDelPulso(pulso({ quedan_centavos: '9223372036854775807' })).centavos).toBe(9223372036854775807n);
  });
});

describe('el detalle de la tarjeta (aprobado el 2026-12-10)', () => {
  it('con presupuesto dice lo que falta del presupuesto', () => {
    expect(detalleDelPulso(pulso({ con_presupuesto: true }))).toBe(
      'Cuenta lo que entró y salió en diciembre y lo que falta de tu presupuesto. No incluye lo que tenías antes.',
    );
  });

  it('sin presupuesto, y en la cuenta de un menor, no lo menciona', () => {
    expect(detalleDelPulso(pulso({ con_presupuesto: false }))).toBe(
      'Cuenta lo que entró y salió en diciembre. No incluye lo que tenías antes.',
    );
  });

  it('el mes sale del periodo del API y va en minúscula: «en enero»', () => {
    const detalle = detalleDelPulso(pulso({ periodo: '2027-01' }));
    expect(detalle).toContain('salió en enero.');
    expect(detalle).not.toContain('Enero');
  });
});

describe('las franjas de la barra (E14-PPN 4.1.2.1)', () => {
  const cuatro = [
    franja('Arriendo o cuota de vivienda', '65000000'),
    franja('Alimentación', '12000000'),
    franja('Transporte', '4000000'),
    franja('Otras', '4000000', true),
  ];

  it('el color va por el lugar: franja 1, 2 y 3, y «Otras» al final', () => {
    expect(franjasDelPulso(cuatro).map((f) => [f.nombre, f.clase])).toEqual([
      ['Arriendo o cuota de vivienda', 'franja-1'],
      ['Alimentación', 'franja-2'],
      ['Transporte', 'franja-3'],
      ['Otras', 'franja-otras'],
    ]);
  });

  it('el ancho es proporcional al monto, en milésimas y exacto con enteros grandes', () => {
    expect(franjasDelPulso(cuatro).map((f) => f.milesimas)).toEqual([764, 141, 47, 47]);
    const grandes = franjasDelPulso([franja('A', '9223372036854775806'), franja('B', '9223372036854775806')]);
    expect(grandes.map((f) => f.milesimas)).toEqual([500, 500]);
  });

  it('«Otras» lleva su color aunque haya menos de tres categorías antes', () => {
    const franjas = franjasDelPulso([franja('Alimentación', '30000000'), franja('Otras', '10000000', true)]);
    expect(franjas.map((f) => f.clase)).toEqual(['franja-1', 'franja-otras']);
  });

  it('sin gastos no hay franjas, y una franja en cero no se dibuja', () => {
    expect(franjasDelPulso([])).toEqual([]);
    expect(franjasDelPulso([franja('Alimentación', '100'), franja('Otras', '0', true)])).toHaveLength(1);
  });
});
