import { expect, test, type Page } from "@playwright/test";
import { responder, simularApi, sinPendientes, sinViolaciones } from "./ayudas";
import { pulsoConSaldo } from "./datosDeInicio";
import { hoyEs14DeDiciembre } from "./pantallas";

// El borrador del chat (E14-PPN 4.1.2.4, 4.1.2.5 y 4.1.2.9) con un API simulado que guarda como el de verdad: una
// clave de idempotencia ya usada con el mismo contenido devuelve lo guardado, sin una segunda fila.
const CORTES = [599, 600, 1023, 1024, 1199, 1200, 1679, 1680];
const ID = "8f0c2d5e-2f5b-4e0e-9a63-5d1c7a3b9c11";

const catalogo = {
  gasto: [
    { id: 1, nombre: "Alimentación", general: false },
    { id: 16, nombre: "Otros gastos", general: true },
  ],
  ingreso: [{ id: 25, nombre: "Otros ingresos", general: true }],
};

const borrador = (categoria: unknown) => ({
  texto: categoria
    ? "¿Guardamos este gasto?"
    : "Falta la categoría. Toca Corregir para completar el borrador.",
  bloque: {
    tipo: "confirmacion",
    id_borrador: ID,
    borrador: {
      tipo: "gasto",
      monto_centavos: 2200000,
      categoria,
      fecha: "2026-12-14",
      medio: "efectivo",
      descripcion: null,
    },
  },
  origen: null,
});
const sugerida = { id: 1, nombre: "Alimentación", sugerida: true };

type Guardado = Record<string, unknown>;
type Api = {
  /** Los cuerpos de `POST /api/v1/movimientos`, en orden. */
  pedidos: Guardado[];
  /** Lo que quedó guardado: uno por clave (y uno por cada guardado sin clave). */
  movimientos: Guardado[];
  /** El siguiente guardado falla así antes de llegar al API. */
  falla: (modo: "red" | "red-despues-de-guardar" | null) => void;
  /** El siguiente guardado responde este error sin guardar. */
  responde: (estado: number, cuerpo: unknown) => void;
};

async function abrir(
  page: Page,
  ancho = 360,
  categoria: unknown = sugerida,
): Promise<Api> {
  await page.setViewportSize({ width: ancho, height: 900 });
  await hoyEs14DeDiciembre(page);
  const pedidos: Guardado[] = [];
  const porClave = new Map<string, Guardado>();
  const sinClave: Guardado[] = [];
  let falla: "red" | "red-despues-de-guardar" | null = null;
  let error: [number, unknown] | null = null;
  const guardar = (cuerpo: Guardado) => {
    const clave = cuerpo.clave_idempotencia;
    if (typeof clave !== "string") return void sinClave.push(cuerpo);
    if (!porClave.has(clave)) porClave.set(clave, cuerpo);
  };
  await simularApi(page, {
    "GET /api/v1/pulso": responder(200, pulsoConSaldo),
    "GET /api/v1/repeticiones/pendientes": responder(200, sinPendientes),
    "GET /api/v1/categorias": responder(200, catalogo),
    "GET /api/v1/movimientos": responder(200, {
      periodo_actual: "2026-12",
      periodo: "2026-12",
      resumen: { movimientos: 0, total_centavos: null },
      meses: ["2026-12"],
      categorias: [],
      movimientos: [],
    }),
    "POST /api/v1/chat/mensajes": responder(200, borrador(categoria)),
    "POST /api/v1/movimientos": async (ruta, cuerpo) => {
      pedidos.push(cuerpo as Guardado);
      const modo = falla;
      falla = null;
      if (modo === "red") return ruta.abort("internetdisconnected");
      if (error) {
        const [estado, datos] = error;
        error = null;
        return responder(estado, datos)(ruta, cuerpo);
      }
      guardar(cuerpo as Guardado);
      if (modo === "red-despues-de-guardar")
        return ruta.abort("internetdisconnected");
      return responder(201, {
        movimiento_id: "m1",
        recurrente_id: null,
        proximas: [],
        pendientes: [],
      })(ruta, cuerpo);
    },
  });
  await page.goto("/inicio");
  await page.evaluate(() => document.fonts.ready);
  await page
    .getByRole("textbox", { name: "Registra o pregunta algo" })
    .fill("almuerzo 22 mil hoy");
  await page.getByRole("button", { name: "Enviar", exact: true }).click();
  await expect(page.locator(".chat__borrador")).toBeVisible();
  return {
    pedidos,
    get movimientos() {
      return [...porClave.values(), ...sinClave];
    },
    falla: (modo) => {
      falla = modo;
    },
    responde: (estado, cuerpo) => {
      error = [estado, cuerpo];
    },
  };
}

const tarjeta = (page: Page) => page.locator(".chat__borrador");
const avisoDeLaTarjeta = (page: Page) => tarjeta(page).getByRole("status");
const guardar = (page: Page) =>
  tarjeta(page).getByRole("button", { name: "Guardar" });
const corregir = (page: Page) =>
  tarjeta(page).getByRole("button", { name: "Corregir" });
const LISTO = "Listo, registramos tu gasto de $22.000.";

test.describe("El borrador del chat en cada corte", () => {
  for (const ancho of CORTES) {
    test(`${ancho} px: «(sugerida)», «Guardar» y «Corregir»; guardar deja el aviso y «Ver en Movimientos» con el foco en el aviso, sin violaciones de axe`, async ({
      page,
    }) => {
      const api = await abrir(page, ancho);
      await expect(tarjeta(page)).toContainText("Alimentación (sugerida)");
      await expect(guardar(page)).toBeVisible();
      await expect(corregir(page)).toBeVisible();
      // Los botones de la tarjeta quedan a la vista, encima del cuadro fijo.
      const boton = await corregir(page).boundingBox();
      const pie = await page.locator(".chat__pie").boundingBox();
      expect(boton!.y + boton!.height).toBeLessThanOrEqual(pie!.y);
      await sinViolaciones(page);

      await guardar(page).focus();
      await page.keyboard.press("Enter");
      await expect(avisoDeLaTarjeta(page)).toHaveText(LISTO);
      await expect(avisoDeLaTarjeta(page)).toBeFocused();
      await expect(
        tarjeta(page).getByRole("link", { name: "Ver en Movimientos" }),
      ).toHaveAttribute("href", "/movimientos?periodo=2026-12");
      await expect(guardar(page)).toHaveCount(0);
      await expect(corregir(page)).toHaveCount(0);
      expect(api.movimientos).toHaveLength(1);
      expect(api.pedidos[0]?.clave_idempotencia).toBe(ID);
      await sinViolaciones(page);
    });
  }
});

test.describe("El borrador del chat: la clave de idempotencia", () => {
  test("doble clic en «Guardar» manda un solo pedido con la clave del borrador", async ({
    page,
  }) => {
    const api = await abrir(page);
    await guardar(page).dblclick();
    await expect(avisoDeLaTarjeta(page)).toHaveText(LISTO);
    expect(api.pedidos.map((p) => p.clave_idempotencia)).toEqual([ID]);
    expect(api.movimientos).toHaveLength(1);
  });

  test("sin conexión después de guardar: el borrador se queda, «Intentar de nuevo» repite la clave y queda un solo movimiento", async ({
    page,
  }) => {
    const api = await abrir(page);
    api.falla("red-despues-de-guardar");
    await guardar(page).click();
    await expect(avisoDeLaTarjeta(page)).toHaveText(
      "Sin conexión. Intenta de nuevo cuando vuelvas a tener internet.",
    );
    await expect(avisoDeLaTarjeta(page)).toBeFocused();
    await expect(corregir(page)).toBeVisible();
    await tarjeta(page)
      .getByRole("button", { name: "Intentar de nuevo" })
      .click();
    await expect(avisoDeLaTarjeta(page)).toHaveText(LISTO);
    expect(api.pedidos.map((p) => p.clave_idempotencia)).toEqual([ID, ID]);
    expect(api.movimientos).toHaveLength(1);
    await sinViolaciones(page);
  });

  test("un 409 de clave reutilizada que llega tarde, tras un guardado que sí se hizo, se ve como guardado", async ({
    page,
  }) => {
    const api = await abrir(page);
    api.falla("red-despues-de-guardar");
    await guardar(page).click();
    await expect(avisoDeLaTarjeta(page)).toContainText("Sin conexión");
    api.responde(409, { error: "clave_idempotencia_reutilizada" });
    await tarjeta(page)
      .getByRole("button", { name: "Intentar de nuevo" })
      .click();
    await expect(avisoDeLaTarjeta(page)).toHaveText(LISTO);
    await expect(page.getByText(/No pudimos guardar/)).toHaveCount(0);
    expect(api.movimientos).toHaveLength(1);
  });

  test("un 500 deja el borrador con «No pudimos guardar tu gasto.» y «Intentar de nuevo»", async ({
    page,
  }) => {
    const api = await abrir(page);
    api.responde(500, { error: "error_interno" });
    await guardar(page).click();
    await expect(avisoDeLaTarjeta(page)).toContainText(
      "No pudimos guardar tu gasto.",
    );
    await expect(avisoDeLaTarjeta(page)).toContainText(
      "Lo que escribiste sigue ahí. Intenta de nuevo.",
    );
    await sinViolaciones(page);
    await tarjeta(page)
      .getByRole("button", { name: "Intentar de nuevo" })
      .click();
    await expect(avisoDeLaTarjeta(page)).toHaveText(LISTO);
    expect(api.movimientos).toHaveLength(1);
  });

  test("«Corregir» abre el formulario con los datos y el foco en el título; guarda con otra clave, vuelve a Inicio con el aviso y la tarjeta queda guardada", async ({
    page,
  }) => {
    const api = await abrir(page, 1280);
    await corregir(page).focus();
    await page.keyboard.press("Enter");
    await expect(page).toHaveURL(/\/registrar$/);
    await expect(
      page.getByRole("heading", { level: 1, name: "Registrar" }),
    ).toBeFocused();
    await expect(page.getByLabel("Monto")).toHaveValue("$22.000");
    await expect(
      page.getByRole("radio", { name: "Alimentación" }),
    ).toBeChecked();
    await expect(page.getByRole("radio", { name: "Efectivo" })).toBeChecked();
    await sinViolaciones(page);

    await page.getByRole("button", { name: "Guardar" }).dblclick();
    await expect(page).toHaveURL(/\/inicio$/);
    await expect(
      page.getByRole("status").filter({ hasText: LISTO }).first(),
    ).toBeVisible();
    await expect(avisoDeLaTarjeta(page)).toHaveText(LISTO);
    await expect(guardar(page)).toHaveCount(0);
    await expect(corregir(page)).toHaveCount(0);
    const claves = api.pedidos.map((p) => p.clave_idempotencia);
    expect(claves.length).toBeGreaterThan(0);
    expect(new Set(claves).size).toBe(1);
    expect(claves[0]).not.toBe(ID);
    expect(api.movimientos).toHaveLength(1);
    await sinViolaciones(page);
  });

  test("«Falta la categoría. Toca Corregir…»: solo «Corregir»; el formulario pide la categoría y, elegida, guarda un movimiento", async ({
    page,
  }) => {
    const api = await abrir(page, 360, null);
    await expect(
      page.getByText(
        "Falta la categoría. Toca Corregir para completar el borrador.",
      ),
    ).toBeVisible();
    await expect(guardar(page)).toHaveCount(0);
    await sinViolaciones(page);
    await corregir(page).click();
    await expect(page.getByLabel("Monto")).toHaveValue("$22.000");
    await page.getByRole("button", { name: "Guardar" }).click();
    await expect(page.getByText("Falta elegir la categoría.")).toBeVisible();
    await page.getByRole("radio", { name: "Otros gastos" }).check();
    await page.getByRole("button", { name: "Guardar" }).click();
    await expect(page).toHaveURL(/\/inicio$/);
    await expect(tarjeta(page)).toContainText("Otros gastos");
    await expect(avisoDeLaTarjeta(page)).toHaveText(LISTO);
    expect(api.movimientos).toHaveLength(1);
    expect(api.pedidos[0]?.categoria_id).toBe(16);
  });

  test("Atrás del formulario abierto con «Corregir» vuelve a Inicio con la conversación y el borrador sin guardar", async ({
    page,
  }) => {
    const api = await abrir(page);
    await corregir(page).click();
    await page.getByRole("link", { name: "Atrás" }).click();
    await expect(page).toHaveURL(/\/inicio$/);
    await expect(guardar(page)).toBeVisible();
    expect(api.pedidos).toEqual([]);
  });
});

test.describe("Inicio: el saludo, el símbolo y el contador", () => {
  test("«Hola, {nombre}» con el símbolo de la marca; el contador desde 240 caracteres", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 360, height: 800 });
    await hoyEs14DeDiciembre(page);
    await simularApi(page, {
      "GET /api/v1/pulso": responder(200, pulsoConSaldo),
      "GET /api/v1/repeticiones/pendientes": responder(200, sinPendientes),
    });
    await page.goto("/inicio");
    await expect(page.getByText("Hola, Lucía Gómez")).toBeVisible();
    await expect(
      page.locator(".chat__saludo .chat__avatar img"),
    ).toHaveAttribute("src", /simbolo-inverso/);
    const cuadro = page.getByRole("textbox", {
      name: "Registra o pregunta algo",
    });
    await cuadro.fill("a".repeat(239));
    await expect(page.locator(".chat__contador")).toHaveCount(0);
    await cuadro.fill("a".repeat(250));
    await expect(page.locator(".chat__contador")).toHaveText("250/280");
    await expect(cuadro).toHaveAccessibleDescription(
      "Te quedan 30 caracteres.",
    );
    await sinViolaciones(page);
  });
});
