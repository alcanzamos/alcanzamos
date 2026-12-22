import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { App } from "../../src/App";
import { cambiarBorrador } from "../../src/borradorDeRegistro";
import { reiniciarChat } from "../../src/chat";
import { navegar } from "../../src/enrutador";
import { json, porTexto, simularApi, type Pedido } from "../ayudas";
import { pulso } from "../datosDePulso";

// El formulario que se abre vacío («Usar el formulario», «Registrar un ingreso») guarda con una clave de idempotencia:
// se crea una sola vez al abrirlo y los dobles toques y los reintentos la repiten. Si no se sabe si se guardó, solo se
// reintenta lo mismo, con los campos bloqueados.
const UUID =
  /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const catalogo = {
  gasto: [
    { id: 1, nombre: "x", general: false },
    { id: 16, nombre: "x", general: true },
  ],
  ingreso: [{ id: 25, nombre: "x", general: true }],
};
const creado = {
  movimiento_id: "m1",
  recurrente_id: null,
  proximas: [],
  pendientes: [],
};
const propuesta = {
  resultado: "propuesta",
  tipo: "gasto",
  monto_centavos: 4500000,
  categoria: { id: 1, nombre: "Alimentación" },
  fecha: "2026-10-25",
  varios_movimientos: false,
};

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-10-26T15:00:00Z"));
  reiniciarChat();
});

type Cuerpo = Record<string, unknown>;
const sinRed = () => Promise.reject(new Error("se cortó la respuesta"));
let alGuardar: (pedido: Pedido) => Response | Promise<Response>;
beforeEach(() => {
  alGuardar = () => json(201, creado);
});

/** Un API que guarda como el de verdad: una fila por clave, y la misma clave con otro contenido es un 409. */
function api() {
  const filas = new Map<string, string>();
  const pedidos = simularApi((p) => {
    if (p.ruta === "/api/v1/categorias") return json(200, catalogo);
    if (p.ruta === "/api/v1/pulso") return json(200, pulso());
    if (p.ruta === "/api/v1/repeticiones/pendientes")
      return json(200, {
        pendientes: [],
        resumen: { total: 0, ingresos: 0, gastos: 0 },
      });
    if (p.ruta === "/api/v1/cuenta")
      return json(200, { nombre: "Lucía Gómez", correo: "lucia@ejemplo.co" });
    if (p.ruta === "/api/v1/movimientos/interpretacion")
      return json(200, propuesta);
    if (p.metodo === "POST" && p.ruta === "/api/v1/movimientos") {
      const clave = (p.cuerpo as Cuerpo).clave_idempotencia as string;
      const texto = JSON.stringify(p.cuerpo);
      const anterior = filas.get(clave);
      if (anterior !== undefined && anterior !== texto)
        return json(409, { error: "clave_idempotencia_reutilizada" });
      filas.set(clave, texto);
      return alGuardar(p);
    }
    return json(500, { error: "error_interno" });
  });
  return { pedidos, filas };
}
const guardados = (pedidos: Pedido[]) =>
  pedidos
    .filter((p) => p.metodo === "POST" && p.ruta === "/api/v1/movimientos")
    .map((p) => p.cuerpo as Cuerpo);
const textos = (pedidos: Pedido[]) =>
  guardados(pedidos).map((c) => JSON.stringify(c));

async function abrir() {
  window.history.replaceState(null, "", "/registrar");
  render(<App />);
  await screen.findByLabelText("Monto");
}
const llenarAMano = () => {
  fireEvent.change(screen.getByLabelText("Monto"), {
    target: { value: "45.000" },
  });
  fireEvent.click(screen.getByRole("radio", { name: "Otros gastos" }));
  fireEvent.click(screen.getByRole("radio", { name: "Efectivo" }));
};
const guardar = () =>
  fireEvent.click(screen.getByRole("button", { name: "Guardar" }));
const reintentar = () =>
  fireEvent.click(screen.getByRole("button", { name: "Intentar de nuevo" }));

describe("El formulario abierto vacío guarda con clave", () => {
  it("un doble toque en «Guardar» manda un solo pedido, con una clave, y deja un solo movimiento", async () => {
    let salir: (r: Response) => void = () => undefined;
    const { pedidos, filas } = api();
    alGuardar = () => new Promise<Response>((r) => (salir = r));
    await abrir();
    llenarAMano();
    guardar();
    await waitFor(() => expect(guardados(pedidos)).toHaveLength(1));
    guardar();
    expect(guardados(pedidos)).toHaveLength(1);
    expect(guardados(pedidos)[0]?.clave_idempotencia).toMatch(UUID);
    salir(json(201, creado));
    await waitFor(() => expect(window.location.pathname).toBe("/inicio"));
    expect(guardados(pedidos)).toHaveLength(1);
    expect(filas.size).toBe(1);
  });

  it("la respuesta se pierde: los campos quedan bloqueados, sin «Guardar», y «Intentar de nuevo» manda el mismo cuerpo con la misma clave; queda un movimiento y anuncia el monto guardado", async () => {
    const { pedidos, filas } = api();
    alGuardar = sinRed;
    await abrir();
    llenarAMano();
    guardar();
    await screen.findByText(/Sin conexión/);
    expect(screen.getByLabelText("Monto")).toBeDisabled();
    expect(screen.getByRole("radio", { name: "Otros gastos" })).toBeDisabled();
    expect(screen.queryByRole("button", { name: "Guardar" })).toBeNull();
    alGuardar = () => json(201, creado);
    reintentar();
    await waitFor(() => expect(window.location.pathname).toBe("/inicio"));
    const [primero, segundo] = textos(pedidos);
    expect(segundo).toBe(primero);
    expect(guardados(pedidos)[0]?.clave_idempotencia).toMatch(UUID);
    expect(filas.size).toBe(1);
    expect(
      await screen.findByText(
        porTexto("Listo, registramos tu gasto de $45.000."),
        { selector: "#mensaje-de-estado .aviso__titulo" },
      ),
    ).toBeVisible();
  });

  it.each([
    [500, "error_interno"],
    [429, "demasiados_intentos"],
    [409, "conflicto_concurrente"],
  ])(
    "un %i (%s) también deja solo «Intentar de nuevo», con los campos bloqueados",
    async (estado, error) => {
      const { pedidos } = api();
      alGuardar = () => json(estado, { error });
      await abrir();
      llenarAMano();
      guardar();
      await screen.findByRole("button", { name: "Intentar de nuevo" });
      expect(screen.getByLabelText("Monto")).toBeDisabled();
      expect(screen.queryByRole("button", { name: "Guardar" })).toBeNull();
      expect(guardados(pedidos)).toHaveLength(1);
    },
  );

  it("un 409 de clave reutilizada es que ya se guardó: vuelve a Inicio con el aviso del monto enviado", async () => {
    const { pedidos } = api();
    alGuardar = () => json(409, { error: "clave_idempotencia_reutilizada" });
    await abrir();
    llenarAMano();
    guardar();
    await waitFor(() => expect(window.location.pathname).toBe("/inicio"));
    expect(
      await screen.findByText(
        porTexto("Listo, registramos tu gasto de $45.000."),
        { selector: "#mensaje-de-estado .aviso__titulo" },
      ),
    ).toBeVisible();
    expect(screen.queryByText(/No pudimos guardar/)).toBeNull();
    expect(guardados(pedidos)).toHaveLength(1);
  });

  it("si la persona se va con el guardado sin resolver y vuelve, el formulario sigue bloqueado con lo mismo y el reintento usa la misma clave", async () => {
    const { pedidos, filas } = api();
    alGuardar = sinRed;
    await abrir();
    llenarAMano();
    guardar();
    await screen.findByText(/Sin conexión/);
    fireEvent.click(screen.getByRole("link", { name: "Atrás" }));
    await waitFor(() => expect(window.location.pathname).toBe("/inicio"));
    act(() => navegar("/registrar"));
    await screen.findByLabelText("Monto");
    expect(screen.getByLabelText("Monto")).toHaveValue("45.000");
    expect(screen.getByLabelText("Monto")).toBeDisabled();
    expect(screen.queryByRole("button", { name: "Guardar" })).toBeNull();
    alGuardar = () => json(201, creado);
    reintentar();
    await waitFor(() => expect(window.location.pathname).toBe("/inicio"));
    const [primero, segundo] = textos(pedidos);
    expect(segundo).toBe(primero);
    expect(filas.size).toBe(1);
  });

  it("al abrir el formulario otra vez la clave es nueva", async () => {
    const { pedidos } = api();
    await abrir();
    llenarAMano();
    guardar();
    await waitFor(() => expect(window.location.pathname).toBe("/inicio"));
    document.body.innerHTML = "";
    await abrir();
    llenarAMano();
    guardar();
    await waitFor(() => expect(guardados(pedidos)).toHaveLength(2));
    const [uno, dos] = guardados(pedidos).map((c) => c.clave_idempotencia);
    expect(uno).toMatch(UUID);
    expect(dos).toMatch(UUID);
    expect(dos).not.toBe(uno);
  });

  it("«Revisa y confirma» guarda con la misma clave del formulario, también en el reintento", async () => {
    const { pedidos } = api();
    alGuardar = sinRed;
    await abrir();
    fireEvent.change(screen.getByLabelText("Escribe el gasto o el ingreso"), {
      target: { value: "mercado 45 mil ayer" },
    });
    fireEvent.click(
      screen.getByRole("button", { name: "Llenar el formulario" }),
    );
    await screen.findByText(/Llenamos el formulario/);
    fireEvent.click(screen.getByRole("radio", { name: "Efectivo" }));
    fireEvent.click(screen.getByRole("button", { name: "Revisar y guardar" }));
    await screen.findByRole("heading", { name: "Revisa y confirma" });
    fireEvent.click(
      screen.getByRole("button", { name: "Confirmar y guardar" }),
    );
    await screen.findByText(/Sin conexión/);
    alGuardar = () => json(201, creado);
    reintentar();
    await waitFor(() => expect(window.location.pathname).toBe("/inicio"));
    const [primero, segundo] = guardados(pedidos);
    expect(primero?.clave_idempotencia).toMatch(UUID);
    expect(segundo).toEqual(primero);
    expect(guardados(pedidos)).toHaveLength(2);
  });

  it("«Se repite» guarda con la clave del formulario, también al ir a «Cambiar» y volver", async () => {
    const { pedidos } = api();
    await abrir();
    fireEvent.click(screen.getByRole("link", { name: "Cambiar" }));
    await screen.findByRole("heading", { name: "Se repite" });
    act(() => navegar("/registrar"));
    await screen.findByLabelText("Monto");
    cambiarBorrador({ periodicidad: "mensual", fecha: "2026-08-15" });
    llenarAMano();
    guardar();
    await waitFor(() => expect(window.location.pathname).toBe("/inicio"));
    const [cuerpo] = guardados(pedidos);
    expect(cuerpo).toMatchObject({ repeticion: { periodicidad: "mensual" } });
    expect(cuerpo?.clave_idempotencia).toMatch(UUID);
  });
});
