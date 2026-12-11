import { expect, test, type Page } from "@playwright/test";
import { sinViolaciones } from "./ayudas";
import {
  apiDeInicio,
  dosPorConfirmar,
  pulsoConFaltante,
  pulsoSinMovimientos,
} from "./datosDeInicio";
import { hoyEs14DeDiciembre } from "./pantallas";

// Inicio (E14-PPN 4.1 y 4.1.2) en cada corte de E14-GDA 12 y 13: 600 (el riel reemplaza a la barra inferior), 1024,
// 1200 (la barra lateral de 240) y 1680 (el contenedor se centra), cada uno justo antes y justo en el valor.
const CORTES = [599, 600, 1023, 1024, 1199, 1200, 1679, 1680];

/** Lo que dice E14 para cada ancho: la navegación, el ancho del contenedor de 960 y si la leyenda se ve. */
const esperado = (ancho: number) => ({
  navegacion: ancho < 600 ? "inferior" : ancho < 1200 ? "riel" : "lateral",
  anchoDeLaNavegacion: ancho < 600 ? 0 : ancho < 1200 ? 96 : 240,
  leyenda: ancho >= 600,
});
// El contenedor mide 960 como mucho y, si no cabe, lo que deja la navegación entre los márgenes de 16 (de 48 desde 1680).
const CONTENEDOR: Record<number, number> = {
  599: 567,
  600: 472,
  1023: 895,
  1024: 896,
  1199: 960,
  1200: 928,
  1679: 960,
  1680: 960,
};

const FRANJAS = [
  "rgb(31, 92, 85)", // color.grafico.franja-1, #1F5C55
  "rgb(62, 130, 119)", // franja-2, #3E8277
  "rgb(92, 154, 144)", // franja-3, #5C9A90
  "rgb(133, 127, 117)", // franja-otras, #857F75
];

async function abrir(page: Page, ancho: number, preparar = apiDeInicio) {
  await page.setViewportSize({ width: ancho, height: 900 });
  await hoyEs14DeDiciembre(page);
  await preparar(page);
  await page.goto("/inicio");
  await expect(
    page.getByRole("heading", { level: 1, name: "Diciembre" }),
  ).toBeVisible();
  await expect(
    page.getByRole("region", { name: "Tu plata este mes" }),
  ).toBeVisible();
  await page.evaluate(() => document.fonts.ready);
}

const riel = (page: Page) => page.locator("nav.navegacion-lateral");
const inferior = (page: Page) => page.locator("nav.navegacion-inferior");
const leyenda = (page: Page) => page.locator(".gasto__leyenda");

test.describe("Inicio en cada corte", () => {
  for (const ancho of CORTES) {
    test(`${ancho} px: navegación, contenedor, barra y leyenda como dice E14, sin desplazamiento y sin violaciones de axe`, async ({
      page,
    }) => {
      const violaciones: string[] = [];
      page.on("console", (m) => {
        if (/Content Security Policy|Refused to/.test(m.text()))
          violaciones.push(m.text());
      });
      await abrir(page, ancho);
      const e = esperado(ancho);

      // Navegación: barra inferior bajo 600; riel de 96 de 600 a 1199; barra lateral de 240 desde 1200.
      if (e.navegacion === "inferior") {
        await expect(inferior(page)).toBeVisible();
        await expect(riel(page)).toHaveCSS("display", "none");
        // En Inicio no hay «Registrar» fijo: el cuadro de texto del chat ya es esa acción (E14-PPN 4.1.2.9).
        await expect(inferior(page).getByRole("link")).toHaveText([
          "Inicio",
          "Movimientos",
          "Presupuesto",
        ]);
        await expect(
          inferior(page).getByRole("link", { name: "Inicio" }),
        ).toHaveAttribute("aria-current", "page");
      } else {
        await expect(inferior(page)).toHaveCSS("display", "none");
        expect((await riel(page).boundingBox())!.width).toBe(
          e.anchoDeLaNavegacion,
        );
        const enlaces = riel(page).getByRole("link").filter({ visible: true });
        await expect(enlaces.nth(0)).toHaveText("Registrar");
        await expect(enlaces.nth(1)).toHaveText("Inicio");
        await expect(enlaces.nth(1)).toHaveAttribute("aria-current", "page");
        await expect(enlaces.nth(2)).toHaveText("Movimientos");
      }

      // Contenedor de 960 centrado entre los márgenes.
      const contenedor = (await page.locator(".inicio").boundingBox())!;
      expect(contenedor.width).toBe(CONTENEDOR[ancho]);
      const principal = (await page.locator("main").boundingBox())!;
      const izquierda = contenedor.x - principal.x;
      const derecha =
        principal.x + principal.width - contenedor.x - contenedor.width;
      expect(Math.abs(izquierda - derecha)).toBeLessThanOrEqual(1);

      // Sin desplazamiento horizontal.
      expect(
        await page.evaluate(
          () => document.documentElement.scrollWidth <= window.innerWidth,
        ),
      ).toBe(true);

      // La leyenda con nombre y monto va desde 600; en celular, solo la barra y el total como texto.
      await expect(page.locator(".gasto__total")).toHaveText("$850.000");
      if (e.leyenda) {
        await expect(leyenda(page)).toBeVisible();
        await expect(leyenda(page).getByRole("listitem")).toHaveText([
          "Arriendo o cuota de vivienda$650.000",
          "Alimentación$120.000",
          "Transporte$40.000",
          "Otras$40.000",
        ]);
        // Nada se corta: el nombre completo cabe en su caja, en dos líneas como mucho.
        for (const nombre of await leyenda(page)
          .locator(".gasto__nombre")
          .all()) {
          const caja = (await nombre.boundingBox())!;
          expect(caja.height).toBeLessThanOrEqual(2 * 24 + 1);
          expect(
            await nombre.evaluate((n) => n.scrollWidth <= n.clientWidth),
          ).toBe(true);
        }
      } else {
        await expect(leyenda(page)).toBeHidden();
      }
      // «Ver detalle» solo en celular, bajo la barra; desde 600 px la leyenda ya dice el detalle.
      await expect(
        page.getByRole("button", { name: "Ver detalle" }),
      ).toBeVisible({ visible: !e.leyenda });

      // La barra: cuatro franjas con los tokens de gráfico por lugar, separadas por 2 px blancos.
      const barra = page.locator(".gasto__barra");
      await expect(barra).toHaveAttribute("aria-hidden", "true");
      const franjas = barra.locator(".gasto__franja");
      await expect(franjas).toHaveCount(4);
      for (const [i, color] of FRANJAS.entries()) {
        const franja = franjas.nth(i);
        await expect(franja).toHaveCSS("background-color", color);
        await expect(franja).toHaveCSS(
          "border-left-width",
          i === 0 ? "0px" : "2px",
        );
        if (i > 0)
          await expect(franja).toHaveCSS(
            "border-left-color",
            "rgb(255, 255, 255)",
          );
      }
      const anchos = await franjas.evaluateAll((fs) =>
        fs.map((f) => f.getBoundingClientRect().width),
      );
      expect(anchos[0]!).toBeGreaterThan(anchos[1]!);
      expect(anchos[1]!).toBeGreaterThan(anchos[2]!);
      expect(Math.abs(anchos[2]! - anchos[3]!)).toBeLessThanOrEqual(1);
      const total = (await barra.boundingBox())!.width;
      expect(
        Math.abs(anchos.reduce((a, b) => a + b, 0) - total),
      ).toBeLessThanOrEqual(1);

      await sinViolaciones(page);
      expect(violaciones).toEqual([]);
    });
  }
});

test.describe("Inicio: tarjeta del pulso", () => {
  test("con saldo: «Te quedan $350.000» en Neutro y la aclaración de lo que cuenta, sin enlace", async ({
    page,
  }) => {
    await abrir(page, 1280);
    const tarjeta = page.getByRole("region", { name: "Tu plata este mes" });
    const cifra = tarjeta.locator(".pulso__cifra");
    await expect(cifra).toHaveText("Te quedan $350.000");
    await expect(cifra).toHaveCSS("color", "rgb(30, 43, 42)");
    await expect(cifra.locator("svg")).toHaveCount(0);
    await expect(tarjeta).toContainText(
      "Cuenta lo que entró y salió en diciembre. No incluye lo que tenías antes.",
    );
    await expect(tarjeta.getByRole("link")).toHaveCount(0);
  });

  for (const ancho of [360, 1280])
    test(`${ancho} px, con faltante: «Te faltan $130.000» en Atención, con ícono y sin signo menos`, async ({
      page,
    }) => {
      await abrir(page, ancho, (p) => apiDeInicio(p, pulsoConFaltante));
      const tarjeta = page.getByRole("region", { name: "Tu plata este mes" });
      const cifra = tarjeta.locator(".pulso__cifra");
      await expect(cifra).toHaveText("Te faltan $130.000");
      await expect(cifra).toHaveCSS("color", "rgb(138, 90, 0)");
      await expect(cifra.locator("svg")).toHaveCount(1);
      await expect(tarjeta).toContainText(
        "Cuenta lo que entró y salió en diciembre y lo que falta de tu presupuesto. No incluye lo que tenías antes.",
      );
      await expect(page.getByText("Te quedan")).toHaveCount(0);
      await sinViolaciones(page);
    });
});

test.describe("Inicio: «Por confirmar» y estados", () => {
  for (const ancho of [360, 1280])
    test(`${ancho} px: «Por confirmar» va entre el pulso y lo gastado y «Confirmar todos» abre la lista`, async ({
      page,
    }) => {
      await abrir(page, ancho, (p) =>
        apiDeInicio(p, undefined, dosPorConfirmar),
      );
      await expect(page.getByRole("heading", { level: 2 })).toHaveText([
        "Tu plata este mes",
        "Por confirmar",
        "Lo que has gastado este mes",
      ]);
      await expect(
        page.getByRole("link", { name: "Confirmar todos" }),
      ).toHaveAttribute("href", "/movimientos?confirmar=todos");
      await sinViolaciones(page);
    });

  test("sin movimientos: «Todavía no hay movimientos» y el cuadro de texto del chat a la vista, sin pulso ni barra", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 360, height: 800 });
    await hoyEs14DeDiciembre(page);
    await apiDeInicio(page, pulsoSinMovimientos);
    await page.goto("/inicio");
    await expect(
      page.getByRole("heading", { name: "Todavía no hay movimientos" }),
    ).toBeVisible();
    await expect(
      page.getByText("Registra el primero y aquí verás cómo va el mes."),
    ).toBeVisible();
    await expect(page.locator(".pulso__cifra")).toHaveCount(0);
    await expect(page.locator(".gasto__barra")).toHaveCount(0);
    await expect(
      page.getByRole("textbox", { name: "Registra o pregunta algo" }),
    ).toBeVisible();
    await expect(
      inferior(page).getByRole("link", { name: "Registrar" }),
    ).toHaveCount(0);
    await sinViolaciones(page);
  });

  test("«Registrar» abre el chat de Inicio con el cuadro de texto listo", async ({
    page,
  }) => {
    await abrir(page, 1280);
    await expect(
      riel(page).getByRole("link", { name: "Registrar" }),
    ).toHaveAttribute("href", "/inicio?escribir");
  });
});
