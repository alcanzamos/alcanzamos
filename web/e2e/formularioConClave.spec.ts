import { expect, test, type Page } from "@playwright/test";
import { responder, simularApi, sinPendientes } from "./ayudas";
import { pulsoConSaldo } from "./datosDeInicio";

// El formulario abierto vacío guarda con clave: casos que el API de verdad dejó ver y las pruebas con API simulado
// no cubrían. El API simulado guarda una fila por clave, como el de verdad.
const catalogo = {
  gasto: [{ id: 16, nombre: "Otros gastos", general: true }],
  ingreso: [{ id: 25, nombre: "Otros ingresos", general: true }],
};
type Cuerpo = { clave_idempotencia: string; fecha: string };

async function api(page: Page) {
  const pedidos: Cuerpo[] = [];
  const filas = new Map<string, Cuerpo>();
  const modos: ("perdida" | "422" | "retener")[] = [];
  let liberar: () => void = () => undefined;
  await simularApi(page, {
    "GET /api/v1/pulso": responder(200, pulsoConSaldo),
    "GET /api/v1/repeticiones/pendientes": responder(200, sinPendientes),
    "GET /api/v1/categorias": responder(200, catalogo),
    "POST /api/v1/movimientos": async (ruta, cuerpo) => {
      const c = cuerpo as Cuerpo;
      pedidos.push(c);
      const modo = modos.shift();
      if (modo === "422")
        return responder(422, {
          error: "datos_invalidos",
          campos: { categoria_id: "categoria_invalida" },
        })(ruta, c);
      if (!filas.has(c.clave_idempotencia)) filas.set(c.clave_idempotencia, c);
      if (modo === "perdida") return ruta.abort("internetdisconnected");
      if (modo === "retener") await new Promise<void>((r) => (liberar = r));
      return responder(201, {
        movimiento_id: "m1",
        recurrente_id: null,
        proximas: [],
        pendientes: [],
      })(ruta, c);
    },
  });
  return { pedidos, filas, modos, liberar: () => liberar() };
}
const abrirFormulario = async (page: Page) => {
  await page.goto("/inicio");
  await page.getByRole("link", { name: "Usar el formulario" }).click();
};
const llenar = async (page: Page, monto: string) => {
  await page.getByLabel("Monto").fill(monto);
  await page.getByRole("radio", { name: "Otros gastos" }).check();
  await page.getByRole("radio", { name: "Efectivo" }).check();
};

test("el reintento después de la medianoche de Bogotá manda el mismo cuerpo, con la fecha del primer intento", async ({
  page,
}) => {
  await page.clock.install({ time: new Date("2026-12-14T04:59:30Z") }); // 23:59:30 del 13 en Bogotá
  const a = await api(page);
  await abrirFormulario(page);
  await llenar(page, "30.000");
  a.modos.push("perdida");
  await page.getByRole("button", { name: "Guardar", exact: true }).click();
  await expect(page.getByLabel("Monto")).toBeDisabled();
  await page.clock.fastForward(60_000); // ya es el 14 en Bogotá
  await page.getByRole("button", { name: "Intentar de nuevo" }).click();
  await expect(page).toHaveURL(/\/inicio$/);
  expect(a.pedidos).toHaveLength(2);
  expect(a.pedidos[1]).toEqual(a.pedidos[0]);
  expect(a.pedidos[0]!.fecha).toBe("2026-12-13");
  expect(a.filas.size).toBe(1);
});

test("un 422 no guarda nada y deja el formulario editable; el siguiente guardado deja un solo movimiento", async ({
  page,
}) => {
  const a = await api(page);
  await abrirFormulario(page);
  await llenar(page, "30.000");
  a.modos.push("422");
  await page.getByRole("button", { name: "Guardar", exact: true }).click();
  await expect(page.getByLabel("Monto")).toBeEnabled();
  expect(a.filas.size).toBe(0);
  await page.getByRole("button", { name: "Guardar", exact: true }).click();
  await expect(page).toHaveURL(/\/inicio$/);
  expect(a.filas.size).toBe(1);
});

test("volver mientras el guardado sigue en camino y tocar Guardar no manda otro; al llegar la respuesta anuncia el monto enviado", async ({
  page,
}) => {
  const a = await api(page);
  await abrirFormulario(page);
  await llenar(page, "30.000");
  a.modos.push("retener");
  await page.getByRole("button", { name: "Guardar", exact: true }).click();
  await expect.poll(() => a.pedidos.length).toBe(1);
  await page.getByRole("link", { name: "Atrás" }).click();
  await page.getByRole("link", { name: "Usar el formulario" }).click();
  await page.getByLabel("Monto").fill("99.999");
  await page.getByRole("button", { name: "Guardar", exact: true }).click();
  expect(a.pedidos).toHaveLength(1);
  a.liberar();
  await expect(page).toHaveURL(/\/inicio$/);
  await expect(page.locator("#mensaje-de-estado")).toHaveText(
    "Listo, registramos tu gasto de $30.000.",
  );
  expect(a.filas.size).toBe(1);
});

test("el guardado se resuelve con la pantalla cerrada: el borrador se vacía y el formulario que se abre después sale vacío, con otra clave", async ({
  page,
}) => {
  const a = await api(page);
  await abrirFormulario(page);
  await llenar(page, "30.000");
  a.modos.push("retener");
  await page.getByRole("button", { name: "Guardar", exact: true }).click();
  await expect.poll(() => a.pedidos.length).toBe(1);
  await page.getByRole("link", { name: "Atrás" }).click();
  a.liberar();
  await page.waitForTimeout(300);
  await page.getByRole("link", { name: "Usar el formulario" }).click();
  await expect(page.getByLabel("Monto")).toHaveValue("");
  await expect(page.getByLabel("Monto")).toBeEnabled();
  await llenar(page, "40.000");
  await page.getByRole("button", { name: "Guardar", exact: true }).click();
  await expect(page).toHaveURL(/\/inicio$/);
  expect(a.filas.size).toBe(2);
  expect(a.pedidos[1]!.clave_idempotencia).not.toBe(
    a.pedidos[0]!.clave_idempotencia,
  );
});
