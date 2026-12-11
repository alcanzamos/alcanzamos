package presupuesto

import (
	"context"
	"math/big"

	"github.com/alcanzamos/alcanzamos/api/src/fechas"
	"github.com/alcanzamos/alcanzamos/api/src/registro"
)

// Estados del pulso del mes (E14-PPN 4.1.2.2): con balance 0 es `quedan` («Te quedan $0»).
const (
	PulsoFaltan = "faltan"
	PulsoQuedan = "quedan"
)

// Pulso es la respuesta de `GET /api/v1/pulso`, la tarjeta «Tu plata este mes» (E14-PPN 4.1.2.2, D-228). Los montos van en
// centavos exactos (D-082) y nunca son negativos (RNF-017): `faltan_centavos` y `quedan_centavos` no son ambos mayores que
// cero, y `estado` dice cuál de los dos es la cifra. `con_presupuesto` dice si hay algún presupuesto propio en el mes, para
// elegir el detalle «Cuenta lo que entró y salió en {mes} y lo que falta de tu presupuesto. No incluye lo que tenías antes.»
// o el de sin presupuesto, «Cuenta lo que entró y salió en {mes}. No incluye lo que tenías antes.», que es también el de la
// cuenta de un menor (E14-PPN 4.1.2.2).
type Pulso struct {
	Periodo        string              `json:"periodo"` // el mes de hoy en Colombia, AAAA-MM
	Ingresos       *big.Int            `json:"ingresos_centavos"`
	Gastado        *big.Int            `json:"gastado_centavos"`
	PorGastar      *big.Int            `json:"por_gastar_centavos"`
	Faltan         *big.Int            `json:"faltan_centavos"`
	Quedan         *big.Int            `json:"quedan_centavos"`
	Estado         string              `json:"estado"`
	ConPresupuesto bool                `json:"con_presupuesto"`
	ConMovimientos bool                `json:"con_movimientos"` // el mes tiene al menos un ingreso o un gasto; con false la app muestra el estado vacío
	Categorias     []CategoriaDelPulso `json:"categorias"`      // hasta cuatro, de mayor a menor gasto; vacía (no nula) si no hay gasto
	Adulta         bool                `json:"-"`               // la cuenta es de una persona adulta; no va al JSON: el chat elige con ella el detalle de la cifra
}

// CategoriaDelPulso es una fila de la barra «Lo que has gastado» del pulso: una categoría con lo gastado en ella, o «Otras»
// (`Otras`), que suma las demás. Es la misma selección del desglose del chat (`DelMes.Desglose`).
type CategoriaDelPulso struct {
	Nombre  string   `json:"nombre"`
	Gastado *big.Int `json:"gastado_centavos"`
	Otras   bool     `json:"otras"`
}

// Pulso calcula el pulso del mes en curso de la persona con la fórmula de `pulsoDelMes` (E14-PPN 4.1.2.2): ingresos
// registrados (sin lo esperado ni lo por confirmar, D-091) − gastado (sin aportes ni retiros de metas, RN-013) − por gastar,
// que suma, de cada categoría con presupuesto, el máximo entre 0 y presupuestado − gastado: una categoría pasada de su
// presupuesto no resta de otra. Lee con la misma lectura de PN-06, así que es solo de lo propio. La cuenta de una persona
// menor no tiene presupuesto: es lo que le entró menos lo que gastó.
//
// `Categorias` es el desglose del gasto del mes con la misma selección del chat (`DelMes.Desglose`) y, en la cuenta de un menor, con
// las mismas categorías visibles (`DelMes.SoloVisibles`, con el catálogo de `ConCatalogo`: RN-011). `ConMovimientos` dice si el mes
// tiene algún ingreso o gasto. Sin `ConCatalogo` responde ErrSinCatalogo antes de leer nada.
func (s *Servicio) Pulso(ctx context.Context, persona string) (Pulso, error) {
	if s.catalogo == nil {
		return Pulso{}, ErrSinCatalogo
	}
	mes := fechas.HoyEnColombia(s.reloj.Ahora())
	mes = mes.AddDate(0, 0, 1-mes.Day())
	d, err := s.repo.Presupuesto(ctx, persona, mes)
	if err != nil {
		return Pulso{}, err
	}
	ingresos, gastado, porGastar := new(big.Int), new(big.Int), new(big.Int)
	for _, i := range d.Ingresos {
		ingresos.Add(ingresos, big.NewInt(i.Monto))
	}
	for _, g := range d.Gastado {
		gastado.Add(gastado, g)
	}
	presupuestos := d.Presupuestos
	if !d.Adulta {
		presupuestos = nil
	}
	for _, p := range presupuestos {
		if resta := new(big.Int).Sub(big.NewInt(p.Monto), gastadoDe(d, p.CategoriaID)); resta.Sign() > 0 {
			porGastar.Add(porGastar, resta)
		}
	}
	balance := new(big.Int).Sub(new(big.Int).Sub(ingresos, gastado), porGastar)
	mesDeLaPersona := delMesDe(d, mes)
	if !d.Adulta {
		visibles, err := s.catalogo.Categorias(ctx, persona)
		if err != nil {
			return Pulso{}, err
		}
		mesDeLaPersona = mesDeLaPersona.SoloVisibles(visibles)
	}
	desglose := mesDeLaPersona.Desglose()
	categorias := make([]CategoriaDelPulso, len(desglose.Filas))
	for i, f := range desglose.Filas {
		categorias[i] = CategoriaDelPulso(f)
	}
	p := Pulso{Periodo: mes.Format(registro.FormatoDePeriodo), Ingresos: ingresos, Gastado: gastado, PorGastar: porGastar,
		Faltan: new(big.Int), Quedan: new(big.Int), Estado: PulsoQuedan, ConPresupuesto: len(presupuestos) > 0,
		ConMovimientos: len(d.Ingresos) > 0 || len(d.Gastado) > 0, Categorias: categorias, Adulta: d.Adulta}
	if balance.Sign() < 0 {
		p.Estado, p.Faltan = PulsoFaltan, balance.Neg(balance)
	} else {
		p.Quedan = balance
	}
	return p, nil
}

// gastadoDe es lo gastado de una categoría en el mes, cero si no hay gasto.
func gastadoDe(d DatosDelPresupuesto, categoria int) *big.Int {
	if g := d.Gastado[categoria]; g != nil {
		return g
	}
	return new(big.Int)
}
