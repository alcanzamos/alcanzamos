import { expect, test, type Page } from "@playwright/test";
import { cuentaDePrueba, responder } from "./ayudas";
import { hoyEs14DeDiciembre, pantallas, type Pantalla } from "./pantallas";

// Barra lateral de 240 px desde 1200 px, con el bloque de la cuenta al pie y «Cerrar sesión» (E14-GDA v0.4, 5):
// de 600 a 1199 px va el riel de 96. Cada corte, justo antes y justo en el valor.
const pantalla = (inicio: string) =>
  pantallas.find((p) => p.nombre.startsWith(inicio))!;
const pn01 = pantalla("PN-01 /movimientos");
const pn71 = pantalla("PN-71");

const barra = (page: Page) => page.locator("nav.navegacion-lateral");
const cuenta = (page: Page) => page.locator(".navegacion-lateral__cuenta");
const filaDeCuenta = (page: Page) => cuenta(page).getByRole("link");
const cerrarSesion = (page: Page) =>
  page.getByRole("button", { name: "Cerrar sesión" }).filter({ visible: true });

async function abrir(page: Page, p: Pantalla, ancho: number, alto = 900) {
  await page.setViewportSize({ width: ancho, height: alto });
  await hoyEs14DeDiciembre(page);
  await p.preparar(page);
  await p.abrir(page);
  await page.evaluate(() => document.fonts.ready);
}
const ancho = (page: Page, w: number) =>
  page.setViewportSize({ width: w, height: 900 });

test.describe("Corte de 1200 px", () => {
  test("1199 px: riel de 96 con Perfil y sin bloque de cuenta; 1200 px: barra de 240 con el bloque", async ({
    page,
  }) => {
    await abrir(page, pn01, 1199);
    expect((await barra(page).boundingBox())!.width).toBe(96);
    await expect(
      barra(page).getByRole("link", { name: "Perfil", exact: true }),
    ).toBeVisible();
    await expect(cuenta(page)).toBeHidden();

    await ancho(page, 1200);
    expect((await barra(page).boundingBox())!.width).toBe(240);
    await expect(
      barra(page).getByRole("link", { name: "Perfil", exact: true }),
    ).toBeHidden();
    await expect(cuenta(page)).toBeVisible();
    await expect(filaDeCuenta(page)).toHaveAccessibleName(
      "Lucía Gómez lucia@ejemplo.co",
    );
    await expect(
      cuenta(page).getByRole("button", { name: "Cerrar sesión" }),
    ).toBeVisible();
  });

  test("767 px y 768 px: el riel de 96 en los dos, sin cambio", async ({
    page,
  }) => {
    await abrir(page, pn01, 767);
    for (const w of [767, 768]) {
      await ancho(page, w);
      expect((await barra(page).boundingBox())!.width).toBe(96);
      await expect(cuenta(page)).toBeHidden();
      await expect(
        barra(page).getByRole("link", { name: "Perfil", exact: true }),
      ).toBeVisible();
    }
  });

  test("una sola navegación a la vista en cada ancho", async ({ page }) => {
    await abrir(page, pn01, 360);
    for (const w of [360, 599, 600, 767, 768, 1023, 1024, 1199, 1200, 1680]) {
      await ancho(page, w);
      await expect(page.locator("nav").filter({ visible: true })).toHaveCount(
        1,
      );
    }
  });

  test("el bloque queda al pie de la barra, con «Registrar» primero y el foco antes del contenido", async ({
    page,
  }) => {
    await abrir(page, pn01, 1200);
    const caja = (await barra(page).boundingBox())!;
    const bloque = (await cuenta(page).boundingBox())!;
    expect(bloque.y + bloque.height).toBeGreaterThan(caja.height - 40);
    await expect(
      barra(page).getByRole("link").filter({ visible: true }),
    ).toHaveText([
      "Registrar",
      "Inicio",
      "Movimientos",
      "Presupuesto",
      /Lucía Gómez/,
    ]);
    await page.keyboard.press("Tab");
    await expect(
      barra(page).getByRole("link", { name: "Registrar" }),
    ).toBeFocused();
    for (let i = 0; i < 4; i++) await page.keyboard.press("Tab");
    await expect(filaDeCuenta(page)).toBeFocused();
    await page.keyboard.press("Tab");
    await expect(
      cuenta(page).getByRole("button", { name: "Cerrar sesión" }),
    ).toBeFocused();
    await page.keyboard.press("Tab");
    await expect(page.getByRole("main").locator(":focus")).toHaveCount(1);
  });
});

test.describe("«Cerrar sesión» en un solo lugar por ancho", () => {
  for (const [w, donde] of [
    [599, "main"],
    [1023, "main"],
    [1199, "nav.lista-cuenta"],
    [1200, "nav"],
    [1920, "nav"],
  ] as const)
    test(`PN-71 a ${w} px: uno solo, en ${{ main: "la pantalla", "nav.lista-cuenta": "la lista de cuenta", nav: "la barra lateral" }[donde]}`, async ({
      page,
    }) => {
      await abrir(page, pn71, w);
      await expect(cerrarSesion(page)).toHaveCount(1);
      await expect(
        page
          .locator(donde)
          .getByRole("button", { name: "Cerrar sesión" })
          .filter({ visible: true }),
      ).toHaveCount(1);
    });

  test("PN-01 a 1199 px no lleva «Cerrar sesión»; a 1200 px, el de la barra", async ({
    page,
  }) => {
    await abrir(page, pn01, 1199);
    await expect(cerrarSesion(page)).toHaveCount(0);
    await ancho(page, 1200);
    await expect(cerrarSesion(page)).toHaveCount(1);
  });

  test("el de la barra cierra la sesión y lleva a entrar", async ({ page }) => {
    await abrir(page, pn01, 1280);
    await page.route("**/api/v1/sesiones/actual", responder(204));
    await cerrarSesion(page).click();
    await expect(page).toHaveURL(/\/entrar$/);
  });
});

test.describe("Fila de la cuenta", () => {
  test("«Activo = Perfil» en PN-71 y la fila lleva a PN-71 desde PN-01", async ({
    page,
  }) => {
    await abrir(page, pn71, 1280);
    await expect(filaDeCuenta(page)).toHaveAttribute("aria-current", "page");
    await expect(barra(page).locator("[aria-current]:visible")).toHaveCount(1);

    await abrir(page, pn01, 1280);
    await expect(filaDeCuenta(page)).not.toHaveAttribute("aria-current");
    await filaDeCuenta(page).click();
    await expect(page).toHaveURL(/\/cuenta\/seguridad$/);
  });

  test("un nombre de 60 caracteres y un correo largo caben en los 240 px: una línea con puntos suspensivos y el texto completo para el lector", async ({
    page,
  }) => {
    const nombre = "María Fernanda de los Ángeles Pérez "
      .repeat(2)
      .slice(0, 60);
    const correo = `${"nombre.muy.largo".repeat(5)}@dominio-de-prueba.example.com`;
    await abrir(page, pn01, 1280);
    await page.route("**/api/v1/cuenta", responder(200, { nombre, correo }));
    await page.reload();
    await expect(filaDeCuenta(page)).toHaveAccessibleName(
      `${nombre} ${correo}`,
    );
    const lineas = await filaDeCuenta(page)
      .locator("span")
      .evaluateAll((els) =>
        els.map((e) => {
          const estilo = getComputedStyle(e);
          const caja = e.getBoundingClientRect();
          return {
            overflow: estilo.textOverflow,
            espacio: estilo.whiteSpace,
            recortado: e.scrollWidth > e.clientWidth,
            alto: caja.height,
            derecha: caja.right,
            lineHeight: parseFloat(estilo.lineHeight),
          };
        }),
      );
    expect(lineas).toHaveLength(2);
    for (const l of lineas) {
      expect(l.overflow).toBe("ellipsis");
      expect(l.espacio).toBe("nowrap");
      expect(l.recortado).toBe(true);
      expect(l.alto).toBeCloseTo(l.lineHeight, 0);
      expect(l.derecha).toBeLessThanOrEqual(240);
    }
    const fila = (await filaDeCuenta(page).boundingBox())!;
    expect(fila.x + fila.width).toBeLessThanOrEqual(240);
    expect(
      await barra(page).evaluate((e) => e.scrollWidth <= e.clientWidth),
    ).toBe(true);
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= window.innerWidth,
      ),
    ).toBe(true);
  });

  test("sin correo muestra solo el nombre", async ({ page }) => {
    await abrir(page, pn01, 1280);
    await page.route(
      "**/api/v1/cuenta",
      responder(200, { nombre: "Lucía Gómez", correo: null }),
    );
    await page.reload();
    await expect(filaDeCuenta(page)).toHaveAccessibleName("Lucía Gómez");
    await expect(filaDeCuenta(page).locator("span")).toHaveCount(1);
  });

  test("al cargar y si falla, la fila mide lo mismo, no salta y solo dice «Perfil»", async ({
    page,
  }) => {
    await abrir(page, pn01, 1280);
    let soltar: () => void = () => undefined;
    const lista = new Promise<void>((r) => (soltar = r));
    await page.route("**/api/v1/cuenta", async (ruta) => {
      await lista;
      await ruta.fulfill({ status: 500, body: "" });
    });
    await page.reload();
    await expect(filaDeCuenta(page)).toHaveAccessibleName("Perfil");
    const antes = (await cuenta(page).boundingBox())!;
    soltar();
    await expect(filaDeCuenta(page)).toHaveText("Perfil");
    const despues = (await cuenta(page).boundingBox())!;
    expect(despues).toEqual(antes);
    await expect(cuenta(page)).not.toContainText("Lucía");

    await page.unroute("**/api/v1/cuenta");
    await page.route(
      "**/api/v1/cuenta",
      responder(200, { nombre: "Ana", correo: "a@b.co" }),
    );
    await page.reload();
    await expect(filaDeCuenta(page)).toHaveAccessibleName("Ana a@b.co");
    expect(await cuenta(page).boundingBox()).toEqual(antes);
  });
});

// GET /api/v1/cuenta solo se pide con la barra lateral a la vista, desde 1200 px, y una vez por pantalla.
test.describe("Pedido de la cuenta", () => {
  /** Abre la pantalla con un contador de los pedidos a la cuenta, que contesta con `contestar`. */
  async function abrirContando(
    page: Page,
    p: Pantalla,
    w: number,
    contestar = responder(200, cuentaDePrueba),
  ) {
    const contador = { pedidos: 0 };
    await page.setViewportSize({ width: w, height: 900 });
    await hoyEs14DeDiciembre(page);
    await p.preparar(page);
    await page.route("**/api/v1/cuenta", async (ruta, cuerpo) => {
      contador.pedidos++;
      await contestar(ruta, cuerpo);
    });
    await p.abrir(page);
    await page.evaluate(() => document.fonts.ready);
    return contador;
  }

  for (const w of [599, 1199])
    test(`a ${w} px no se pide la cuenta, ni al esperar`, async ({ page }) => {
      const contador = await abrirContando(page, pn01, w);
      await page.waitForLoadState("networkidle");
      expect(contador.pedidos).toBe(0);
    });

  test("a 1200 px se pide una vez", async ({ page }) => {
    const contador = await abrirContando(page, pn01, 1200);
    await expect(filaDeCuenta(page)).toHaveAccessibleName(
      "Lucía Gómez lucia@ejemplo.co",
    );
    await page.waitForLoadState("networkidle");
    expect(contador.pedidos).toBe(1);
  });

  test("al pasar de 1199 a 1200 se pide en ese momento, una vez", async ({
    page,
  }) => {
    const contador = await abrirContando(page, pn01, 1199);
    await page.waitForLoadState("networkidle");
    expect(contador.pedidos).toBe(0);
    await ancho(page, 1200);
    await expect(filaDeCuenta(page)).toHaveAccessibleName(
      "Lucía Gómez lucia@ejemplo.co",
    );
    expect(contador.pedidos).toBe(1);
  });

  test("de 1200 a 1199 y de vuelta a 1200 no se repite", async ({ page }) => {
    const contador = await abrirContando(page, pn01, 1200);
    await expect(filaDeCuenta(page)).toHaveAccessibleName(
      "Lucía Gómez lucia@ejemplo.co",
    );
    await ancho(page, 1199);
    await ancho(page, 1200);
    await page.waitForLoadState("networkidle");
    await expect(filaDeCuenta(page)).toHaveAccessibleName(
      "Lucía Gómez lucia@ejemplo.co",
    );
    expect(contador.pedidos).toBe(1);
  });

  test("el pedido sale a 1200, la ventana baja a 1199 y el API responde 401: va a sesión vencida", async ({
    page,
  }) => {
    let salio!: () => void;
    const llego = new Promise<void>((r) => (salio = r));
    let soltar!: () => void;
    const retenida = new Promise<void>((r) => (soltar = r));
    await abrirContando(page, pn01, 1200, async (ruta, cuerpo) => {
      salio();
      await retenida;
      await responder(401, { error: "no_autenticado" })(ruta, cuerpo);
    });
    await llego;
    await ancho(page, 1199);
    await page.waitForFunction(
      () => !window.matchMedia("(min-width: 1200px)").matches,
    );
    await expect(cuenta(page)).toBeHidden();
    await page.evaluate(
      () => new Promise((r) => requestAnimationFrame(() => r(null))),
    );
    soltar();
    await expect(page).toHaveURL(/\/entrar$/);
    await expect(
      page.getByText("Tu sesión se cerró. Entra de nuevo."),
    ).toBeVisible();
  });

  test("el pedido sale a 1200, la ventana baja a 1199, la respuesta llega y al volver a 1200 se ve el nombre con un solo pedido", async ({
    page,
  }) => {
    let salio!: () => void;
    const llego = new Promise<void>((r) => (salio = r));
    let soltar!: () => void;
    const retenida = new Promise<void>((r) => (soltar = r));
    const contador = await abrirContando(
      page,
      pn01,
      1200,
      async (ruta, cuerpo) => {
        salio();
        await retenida;
        await responder(200, cuentaDePrueba)(ruta, cuerpo);
      },
    );
    await llego;
    await ancho(page, 1199);
    await page.waitForFunction(
      () => !window.matchMedia("(min-width: 1200px)").matches,
    );
    soltar();
    await page.waitForLoadState("networkidle");
    await ancho(page, 1200);
    await expect(filaDeCuenta(page)).toHaveAccessibleName(
      "Lucía Gómez lucia@ejemplo.co",
    );
    await page.waitForLoadState("networkidle");
    expect(contador.pedidos).toBe(1);
  });

  test("no se guarda entre pantallas: cada pantalla nueva la pide una vez", async ({
    page,
  }) => {
    const contador = await abrirContando(page, pn01, 1280);
    await expect(filaDeCuenta(page)).toHaveAccessibleName(
      "Lucía Gómez lucia@ejemplo.co",
    );
    await page.route("**/api/v1/cuenta/seguridad", responder(200, {}));
    await filaDeCuenta(page).click();
    await expect(page).toHaveURL(/\/cuenta\/seguridad$/);
    await expect(filaDeCuenta(page)).toHaveAttribute("aria-current", "page");
    await page.waitForLoadState("networkidle");
    expect(contador.pedidos).toBe(2);
  });

  test("si falla, el bloque no muestra nombre ni correo y «Cerrar sesión» se ve y funciona", async ({
    page,
  }) => {
    const contador = await abrirContando(
      page,
      pn01,
      1280,
      responder(500, { error: "error_interno" }),
    );
    await expect(filaDeCuenta(page)).toHaveText("Perfil");
    await expect(cuenta(page)).not.toContainText("Lucía");
    await expect(cerrarSesion(page)).toBeVisible();
    await page.route("**/api/v1/sesiones/actual", responder(204));
    await cerrarSesion(page).click();
    await expect(page).toHaveURL(/\/entrar$/);
    expect(contador.pedidos).toBe(1);
  });

  test("si responde 401, sigue el camino de la sesión vencida: a PN-60", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1280, height: 900 });
    await hoyEs14DeDiciembre(page);
    await pn01.preparar(page);
    await page.route(
      "**/api/v1/cuenta",
      responder(401, { error: "no_autenticado" }),
    );
    await page.goto("/movimientos");
    await expect(page).toHaveURL(/\/entrar$/);
    await expect(
      page.getByText("Tu sesión se cerró. Entra de nuevo."),
    ).toBeVisible();
  });
});

// Los cortes de 1199 y 1200 en PN-71.
test.describe("PN-71 en los cortes de 1199 y 1200", () => {
  test("1199 px: riel, Perfil y «Cerrar sesión» en la lista de cuenta", async ({
    page,
  }) => {
    await abrir(page, pn71, 1199);
    expect((await barra(page).boundingBox())!.width).toBe(96);
    await expect(
      barra(page).getByRole("link", { name: "Perfil", exact: true }),
    ).toBeVisible();
    await expect(cuenta(page)).toBeHidden();
    await expect(
      page.locator("nav.lista-cuenta").getByRole("button", {
        name: "Cerrar sesión",
      }),
    ).toBeVisible();
    await expect(
      page.getByRole("main").getByRole("button", { name: "Cerrar sesión" }),
    ).toBeHidden();
    await expect(cerrarSesion(page)).toHaveCount(1);
  });

  test("1200 px: barra con nombre, correo y «Cerrar sesión»; «Cerrar sesión» no aparece en la pantalla", async ({
    page,
  }) => {
    await abrir(page, pn71, 1200);
    expect((await barra(page).boundingBox())!.width).toBe(240);
    await expect(filaDeCuenta(page)).toBeVisible();
    await expect(
      cuenta(page).locator(".navegacion-lateral__nombre"),
    ).toHaveText(cuentaDePrueba.nombre);
    await expect(
      cuenta(page).locator(".navegacion-lateral__correo"),
    ).toHaveText(cuentaDePrueba.correo);
    await expect(
      cuenta(page).getByRole("button", { name: "Cerrar sesión" }),
    ).toBeVisible();
    await expect(
      page.getByRole("main").getByRole("button", { name: "Cerrar sesión" }),
    ).toBeHidden();
    await expect(cerrarSesion(page)).toHaveCount(1);
  });
});
