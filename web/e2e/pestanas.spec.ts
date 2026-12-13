import { expect, test, type Page } from "@playwright/test";
import { responder, simularApi, sinPendientes, sinViolaciones } from "./ayudas";
import { pulsoConSaldo } from "./datosDeInicio";
import { hoyEs14DeDiciembre } from "./pantallas";

// Dos pestañas del mismo navegador (el mismo contexto: la misma cookie de sesión). Cuando una cierra la sesión o entra
// con otra cuenta, las demás se recargan y arrancan con la sesión que haya; sin sesión terminan en /entrar. El aviso
// entre pestañas no guarda nada.

/** El pulso de la otra cuenta: ingresos $500.000, gastado $380.000 en Transporte. */
const pulsoDeLaOtraCuenta = {
  ...pulsoConSaldo,
  ingresos_centavos: "50000000",
  gastado_centavos: "38000000",
  quedan_centavos: "12000000",
  categorias: [
    { nombre: "Transporte", gastado_centavos: "38000000", otras: false },
  ],
};
const desglose = {
  texto: "Llevas $850.000 gastados en diciembre. Lo que más pesa es Arriendo.",
  bloque: {
    tipo: "desglose",
    total_centavos: 85000000,
    filas: [{ categoria: "Arriendo", monto_centavos: 85000000 }],
  },
  origen: "Con tus movimientos al 14 de diciembre",
};

type Sesion = "primera" | "otra" | null;

/** El API de las dos pestañas, con una sola sesión para las dos: la que haya en el navegador. */
function navegador(inicial: Sesion = "primera") {
  const estado: { sesion: Sesion } = { sesion: inicial };
  const conSesion =
    (respuesta: (sesion: "primera" | "otra") => unknown) =>
    (ruta: Parameters<ReturnType<typeof responder>>[0]) =>
      estado.sesion === null
        ? responder(401, { error: "sin_sesion" })(ruta, undefined)
        : responder(200, respuesta(estado.sesion))(ruta, undefined);
  const api = (page: Page) =>
    simularApi(page, {
      "GET /api/v1/pulso": conSesion((s) =>
        s === "primera" ? pulsoConSaldo : pulsoDeLaOtraCuenta,
      ),
      "GET /api/v1/repeticiones/pendientes": conSesion(() => sinPendientes),
      "GET /api/v1/cuenta/seguridad": conSesion(() => ({
        ingreso_anterior: null,
      })),
      "GET /api/v1/cuenta": conSesion((s) =>
        s === "primera"
          ? { nombre: "Lucía Gómez", correo: "lucia@ejemplo.co" }
          : { nombre: "Andrea Ruiz", correo: "andrea@ejemplo.co" },
      ),
      "GET /api/v1/movimientos": conSesion(() => ({
        periodo_actual: "2026-12",
        periodo: "2026-12",
        resumen: { movimientos: 0, total_centavos: null },
        meses: ["2026-12"],
        categorias: [],
        movimientos: [],
      })),
      "GET /api/v1/categorias": conSesion(() => ({ gasto: [], ingreso: [] })),
      "POST /api/v1/chat/mensajes": conSesion(() => desglose),
      "DELETE /api/v1/sesiones/actual": (ruta) => {
        estado.sesion = null;
        return responder(204)(ruta, undefined);
      },
      "POST /api/v1/sesiones": (ruta) => {
        estado.sesion = "otra";
        return responder(200, { estado: "activa" })(ruta, undefined);
      },
    });
  return { estado, api };
}

async function abrir(page: Page, api: (page: Page) => unknown, ruta: string) {
  await page.setViewportSize({ width: 1280, height: 900 });
  await hoyEs14DeDiciembre(page);
  await api(page);
  await page.goto(ruta);
}

const cuadro = (page: Page) =>
  page.getByRole("textbox", { name: "Registra o pregunta algo" });

/** Cuántas veces carga la página la pestaña (la primera carga y cada recarga). */
function contarCargas(page: Page) {
  const cargas = { n: 0 };
  page.on("load", () => cargas.n++);
  return cargas;
}

/** Una marca en la ventana: si la pestaña se recarga, desaparece. */
const marcar = (page: Page) =>
  page.evaluate(() => {
    (window as unknown as { marca: boolean }).marca = true;
  });
const sigueSinRecargar = (page: Page) =>
  page.evaluate(
    () => (window as unknown as { marca?: boolean }).marca === true,
  );

/** La pestaña A en Inicio con una conversación y algo escrito sin enviar. */
async function pestanaConConversacion(
  page: Page,
  api: (page: Page) => unknown,
) {
  await abrir(page, api, "/inicio");
  await expect(page.locator(".pulso__cifra")).toHaveText("Te quedan $350.000");
  await cuadro(page).fill("¿En qué se me fue la plata?");
  await cuadro(page).press("Enter");
  await expect(page.locator(".chat__respuesta")).toHaveCount(1);
  await cuadro(page).fill("nota sin enviar");
  await marcar(page);
}

test.describe("Dos pestañas del mismo navegador", () => {
  test("cerrar sesión en B lleva a A a /entrar, y B no se recarga", async ({
    context,
  }) => {
    const { api } = navegador();
    const a = await context.newPage();
    await pestanaConConversacion(a, api);
    const b = await context.newPage();
    await abrir(b, api, "/cuenta/seguridad");
    await marcar(b);

    await b
      .locator("nav.navegacion-lateral")
      .getByRole("button", { name: "Cerrar sesión" })
      .click();
    await expect(b).toHaveURL(/\/entrar$/);
    expect(await sigueSinRecargar(b)).toBe(true);

    await expect(a).toHaveURL(/\/entrar$/);
    await expect(
      a.getByRole("button", { name: "Iniciar sesión" }),
    ).toBeVisible();
    expect(await sigueSinRecargar(a)).toBe(false);
    await sinViolaciones(a);
  });

  test("entrar con otra cuenta en B recarga A con la cuenta nueva, sin nada de la conversación ni del pulso de la anterior", async ({
    context,
  }) => {
    const { api } = navegador();
    const a = await context.newPage();
    await pestanaConConversacion(a, api);
    const b = await context.newPage();
    await abrir(b, api, "/entrar");
    await marcar(b);

    await b.getByLabel("Correo electrónico").fill("andrea@ejemplo.co");
    await b
      .getByLabel("Contraseña", { exact: true })
      .fill("OtraContrasena-2026");
    await b.getByRole("button", { name: "Iniciar sesión" }).click();
    await expect(b).toHaveURL(/\/inicio$/);
    expect(await sigueSinRecargar(b)).toBe(true);

    // A se recarga y pide todo otra vez, ya con la sesión de la otra cuenta.
    await expect(a.locator(".pulso__cifra")).toHaveText("Te quedan $120.000");
    expect(await sigueSinRecargar(a)).toBe(false);
    await expect(a).toHaveURL(/\/inicio$/);
    await expect(a.locator(".gasto__total")).toHaveText("$380.000");
    await expect(a.getByText("Te quedan $350.000")).toHaveCount(0);
    await expect(a.getByText("$850.000")).toHaveCount(0);
    await expect(
      a.locator(".chat__persona, .chat__respuesta, .chat__puntos"),
    ).toHaveCount(0);
    await expect(cuadro(a)).toHaveValue("");
    await expect(a.getByText("Andrea Ruiz", { exact: true })).toBeVisible();
    await expect(a.getByText("Hola, Andrea", { exact: true })).toBeVisible();
    await expect(a.getByText("Lucía Gómez")).toHaveCount(0);
    await sinViolaciones(a);
  });

  test("una pestaña que solo navega no recarga a las otras", async ({
    context,
  }) => {
    const { api } = navegador();
    const a = await context.newPage();
    await pestanaConConversacion(a, api);
    const b = await context.newPage();
    await abrir(b, api, "/inicio");
    await b
      .locator("nav.navegacion-lateral")
      .getByRole("link", { name: "Movimientos" })
      .click();
    await expect(b).toHaveURL(/\/movimientos$/);
    await b
      .locator("nav.navegacion-lateral")
      .getByRole("link", { name: "Registrar" })
      .click();
    await expect(b).toHaveURL(/\/inicio$/);
    await b.reload();
    await expect(b.locator(".pulso__cifra")).toBeVisible();

    // A sigue como estaba: la misma ventana, la conversación y lo escrito.
    await a.waitForTimeout(300);
    expect(await sigueSinRecargar(a)).toBe(true);
    await expect(a.locator(".chat__respuesta")).toHaveCount(1);
    await expect(cuadro(a)).toHaveValue("nota sin enviar");
  });

  test("si A tenía sesión y la pierde (un 401), avisa a B, que se recarga y termina en /entrar; ninguna se recarga en ciclo", async ({
    context,
  }) => {
    const { estado, api } = navegador();
    const a = await context.newPage();
    await pestanaConConversacion(a, api);
    const b = await context.newPage();
    const cargasDeB = contarCargas(b);
    await abrir(b, api, "/movimientos");
    await expect(b.getByRole("heading", { level: 1 })).toBeVisible();
    await marcar(b);
    const cargasDeA = contarCargas(a);

    // La sesión vence: el siguiente pedido de A recibe 401. Cualquier pedido de A
    // puede ser el primero en recibirlo, así que Enter va por el teclado y no espera el cuadro.
    await cuadro(a).fill("¿Cuánto me queda este mes?");
    estado.sesion = null;
    await a.keyboard.press("Enter");
    await expect(a).toHaveURL(/\/entrar$/);
    await expect(b).toHaveURL(/\/entrar$/);
    expect(await sigueSinRecargar(b)).toBe(false);

    // Las dos quedan quietas en /entrar: A no se recargó (navegó) y B, una sola vez.
    await a.waitForTimeout(2000);
    expect(cargasDeA.n).toBe(0);
    expect(cargasDeB.n).toBe(2);
    await expect(
      b.getByRole("button", { name: "Iniciar sesión" }),
    ).toBeVisible();
  });

  test("dos pestañas que arrancan sin sesión terminan en /entrar y ninguna recarga a la otra en ciclo", async ({
    context,
  }) => {
    const { api } = navegador(null);
    const a = await context.newPage();
    const b = await context.newPage();
    const cargasDeA = contarCargas(a);
    const cargasDeB = contarCargas(b);
    await Promise.all([abrir(a, api, "/inicio"), abrir(b, api, "/inicio")]);
    await expect(a).toHaveURL(/\/entrar$/);
    await expect(b).toHaveURL(/\/entrar$/);
    // Unos segundos después, cada una cargó una sola vez.
    await a.waitForTimeout(3000);
    expect(cargasDeA.n).toBe(1);
    expect(cargasDeB.n).toBe(1);
    await b.reload();
    await a.waitForTimeout(1000);
    expect(cargasDeA.n).toBe(1);
  });
});
