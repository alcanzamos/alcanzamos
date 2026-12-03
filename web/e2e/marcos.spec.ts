import { expect, test, type Page } from "@playwright/test";
import { hoyEs14DeDiciembre, pantallas } from "./pantallas";
import { sinViolaciones } from "./ayudas";

// Marcos de antes de entrar (E14-GDA v0.4, 13.1): en cada corte, justo antes y justo en el valor, cambia algo que se ve.
// Bajo 600: sin marca. De 600 a 1023: franja de marca arriba. Desde 1024: panel de marca a un lado.
const formularios = [
  "PN-58 /crear-cuenta",
  "PN-59 /revisa-tu-correo",
  "PN-74 /verificar?t=…",
  "PN-60 /entrar",
  "PN-61 /recuperar-acceso",
  "PN-62 /recuperar?t=…",
];
const lecturas = [
  "PN-63 /privacidad",
  "PN-64 /autorizacion",
  "PN-68 /politica (sin sesión)",
];

async function abrir(page: Page, nombre: string, ancho: number) {
  const pantalla = pantallas.find((p) => p.nombre === nombre)!;
  await page.setViewportSize({ width: ancho, height: 800 });
  await hoyEs14DeDiciembre(page);
  await pantalla.preparar(page);
  await pantalla.abrir(page);
  await page.evaluate(() => document.fonts.ready);
}
const tamanoDeLaPromesa = (page: Page) =>
  page
    .locator(".panel-marca__promesa")
    .evaluate((e) => getComputedStyle(e).fontSize);

// Donde queda el símbolo del dibujo en la pantalla (en las unidades del SVG ocupa x 352 a 648 y y 117 a 396). El viewBox
// con que se ve el dibujo sale del fragmento `svgView` de la imagen elegida; el ajuste es `cover`, abajo y al centro.
async function cajaDelSimbolo(page: Page) {
  return page.locator(".panel-marca__camino").evaluate((e) => {
    const img = e as HTMLImageElement;
    const [x, y, ancho, alto] = /viewBox\(([^)]+)\)/
      .exec(img.currentSrc)![1]!
      .split(",")
      .map(Number) as [number, number, number, number];
    const r = img.getBoundingClientRect();
    const escala = Math.max(r.width / ancho, r.height / alto);
    const recorteLado = (ancho * escala - r.width) / 2;
    const recorteArriba = alto * escala - r.height;
    return {
      // Donde empieza la cordillera (x = 0 del SVG).
      cordillera: r.left + (0 - x) * escala - recorteLado,
      izquierda: r.left + (352 - x) * escala - recorteLado,
      derecha: r.left + (648 - x) * escala - recorteLado,
      arriba: r.top + (117 - y) * escala - recorteArriba,
      abajo: r.top + (396 - y) * escala - recorteArriba,
    };
  });
}
// Los bordes derecho e inferior del texto de la promesa: no debe cruzar el símbolo ni salirse de la franja.
const bordesDeLaPromesa = (page: Page) =>
  page.locator(".panel-marca__promesa").evaluate((p) => {
    const rango = document.createRange();
    rango.selectNodeContents(p);
    const cajas = [...rango.getClientRects()];
    return {
      derecho: Math.max(...cajas.map((r) => r.right)),
      inferior: Math.max(...cajas.map((r) => r.bottom)),
    };
  });
const finDeLaPromesa = async (page: Page) =>
  (await bordesDeLaPromesa(page)).derecho;
type Caja = { x: number; y: number; width: number; height: number };
const dentro = (s: Awaited<ReturnType<typeof cajaDelSimbolo>>, c: Caja) => {
  expect(s.izquierda).toBeGreaterThanOrEqual(c.x - 0.5);
  expect(s.derecha).toBeLessThanOrEqual(c.x + c.width + 0.5);
  expect(s.arriba).toBeGreaterThanOrEqual(c.y - 0.5);
  expect(s.abajo).toBeLessThanOrEqual(c.y + c.height + 0.5);
};
// La promesa cabe en dos líneas como máximo.
const lineasDeLaPromesa = (page: Page) =>
  page.locator(".panel-marca__promesa").evaluate((e) => {
    const s = getComputedStyle(e);
    return Math.round(
      e.getBoundingClientRect().height / parseFloat(s.lineHeight),
    );
  });
const caja = async (page: Page, selector: string) =>
  (await page.locator(selector).boundingBox())!;

for (const nombre of formularios) {
  test.describe(`Formulario ${nombre}`, () => {
    test("599: sin marca", async ({ page }) => {
      await abrir(page, nombre, 599);
      await expect(page.locator(".panel-marca")).toBeHidden();
    });

    for (const ancho of [600, 1023]) {
      test(`${ancho}: franja de 360 arriba y formulario de 480 centrado debajo`, async ({
        page,
      }) => {
        await abrir(page, nombre, ancho);
        const franja = await caja(page, ".panel-marca");
        expect(franja).toMatchObject({ x: 0, y: 0, width: ancho, height: 360 });
        const main = await caja(page, "main");
        expect(main.y).toBeGreaterThanOrEqual(360);
        expect(main.width).toBe(480);
        expect(main.x + main.width / 2).toBeCloseTo(ancho / 2, 0);
        await expect(page.getByText("Llegar juntos")).toBeVisible();
        expect(await tamanoDeLaPromesa(page)).toBe("32px");
        await sinViolaciones(page);
      });
    }

    for (const ancho of [600, 768, 1023]) {
      test(`${ancho}: el símbolo queda entero dentro de la franja`, async ({
        page,
      }) => {
        await abrir(page, nombre, ancho);
        const simbolo = await cajaDelSimbolo(page);
        dentro(simbolo, await caja(page, ".panel-marca"));
        expect(await finDeLaPromesa(page)).toBeLessThanOrEqual(
          simbolo.izquierda,
        );
      });
    }

    test("1024: panel a la izquierda de la mitad del ancho y formulario a la derecha", async ({
      page,
    }) => {
      await abrir(page, nombre, 1024);
      const panel = await caja(page, ".panel-marca");
      expect(panel).toMatchObject({ x: 0, y: 0, width: 512 });
      expect(panel.height).toBeGreaterThanOrEqual(800);
      const main = await caja(page, "main");
      expect(main.x).toBeGreaterThanOrEqual(512);
      expect(main.y).toBeLessThan(400);
      // El dibujo mide el ancho del panel y queda abajo: el contenido de 0 a 720 llena el panel.
      const camino = await caja(page, ".panel-marca__camino");
      expect(camino.x).toBe(0);
      expect(camino.width).toBe(512);
      expect(camino.height).toBeCloseTo((512 * 440) / 720, 0);
      expect(camino.y + camino.height).toBeCloseTo(panel.height, 0);
      expect(await tamanoDeLaPromesa(page)).toBe("40px");
      expect(await lineasDeLaPromesa(page)).toBeLessThanOrEqual(2);
      dentro(await cajaDelSimbolo(page), panel);
      // El bloque del formulario queda centrado en su mitad, sin estirar los botones.
      const bloque = await page.locator("main").evaluate((m) => {
        const hijos = [...m.children]
          .map((h) => h.getBoundingClientRect())
          .filter((h) => h.height > 0);
        return {
          arriba: Math.min(...hijos.map((h) => h.top)),
          abajo: Math.max(...hijos.map((h) => h.bottom)),
        };
      });
      expect(bloque.arriba).toBeGreaterThan(24);
      expect(Math.abs((bloque.arriba + bloque.abajo) / 2 - 400)).toBeLessThan(
        24,
      );
      for (const boton of await page.locator("main button[type=submit]").all())
        expect((await boton.boundingBox())!.height).toBeLessThan(80);
      await sinViolaciones(page);
    });
  });
}

for (const nombre of lecturas) {
  test.describe(`Lectura ${nombre}`, () => {
    test("599: sin marca", async ({ page }) => {
      await abrir(page, nombre, 599);
      await expect(page.locator(".panel-marca")).toBeHidden();
    });

    // El proyecto no tiene pruebas de texto al 200 %: sus tokens son px y el tamaño de la letra del navegador no los
    // cambia, así que el 200 % se simula con la promesa al doble (48 px), que es el único texto de la franja.
    for (const ancho of [600, 768, 1023]) {
      for (const doble of [false, true]) {
        test(`${ancho}${doble ? " con el texto al 200 %" : ""}: franja de 180, símbolo entero a la derecha de la promesa y de la cordillera`, async ({
          page,
        }) => {
          await abrir(page, nombre, ancho);
          if (doble)
            await page
              .locator(".panel-marca__promesa")
              .evaluate((p) =>
                p.style.setProperty("font-size", "48px", "important"),
              );
          const franja = await caja(page, ".panel-marca");
          expect(franja).toMatchObject({ x: 0, y: 0, width: ancho });
          // El alto de la franja es un mínimo: con el texto normal mide 180 y con el texto al 200 % puede crecer.
          if (doble) expect(franja.height).toBeGreaterThanOrEqual(180);
          else expect(franja.height).toBe(180);
          const camino = await caja(page, ".panel-marca__camino");
          // Imagen fija de 768 × 180, pegada abajo a la derecha de la franja.
          expect(camino).toMatchObject({ width: 768, height: 180 });
          expect(camino.x + camino.width).toBe(ancho);
          expect(camino.y + camino.height).toBe(franja.y + franja.height);
          const simbolo = await cajaDelSimbolo(page);
          expect(simbolo.cordillera).toBeCloseTo(camino.x + 360, 0);
          dentro(simbolo, franja);
          // Con un margen de 8 px arriba y abajo.
          expect(simbolo.arriba - franja.y).toBeGreaterThanOrEqual(8);
          expect(
            franja.y + franja.height - simbolo.abajo,
          ).toBeGreaterThanOrEqual(8);
          // El texto no se corta por abajo: la franja crece y lo contiene.
          expect((await bordesDeLaPromesa(page)).inferior).toBeLessThanOrEqual(
            franja.y + franja.height,
          );
          const fin = await finDeLaPromesa(page);
          expect(fin).toBeLessThanOrEqual(simbolo.cordillera);
          expect(fin).toBeLessThanOrEqual(simbolo.izquierda);
          if (!doble) {
            expect(await tamanoDeLaPromesa(page)).toBe("24px");
            await sinViolaciones(page);
          }
        });
      }
    }

    test("1024: panel de un tercio, arriba y fijo al desplazar", async ({
      page,
    }) => {
      await abrir(page, nombre, 1024);
      const panel = await caja(page, ".panel-marca");
      expect(panel.x).toBe(0);
      expect(panel.width).toBeCloseTo(1024 / 3, 0);
      expect(panel.height).toBeGreaterThanOrEqual(800);
      await page.evaluate(() => window.scrollTo(0, 300));
      expect(await page.evaluate(() => window.scrollY)).toBeGreaterThan(0);
      expect((await caja(page, ".panel-marca")).y).toBe(0);
      // Sin token de 28 px: el panel de un tercio conserva el de titulo-2.
      expect(await tamanoDeLaPromesa(page)).toBe("24px");
      expect(await lineasDeLaPromesa(page)).toBeLessThanOrEqual(2);
      dentro(await cajaDelSimbolo(page), panel);
      await sinViolaciones(page);
    });
  });
}

test("a 1440 el panel de la mitad mide 720 y el dibujo llena su ancho", async ({
  page,
}) => {
  await abrir(page, "PN-60 /entrar", 1440);
  const camino = await caja(page, ".panel-marca__camino");
  expect(camino).toMatchObject({ x: 0, width: 720, height: 440 });
});

// El alto de cada marco es un mínimo: si la promesa necesita más lugar, el marco crece y la promesa no se corta
// (texto al 200 %, simulado con la promesa al doble de su tamaño).
for (const nombre of ["PN-60 /entrar", "PN-64 /autorizacion"]) {
  for (const ancho of [600, 767, 768, 1023, 1024, 1440]) {
    for (const doble of [false, true]) {
      test(`${nombre} a ${ancho}${doble ? " con el texto al 200 %" : ""}: la promesa no se corta y el marco es un mínimo`, async ({
        page,
      }) => {
        await abrir(page, nombre, ancho);
        const promesa = page.locator(".panel-marca__promesa");
        if (doble)
          await promesa.evaluate((p) => {
            const px = parseFloat(getComputedStyle(p).fontSize) * 2;
            p.style.setProperty("font-size", `${px}px`, "important");
          });
        const marca = await caja(page, ".panel-marca");
        const ajuste = await page.locator(".panel-marca").evaluate((m) => ({
          promesa: [
            m.querySelector(".panel-marca__promesa")!.scrollHeight,
            m.querySelector(".panel-marca__promesa")!.clientHeight,
          ],
          marco: [m.scrollHeight, m.clientHeight],
          overflow: getComputedStyle(m).overflowY,
        }));
        // Nada se corta: ni la promesa ni el marco tienen contenido fuera de su caja.
        expect(ajuste.promesa[0]).toBe(ajuste.promesa[1]);
        expect(ajuste.marco[0]).toBe(ajuste.marco[1]);
        const bordes = await bordesDeLaPromesa(page);
        expect(bordes.inferior).toBeLessThanOrEqual(marca.y + marca.height);
        expect(bordes.derecho).toBeLessThanOrEqual(marca.x + marca.width);
        // El alto mínimo: exacto con el texto normal; con el doble, igual o más.
        const minimo =
          ancho >= 1024 ? 800 : nombre.startsWith("PN-60") ? 360 : 180;
        if (doble) expect(marca.height).toBeGreaterThanOrEqual(minimo);
        else if (ancho < 1024) expect(marca.height).toBe(minimo);
        else expect(marca.height).toBe(800);
        // El dibujo sigue abajo.
        const camino = await caja(page, ".panel-marca__camino");
        expect(camino.y + camino.height).toBeCloseTo(marca.y + marca.height, 0);
      });
    }
  }
}

test("el lector de pantalla no anuncia el dibujo «Camino»", async ({
  page,
}) => {
  await abrir(page, "PN-60 /entrar", 1024);
  const arbol = await page.locator("body").ariaSnapshot();
  expect(arbol).toContain("Llegar juntos a fin de mes, sin culpa.");
  expect(arbol.match(/- img/g)).toHaveLength(1);
  const camino = page.locator(".panel-marca__camino");
  await expect(camino).toHaveAttribute("aria-hidden", "true");
  await expect(camino).toHaveAttribute("alt", "");
  expect(await camino.evaluate((e) => e.tabIndex)).toBe(-1);
});
