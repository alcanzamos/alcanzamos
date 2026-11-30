import { expect, test } from "@playwright/test";
import { hoyEs14DeDiciembre, pantallas } from "./pantallas";

// Cortes en píxeles de la hoja de estilos que no prueban ya navegacionLateral.spec.ts (barra lateral, 768 y 1008) ni
// sinDesplazamiento.spec.ts: cada uno, justo antes y justo en el valor, con algo que cambia en ese ancho.
const conHoja = pantallas.find((p) =>
  p.nombre.startsWith("PN-06 /presupuesto con la hoja"),
)!;
const presupuesto = pantallas.find((p) => p.nombre === "PN-06 /presupuesto")!;

test.describe("Cortes en píxeles de 768", () => {
  test("la hoja es hoja inferior con velo a 767 px y panel sin velo a 768", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 767, height: 900 });
    await hoyEs14DeDiciembre(page);
    await conHoja.preparar(page);
    await conHoja.abrir(page);
    const velo = page.locator(".hoja__velo");
    const hoja = page.locator(".hoja");
    await expect(velo).toBeVisible();
    expect((await hoja.boundingBox())!.width).toBeGreaterThanOrEqual(767 - 1);
    await page.setViewportSize({ width: 768, height: 900 });
    await expect(velo).toBeHidden();
    expect((await hoja.boundingBox())!.width).toBeLessThan(768 - 100);
  });

  test("Presupuesto es una columna a 767 px y dos a 768", async ({ page }) => {
    await page.setViewportSize({ width: 767, height: 900 });
    await hoyEs14DeDiciembre(page);
    await presupuesto.preparar(page);
    await presupuesto.abrir(page);
    const pistas = () =>
      page
        .locator(".presupuesto")
        .evaluate(
          (e) => getComputedStyle(e).gridTemplateColumns.split(" ").length,
        );
    expect(await pistas()).toBe(1);
    await page.setViewportSize({ width: 768, height: 900 });
    expect(await pistas()).toBe(2);
  });
});
