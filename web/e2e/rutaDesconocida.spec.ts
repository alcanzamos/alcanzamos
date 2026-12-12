import { expect, test, type Page } from "@playwright/test";
import { sinViolaciones } from "./ayudas";
import { apiDeInicio } from "./datosDeInicio";
import { hoyEs14DeDiciembre, pantallas } from "./pantallas";

// Página que no existe (E14-PCP 4.17): una dirección que la app no tiene muestra «Esa página no está.» y se queda en
// la dirección escrita. Es la misma con sesión y sin ella, porque no pide nada al API. «Ir al inicio» lleva siempre a
// /inicio; sin sesión, Inicio recibe el 401 de siempre y termina en /entrar. Una ruta que existe y pide sesión sigue
// mandando a /entrar.
const RUTA = "/esta-ruta-no-existe?de=prueba";

const titulo = (page: Page) =>
  page.getByRole("heading", { level: 1, name: "Esa página no está." });
const irAlInicio = (page: Page) =>
  page.getByRole("link", { name: "Ir al inicio" });

/** Anota cada pedido al API que hace la página. */
function pedidosAlApi(page: Page) {
  const pedidos: string[] = [];
  page.on("request", (pedido) => {
    const { pathname } = new URL(pedido.url());
    if (pathname.startsWith("/api/")) pedidos.push(pathname);
  });
  return pedidos;
}

/** Sin sesión: el API contesta 401 a todo lo que pide una pantalla de dentro. */
async function sinSesion(page: Page) {
  const pedidos: string[] = [];
  await page.route("**/api/**", async (ruta) => {
    pedidos.push(new URL(ruta.request().url()).pathname);
    await ruta.fulfill({
      status: 401,
      contentType: "application/json",
      body: JSON.stringify({ error: "sesion_requerida" }),
    });
  });
  return pedidos;
}

async function abrirLaRutaDesconocida(page: Page) {
  await page.goto(RUTA);
  await expect(titulo(page)).toBeVisible();
  await expect(
    page.getByText("Revisa la dirección o vuelve al inicio."),
  ).toBeVisible();
  await expect(page).toHaveTitle("Esa página no está. · Alcanzamos");
}

const seQuedaEnLaDireccion = (page: Page) =>
  expect(page).toHaveURL(new RegExp(`${RUTA.replace("?", "\\?")}$`));

test.describe("ruta que no existe", () => {
  test("con sesión muestra la pantalla, se queda en la dirección y no pide nada al API; «Ir al inicio» abre Inicio", async ({
    page,
  }) => {
    await hoyEs14DeDiciembre(page);
    await apiDeInicio(page);
    const pedidos = pedidosAlApi(page);
    await abrirLaRutaDesconocida(page);
    await seQuedaEnLaDireccion(page);
    await page.evaluate(() => document.fonts.ready);
    expect(pedidos).toEqual([]);
    await expect(page.locator("nav")).toHaveCount(0);

    await irAlInicio(page).click();
    await expect(page).toHaveURL(/\/inicio$/);
    await expect(
      page.getByRole("heading", { level: 1, name: "Diciembre" }),
    ).toBeVisible();
  });

  test("sin sesión muestra la misma pantalla y se queda en la dirección; «Ir al inicio» termina en /entrar", async ({
    page,
  }) => {
    const pedidos = await sinSesion(page);
    await abrirLaRutaDesconocida(page);
    await seQuedaEnLaDireccion(page);
    await page.evaluate(() => document.fonts.ready);
    expect(pedidos).toEqual([]);
    await expect(page.locator("nav")).toHaveCount(0);

    await irAlInicio(page).click();
    await expect(page).toHaveURL(/\/entrar$/);
    await expect(
      page.getByRole("heading", { level: 1, name: "Inicia sesión" }),
    ).toBeVisible();
    await expect(
      page.getByText("Tu sesión se cerró. Entra de nuevo."),
    ).toBeVisible();
  });

  for (const ruta of ["/inicio", "/movimientos", "/cuenta/seguridad"]) {
    test(`${ruta}, una ruta protegida, sin sesión sigue mandando a /entrar`, async ({
      page,
    }) => {
      await sinSesion(page);
      await page.goto(ruta);
      await expect(page).toHaveURL(/\/entrar$/);
      await expect(
        page.getByRole("heading", { level: 1, name: "Inicia sesión" }),
      ).toBeVisible();
      await expect(titulo(page)).toHaveCount(0);
    });
  }

  test("«/» sigue llevando a /entrar", async ({ page }) => {
    await page.goto("/");
    await expect(page).toHaveURL(/\/entrar$/);
    await expect(titulo(page)).toHaveCount(0);
  });

  test("solo con el teclado: el primer Tab llega a «Ir al inicio», con el foco visible, y Enter lo abre", async ({
    page,
  }) => {
    await sinSesion(page);
    await abrirLaRutaDesconocida(page);
    await page.keyboard.press("Tab");
    await expect(irAlInicio(page)).toBeFocused();
    await expect(irAlInicio(page)).toHaveCSS("outline-style", "solid");
    await expect(irAlInicio(page)).toHaveCSS("outline-width", "2px");
    await page.keyboard.press("Enter");
    await expect(page).toHaveURL(/\/entrar$/);
  });

  for (const ancho of [599, 600, 1023, 1024]) {
    test(`${ancho} px: sin violaciones de axe y sin desplazamiento horizontal`, async ({
      page,
    }) => {
      await page.setViewportSize({ width: ancho, height: 800 });
      await abrirLaRutaDesconocida(page);
      await page.evaluate(() => document.fonts.ready);
      await sinViolaciones(page);
      const desborde = await page.evaluate(
        () =>
          document.documentElement.scrollWidth -
          document.documentElement.clientWidth,
      );
      expect(desborde).toBe(0);
    });
  }
});

// Los enlaces directos a las pantallas de dentro siguen abriendo su pantalla, sin cambiar de dirección.
const ENLACES_DIRECTOS: [string, string][] = [
  ["Inicio /inicio", "/inicio"],
  ["PN-01 /movimientos con «Por confirmar»", "/movimientos"],
  ["PN-02 /movimientos?movimiento=m2 (detalle)", "/movimientos?movimiento=m2"],
  ["PN-06 /presupuesto", "/presupuesto"],
  [
    "PN-08 /ingresos?periodo=2026-10 (caso P, varias fuentes)",
    "/ingresos?periodo=2026-10",
  ],
  ["PN-03 /registrar/se-repite", "/registrar/se-repite"],
  ["PN-71 /cuenta/seguridad", "/cuenta/seguridad"],
  ["PN-68 /politica (sin sesión)", "/politica?desde=%2Fentrar"],
];

test.describe("enlaces directos", () => {
  for (const [nombre, direccion] of ENLACES_DIRECTOS) {
    test(`${direccion} abre su pantalla y se queda ahí`, async ({ page }) => {
      const pantalla = pantallas.find((p) => p.nombre === nombre);
      expect(pantalla, nombre).toBeDefined();
      await page.setViewportSize({ width: 1280, height: 900 });
      await hoyEs14DeDiciembre(page);
      await pantalla!.preparar(page);
      await pantalla!.abrir(page);
      const url = new URL(page.url());
      expect(url.pathname + url.search).toBe(direccion);
      await expect(titulo(page)).toHaveCount(0);
    });
  }
});
