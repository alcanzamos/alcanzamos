// @vitest-environment node
import { readdirSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

// E17-ECO 4.5 y D-123 sobre las hojas CSS (ESLint solo mira TypeScript). tokens.css se excluye: es la fuente de las medidas.
const aqui = new URL("../../src/estilos/", import.meta.url);
const hojas = readdirSync(aqui)
  .filter((nombre) => nombre.endsWith(".css") && nombre !== "tokens.css")
  .map((nombre) => ({
    nombre,
    texto: readFileSync(new URL(nombre, aqui), "utf8"),
  }));

// Los comentarios y las reglas @font-face (que declaran la fuente, no la usan) no cuentan.
const sinComentarios = (css: string) => css.replace(/\/\*[\s\S]*?\*\//g, "");
const sinFontFace = (css: string) => css.replace(/@font-face\s*{[^}]*}/g, "");
const estilosDeUso = (css: string) => sinFontFace(sinComentarios(css));

// Los cortes son píxeles y viven solo en el preludio de @media (una consulta no puede usar un
// token). Fuera de los preludios, ni px ni ch.
const preludios = (css: string) => css.match(/@media[^{]*/g) ?? [];
const sinPreludios = (css: string) => css.replace(/@media[^{]*/g, "@media ");

describe("hojas de estilo", () => {
  it("hay hojas que revisar", () => {
    expect(hojas.length).toBeGreaterThan(0);
  });

  it.each(hojas)("$nombre no usa colores ni medidas sueltas", ({ texto }) => {
    const css = estilosDeUso(texto);
    expect(css).not.toMatch(/#[0-9a-fA-F]{3,8}\b/);
    expect(css).not.toMatch(/\b(rgba?|hsla?)\(/);
    expect(sinPreludios(css)).not.toMatch(/\d(px|rem|em)\b/);
    expect(css).not.toMatch(/\d(rem|em)\b/);
    expect(css).not.toMatch(/--paleta-/);
  });

  it.each(hojas)(
    "$nombre no usa ch en las consultas de medios",
    ({ texto }) => {
      for (const preludio of preludios(estilosDeUso(texto))) {
        expect(preludio).not.toMatch(/\dch\b/);
      }
    },
  );

  it("el filtro de px solo mira fuera de @media", () => {
    expect(
      sinPreludios("@media (min-width: 600px) { a { top: 1px } }"),
    ).toMatch(/1px/);
    expect(
      sinPreludios("@media (min-width: 600px) { a { top: 0 } }"),
    ).not.toMatch(/px/);
  });

  it.each(hojas)("$nombre no activa ss02 ni dominios fijos", ({ texto }) => {
    const css = sinComentarios(texto);
    expect(css).not.toMatch(/ss02/i);
    expect(css).not.toMatch(/font-feature-settings/);
    expect(css).not.toMatch(/https?:\/\//);
  });
});
