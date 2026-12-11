package presupuesto

import (
	"context"
	"math/big"
	"slices"
	"time"

	"golang.org/x/text/collate"
	"golang.org/x/text/language"

	"github.com/alcanzamos/alcanzamos/api/src/fechas"
	"github.com/alcanzamos/alcanzamos/api/src/registro"
)

// CategoriaDelMes es una categoría del catálogo con lo que la persona gastó y presupuestó en el mes en curso.
type CategoriaDelMes struct {
	ID          int
	Nombre      string
	Tipo        string
	Oculta      bool     // la persona la ocultó (RN-011)
	Gastado     *big.Int // la suma exacta de sus gastos del mes, cero si no hay
	Presupuesto *big.Int // el presupuesto propio del mes; nulo si no tiene y siempre nulo en la cuenta de un menor
}

// DelMes es lo que el chat de Inicio necesita del mes en curso (E14-PPN 4.1.2.6): todo el catálogo con lo gastado y lo
// presupuestado, de mayor a menor gasto y, si empatan, por nombre (intercalación del español) y por id, como «Por categoría».
type DelMes struct {
	Periodo    string // el mes de hoy en Colombia, AAAA-MM
	Adulta     bool
	Categorias []CategoriaDelMes
}

// DelMes lee el mes en curso de la persona con la misma lectura del pulso y de PN-06: lo gastado es de sus movimientos, también
// los que comparte con el hogar, y los presupuestos son los propios. La cuenta de un menor no tiene presupuesto: no se entrega.
func (s *Servicio) DelMes(ctx context.Context, persona string) (DelMes, error) {
	mes := fechas.HoyEnColombia(s.reloj.Ahora())
	mes = mes.AddDate(0, 0, 1-mes.Day())
	d, err := s.repo.Presupuesto(ctx, persona, mes)
	if err != nil {
		return DelMes{}, err
	}
	return delMesDe(d, mes), nil
}

// delMesDe arma el mes con lo que ya se leyó, sin otra consulta: lo usan DelMes y Pulso, así que las dos ven las mismas categorías
// en el mismo orden.
func delMesDe(d DatosDelPresupuesto, mes time.Time) DelMes {
	presupuestos := map[int]*big.Int{}
	for _, p := range d.Presupuestos {
		if d.Adulta {
			presupuestos[p.CategoriaID] = big.NewInt(p.Monto)
		}
	}
	m := DelMes{Periodo: mes.Format(registro.FormatoDePeriodo), Adulta: d.Adulta, Categorias: make([]CategoriaDelMes, 0, len(d.Categorias))}
	for _, c := range d.Categorias {
		m.Categorias = append(m.Categorias, CategoriaDelMes{ID: c.ID, Nombre: c.Nombre, Tipo: c.Tipo, Oculta: c.Oculta,
			Gastado: new(big.Int).Set(gastadoDe(d, c.ID)), Presupuesto: presupuestos[c.ID]})
	}
	porNombre := collate.New(language.Spanish) // uno por llamada: un Collator no se comparte entre goroutines
	slices.SortFunc(m.Categorias, func(a, b CategoriaDelMes) int {
		if c := b.Gastado.Cmp(a.Gastado); c != 0 {
			return c
		}
		if c := porNombre.CompareString(a.Nombre, b.Nombre); c != 0 {
			return c
		}
		return a.ID - b.ID
	})
	return m
}
