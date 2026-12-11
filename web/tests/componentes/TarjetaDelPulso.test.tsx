import { render, screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { TarjetaDelPulso } from "../../src/componentes/TarjetaDelPulso";
import { pulso } from "../datosDePulso";

const tarjeta = () =>
  within(screen.getByRole("region", { name: "Tu plata este mes" }));
const cifra = () =>
  screen
    .getByRole("region", { name: "Tu plata este mes" })
    .querySelector<HTMLElement>(".pulso__cifra")!;

describe("TarjetaDelPulso: «Tu plata este mes» (E14-PPN 4.1.2.2)", () => {
  it("con saldo dice «Te quedan» con la cifra, en Neutro y sin ícono", () => {
    render(<TarjetaDelPulso pulso={pulso()} />);
    expect(
      screen.getByRole("heading", { level: 2, name: "Tu plata este mes" }),
    ).toBeInTheDocument();
    expect(cifra()).toHaveTextContent("Te quedan $350.000");
    expect(cifra()).not.toHaveClass("pulso__cifra--atencion");
    expect(cifra().querySelector("svg")).toBeNull();
  });

  it("con faltante dice «Te faltan» en Atención, con el ícono de Atención y sin signo menos", () => {
    render(
      <TarjetaDelPulso
        pulso={pulso({
          estado: "faltan",
          faltan_centavos: "13000000",
          quedan_centavos: "0",
        })}
      />,
    );
    expect(cifra()).toHaveTextContent("Te faltan $130.000");
    expect(cifra()).toHaveClass("pulso__cifra--atencion");
    expect(cifra().querySelector("svg")).toHaveAttribute("aria-hidden", "true");
    expect(tarjeta().queryByText(/[-−]/)).toBeNull();
    expect(cifra()).not.toHaveTextContent("Te quedan");
  });

  it("con balance 0 dice «Te quedan $0», no «Te faltan» ni un número negativo", () => {
    render(
      <TarjetaDelPulso
        pulso={pulso({ quedan_centavos: "0", faltan_centavos: "0" })}
      />,
    );
    expect(cifra()).toHaveTextContent("Te quedan $0");
    expect(cifra()).not.toHaveClass("pulso__cifra--atencion");
  });

  it("muestra los centavos solo si los hay", () => {
    render(<TarjetaDelPulso pulso={pulso({ quedan_centavos: "35025050" })} />);
    expect(cifra()).toHaveTextContent("Te quedan $350.250,50");
  });

  it("con presupuesto, el detalle dice lo que falta del presupuesto", () => {
    render(<TarjetaDelPulso pulso={pulso({ con_presupuesto: true })} />);
    expect(
      tarjeta().getByText(
        "Cuenta lo que entró y salió en diciembre y lo que falta de tu presupuesto. No incluye lo que tenías antes.",
      ),
    ).toBeInTheDocument();
  });

  it("sin presupuesto, y en la cuenta de un menor (siempre sin), el detalle no lo menciona", () => {
    render(<TarjetaDelPulso pulso={pulso({ con_presupuesto: false })} />);
    expect(
      tarjeta().getByText(
        "Cuenta lo que entró y salió en diciembre. No incluye lo que tenías antes.",
      ),
    ).toBeInTheDocument();
    expect(tarjeta().queryByText(/presupuesto/)).toBeNull();
  });

  it("el mes de la frase sigue al periodo del API y va en minúscula", () => {
    render(<TarjetaDelPulso pulso={pulso({ periodo: "2027-01" })} />);
    expect(tarjeta().getByText(/salió en enero\./)).toBeInTheDocument();
  });

  it("no lleva enlace ni botón: el pulso no abre nada (E14-PPN 4.1.2.6)", () => {
    render(<TarjetaDelPulso pulso={pulso({ estado: "faltan" })} />);
    expect(tarjeta().queryByRole("link")).toBeNull();
    expect(tarjeta().queryByRole("button")).toBeNull();
  });
});
