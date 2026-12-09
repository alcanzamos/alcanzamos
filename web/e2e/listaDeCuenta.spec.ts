import { expect, test, type Page } from "@playwright/test";
import { responder, sinViolaciones } from "./ayudas";
import { hoyEs14DeDiciembre, pantallas } from "./pantallas";

// La lista de cuenta junto al detalle, desde 1024 px (E14-GDA v0.4, 13.2). Bajo 1024 la pantalla es la de siempre. De
// 1024 a 1199 la lista lleva «Cerrar sesión»; desde 1200 queda solo en la barra lateral.
const PANTALLAS = [
  ["PN-71", "PN-71 /cuenta/seguridad", "Seguridad de la cuenta"],
  ["PN-73", "PN-73 /cuenta/contrasena", "Seguridad de la cuenta"],
  ["PN-69", "PN-69 /cuenta/borrar", "Borrar mi cuenta"],
  [
    "PN-63 desde el menú",
    "PN-63 /cuenta/privacidad (desde el menú)",
    "Cómo cuidamos tus datos",
  ],
  [
    "PN-68 desde la cuenta",
    "PN-68 /politica abierta desde PN-71 (con sesión)",
    "Política de tratamiento y consultas",
  ],
] as const;

async function abrir(page: Page, nombre: string, ancho: number) {
  const pantalla = pantallas.find((p) => p.nombre === nombre)!;
  await page.setViewportSize({ width: ancho, height: 900 });
  await hoyEs14DeDiciembre(page);
  await pantalla.preparar(page);
  await pantalla.abrir(page);
  await page.evaluate(() => document.fonts.ready);
}
const ancho = (page: Page, w: number) =>
  page.setViewportSize({ width: w, height: 900 });
const lista = (page: Page) => page.locator("nav.lista-cuenta");
const barra = (page: Page) => page.locator("nav.navegacion-lateral");
const cerrarSesion = (page: Page) =>
  page.getByRole("button", { name: "Cerrar sesión" }).filter({ visible: true });

test.describe("Corte de 1024 px", () => {
  for (const [corto, nombre] of PANTALLAS)
    test(`${corto}: a 1023 px sin lista y a 1024 px la lista a la izquierda del detalle`, async ({
      page,
    }) => {
      await abrir(page, nombre, 1023);
      await expect(lista(page)).toBeHidden();
      await ancho(page, 1024);
      await expect(lista(page)).toBeVisible();
      const riel = (await barra(page).boundingBox())!;
      const caja = (await lista(page).boundingBox())!;
      const detalle = (await page.locator("main").boundingBox())!;
      expect(riel.width).toBe(96);
      expect(caja.x).toBeGreaterThanOrEqual(riel.x + riel.width);
      expect(caja.x + caja.width).toBeLessThanOrEqual(detalle.x);
      expect(detalle.width).toBeGreaterThanOrEqual(480);
      await expect(page.locator("main")).toBeVisible();
    });

  test("bajo 1024 px las cinco pantallas quedan como estaban: sin lista y con Atrás donde lo tenían", async ({
    page,
  }) => {
    for (const [, nombre] of PANTALLAS) {
      await abrir(page, nombre, 599);
      await expect(lista(page)).toBeHidden();
      await ancho(page, 600);
      await expect(lista(page)).toBeHidden();
      await ancho(page, 1023);
      await expect(lista(page)).toBeHidden();
    }
  });
});

test.describe("Estructura de la lista (E14-PCP 4.9, PN-66, filas 5 a 8)", () => {
  test("«Tu cuenta» con tres filas, «Cerrar sesión» secundario (1024 a 1199) y «Borrar mi cuenta» aparte, al final", async ({
    page,
  }) => {
    await abrir(page, "PN-71 /cuenta/seguridad", 1100);
    await expect(lista(page).locator("ul a")).toHaveText([
      "Seguridad de la cuenta",
      "Cómo cuidamos tus datos",
      "Política de tratamiento y consultas",
    ]);
    // Orden visual y del foco: h3, filas, «Cerrar sesión», «Borrar mi cuenta».
    expect(
      await lista(page).evaluate((nav) =>
        Array.from(nav.querySelectorAll("h3, a, button")).map(
          (e) => e.textContent,
        ),
      ),
    ).toEqual([
      "Tu cuenta",
      "Seguridad de la cuenta",
      "Cómo cuidamos tus datos",
      "Política de tratamiento y consultas",
      "Cerrar sesión",
      "Borrar mi cuenta",
    ]);
    const salir = lista(page).getByRole("button", { name: "Cerrar sesión" });
    await expect(salir).toHaveClass(/boton--secundario/);
    const borrar = lista(page).getByRole("link", { name: "Borrar mi cuenta" });
    await expect(
      lista(page).locator("ul").getByText("Borrar mi cuenta"),
    ).toHaveCount(0);
    expect((await borrar.boundingBox())!.height).toBe(48);
    // Sin color de alarma: el de texto principal.
    const colores = await page.evaluate(() => {
      const probe = document.createElement("span");
      probe.style.color = "var(--color-texto-principal)";
      document.body.append(probe);
      const principal = getComputedStyle(probe).color;
      probe.remove();
      const b = document.querySelector(".lista-cuenta__borrar")!;
      return [principal, getComputedStyle(b).color];
    });
    expect(colores[1]).toBe(colores[0]);
    expect((await salir.boundingBox())!.y).toBeLessThan(
      (await borrar.boundingBox())!.y,
    );
    await ancho(page, 1200);
    await expect(salir).toBeHidden();
    await expect(borrar).toBeVisible();
  });

  test("«Borrar mi cuenta» abre PN-69 y lleva aria-current allí", async ({
    page,
  }) => {
    await abrir(page, "PN-71 /cuenta/seguridad", 1280);
    await page.route(
      "**/api/v1/cuenta/borrado",
      responder(200, { hogar: null, menores: [] }),
    );
    const borrar = lista(page).getByRole("link", { name: "Borrar mi cuenta" });
    await expect(borrar).not.toHaveAttribute("aria-current", "page");
    await borrar.click();
    await expect(page).toHaveURL(/\/cuenta\/borrar$/);
    await expect(borrar).toHaveAttribute("aria-current", "page");
  });
});

test.describe("Ancho de la lista", () => {
  // 280 = 560 / 2 hasta 1199 px y 320 = 560 * 4 / 7 desde 1200 px.
  for (const [w, esperado] of [
    [1024, 280],
    [1199, 280],
    [1200, 320],
    [1440, 320],
  ] as const)
    test(`PN-71 a ${w} px: la lista mide ${esperado} px`, async ({ page }) => {
      await abrir(page, "PN-71 /cuenta/seguridad", w);
      expect((await lista(page).boundingBox())!.width).toBe(esperado);
    });
});

test.describe("Encabezados y zona de navegación", () => {
  for (const [corto, nombre] of PANTALLAS)
    test(`${corto}: un solo h1 y la lista se llama «Perfil y ajustes»`, async ({
      page,
    }) => {
      await abrir(page, nombre, 1280);
      await expect(page.getByRole("heading", { level: 1 })).toHaveCount(1);
      await expect(lista(page)).toHaveAccessibleName("Perfil y ajustes");
      await expect(
        page.getByRole("navigation", { name: "Perfil y ajustes" }),
      ).toHaveCount(1);
      await expect(
        lista(page).getByRole("heading", {
          level: 2,
          name: "Perfil y ajustes",
        }),
      ).toBeVisible();
      await expect(
        lista(page).getByRole("heading", { level: 3, name: "Tu cuenta" }),
      ).toBeVisible();
    });

  test("al llegar desde la lista, el foco va al h1 del detalle y no a «Perfil y ajustes»", async ({
    page,
  }) => {
    await abrir(page, "PN-71 /cuenta/seguridad", 1280);
    await page.route(
      "**/api/v1/cuenta/borrado",
      responder(200, { hogar: null, menores: [] }),
    );
    await lista(page).getByRole("link", { name: "Borrar mi cuenta" }).click();
    await expect(page).toHaveURL(/\/cuenta\/borrar$/);
    await expect(page.getByRole("heading", { level: 1 })).toBeFocused();
    await expect(page.getByRole("heading", { level: 1 })).toHaveText(
      "Borrar mi cuenta",
    );
  });
});

// Al llegar a una pantalla de cuenta navegando dentro de la app, el foco va al h1 del detalle (nunca al h2 «Perfil y
// ajustes» de la lista) y hay un solo h1. Al abrir la URL directamente la app no mueve el foco (`llegoNavegando` es falso
// en la carga inicial): se queda donde lo deja el navegador, el documento, y solo se comprueba el h1 único.
test.describe("Foco y h1 al llegar a una pantalla de cuenta", () => {
  const h1 = (page: Page) => page.getByRole("heading", { level: 1 });
  const sinFoco = (page: Page) =>
    page.evaluate(() => document.activeElement === document.body);
  async function prepararElDestino(page: Page) {
    await page.route(
      "**/api/v1/cuenta/seguridad",
      responder(200, { ingreso_anterior: "2026-12-13T02:40:00Z" }),
    );
    await page.route(
      "**/api/v1/cuenta/borrado",
      responder(200, { hogar: null, menores: [] }),
    );
  }
  // Cómo se llega a cada una desde dentro: PN-73 desde el enlace de PN-71 (no es una entrada de la lista); las demás,
  // desde la lista de cuenta.
  const LLEGADAS = [
    ["PN-71", "Seguridad de la cuenta", "Seguridad de la cuenta"],
    ["PN-73", "Cambiar mi contraseña", null],
    ["PN-69", "Borrar mi cuenta", "Borrar mi cuenta"],
    [
      "PN-63 desde el menú",
      "Cómo cuidamos tus datos",
      "Cómo cuidamos tus datos",
    ],
    [
      "PN-68 desde la cuenta",
      "Política de tratamiento",
      "Política de tratamiento y consultas",
    ],
  ] as const;

  for (const w of [1024, 1440])
    for (const [corto, titulo, entrada] of LLEGADAS) {
      test(`${corto} a ${w} px: navegando, el foco va al h1 y hay un solo h1`, async ({
        page,
      }) => {
        // PN-71 se llega desde otra pantalla de la cuenta (PN-63); las demás, desde PN-71.
        const origen = corto === "PN-71" ? PANTALLAS[3][1] : PANTALLAS[0][1];
        await abrir(page, origen, w);
        await prepararElDestino(page);
        if (entrada === null)
          await page.getByRole("link", { name: titulo }).click();
        else
          await lista(page)
            .getByRole("link", { name: entrada, exact: true })
            .click();
        await expect(h1(page)).toHaveText(titulo);
        await expect(h1(page)).toBeFocused();
        await expect(h1(page)).toHaveCount(1);
        await expect(lista(page)).toBeVisible();
      });

      test(`${corto} a ${w} px: al abrir la URL directo no se mueve el foco y hay un solo h1`, async ({
        page,
      }) => {
        const [, nombre] = PANTALLAS.find(([c]) => c === corto)!;
        await abrir(page, nombre, w);
        await expect(h1(page)).toHaveCount(1);
        expect(await sinFoco(page)).toBe(true);
      });
    }
});

test.describe("«Cerrar sesión» en la lista y en la barra", () => {
  test("PN-71 a 1199 px: «Cerrar sesión» solo en la lista; a 1200 px, solo en la barra lateral", async ({
    page,
  }) => {
    await abrir(page, "PN-71 /cuenta/seguridad", 1199);
    await expect(cerrarSesion(page)).toHaveCount(1);
    await expect(
      lista(page).getByRole("button", { name: "Cerrar sesión" }),
    ).toBeVisible();
    await ancho(page, 1200);
    await expect(cerrarSesion(page)).toHaveCount(1);
    await expect(
      lista(page).getByRole("button", { name: "Cerrar sesión" }),
    ).toBeHidden();
    await expect(
      barra(page).getByRole("button", { name: "Cerrar sesión" }),
    ).toBeVisible();
    await expect(lista(page).getByRole("link")).toHaveText([
      "Seguridad de la cuenta",
      "Cómo cuidamos tus datos",
      "Política de tratamiento y consultas",
      "Borrar mi cuenta",
    ]);
  });

  test("a 1023 px «Cerrar sesión» sigue en el detalle de PN-71", async ({
    page,
  }) => {
    await abrir(page, "PN-71 /cuenta/seguridad", 1023);
    await expect(cerrarSesion(page)).toHaveCount(1);
    await expect(
      page.getByRole("main").getByRole("button", { name: "Cerrar sesión" }),
    ).toBeVisible();
  });

  test("el de la lista cierra la sesión y lleva a entrar", async ({ page }) => {
    await abrir(page, "PN-69 /cuenta/borrar", 1100);
    await page.route("**/api/v1/sesiones/actual", responder(204));
    await lista(page).getByRole("button", { name: "Cerrar sesión" }).click();
    await expect(page).toHaveURL(/\/entrar$/);
  });
});

test.describe("Orden del foco: navegación, lista y detalle", () => {
  for (const w of [1100, 1280])
    test(`PN-71 a ${w} px`, async ({ page }) => {
      await abrir(page, "PN-71 /cuenta/seguridad", w);
      const regiones: string[] = [];
      // Hasta el primer control del detalle: pasado ese, el foco sale de la página y vuelve a la barra.
      while (regiones.at(-1) !== "detalle" && regiones.length < 20) {
        await page.keyboard.press("Tab");
        regiones.push(
          await page.evaluate(() => {
            const e = document.activeElement!;
            return e.closest(".navegacion-lateral")
              ? "navegacion"
              : e.closest(".lista-cuenta")
                ? "lista"
                : e.closest("main")
                  ? "detalle"
                  : "otro";
          }),
        );
      }
      const orden = regiones.filter((r, i) => r !== regiones[i - 1]);
      expect(orden).toEqual(["navegacion", "lista", "detalle"]);
    });
});

test.describe("Entrada actual", () => {
  for (const [corto, nombre, seleccionada] of PANTALLAS)
    test(`${corto}: «${seleccionada}» lleva aria-current y es la única; el Perfil de la barra sigue activo`, async ({
      page,
    }) => {
      await abrir(page, nombre, 1280);
      await expect(lista(page).locator('[aria-current="page"]')).toHaveText([
        seleccionada,
      ]);
      await expect(
        barra(page).locator('[aria-current="page"]').filter({ visible: true }),
      ).toHaveCount(1);
      await expect(
        barra(page).locator('a[aria-current="page"]').filter({ visible: true }),
      ).toContainText(/Lucía Gómez/);
    });

  test("PN-73 se abre desde PN-71 en el detalle, con «Seguridad de la cuenta» seleccionada y Atrás de vuelta a PN-71", async ({
    page,
  }) => {
    await abrir(page, "PN-71 /cuenta/seguridad", 1280);
    await page.getByRole("link", { name: "Cambiar mi contraseña" }).click();
    await expect(page).toHaveURL(/\/cuenta\/contrasena$/);
    await expect(
      page.getByRole("heading", { level: 1, name: "Cambiar mi contraseña" }),
    ).toBeVisible();
    await expect(lista(page).locator('[aria-current="page"]')).toHaveText([
      "Seguridad de la cuenta",
    ]);
    const detalle = (await page.locator("main").boundingBox())!;
    const caja = (await lista(page).boundingBox())!;
    expect(caja.x + caja.width).toBeLessThanOrEqual(detalle.x);
    await page.getByRole("link", { name: "Atrás" }).click();
    await expect(page).toHaveURL(/\/cuenta\/seguridad$/);
    await expect(lista(page).locator('[aria-current="page"]')).toHaveText([
      "Seguridad de la cuenta",
    ]);
  });

  test("elegir otra entrada de la lista abre su pantalla con esa entrada seleccionada", async ({
    page,
  }) => {
    await abrir(page, "PN-71 /cuenta/seguridad", 1100);
    await page.route(
      "**/api/v1/cuenta/borrado",
      responder(200, { hogar: null, menores: [] }),
    );
    await lista(page).getByRole("link", { name: "Borrar mi cuenta" }).click();
    await expect(page).toHaveURL(/\/cuenta\/borrar$/);
    await expect(lista(page).locator('[aria-current="page"]')).toHaveText([
      "Borrar mi cuenta",
    ]);
  });
});

test.describe("Accesibilidad", () => {
  for (const w of [1024, 1100, 1280])
    for (const [corto, nombre] of PANTALLAS)
      test(`${corto} a ${w} px sin violaciones de axe`, async ({ page }) => {
        await abrir(page, nombre, w);
        await sinViolaciones(page);
      });
});
