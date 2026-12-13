import { expect, test, type Page } from "@playwright/test";
import { responder, simularApi, sinPendientes, sinViolaciones } from "./ayudas";
import { pulsoConSaldo } from "./datosDeInicio";
import { hoyEs14DeDiciembre } from "./pantallas";

// El chat de Inicio (E14-PPN 4.1.2): el cuadro de texto, las respuestas de formato fijo, la burbuja y la conversación
// reabierta en cada corte de E14-GDA 12 y 13: hoja a pantalla completa hasta 599 px y panel de 420 px desde 600.
const CORTES = [599, 600, 1023, 1024, 1199, 1200, 1679, 1680];
const ALTO = 900;
const PANEL = 420;

const origen = "Con tus movimientos al 14 de diciembre";
const respuestas: Record<string, unknown> = {
  "¿En qué se me fue la plata?": {
    texto:
      "Llevas $850.000 gastados en diciembre. Lo que más pesa es Arriendo.",
    bloque: {
      tipo: "desglose",
      total_centavos: 85000000,
      filas: [
        { categoria: "Arriendo", monto_centavos: 65000000 },
        { categoria: "Alimentación", monto_centavos: 12000000 },
        { categoria: "Transporte", monto_centavos: 4000000 },
        { categoria: "Otras", monto_centavos: 4000000 },
      ],
    },
    origen,
    accion: {
      texto: "Ver en Movimientos",
      destino: { pantalla: "movimientos", periodo: "2026-12" },
    },
    sugerencias: ["¿Cuánto me queda este mes?"],
  },
  "¿Cuánto me queda este mes?": {
    texto: "Este mes te faltan $130.000.",
    bloque: {
      tipo: "cifra",
      titulo: "Tu plata este mes",
      monto_centavos: 13000000,
      tono: "atencion",
      detalle:
        "Cuenta lo que entró y salió en diciembre y lo que falta de tu presupuesto. No incluye lo que tenías antes.",
    },
    origen,
    accion: {
      texto: "Ver por qué",
      destino: { pantalla: "aviso-de-faltante" },
    },
  },
  "¿Cuáles son mis últimos movimientos?": {
    texto: "Estos son tus últimos movimientos.",
    bloque: {
      tipo: "lista",
      filas: [
        {
          categoria: "Alimentación",
          tipo: "gasto",
          fecha: "2026-12-13",
          fecha_en_palabras: "13 de diciembre",
          monto_centavos: 2200050,
        },
      ],
    },
    origen,
    accion: {
      texto: "Ver en Movimientos",
      destino: { pantalla: "movimientos", periodo: "2026-12" },
    },
  },
  "almuerzo 22 mil hoy": {
    texto: "¿Guardamos este gasto?",
    bloque: {
      tipo: "confirmacion",
      id_borrador: "8f0c2d5e-2f5b-4e0e-9a63-5d1c7a3b9c11",
      borrador: {
        tipo: "gasto",
        monto_centavos: 2200000,
        categoria: { id: 1, nombre: "Alimentación", sugerida: true },
        fecha: "2026-12-14",
        medio: "efectivo",
        descripcion: null,
      },
    },
    origen: null,
  },
  "quiero invertir": {
    texto: "No damos consejos de inversión.",
    bloque: { tipo: "no-sabemos" },
    origen: null,
    sugerencias: ["¿Cuánto me queda este mes?"],
  },
};

async function abrir(page: Page, ancho: number, ruta = "/inicio") {
  await page.setViewportSize({ width: ancho, height: ALTO });
  await hoyEs14DeDiciembre(page);
  const mensajes: unknown[] = [];
  await simularApi(page, {
    "GET /api/v1/cuenta/seguridad": responder(200, { ingreso_anterior: null }),
    "GET /api/v1/pulso": responder(200, pulsoConSaldo),
    "GET /api/v1/repeticiones/pendientes": responder(200, sinPendientes),
    "GET /api/v1/movimientos": responder(200, {
      periodo_actual: "2026-12",
      periodo: "2026-12",
      resumen: { movimientos: 0, total_centavos: null },
      meses: ["2026-12"],
      categorias: [],
      movimientos: [],
    }),
    "GET /api/v1/categorias": responder(200, { gasto: [], ingreso: [] }),
    "POST /api/v1/chat/mensajes": (ruta, cuerpo) => {
      mensajes.push(cuerpo);
      const { texto } = cuerpo as { texto: string };
      return responder(
        200,
        respuestas[texto] ?? { ...(respuestas["quiero invertir"] as object) },
      )(ruta, cuerpo);
    },
  });
  await page.goto(ruta);
  await page.evaluate(() => document.fonts.ready);
  return mensajes;
}

const cuadro = (page: Page) =>
  page.getByRole("textbox", { name: "Registra o pregunta algo" });
const burbuja = (page: Page) =>
  page.getByRole("button", { name: "Abrir la conversación" });
const inferior = (page: Page) => page.locator("nav.navegacion-inferior");

async function preguntar(page: Page, texto: string) {
  await cuadro(page).fill(texto);
  await page.getByRole("button", { name: "Enviar", exact: true }).click();
}

test.describe("Chat de Inicio en cada corte", () => {
  for (const ancho of CORTES) {
    test(`${ancho} px: el cuadro, la respuesta, la burbuja y la conversación reabierta (${ancho < 600 ? "hoja a pantalla completa" : "panel de 420 px"}), con foco y sin violaciones de axe`, async ({
      page,
    }) => {
      const mensajes = await abrir(page, ancho);
      await expect(cuadro(page)).toBeVisible();
      await expect(cuadro(page)).toHaveAttribute("maxlength", "280");
      await expect(
        page.getByRole("link", { name: "Usar el formulario" }),
      ).toHaveAttribute("href", "/registrar");
      expect(
        (await cuadro(page).locator("xpath=..").boundingBox())!.height,
      ).toBeGreaterThanOrEqual(56);

      await preguntar(page, "¿En qué se me fue la plata?");
      const respuesta = page.locator(".chat__respuesta");
      await expect(respuesta).toContainText("Lo que más pesa es Arriendo");
      await expect(respuesta.locator(".chat__filas li")).toHaveText([
        "Arriendo$650.000",
        "Alimentación$120.000",
        "Transporte$40.000",
        "Otras$40.000",
      ]);
      expect(mensajes).toEqual([{ texto: "¿En qué se me fue la plata?" }]);
      await expect(cuadro(page)).toHaveValue("");
      expect(
        await page.evaluate(
          () => document.documentElement.scrollWidth <= window.innerWidth,
        ),
      ).toBe(true);
      await sinViolaciones(page);

      // El cuadro queda a la vista y, con la navegación inferior, encima de ella.
      const pie = page.locator(".chat__pie");
      await expect(pie).toBeInViewport({ ratio: 1 });
      if (ancho < 600) {
        const nav = (await inferior(page).boundingBox())!;
        const caja = (await pie.boundingBox())!;
        expect(caja.y + caja.height).toBeLessThanOrEqual(nav.y);
      }

      // «Ver en Movimientos» lleva a Movimientos y el chat queda en la burbuja.
      await page.getByRole("link", { name: "Ver en Movimientos" }).click();
      await expect(page).toHaveURL(/\/movimientos\?periodo=2026-12$/);
      await expect(burbuja(page)).toBeVisible();
      // El símbolo de la marca se carga (la política de contenido deja pasar la imagen).
      expect(
        await burbuja(page)
          .locator("img")
          .evaluate((i: HTMLImageElement) => i.complete && i.naturalWidth > 0),
      ).toBe(true);
      const caja = (await burbuja(page).boundingBox())!;
      expect(caja.width).toBe(64);
      expect(caja.height).toBe(64);
      if (ancho < 600) {
        // 16 px del borde y 16 px sobre la navegación inferior.
        expect(ancho - (caja.x + caja.width)).toBe(16);
        const nav = (await inferior(page).boundingBox())!;
        expect(nav.y - (caja.y + caja.height)).toBe(16);
      } else {
        expect(ancho - (caja.x + caja.width)).toBe(24);
        expect(ALTO - (caja.y + caja.height)).toBe(24);
      }
      await sinViolaciones(page);

      // La conversación reabierta, en el último mensaje: hoja hasta 599 px y panel de 420 px desde 600.
      await burbuja(page).click();
      const panel = page.locator(".chat-panel");
      await expect(panel).toBeVisible();
      const medidas = (await panel.boundingBox())!;
      if (ancho < 600) {
        expect(medidas).toMatchObject({
          x: 0,
          y: 0,
          width: ancho,
          height: ALTO,
        });
      } else {
        expect(medidas).toMatchObject({
          x: ancho - PANEL,
          y: 0,
          width: PANEL,
          height: ALTO,
        });
      }
      await expect(panel.locator(".chat__respuesta")).toContainText(
        "Lo que más pesa es Arriendo",
      );
      await expect(cuadro(page)).toBeFocused();
      expect(
        await page.evaluate(
          () => document.documentElement.scrollWidth <= window.innerWidth,
        ),
      ).toBe(true);
      await sinViolaciones(page);

      // Escape la cierra y el foco vuelve a la burbuja.
      await page.keyboard.press("Escape");
      await expect(panel).toHaveCount(0);
      await expect(burbuja(page)).toBeFocused();
    });
  }
});

test.describe("Chat de Inicio: teclado, foco y formatos", () => {
  test("se escribe y se envía con el teclado: Enter envía y el foco no se pierde", async ({
    page,
  }) => {
    const mensajes = await abrir(page, 1280);
    await cuadro(page).focus();
    await page.keyboard.type("¿Cuánto me queda este mes?");
    await page.keyboard.press("Enter");
    await expect(page.locator(".chat__monto--atencion")).toHaveText("$130.000");
    expect(mensajes).toEqual([{ texto: "¿Cuánto me queda este mes?" }]);
    await expect(cuadro(page)).toBeFocused();
    // Sin la pantalla del aviso de faltante no hay «Ver por qué».
    await expect(page.getByRole("link", { name: "Ver por qué" })).toHaveCount(
      0,
    );
    await sinViolaciones(page);
  });

  test("Enter con el cuadro vacío dice «Falta escribir el gasto o el ingreso.» y no envía", async ({
    page,
  }) => {
    const mensajes = await abrir(page, 360);
    await cuadro(page).focus();
    await page.keyboard.press("Enter");
    await expect(
      page.getByText("Falta escribir el gasto o el ingreso."),
    ).toBeVisible();
    expect(mensajes).toEqual([]);
    await sinViolaciones(page);
  });

  test("«almuerzo 22 mil hoy» solo llena el cuadro; la persona lo envía y ve la confirmación con «Guardar» y «Corregir»", async ({
    page,
  }) => {
    const mensajes = await abrir(page, 360);
    await page.getByRole("button", { name: "almuerzo 22 mil hoy" }).click();
    await expect(cuadro(page)).toHaveValue("almuerzo 22 mil hoy");
    await expect(cuadro(page)).toBeFocused();
    expect(mensajes).toEqual([]);
    await page.keyboard.press("Enter");
    await expect(page.locator(".chat__borrador")).toContainText("$22.000");
    await expect(page.locator(".chat__borrador")).toContainText(
      "Gasto · Efectivo · 14 de diciembre de 2026",
    );
    await expect(page.getByRole("button", { name: "Guardar" })).toBeVisible();
    await expect(page.getByRole("button", { name: "Corregir" })).toBeVisible();
    await sinViolaciones(page);
  });

  test("lista, no-sabemos y sugerencias: cada formato se ve bien en 360 y en 1280, sin violaciones de axe", async ({
    page,
  }) => {
    for (const ancho of [360, 1280]) {
      await abrir(page, ancho);
      await preguntar(page, "¿Cuáles son mis últimos movimientos?");
      await expect(page.locator(".chat__filas--lista li")).toHaveText([
        "Alimentación13 de diciembre$22.000,50",
      ]);
      await preguntar(page, "quiero invertir");
      await page
        .locator(".chat__sugerencias")
        .getByRole("button", { name: "¿Cuánto me queda este mes?" })
        .click();
      await expect(page.locator(".chat__monto--atencion")).toHaveText(
        "$130.000",
      );
      await sinViolaciones(page);
    }
  });

  test("360 px: el cuadro queda fijo encima de la navegación inferior aunque la conversación sea larga", async ({
    page,
  }) => {
    await abrir(page, 360);
    for (let i = 0; i < 4; i++) {
      await preguntar(page, "¿En qué se me fue la plata?");
      await expect(page.locator(".chat__respuesta")).toHaveCount(i + 1);
    }
    const pie = page.locator(".chat__pie");
    await expect(pie).toBeInViewport({ ratio: 1 });
    const nav = (await inferior(page).boundingBox())!;
    const caja = (await pie.boundingBox())!;
    expect(caja.y + caja.height).toBeLessThanOrEqual(nav.y);
  });

  test("360 px: «Ver detalle» bajo la barra envía «¿En qué se me fue la plata?» y la respuesta es el desglose", async ({
    page,
  }) => {
    const mensajes = await abrir(page, 360);
    await page.getByRole("button", { name: "Ver detalle" }).click();
    await expect(page.locator(".chat__filas li")).toHaveCount(4);
    expect(mensajes).toEqual([{ texto: "¿En qué se me fue la plata?" }]);
    await sinViolaciones(page);
  });

  test("desde 600 px no hay «Ver detalle»: la leyenda ya dice el detalle", async ({
    page,
  }) => {
    await abrir(page, 600);
    await expect(
      page.getByRole("button", { name: "Ver detalle" }),
    ).toBeHidden();
  });

  test("«Registrar» desde Movimientos abre Inicio con el foco en el cuadro de texto, también con el teclado", async ({
    page,
  }) => {
    await abrir(page, 1280, "/movimientos");
    const registrar = page
      .locator("nav.navegacion-lateral")
      .getByRole("link", { name: "Registrar" });
    await registrar.focus();
    await page.keyboard.press("Enter");
    await expect(page).toHaveURL(/\/inicio$/);
    await expect(cuadro(page)).toBeFocused();
  });

  test("«Registrar» en Inicio, desde 600 px, también deja el foco en el cuadro", async ({
    page,
  }) => {
    await abrir(page, 768);
    await page.getByRole("link", { name: "Usar el formulario" }).focus();
    await page
      .locator("nav.navegacion-lateral")
      .getByRole("link", { name: "Registrar" })
      .click();
    await expect(cuadro(page)).toBeFocused();
    await expect(page).toHaveURL(/\/inicio$/);
  });

  test("«Usar el formulario» abre el formulario vacío", async ({ page }) => {
    await abrir(page, 360);
    await page.getByRole("link", { name: "Usar el formulario" }).click();
    await expect(page).toHaveURL(/\/registrar$/);
  });

  test("360 px: en Inicio no hay «Registrar» fijo; en Movimientos sí", async ({
    page,
  }) => {
    await abrir(page, 360);
    await expect(
      inferior(page).getByRole("link", { name: "Registrar" }),
    ).toHaveCount(0);
    await inferior(page).getByRole("link", { name: "Movimientos" }).click();
    await expect(
      inferior(page).getByRole("link", { name: "Registrar" }),
    ).toBeVisible();
  });

  test("el foco queda dentro del panel: Tab desde el último elemento vuelve a «Minimizar»", async ({
    page,
  }) => {
    await abrir(page, 1280);
    await preguntar(page, "¿En qué se me fue la plata?");
    await page.getByRole("link", { name: "Ver en Movimientos" }).click();
    await burbuja(page).click();
    const panel = page.locator(".chat-panel");
    await panel.getByRole("link", { name: "Usar el formulario" }).focus();
    await page.keyboard.press("Tab");
    await expect(
      panel.getByRole("button", { name: "Minimizar" }),
    ).toBeFocused();
    await page.keyboard.press("Shift+Tab");
    await expect(
      panel.getByRole("link", { name: "Usar el formulario" }),
    ).toBeFocused();
    await panel.getByRole("button", { name: "Minimizar" }).click();
    await expect(panel).toHaveCount(0);
    await expect(burbuja(page)).toBeFocused();
  });
});

test.describe("Chat de Inicio: la respuesta a la vista, el monto del borrador, el reenvío y el foco", () => {
  const respuestasDelChat = (page: Page) => page.locator(".chat__respuesta");
  const fallar500 = (page: Page, falla: () => boolean) =>
    page.route("**/api/v1/chat/mensajes", (ruta) =>
      falla()
        ? ruta.fulfill({
            status: 500,
            contentType: "application/json",
            body: '{"error":"error_interno"}',
          })
        : ruta.fallback(),
    );

  for (const [ancho, alto] of [
    [360, 800],
    [768, 1024],
    [1440, 900],
  ] as const) {
    test(`${ancho} × ${alto}: tras enviar, la respuesta nueva termina encima del cuadro fijo, sin desplazar a mano`, async ({
      page,
    }) => {
      await abrir(page, ancho);
      await page.setViewportSize({ width: ancho, height: alto });
      const preguntas = [
        "¿Cuánto me queda este mes?",
        "almuerzo 22 mil hoy",
        "¿En qué se me fue la plata?",
      ];
      for (const [i, pregunta] of preguntas.entries()) {
        await preguntar(page, pregunta);
        await expect(respuestasDelChat(page)).toHaveCount(i + 1);
        await expect
          .poll(
            async () => {
              const ultima = (await respuestasDelChat(page)
                .last()
                .boundingBox())!;
              const pie = (await page.locator(".chat__pie").boundingBox())!;
              return Math.round(ultima.y + ultima.height - pie.y);
            },
            { message: `«${pregunta}»: px de la respuesta detrás del cuadro` },
          )
          .toBeLessThanOrEqual(1);
      }
    });
  }

  test("el monto del borrador se ve seguido, «$22.000», sin huecos entre sus cifras", async ({
    page,
  }) => {
    await abrir(page, 1280);
    await preguntar(page, "almuerzo 22 mil hoy");
    const monto = page.locator(".chat__borrador .chat__monto");
    await expect(monto).toHaveText("$22.000");
    const huecos = await monto.evaluate((p) => {
      const rango = document.createRange();
      const cajas = [...p.childNodes].map((nodo) => {
        rango.selectNodeContents(nodo);
        return rango.getBoundingClientRect();
      });
      return cajas
        .slice(1)
        .map((caja, i) =>
          Math.round(caja.left - (cajas[i]?.right ?? caja.left)),
        );
    });
    expect(Math.max(0, ...huecos)).toBeLessThanOrEqual(1);
  });

  test("tras un error, reenviar con Enter lo que quedó en el cuadro no repite lo que dijo la persona ni deja el error viejo", async ({
    page,
  }) => {
    await abrir(page, 1280);
    let falla = true;
    await fallar500(page, () => falla);
    await cuadro(page).fill("¿En qué se me fue la plata?");
    await cuadro(page).press("Enter");
    await expect(
      page.getByText(
        "No pudimos responder ahora. Lo que escribiste sigue ahí.",
      ),
    ).toBeVisible();
    await expect(cuadro(page)).toHaveValue("¿En qué se me fue la plata?");
    falla = false;
    await cuadro(page).press("Enter");
    await expect(page.locator(".chat__filas li")).toHaveCount(4);
    await expect(page.locator(".chat__persona")).toHaveText([
      "¿En qué se me fue la plata?",
    ]);
    await expect(
      page.getByRole("button", { name: "Intentar de nuevo" }),
    ).toHaveCount(0);
    await expect(respuestasDelChat(page)).toHaveCount(1);
  });

  test("el foco no cae al cuerpo de la página al enviar con una sugerencia del estado vacío, con «Enviar» ni con «Intentar de nuevo»", async ({
    page,
  }) => {
    await abrir(page, 1280);
    const conFoco = () =>
      page.evaluate(() => document.activeElement !== document.body);

    await page
      .getByRole("button", { name: "¿Cuánto me queda este mes?" })
      .focus();
    await page.keyboard.press("Enter");
    await expect(respuestasDelChat(page)).toHaveCount(1);
    expect.soft(await conFoco(), "sugerencia del estado vacío").toBe(true);

    await cuadro(page).fill("¿En qué se me fue la plata?");
    await cuadro(page).press("Tab");
    await expect(
      page.getByRole("button", { name: "Enviar", exact: true }),
    ).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(respuestasDelChat(page)).toHaveCount(2);
    expect.soft(await conFoco(), "«Enviar» con el teclado").toBe(true);

    await preguntar(page, "quiero invertir");
    await expect(respuestasDelChat(page)).toHaveCount(3);
    expect.soft(await conFoco(), "«Enviar» con el ratón").toBe(true);

    let falla = true;
    await fallar500(page, () => falla);
    await cuadro(page).fill("¿Cuáles son mis últimos movimientos?");
    await cuadro(page).press("Enter");
    const reintentar = page.getByRole("button", { name: "Intentar de nuevo" });
    await reintentar.focus();
    falla = false;
    await page.keyboard.press("Enter");
    await expect(page.locator(".chat__filas--lista li")).toHaveCount(1);
    expect.soft(await conFoco(), "«Intentar de nuevo»").toBe(true);
  });

  for (const ancho of CORTES) {
    test(`${ancho} px: «Registrar» desde Movimientos deja el foco en el cuadro, suma una sola entrada al historial y Atrás vuelve a Movimientos`, async ({
      page,
    }) => {
      await abrir(page, ancho, "/movimientos");
      const antes = await page.evaluate(() => history.length);
      await page.getByRole("link", { name: "Registrar", exact: true }).click();
      await expect(page).toHaveURL(/\/inicio$/);
      await expect(cuadro(page)).toBeFocused();
      await expect(cuadro(page)).toBeInViewport({ ratio: 1 });
      expect(await page.evaluate(() => history.length)).toBe(antes + 1);
      await page.goBack();
      await expect(page).toHaveURL(/\/movimientos$/);
    });
  }
});

test.describe("Chat de Inicio: el cuadro y el formulario", () => {
  for (const ancho of [360, 1280])
    test(`${ancho} px: el cuadro mide 56 px vacío y con «Enviar»`, async ({
      page,
    }) => {
      await abrir(page, ancho);
      const caja = page.locator(".chat__entrada");
      expect((await caja.boundingBox())!.height).toBe(56);
      await cuadro(page).fill("hola");
      await expect(
        page.getByRole("button", { name: "Enviar", exact: true }),
      ).toBeVisible();
      expect((await caja.boundingBox())!.height).toBe(56);
    });

  test("en el formulario, «Registrar» de la barra apunta al chat y no lleva aria-current", async ({
    page,
  }) => {
    await abrir(page, 1280);
    await page.getByRole("link", { name: "Usar el formulario" }).click();
    await expect(page).toHaveURL(/\/registrar$/);
    const registrar = page
      .locator("nav.navegacion-lateral")
      .getByRole("link", { name: "Registrar" });
    await expect(registrar).toHaveAttribute("href", "/inicio?escribir");
    await expect(registrar).not.toHaveAttribute("aria-current", /.*/);
  });
});

test.describe("Chat de Inicio: la conversación reabierta", () => {
  for (const [ancho, alto] of [
    [360, 800],
    [1440, 900],
  ] as const)
    test(`${ancho} × ${alto}: en la hoja o el panel, la respuesta nueva termina encima del cuadro y el foco sigue en él`, async ({
      page,
    }) => {
      await abrir(page, ancho);
      await page.setViewportSize({ width: ancho, height: alto });
      await preguntar(page, "¿En qué se me fue la plata?");
      await page.getByRole("link", { name: "Ver en Movimientos" }).click();
      await burbuja(page).click();
      const panel = page.locator(".chat-panel");
      for (const pregunta of [
        "¿Cuánto me queda este mes?",
        "almuerzo 22 mil hoy",
        "¿En qué se me fue la plata?",
      ]) {
        await preguntar(page, pregunta);
        await expect
          .poll(async () => {
            const ultima = (await panel
              .locator(".chat__respuesta")
              .last()
              .boundingBox())!;
            const pie = (await panel.locator(".chat__pie").boundingBox())!;
            return Math.round(ultima.y + ultima.height - pie.y);
          })
          .toBeLessThanOrEqual(1);
        await expect(cuadro(page)).toBeFocused();
      }
      await sinViolaciones(page);
    });
});
