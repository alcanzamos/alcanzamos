import AxeBuilder from "@axe-core/playwright";
import { expect, type Page, type Route } from "@playwright/test";

type Manejador = (ruta: Route, cuerpo: unknown) => Promise<void> | void;

/** Responde un pedido del API con un estado y un cuerpo JSON. */
export const responder =
  (estado: number, cuerpo?: unknown): Manejador =>
  (ruta) =>
    ruta.fulfill({
      status: estado,
      contentType: "application/json",
      body: cuerpo === undefined ? "" : JSON.stringify(cuerpo),
    });

/** La cuenta que muestra el bloque de la barra lateral, a menos que la prueba dé la suya. */
export const cuentaDePrueba = {
  nombre: "Lucía Gómez",
  correo: "lucia@ejemplo.co",
};

/**
 * Simula el API con `page.route`: la clave es «MÉTODO /ruta». Un pedido sin manejador falla la prueba,
 * así ninguna pantalla llama a algo que la prueba no previó; la excepción es `GET /api/v1/cuenta`, que toda pantalla
 * con la barra lateral pide y responde con `cuentaDePrueba`. Devuelve los pedidos hechos.
 */
export async function simularApi(
  page: Page,
  manejadores: Record<string, Manejador>,
) {
  const pedidos: { metodo: string; ruta: string; cuerpo: unknown }[] = [];
  await page.route("**/api/**", async (ruta) => {
    const pedido = ruta.request();
    const { pathname } = new URL(pedido.url());
    const clave = `${pedido.method()} ${pathname}`;
    const datos = pedido.postData();
    const cuerpo: unknown = datos ? JSON.parse(datos) : undefined;
    // El pedido de la cuenta que ninguna prueba previó no entra en la lista: no es lo que ella comprueba.
    const deLaBarra = clave === "GET /api/v1/cuenta" && !manejadores[clave];
    if (!deLaBarra)
      pedidos.push({ metodo: pedido.method(), ruta: pathname, cuerpo });
    const manejador =
      manejadores[clave] ?? (deLaBarra ? responder(200, cuentaDePrueba) : null);
    if (!manejador) {
      await ruta.fulfill({ status: 599, body: `sin manejador: ${clave}` });
      throw new Error(`Pedido no previsto: ${clave}`);
    }
    await manejador(ruta, cuerpo);
  });
  return pedidos;
}

/** «Por confirmar» sin fechas que ya llegaron: PN-01 pide esta lista junto con la de movimientos. */
export const sinPendientes = {
  pendientes: [],
  resumen: { total: 0, ingresos: 0, gastos: 0 },
};

/** axe-core sobre lo que se ve ahora: cero violaciones (E17-ECO 4.10). */
export async function sinViolaciones(page: Page) {
  const resultado = await new AxeBuilder({ page }).analyze();
  expect(resultado.violations).toEqual([]);
}
