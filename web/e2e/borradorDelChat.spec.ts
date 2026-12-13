import { expect, test, type Page } from "@playwright/test";
import { responder, simularApi, sinPendientes, sinViolaciones } from "./ayudas";
import { pulsoConSaldo, pulsoSinMovimientos } from "./datosDeInicio";
import { hoyEs14DeDiciembre } from "./pantallas";

// El borrador del chat (E14-PPN 4.1.2.4, 4.1.2.5 y 4.1.2.9) con un API simulado que guarda como el de verdad: una
// clave de idempotencia ya usada con el mismo contenido devuelve lo guardado, sin una segunda fila, y con otro contenido
// responde `409 clave_idempotencia_reutilizada` sin guardar.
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

/** El pulso que el API calcula con lo guardado: sin nada guardado, `inicial`; con gastos, también los cuenta. */
function pulsoCon(inicial: typeof pulsoConSaldo, guardados: Guardado[]) {
  if (guardados.length === 0) return inicial;
  const gastado = guardados.reduce(
    (suma, g) => suma + BigInt(g.monto_centavos as number),
    BigInt(inicial.gastado_centavos),
  );
  const balance = BigInt(inicial.ingresos_centavos) - gastado;
  return {
    ...inicial,
    gastado_centavos: String(gastado),
    faltan_centavos: String(balance < 0n ? -balance : 0n),
    quedan_centavos: String(balance > 0n ? balance : 0n),
    estado: balance < 0n ? "faltan" : "quedan",
    con_movimientos: true,
    categorias: [
      {
        nombre: "Alimentación",
        gastado_centavos: String(gastado),
        otras: false,
      },
    ],
  };
}

const mismoContenido = (a: Guardado, b: Guardado) =>
  JSON.stringify(Object.entries(a).sort()) ===
  JSON.stringify(Object.entries(b).sort());

async function abrir(
  page: Page,
  ancho = 360,
  categoria: unknown = sugerida,
  pulsoInicial = pulsoConSaldo,
): Promise<Api> {
  await page.setViewportSize({ width: ancho, height: 900 });
  await hoyEs14DeDiciembre(page);
  const pedidos: Guardado[] = [];
  const porClave = new Map<string, Guardado>();
  const sinClave: Guardado[] = [];
  let falla: "red" | "red-despues-de-guardar" | null = null;
  let error: [number, unknown] | null = null;
  /** Como el API: la misma clave con el mismo contenido no guarda otra fila; con otro contenido, `false` (409). */
  const guardar = (cuerpo: Guardado) => {
    const clave = cuerpo.clave_idempotencia;
    if (typeof clave !== "string") {
      sinClave.push(cuerpo);
      return true;
    }
    const anterior = porClave.get(clave);
    if (anterior) return mismoContenido(anterior, cuerpo);
    porClave.set(clave, cuerpo);
    return true;
  };
  await simularApi(page, {
    "GET /api/v1/pulso": (ruta) =>
      responder(
        200,
        pulsoCon(pulsoInicial, [...porClave.values(), ...sinClave]),
      )(ruta, undefined),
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
      if (!guardar(cuerpo as Guardado))
        return responder(409, { error: "clave_idempotencia_reutilizada" })(
          ruta,
          cuerpo,
        );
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

  test("sin conexión después de guardar: el borrador se queda, solo «Intentar de nuevo» repite la clave y queda un solo movimiento", async ({
    page,
  }) => {
    const api = await abrir(page);
    api.falla("red-despues-de-guardar");
    await guardar(page).click();
    await expect(avisoDeLaTarjeta(page)).toHaveText(
      "Sin conexión. Intenta de nuevo cuando vuelvas a tener internet.",
    );
    await expect(avisoDeLaTarjeta(page)).toBeFocused();
    // No se sabe si se guardó: solo «Intentar de nuevo», sin «Corregir».
    await expect(corregir(page)).toHaveCount(0);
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

test.describe("El formulario abierto vacío: guarda con clave", () => {
  const UUID =
    /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
  const abrirVacio = async (page: Page, ancho = 1280) => {
    const api = await abrir(page, ancho);
    await page.getByRole("link", { name: "Usar el formulario" }).click();
    await expect(page).toHaveURL(/\/registrar$/);
    return api;
  };
  const llenar = async (page: Page, monto: string) => {
    await page.getByLabel("Monto").fill(monto);
    await page.getByRole("radio", { name: "Otros gastos" }).check();
    await page.getByRole("radio", { name: "Efectivo" }).check();
  };

  test("doble clic en «Guardar» deja un solo movimiento, con una clave nueva", async ({
    page,
  }) => {
    const api = await abrirVacio(page);
    await llenar(page, "30.000");
    await page.getByRole("button", { name: "Guardar" }).dblclick();
    await expect(page).toHaveURL(/\/inicio$/);
    await expect(page.locator("#mensaje-de-estado")).toHaveText(
      "Listo, registramos tu gasto de $30.000.",
    );
    const claves = api.pedidos.map((p) => p.clave_idempotencia);
    expect(claves).toHaveLength(1);
    expect(claves[0]).toMatch(UUID);
    expect(claves[0]).not.toBe(ID);
    expect(api.movimientos).toHaveLength(1);
  });

  test("respuesta perdida: campos bloqueados y «Intentar de nuevo» manda el mismo cuerpo; queda un movimiento y anuncia el monto guardado", async ({
    page,
  }) => {
    const api = await abrirVacio(page);
    await llenar(page, "30.000");
    api.falla("red-despues-de-guardar");
    await page.getByRole("button", { name: "Guardar" }).click();
    await expect(page.getByText(/Sin conexión/).first()).toBeVisible();
    await expect(page.getByLabel("Monto")).toBeDisabled();
    await expect(page.getByRole("button", { name: "Guardar" })).toHaveCount(0);
    await sinViolaciones(page);
    await page.getByRole("button", { name: "Intentar de nuevo" }).click();
    await expect(page).toHaveURL(/\/inicio$/);
    await expect(page.locator("#mensaje-de-estado")).toHaveText(
      "Listo, registramos tu gasto de $30.000.",
    );
    expect(api.movimientos).toHaveLength(1);
    expect(api.pedidos).toHaveLength(2);
    expect(api.pedidos[1]).toEqual(api.pedidos[0]);
    expect(api.pedidos[0]?.clave_idempotencia).toMatch(UUID);
  });

  test("si la persona se va con el guardado sin resolver, al volver el formulario sigue bloqueado con lo mismo y el reintento no duplica", async ({
    page,
  }) => {
    const api = await abrirVacio(page);
    await llenar(page, "30.000");
    api.falla("red-despues-de-guardar");
    await page.getByRole("button", { name: "Guardar" }).click();
    await expect(page.getByLabel("Monto")).toBeDisabled();
    await page.getByRole("link", { name: "Atrás" }).click();
    await expect(page).toHaveURL(/\/inicio$/);
    await page.getByRole("link", { name: "Usar el formulario" }).click();
    await expect(page.getByLabel("Monto")).toHaveValue("$30.000");
    await expect(page.getByLabel("Monto")).toBeDisabled();
    await page.getByRole("button", { name: "Intentar de nuevo" }).click();
    await expect(page).toHaveURL(/\/inicio$/);
    expect(api.movimientos).toHaveLength(1);
    expect(api.pedidos[1]).toEqual(api.pedidos[0]);
  });

  test("al abrir el formulario otra vez la clave es nueva", async ({
    page,
  }) => {
    const api = await abrirVacio(page);
    await llenar(page, "30.000");
    await page.getByRole("button", { name: "Guardar" }).click();
    await expect(page).toHaveURL(/\/inicio$/);
    await page.getByRole("link", { name: "Usar el formulario" }).click();
    await llenar(page, "40.000");
    await page.getByRole("button", { name: "Guardar" }).click();
    await expect(page).toHaveURL(/\/inicio$/);
    const [uno, dos] = api.pedidos.map((p) => p.clave_idempotencia);
    expect(dos).toMatch(UUID);
    expect(dos).not.toBe(uno);
    expect(api.movimientos).toHaveLength(2);
  });
});

test.describe("Inicio: el saludo, el símbolo y el contador", () => {
  test("«Hola, {nombre}» con el primer nombre y el símbolo de la marca; el contador desde 240 caracteres", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 360, height: 800 });
    await hoyEs14DeDiciembre(page);
    await simularApi(page, {
      "GET /api/v1/pulso": responder(200, pulsoConSaldo),
      "GET /api/v1/repeticiones/pendientes": responder(200, sinPendientes),
    });
    await page.goto("/inicio");
    // Solo el primer nombre de «Lucía Gómez».
    await expect(page.getByText("Hola, Lucía", { exact: true })).toBeVisible();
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

// Un guardado no se duplica ni se pierde, también cuando la respuesta se pierde y la persona cambia de camino (D-228).
// Mientras no se sabe si se guardó, solo queda «Intentar de nuevo», que manda exactamente el mismo cuerpo.
test.describe("El borrador del chat: ni duplicado ni perdido al cambiar de camino", () => {
  test("la respuesta de «Guardar» se pierde: sin «Corregir», «Intentar de nuevo» deja un solo movimiento y anuncia el monto guardado", async ({
    page,
  }) => {
    const api = await abrir(page, 1280);
    api.falla("red-despues-de-guardar");
    await guardar(page).click();
    await expect(avisoDeLaTarjeta(page)).toContainText("Sin conexión");
    await expect(corregir(page)).toHaveCount(0);
    await tarjeta(page)
      .getByRole("button", { name: "Intentar de nuevo" })
      .click();
    await expect(avisoDeLaTarjeta(page)).toHaveText(LISTO);
    expect(api.movimientos).toHaveLength(1);
    expect(api.movimientos[0]?.monto_centavos).toBe(2200000);
    expect(api.pedidos[1]).toEqual(api.pedidos[0]);
  });

  test("la respuesta del formulario corregido se pierde y la persona vuelve con «Atrás»: la tarjeta solo reabre el formulario bloqueado, con la misma clave y lo que mandó; queda un solo movimiento y anuncia el monto guardado", async ({
    page,
  }) => {
    const api = await abrir(page, 1280);
    await corregir(page).click();
    await page.getByLabel("Monto").fill("25.000");
    api.falla("red-despues-de-guardar");
    await page.getByRole("button", { name: "Guardar" }).click();
    await expect(page.getByText(/Sin conexión/).first()).toBeVisible();
    await expect(page.getByLabel("Monto")).toBeDisabled();
    await expect(page.getByRole("button", { name: "Guardar" })).toHaveCount(0);
    await page.getByRole("link", { name: "Atrás" }).click();
    await expect(page).toHaveURL(/\/inicio$/);
    await expect(guardar(page)).toHaveCount(0);
    await expect(corregir(page)).toHaveCount(0);
    await expect(tarjeta(page)).toContainText("$25.000");
    await sinViolaciones(page);

    await tarjeta(page)
      .getByRole("button", { name: "Intentar de nuevo" })
      .click();
    await expect(page).toHaveURL(/\/registrar$/);
    await expect(page.getByLabel("Monto")).toHaveValue("$25.000");
    await expect(page.getByLabel("Monto")).toBeDisabled();
    await sinViolaciones(page);
    await page.getByRole("button", { name: "Intentar de nuevo" }).click();
    await expect(page).toHaveURL(/\/inicio$/);
    const listo = "Listo, registramos tu gasto de $25.000.";
    await expect(page.locator("#mensaje-de-estado")).toHaveText(listo);
    await expect(avisoDeLaTarjeta(page)).toHaveText(listo);
    expect(api.movimientos).toHaveLength(1);
    expect(api.movimientos[0]?.monto_centavos).toBe(2500000);
    expect(api.pedidos).toHaveLength(2);
    expect(api.pedidos[1]).toEqual(api.pedidos[0]);
  });

  test("formulario corregido: tras una respuesta perdida los campos quedan bloqueados y el reintento no anuncia otro monto que el guardado", async ({
    page,
  }) => {
    const api = await abrir(page, 1280);
    await corregir(page).click();
    api.falla("red-despues-de-guardar");
    await page.getByRole("button", { name: "Guardar" }).click();
    await expect(page.getByText(/Sin conexión/).first()).toBeVisible();
    await expect(page.getByLabel("Monto")).toBeDisabled();
    await page.getByRole("button", { name: "Intentar de nuevo" }).click();
    await expect(page).toHaveURL(/\/inicio$/);
    expect(api.movimientos).toHaveLength(1);
    expect(api.movimientos[0]?.monto_centavos).toBe(2200000);
    await expect(page.locator("#mensaje-de-estado")).toHaveText(LISTO);
    await expect(page.getByText(/No pudimos guardar/)).toHaveCount(0);
  });

  for (const [ancho, alto] of [
    [360, 800],
    [768, 1024],
    [1440, 900],
  ] as const) {
    test(`${ancho} × ${alto}: tras «Guardar» en el último borrador, «Ver en Movimientos» queda encima del cuadro fijo`, async ({
      page,
    }) => {
      await abrir(page, ancho);
      await page.setViewportSize({ width: ancho, height: alto });
      // Cada borrador con su id, como en el API: guardar el último no cambia los anteriores.
      let n = 0;
      await page.route("**/api/v1/chat/mensajes", (ruta) => {
        const respuesta = borrador(sugerida);
        respuesta.bloque.id_borrador = `8f0c2d5e-2f5b-4e0e-9a63-5d1c7a3b9c${20 + n++}`;
        return ruta.fulfill({ json: respuesta });
      });
      const cuadro = page.getByRole("textbox", {
        name: "Registra o pregunta algo",
      });
      for (const texto of ["taxi 15 mil hoy", "pan 4 mil hoy"]) {
        await cuadro.fill(texto);
        await cuadro.press("Enter");
        await expect(page.getByText(texto)).toBeVisible();
      }
      await expect(tarjeta(page)).toHaveCount(3);
      await guardar(page).last().click();
      const enlace = tarjeta(page)
        .last()
        .getByRole("link", { name: "Ver en Movimientos" });
      await expect(enlace).toBeVisible();
      await expect
        .poll(async () => {
          const abajo = await enlace.evaluate(
            (e) => e.getBoundingClientRect().bottom,
          );
          const pie = await page
            .locator(".chat__pie")
            .evaluate((e) => e.getBoundingClientRect().top);
          return abajo - pie;
        })
        .toBeLessThanOrEqual(0);
    });
  }

  test("360 × 800, en la hoja de la burbuja: tras «Guardar», «Ver en Movimientos» queda encima del cuadro fijo", async ({
    page,
  }) => {
    await abrir(page, 360);
    await page.setViewportSize({ width: 360, height: 800 });
    let n = 0;
    await page.route("**/api/v1/chat/mensajes", (ruta) => {
      const texto = (ruta.request().postDataJSON() as { texto: string }).texto;
      if (texto === "¿En qué se me fue la plata?")
        return ruta.fulfill({
          json: {
            texto: "Llevas $850.000 gastados en diciembre.",
            bloque: { tipo: "texto" },
            origen: null,
            accion: {
              texto: "Ver en Movimientos",
              destino: { pantalla: "movimientos", periodo: "2026-12" },
            },
          },
        });
      const respuesta = borrador(sugerida);
      respuesta.bloque.id_borrador = `8f0c2d5e-2f5b-4e0e-9a63-5d1c7a3b9c${40 + n++}`;
      return ruta.fulfill({ json: respuesta });
    });
    const cuadro = page.getByRole("textbox", {
      name: "Registra o pregunta algo",
    });
    await cuadro.fill("¿En qué se me fue la plata?");
    await cuadro.press("Enter");
    await page
      .locator(".chat__respuesta")
      .last()
      .getByRole("link", { name: "Ver en Movimientos" })
      .click();
    await page.getByRole("button", { name: "Abrir la conversación" }).click();
    for (const texto of ["taxi 15 mil hoy", "pan 4 mil hoy"]) {
      await cuadro.fill(texto);
      await cuadro.press("Enter");
      await expect(page.getByText(texto)).toBeVisible();
    }
    // Las tres tarjetas ya llegaron: «Guardar» del último borrador es el de la última.
    await expect(tarjeta(page)).toHaveCount(3);
    await guardar(page).last().click();
    const enlace = tarjeta(page)
      .last()
      .getByRole("link", { name: "Ver en Movimientos" });
    await expect(enlace).toBeVisible();
    await expect
      .poll(async () => {
        const abajo = await enlace.evaluate(
          (e) => e.getBoundingClientRect().bottom,
        );
        const pie = await page
          .locator(".chat-panel .chat__pie")
          .evaluate((e) => e.getBoundingClientRect().top);
        return abajo - pie;
      })
      .toBeLessThanOrEqual(0);
  });

  test("el contador aparece justo en 240 y llega a 280; con uno que queda, «Te queda 1 carácter.»", async ({
    page,
  }) => {
    await abrir(page);
    const cuadro = page.getByRole("textbox", {
      name: "Registra o pregunta algo",
    });
    await cuadro.fill("a".repeat(239));
    await expect(page.locator(".chat__contador")).toHaveCount(0);
    await expect(cuadro).not.toHaveAttribute("aria-describedby", /contador/);
    await cuadro.fill("a".repeat(240));
    await expect(page.locator(".chat__contador")).toHaveText("240/280");
    await expect(page.locator(".chat__contador")).toHaveAttribute(
      "aria-hidden",
      "true",
    );
    await expect(cuadro).toHaveAccessibleDescription(
      "Te quedan 40 caracteres.",
    );
    await cuadro.fill("a".repeat(279));
    await expect(cuadro).toHaveAccessibleDescription("Te queda 1 carácter.");
    await cuadro.fill("a".repeat(300));
    await expect(cuadro).toHaveValue("a".repeat(280));
    await expect(page.locator(".chat__contador")).toHaveText("280/280");
    await expect(cuadro).toHaveAccessibleDescription("Te quedan 0 caracteres.");
  });

  test("tras «Guardar» en el borrador, Inicio vuelve a pedir el pulso: el resumen de arriba no queda viejo", async ({
    page,
  }) => {
    let pedidos = 0;
    page.on("request", (pedido) => {
      if (pedido.url().endsWith("/api/v1/pulso")) pedidos++;
    });
    await abrir(page);
    const antes = pedidos;
    await guardar(page).click();
    await expect(avisoDeLaTarjeta(page)).toHaveText(LISTO);
    await expect.poll(() => pedidos).toBeGreaterThan(antes);
  });

  test("una cuenta nueva ve el pulso con el gasto después de «Guardar» en el borrador, sin recargar", async ({
    page,
  }) => {
    await abrir(page, 360, sugerida, pulsoSinMovimientos);
    await expect(page.getByText("Todavía no hay movimientos")).toBeVisible();
    await guardar(page).click();
    await expect(avisoDeLaTarjeta(page)).toHaveText(LISTO);
    await expect(page.getByText(/Te faltan/).first()).toContainText("$22.000");
    await expect(page.getByText("Todavía no hay movimientos")).toHaveCount(0);
    await sinViolaciones(page);
  });

  test("mientras no se sabe si se guardó, Inicio no vuelve a pedir el pulso", async ({
    page,
  }) => {
    let pedidos = 0;
    page.on("request", (pedido) => {
      if (pedido.url().endsWith("/api/v1/pulso")) pedidos++;
    });
    const api = await abrir(page);
    const antes = pedidos;
    api.falla("red-despues-de-guardar");
    await guardar(page).click();
    await expect(avisoDeLaTarjeta(page)).toContainText("Sin conexión");
    await page.waitForTimeout(300);
    expect(pedidos).toBe(antes);
  });
});
test.describe("El borrador del chat: el primer guardado de una cuenta nueva", () => {
  for (const [ancho, alto] of [
    [360, 800],
    [390, 844],
    [412, 915],
  ] as const) {
    test(`${ancho} × ${alto}: el pulso aparece arriba tras «Guardar» y el aviso y «Ver en Movimientos» siguen a la vista, encima del cuadro fijo`, async ({
      page,
    }) => {
      await abrir(page, ancho, sugerida, pulsoSinMovimientos);
      await page.setViewportSize({ width: ancho, height: alto });
      await guardar(page).click();
      const enlace = tarjeta(page).getByRole("link", {
        name: "Ver en Movimientos",
      });
      await expect(enlace).toBeVisible();
      // El pulso y la barra llegan arriba y empujan la tarjeta hacia abajo: la página la sigue.
      await expect(page.getByText("Tu plata este mes")).toBeVisible();
      await expect
        .poll(async () => {
          const abajo = await enlace.evaluate(
            (e) => e.getBoundingClientRect().bottom,
          );
          const pie = await page
            .locator(".chat__pie")
            .evaluate((e) => e.getBoundingClientRect().top);
          return abajo - pie;
        })
        .toBeLessThanOrEqual(0);
    });
  }
});
