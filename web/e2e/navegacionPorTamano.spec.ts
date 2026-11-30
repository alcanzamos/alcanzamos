import { expect, test, type Page } from "@playwright/test";
import { hoyEs14DeDiciembre, pantallas, type Pantalla } from "./pantallas";

// Navegación por tamaño (E14-GDA v0.4, 4 y 5): barra inferior de 0 a 599 px, riel de 96 px de 600 a 767 (la barra
// lateral de 240 sigue desde 768 px) y contenedor de 1440 px desde 1680. Cada corte, justo antes y justo en el valor.
const pantalla = (inicio: string) =>
  pantallas.find((p) => p.nombre.startsWith(inicio))!;
const pn01 = pantalla("PN-01 /movimientos");
const pn71 = pantalla("PN-71");
const registrar = pantalla("F-1 /registrar");
const seRepite = pantalla("PN-03 /registrar/se-repite");

const riel = (page: Page) => page.locator("nav.navegacion-lateral");
const inferior = (page: Page) => page.locator("nav.navegacion-inferior");
const perfilSuperior = (page: Page) => page.locator(".perfil-superior");
const perfilDelCelular = (page: Page) => page.locator(".perfil-superior a");

async function abrir(page: Page, p: Pantalla, ancho: number, alto = 900) {
  await page.setViewportSize({ width: ancho, height: alto });
  await hoyEs14DeDiciembre(page);
  await p.preparar(page);
  await p.abrir(page);
  await page.evaluate(() => document.fonts.ready);
}
const ancho = async (page: Page, ancho: number) =>
  page.setViewportSize({ width: ancho, height: 900 });

test.describe("Barra inferior (celular) y riel (tablet)", () => {
  test("599 px: barra inferior con «Registrar» encima y Perfil arriba a la derecha; 600 px: riel de 96", async ({
    page,
  }) => {
    await abrir(page, pn01, 599);
    await expect(inferior(page)).toBeVisible();
    await expect(riel(page)).toHaveCSS("display", "none");
    await expect(inferior(page).getByRole("link")).toHaveText([
      "Registrar",
      "Movimientos",
      "Presupuesto",
    ]);
    const caja = (await inferior(page).boundingBox())!;
    expect(caja.y + caja.height).toBe(900);
    const registrar = (await inferior(page)
      .getByRole("link", { name: "Registrar" })
      .boundingBox())!;
    const movimientos = (await inferior(page)
      .getByRole("link", { name: "Movimientos" })
      .boundingBox())!;
    expect(registrar.y + registrar.height).toBeLessThanOrEqual(movimientos.y);
    const perfil = perfilDelCelular(page);
    await expect(perfil).toBeVisible();
    await expect(perfil).toHaveAccessibleName("Perfil");
    const cajaPerfil = (await perfil.boundingBox())!;
    expect(cajaPerfil.x + cajaPerfil.width).toBeGreaterThan(599 - 32);
    expect(cajaPerfil.y).toBeLessThan(80);

    await ancho(page, 600);
    await expect(inferior(page)).toHaveCSS("display", "none");
    await expect(perfilSuperior(page)).toHaveCSS("display", "none");
    expect((await riel(page).boundingBox())!.width).toBe(96);
    const enlaces = riel(page).getByRole("link");
    await expect(enlaces).toHaveText([
      "Registrar",
      "Movimientos",
      "Presupuesto",
      "Perfil",
    ]);
  });

  test("767 px: el riel lleva Perfil al pie; 768 px: la barra lateral de 240 sigue como estaba, sin él", async ({
    page,
  }) => {
    await abrir(page, pn01, 767);
    expect((await riel(page).boundingBox())!.width).toBe(96);
    const perfil = riel(page).getByRole("link", { name: "Perfil" });
    await expect(perfil).toBeVisible();
    const alto = (await riel(page).boundingBox())!.height;
    expect((await perfil.boundingBox())!.y).toBeGreaterThan(alto / 2);
    await expect(inferior(page)).toHaveCSS("display", "none");
    await ancho(page, 768);
    expect((await riel(page).boundingBox())!.width).toBe(240);
    await expect(perfil).toBeHidden();
  });

  test("nunca hay dos navegaciones a la vista ni un ancho sin ninguna", async ({
    page,
  }) => {
    await abrir(page, pn01, 360);
    for (const w of [360, 599, 600, 767, 768, 1199, 1200, 1679, 1680, 1920]) {
      await ancho(page, w);
      await expect(page.getByRole("navigation")).toHaveCount(1);
    }
  });

  for (const cuenta of pantallas.filter((p) => p.lateral?.activo === "Perfil"))
    test(`${cuenta.nombre}: «Activo = Perfil» en el riel y en el ícono del celular`, async ({
      page,
    }) => {
      await abrir(page, cuenta, 600);
      const enRiel = riel(page).getByRole("link", { name: "Perfil" });
      await expect(enRiel).toHaveAttribute("aria-current", "page");
      await expect(riel(page).locator("[aria-current]")).toHaveCount(1);
      await ancho(page, 599);
      await expect(perfilDelCelular(page)).toHaveAttribute(
        "aria-current",
        "page",
      );
    });

  test("«Registrar» no se desplaza: fijo sobre la barra inferior a 599 px y primero en el riel a 600", async ({
    page,
  }) => {
    const menu = pantalla("PN-63 /cuenta/privacidad");
    for (const [w, lugar] of [
      [599, inferior(page).getByRole("link", { name: "Registrar" })],
      [600, riel(page).getByRole("link").first()],
    ] as const) {
      await abrir(page, menu, w, 500);
      await expect(lugar).toHaveText("Registrar");
      const antes = await lugar.boundingBox();
      await page.mouse.wheel(0, 2000);
      await expect
        .poll(() => page.evaluate(() => window.scrollY))
        .toBeGreaterThan(0);
      expect(await lugar.boundingBox()).toEqual(antes);
    }
  });

  test("orden del foco: el riel va antes del contenido y la barra inferior, después", async ({
    page,
  }) => {
    await abrir(page, pn71, 600);
    await page.keyboard.press("Tab");
    await expect(
      riel(page).getByRole("link", { name: "Registrar" }),
    ).toBeFocused();
    await expect(inferior(page)).toHaveCSS("display", "none");

    await abrir(page, pn71, 599);
    await page.keyboard.press("Tab");
    await expect(perfilDelCelular(page)).toBeFocused();
    await expect(riel(page)).toHaveCSS("display", "none");
    await page.keyboard.press("Shift+Tab");
    await page.keyboard.press("Shift+Tab");
    await expect(
      inferior(page).getByRole("link", { name: "Presupuesto" }),
    ).toBeFocused();
  });

  for (const sinBarra of [registrar, seRepite])
    test(`${sinBarra.nombre}: a 599 px sin barra inferior; a 600 px el riel con «Registrar» primero`, async ({
      page,
    }) => {
      await abrir(page, sinBarra, 599);
      await expect(inferior(page)).toHaveCount(0);
      await expect(perfilDelCelular(page)).toBeVisible();
      await expect(perfilDelCelular(page)).toHaveAccessibleName("Perfil");
      await expect(riel(page)).toHaveCSS("display", "none");
      await ancho(page, 600);
      await expect(perfilSuperior(page)).toHaveCSS("display", "none");
      expect((await riel(page).boundingBox())!.width).toBe(96);
      await expect(riel(page).getByRole("link").first()).toHaveText(
        "Registrar",
      );
      await ancho(page, 1280);
      expect((await riel(page).boundingBox())!.width).toBe(240);
    });
});

test.describe("Contenedor de 1440 desde 1680 px", () => {
  const medidas = (page: Page) =>
    page.locator("main.columna--ancha").evaluate((e) => {
      const estilo = getComputedStyle(e);
      return {
        margen: estilo.paddingLeft,
        separacion: estilo.rowGap,
        ancho: e.getBoundingClientRect().width,
        x: e.getBoundingClientRect().x,
      };
    });

  test("1679 px: margen 16 y separación 16; 1680 px: margen 48 y separación 32", async ({
    page,
  }) => {
    await abrir(page, pn01, 1679);
    expect(await medidas(page)).toMatchObject({
      margen: "16px",
      separacion: "16px",
    });
    await ancho(page, 1680);
    expect(await medidas(page)).toMatchObject({
      margen: "48px",
      separacion: "32px",
    });
  });

  test("1920 px: el contenido mide 1440 y queda centrado junto a la barra", async ({
    page,
  }) => {
    await abrir(page, pn01, 1920);
    const { ancho, x } = await medidas(page);
    expect(ancho).toBe(1440);
    expect(x).toBe(240 + (1920 - 240 - 1440) / 2);
  });
});
