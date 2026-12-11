package presupuesto_test

import (
	"context"
	"errors"
	"math/big"
	"testing"
	"time"

	"github.com/alcanzamos/alcanzamos/api/src/presupuesto"
	"github.com/alcanzamos/alcanzamos/api/src/registro"
	"github.com/alcanzamos/alcanzamos/api/test/reloj/relojtest"
)

func delMes(t *testing.T, d presupuesto.DatosDelPresupuesto, ahora time.Time) (presupuesto.DelMes, *repoFalso) {
	t.Helper()
	repo := &repoFalso{presupuesto: d}
	m, err := presupuesto.NuevoServicio(repo, &relojtest.Fijo{T: ahora}).DelMes(context.Background(), persona)
	if err != nil {
		t.Fatal(err)
	}
	return m, repo
}

func nombresDe(m presupuesto.DelMes) []string {
	var r []string
	for _, c := range m.Categorias {
		r = append(r, c.Nombre)
	}
	return r
}

// DelMes lee el mes de hoy en Colombia (también cerca de la medianoche), el catálogo completo con lo gastado y lo presupuestado de
// cada categoría, de mayor a menor gasto y, con el mismo gasto, por nombre y por id; una sola lectura, la misma del pulso.
func TestDelMesLeeElMesEnCursoYOrdenaPorGasto(t *testing.T) {
	d := datosDelPulso(true, []int64{120000000}, map[int]int64{transporte: 4000000, hogar: 4000000, arriendo: 65000000, alimentacion: 12000000},
		map[int]int64{alimentacion: 30000000})
	m, repo := delMes(t, d, time.Date(2026, 12, 1, 4, 59, 0, 0, time.UTC)) // 23:59 del 30 de noviembre en Colombia
	if m.Periodo != "2026-11" || !m.Adulta || len(repo.meses) != 1 || repo.meses[0] != "2026-11" || len(m.Categorias) != len(catalogo()) {
		t.Fatalf("periodo %q adulta %v lecturas %v categorías %d", m.Periodo, m.Adulta, repo.meses, len(m.Categorias))
	}
	if m, _ = delMes(t, d, time.Date(2026, 12, 1, 5, 0, 0, 0, time.UTC)); m.Periodo != "2026-12" {
		t.Errorf("periodo %q", m.Periodo)
	}
	// Empate entre Hogar y mantenimiento y Transporte: por nombre. Sin gasto, por nombre y por id (la Mesada de gasto y la de ingreso).
	primeras := nombresDe(m)[:4]
	if primeras[0] != "Arriendo o cuota de vivienda" || primeras[1] != "Alimentación" || primeras[2] != "Hogar y mantenimiento" || primeras[3] != "Transporte" {
		t.Errorf("orden: %v", primeras)
	}
	for _, c := range m.Categorias {
		if c.Gastado == nil || (c.Presupuesto != nil && c.ID != alimentacion) {
			t.Errorf("categoría %d: gastado %v presupuesto %v", c.ID, c.Gastado, c.Presupuesto)
		}
		if c.ID == alimentacion && (c.Presupuesto == nil || c.Presupuesto.Int64() != 30000000 || c.Gastado.Int64() != 12000000) {
			t.Errorf("alimentación: %+v", c)
		}
	}
	for i := 0; i < len(m.Categorias)-1; i++ {
		a, b := m.Categorias[i], m.Categorias[i+1]
		if a.Gastado.Cmp(b.Gastado) < 0 || (a.Gastado.Cmp(b.Gastado) == 0 && a.Nombre == b.Nombre && a.ID > b.ID) {
			t.Errorf("fuera de orden: %+v antes de %+v", a, b)
		}
	}
}

// Las ocultas y de ingreso van marcadas (el chat decide con ellas); lo gastado no cuenta aportes y las sumas son exactas.
func TestDelMesMarcaLasOcultasYGuardaSumasExactas(t *testing.T) {
	d := datosDelPulso(true, nil, nil, map[int]int64{transporte: 5})
	d.Categorias = catalogo(transporte)
	d.Gastado = map[int]*big.Int{transporte: grande("18446744073709551614")}
	m, _ := delMes(t, d, time.Date(2026, 11, 2, 15, 0, 0, 0, time.UTC))
	var visto bool
	for _, c := range m.Categorias {
		switch c.ID {
		case transporte:
			visto = c.Oculta && c.Tipo == registro.Gasto && c.Gastado.String() == "18446744073709551614" && c.Presupuesto.Int64() == 5
		case salario:
			if c.Oculta || c.Tipo != registro.Ingreso {
				t.Errorf("salario: %+v", c)
			}
		}
	}
	if !visto {
		t.Errorf("transporte oculta: %+v", m.Categorias)
	}
}

// La cuenta de un menor no tiene presupuesto: aunque la lectura traiga uno, DelMes no lo entrega.
func TestDelMesDeUnMenorNoTraePresupuestos(t *testing.T) {
	d := datosDelPulso(false, nil, map[int]int64{alimentacion: 1500000}, map[int]int64{alimentacion: 9999999})
	m, _ := delMes(t, d, time.Date(2026, 11, 2, 15, 0, 0, 0, time.UTC))
	if m.Adulta || len(m.Categorias) == 0 || m.Categorias[0].Gastado.Int64() != 1500000 {
		t.Fatalf("%+v", m)
	}
	for _, c := range m.Categorias {
		if c.Presupuesto != nil {
			t.Errorf("el menor trae el presupuesto de %q", c.Nombre)
		}
	}
}

// Un error de la lectura (por ejemplo, la persona ya no existe) llega tal cual.
func TestDelMesDevuelveElErrorDeLaLectura(t *testing.T) {
	falla := errors.New("cae")
	repo := &repoFalso{error: falla}
	if _, err := presupuesto.NuevoServicio(repo, relojDelDos()).DelMes(context.Background(), persona); !errors.Is(err, falla) {
		t.Errorf("error %v", err)
	}
}
