import { expect, test, type Page } from "@playwright/test";
import { sinViolaciones } from "./ayudas";
import { apiDeInicio } from "./datosDeInicio";
import { hoyEs14DeDiciembre } from "./pantallas";

// «Cómo cuidamos tus datos» a un toque de Inicio en cada corte de E14-GDA 12 y 13, justo antes y justo en el valor: el
// enlace se ve, abre PN-63 desde el menú (una sola pantalla en medio: ninguna), y Atrás vuelve a Inicio, también con el
// teclado.
const CORTES = [599, 600, 1023, 1024, 1199, 1200, 1679, 1680];

async function abrirInicio(page: Page, ancho: number) {
  await page.setViewportSize({ width: ancho, height: 900 });
  await hoyEs14DeDiciembre(page);
  await apiDeInicio(page);
  await page.goto("/inicio");
  await expect(
    page.getByRole("region", { name: "Tu plata este mes" }),
  ).toBeVisible();
  await page.evaluate(() => document.fonts.ready);
}

const entrada = (page: Page) =>
  page.getByRole("main").getByRole("link", { name: "Cómo cuidamos tus datos" });

test.describe("«Cómo cuidamos tus datos» desde Inicio", () => {
  for (const ancho of CORTES) {
    test(`${ancho} px: a un toque, con Atrás a Inicio y sin violaciones de axe`, async ({
      page,
    }) => {
      await abrirInicio(page, ancho);
      await entrada(page).scrollIntoViewIfNeeded();
      await expect(entrada(page)).toBeVisible();
      await sinViolaciones(page);

      await entrada(page).click();
      await expect(page).toHaveURL(/\/cuenta\/privacidad\?desde=%2Finicio$/);
      const titulo = page.getByRole("heading", {
        level: 1,
        name: "Cómo cuidamos tus datos",
      });
      await expect(titulo).toBeFocused();
      await expect(page.getByRole("region")).toHaveCount(8);
      await expect(page.getByRole("main").getByRole("button")).toHaveCount(0);
      await sinViolaciones(page);

      await page.getByRole("link", { name: "Atrás" }).click();
      await expect(page).toHaveURL(/\/inicio$/);
      await expect(
        page.getByRole("region", { name: "Tu plata este mes" }),
      ).toBeVisible();
    });

    test(`${ancho} px: con el teclado se llega, se abre con Enter y Atrás con Enter vuelve a Inicio`, async ({
      page,
    }) => {
      await abrirInicio(page, ancho);
      // Tab desde el cuadro del chat llega al enlace sin pasar por nada que no se pueda ver.
      for (let i = 0; i < 40; i++) {
        await page.keyboard.press("Tab");
        if (await entrada(page).evaluate((e) => e === document.activeElement))
          break;
      }
      await expect(entrada(page)).toBeFocused();
      await page.keyboard.press("Enter");
      await expect(page).toHaveURL(/\/cuenta\/privacidad\?desde=%2Finicio$/);

      const atras = page.getByRole("link", { name: "Atrás" });
      for (let i = 0; i < 40; i++) {
        await page.keyboard.press("Tab");
        if (await atras.evaluate((e) => e === document.activeElement)) break;
      }
      await expect(atras).toBeFocused();
      await page.keyboard.press("Enter");
      await expect(page).toHaveURL(/\/inicio$/);
    });
  }

  test("desde Inicio, «Leer la política completa» y su Atrás vuelven a PN-63 y de ahí Atrás vuelve a Inicio", async ({
    page,
  }) => {
    await abrirInicio(page, 1200);
    await entrada(page).click();
    await page.getByRole("link", { name: "Leer la política completa" }).click();
    await expect(page).toHaveURL(/\/politica\?desde=/);
    await page.getByRole("link", { name: "Atrás" }).click();
    await expect(page).toHaveURL(/\/cuenta\/privacidad\?desde=%2Finicio$/);
    await page.getByRole("link", { name: "Atrás" }).click();
    await expect(page).toHaveURL(/\/inicio$/);
  });
});
