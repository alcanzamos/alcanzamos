import { expect, test, type Page } from "@playwright/test";
import { hoyEs14DeDiciembre, pantallas, type Pantalla } from "./pantallas";

// Navegación por tamaño (E14-GDA v0.4, 4 y 5): barra inferior de 0 a 599 px, riel de 96 px de 600 a 1199 (la barra
// lateral de 240 va desde 1200 px, barraLateral.spec.ts) y contenedor de 1440 px desde 1680. Cada corte, justo antes y justo en el valor.
const pantalla = (inicio: string) =>
  pantallas.find((p) => p.nombre.startsWith(inicio))!;
const pn01 = pantalla("PN-01 /movimientos");
const pn71 = pantalla("PN-71");
const registrar = pantalla("F-1 /registrar");
const seRepite = pantalla("PN-03 /registrar/se-repite");
const pn06 = pantalla("PN-06 /presupuesto");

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
      "Inicio",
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
      "Inicio",
      "Movimientos",
      "Presupuesto",
      "Perfil",
    ]);
  });

  test("767 px: el riel lleva Perfil al pie; 768 px: sigue el mismo riel", async ({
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
    expect((await riel(page).boundingBox())!.width).toBe(96);
    await expect(perfil).toBeVisible();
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
    test(`${cuenta.nombre}: «Activo = Perfil» en el riel`, async ({ page }) => {
      await abrir(page, cuenta, 600);
      const enRiel = riel(page).getByRole("link", { name: "Perfil" });
      await expect(enRiel).toHaveAttribute("aria-current", "page");
      await expect(riel(page).locator("[aria-current]:visible")).toHaveCount(1);
    });

  test("«Registrar» no se desplaza: fijo sobre la barra inferior a 599 px y primero en el riel a 600", async ({
    page,
  }) => {
    const menu = pn01;
    for (const [w, lugar] of [
      [599, inferior(page).getByRole("link", { name: "Registrar" })],
      [600, riel(page).getByRole("link").first()],
    ] as const) {
      await abrir(page, menu, w, 200);
      await expect(lugar).toHaveText("Registrar");
      const antes = await lugar.boundingBox();
      // El ratón sobre el contenido: sobre el riel, que también se desplaza, la rueda movería el riel.
      await page.mouse.move(w - 20, 100);
      await page.mouse.wheel(0, 2000);
      await expect
        .poll(() => page.evaluate(() => window.scrollY))
        .toBeGreaterThan(0);
      const despues = (await lugar.boundingBox())!;
      expect(despues.y).toBeCloseTo(antes!.y, 0);
      expect(despues.x).toBeCloseTo(antes!.x, 0);
    }
  });

  test("orden del foco: el riel va antes del contenido y la barra inferior, después", async ({
    page,
  }) => {
    await abrir(page, pn01, 600);
    await page.keyboard.press("Tab");
    await expect(
      riel(page).getByRole("link", { name: "Registrar" }),
    ).toBeFocused();
    await expect(inferior(page)).toHaveCSS("display", "none");

    await abrir(page, pn01, 599);
    await page.keyboard.press("Tab");
    await expect(perfilDelCelular(page)).toBeFocused();
    await expect(riel(page)).toHaveCSS("display", "none");
    await page.keyboard.press("Shift+Tab");
    await page.keyboard.press("Shift+Tab");
    await expect(
      inferior(page).getByRole("link", { name: "Presupuesto" }),
    ).toBeFocused();
  });

  test("599 px en PN-06: barra inferior, «Registrar» fijo e ícono Perfil, como en PN-01", async ({
    page,
  }) => {
    await abrir(page, pn06, 599);
    await expect(inferior(page).getByRole("link")).toHaveText([
      "Registrar",
      "Inicio",
      "Movimientos",
      "Presupuesto",
    ]);
    await expect(perfilDelCelular(page)).toHaveAccessibleName("Perfil");
    await ancho(page, 600);
    await expect(inferior(page)).toHaveCSS("display", "none");
    await expect(perfilSuperior(page)).toHaveCSS("display", "none");
  });

  // Las pantallas que no son principales no llevan ninguna de las tres bajo 600 px; desde 600 siguen con el riel.
  // Son principales Inicio, PN-01, PN-06 y PN-07; PN-02 y «Confirmar todos» quedan sin ellas.
  const principales = [
    ...pantallas.filter((p) => p.nombre.startsWith("Inicio")),
    pn01,
    pn06,
    pantalla("PN-06 /presupuesto con la hoja"),
    ...pantallas.filter((p) => p.nombre.startsWith("PN-07")),
  ];
  const noPrincipales = pantallas.filter(
    (p) => p.lateral && !principales.includes(p),
  );
  for (const otra of noPrincipales)
    test(`${otra.nombre}: a 599 px sin barra inferior, sin «Registrar» fijo y sin ícono Perfil; a 600 px el riel`, async ({
      page,
    }) => {
      await abrir(page, otra, 599);
      await expect(inferior(page)).toHaveCount(0);
      await expect(perfilSuperior(page)).toHaveCount(0);
      await expect(page.getByRole("navigation")).toHaveCount(0);
      await expect(
        page.getByRole("link", { name: "Registrar", exact: true }),
      ).toHaveCount(0);
      await expect(riel(page)).toHaveCSS("display", "none");
      await ancho(page, 600);
      expect((await riel(page).boundingBox())!.width).toBe(96);
      await expect(riel(page).getByRole("link").first()).toHaveText(
        "Registrar",
      );
      await ancho(page, 1280);
      expect((await riel(page).boundingBox())!.width).toBe(240);
    });

  test("PN-71 lleva Atrás a PN-01 a 599 px y no a 600", async ({ page }) => {
    await abrir(page, pn71, 599);
    const atras = page.getByRole("link", { name: "Atrás" });
    await expect(atras).toBeVisible();
    await expect(atras).toHaveAttribute("href", "/movimientos");
    await ancho(page, 600);
    await expect(atras).toBeHidden();
  });

  test("PN-71 abierta desde PN-01: Atrás a 599 px vuelve a PN-01", async ({
    page,
  }) => {
    await abrir(page, pn01, 599);
    await perfilDelCelular(page).click();
    await expect(page).toHaveURL(/\/cuenta\/seguridad$/);
    const atras = page.getByRole("link", { name: "Atrás" });
    await expect(atras).toHaveAttribute("href", "/movimientos");
    await atras.click();
    await expect(page).toHaveURL(/\/movimientos$/);
  });

  test("PN-71 abierta desde Inicio: Atrás a 599 px vuelve a Inicio", async ({
    page,
  }) => {
    await abrir(page, pantalla("Inicio /inicio"), 599);
    await perfilDelCelular(page).click();
    await expect(page).toHaveURL(/\/cuenta\/seguridad$/);
    const atras = page.getByRole("link", { name: "Atrás" });
    await expect(atras).toHaveAttribute("href", "/inicio");
    await atras.click();
    await expect(page).toHaveURL(/\/inicio$/);
  });

  test("PN-71 abierta desde PN-06: Atrás a 599 px vuelve a PN-06", async ({
    page,
  }) => {
    await abrir(page, pn06, 599);
    await perfilDelCelular(page).click();
    await expect(page).toHaveURL(/\/cuenta\/seguridad$/);
    const atras = page.getByRole("link", { name: "Atrás" });
    await expect(atras).toHaveAttribute("href", "/presupuesto");
    await atras.click();
    await expect(page).toHaveURL(/\/presupuesto$/);
  });

  test("PN-71 con la dirección escrita: Atrás a 599 px vuelve a PN-01", async ({
    page,
  }) => {
    await abrir(page, pn71, 599);
    await expect(page.getByRole("link", { name: "Atrás" })).toHaveAttribute(
      "href",
      "/movimientos",
    );
  });

  for (const principal of pantallas.filter((p) => p.nombre.startsWith("PN-07")))
    test(`${principal.nombre}: a 599 px barra inferior, «Registrar» fijo e ícono Perfil; a 600 px el riel`, async ({
      page,
    }) => {
      await abrir(page, principal, 599);
      await expect(inferior(page).getByRole("link")).toHaveText([
        "Registrar",
        "Inicio",
        "Movimientos",
        "Presupuesto",
      ]);
      await expect(perfilDelCelular(page)).toHaveAccessibleName("Perfil");
      await ancho(page, 600);
      await expect(inferior(page)).toHaveCSS("display", "none");
      await expect(perfilSuperior(page)).toHaveCSS("display", "none");
      expect((await riel(page).boundingBox())!.width).toBe(96);
    });

  test("el formulario de registro, PN-02 y «Confirmar todos» están entre las pantallas sin barra inferior", () => {
    for (const inicio of ["PN-02", "«Confirmar todos» /movimientos"])
      expect(noPrincipales.some((p) => p.nombre.startsWith(inicio))).toBe(true);
    expect(noPrincipales).toContain(registrar);
    expect(noPrincipales).toContain(seRepite);
    expect(noPrincipales.length).toBeGreaterThanOrEqual(14);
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
