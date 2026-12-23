import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { simboloInverso } from '../../assets/marca/simboloInverso';

describe('simboloInverso', () => {
  it('es el mismo SVG de marca/simbolo-inverso.svg, sin cambios', () => {
    const original = readFileSync(join(__dirname, '../../../marca/simbolo-inverso.svg'), 'utf8').trim();
    expect(simboloInverso).toBe(original);
  });
});
