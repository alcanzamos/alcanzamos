package presupuesto_test

import (
	"context"
	"encoding/json"
	"errors"
	"math/big"
	"strings"
	"testing"
	"time"

	"github.com/alcanzamos/alcanzamos/api/src/presupuesto"
	"github.com/alcanzamos/alcanzamos/api/src/registro"
	"github.com/alcanzamos/alcanzamos/api/test/reloj/relojtest"
)

// catalogoFalso es lo que el registro le muestra a la persona: las categorías visibles. Anota a quién se le pidió.
type catalogoFalso struct {
	visibles registro.Catalogo
	err      error
	personas []string
}

func (c *catalogoFalso) Categorias(_ context.Context, persona string) (registro.Catalogo, error) {
	c.personas = append(c.personas, persona)
	return c.visibles, c.err
}

// todasLasVisibles es el catálogo de una persona adulta: todas las categorías de `catalogo()`.
func todasLasVisibles() registro.Catalogo {
	var v registro.Catalogo
	for _, c := range catalogo() {
		f := registro.Categoria{ID: c.ID, Nombre: c.Nombre, Tipo: c.Tipo}
		if c.Tipo == registro.Gasto {
			v.Gasto = append(v.Gasto, f)
		} else {
			v.Ingreso = append(v.Ingreso, f)
		}
	}
	return v
}

// servicioDePulso es el servicio de producción: con el catálogo de visibles.
func servicioDePulso(repo presupuesto.Repositorio, visibles registro.Catalogo) (*presupuesto.Servicio, *catalogoFalso) {
	c := &catalogoFalso{visibles: visibles}
	return presupuesto.NuevoServicio(repo, relojDelDos()).ConCatalogo(c), c
}

const alcohol = 2 // «Bebidas alcohólicas y tabaco»: no apta para un menor (RN-011)

func categoriasDelPulso(t *testing.T, p presupuesto.Pulso) string {
	t.Helper()
	j, err := json.Marshal(p.Categorias)
	if err != nil {
		t.Fatal(err)
	}
	return string(j)
}

// La selección es la del desglose del chat: las tres de mayor gasto y «Otras», ordenadas por gasto, con empate por nombre.
func TestPulsoCategoriasTresMasOtras(t *testing.T) {
	d := datosDelPulso(true, []int64{120000000}, map[int]int64{arriendo: 65000000, alimentacion: 12000000, hogar: 4000000, transporte: 3000000, servicios: 1000000, salud: 0}, nil)
	s, c := servicioDePulso(&repoFalso{presupuesto: d}, todasLasVisibles())
	p, err := s.Pulso(context.Background(), persona)
	if err != nil {
		t.Fatal(err)
	}
	const quiero = `[{"nombre":"Arriendo o cuota de vivienda","gastado_centavos":65000000,"otras":false},{"nombre":"Alimentación","gastado_centavos":12000000,"otras":false},` +
		`{"nombre":"Hogar y mantenimiento","gastado_centavos":4000000,"otras":false},{"nombre":"Otras","gastado_centavos":4000000,"otras":true}]`
	if got := categoriasDelPulso(t, p); got != quiero {
		t.Errorf("%s\nse esperaba %s", got, quiero)
	}
	if len(c.personas) != 0 {
		t.Errorf("una persona adulta ve todo el catálogo: no se le pidió el catálogo (%v)", c.personas)
	}
}

const salud = 7

// Con menos de cuatro categorías con gasto no hay «Otras»; sin gasto, `categorias` es una lista vacía (no nula) y `con_movimientos` dice si hubo algo.
func TestPulsoCategoriasConMenosDeCuatroYSinGasto(t *testing.T) {
	casos := []struct {
		nombre         string
		d              presupuesto.DatosDelPresupuesto
		categorias     string
		conMovimientos bool
	}{
		{"tres", datosDelPulso(true, nil, map[int]int64{arriendo: 300, alimentacion: 200, transporte: 100}, nil),
			`[{"nombre":"Arriendo o cuota de vivienda","gastado_centavos":300,"otras":false},{"nombre":"Alimentación","gastado_centavos":200,"otras":false},{"nombre":"Transporte","gastado_centavos":100,"otras":false}]`, true},
		{"una", datosDelPulso(true, nil, map[int]int64{alimentacion: 123450}, nil), `[{"nombre":"Alimentación","gastado_centavos":123450,"otras":false}]`, true},
		{"un mes sin nada", datosDelPulso(true, nil, nil, nil), `[]`, false},
		{"solo ingresos: hay movimientos y ningún gasto", datosDelPulso(true, []int64{120000000}, nil, nil), `[]`, true},
		{"solo un gasto", datosDelPulso(true, nil, map[int]int64{alimentacion: 5}, nil), `[{"nombre":"Alimentación","gastado_centavos":5,"otras":false}]`, true},
		{"presupuestos sin ningún movimiento no son movimientos", datosDelPulso(true, nil, nil, map[int]int64{alimentacion: 30000000}), `[]`, false},
	}
	for _, c := range casos {
		t.Run(c.nombre, func(t *testing.T) {
			s, _ := servicioDePulso(&repoFalso{presupuesto: c.d}, todasLasVisibles())
			p, err := s.Pulso(context.Background(), persona)
			if err != nil {
				t.Fatal(err)
			}
			if got := categoriasDelPulso(t, p); got != c.categorias || p.ConMovimientos != c.conMovimientos {
				t.Errorf("categorías %s, con movimientos %v; se esperaba %s y %v", got, p.ConMovimientos, c.categorias, c.conMovimientos)
			}
		})
	}
}

// RN-011: el pulso de un menor nunca trae una categoría no apta, ni la nombra ni la suma en «Otras», aunque la lectura la traiga con gasto;
// sí trae la que el menor ocultó y tiene gasto. El catálogo se le pide a la persona de la sesión.
func TestPulsoDeUnMenorNuncaTraeUnaCategoriaNoApta(t *testing.T) {
	d := datosDelPulso(false, []int64{5000000}, map[int]int64{alcohol: 99000000, alimentacion: 1500000, transporte: 900000, hogar: 800000, servicios: 700000, recreacion: 600000}, nil)
	for i := range d.Categorias {
		if d.Categorias[i].ID == transporte {
			d.Categorias[i].Oculta = true // la ocultó y tiene gasto: sigue
		}
	}
	visibles := todasLasVisibles()
	visibles.Gasto = slicesSinCategoria(visibles.Gasto, alcohol, transporte)
	s, c := servicioDePulso(&repoFalso{presupuesto: d}, visibles)
	p, err := s.Pulso(context.Background(), persona)
	if err != nil {
		t.Fatal(err)
	}
	const quiero = `[{"nombre":"Alimentación","gastado_centavos":1500000,"otras":false},{"nombre":"Transporte","gastado_centavos":900000,"otras":false},` +
		`{"nombre":"Hogar y mantenimiento","gastado_centavos":800000,"otras":false},{"nombre":"Otras","gastado_centavos":1300000,"otras":true}]`
	if got := categoriasDelPulso(t, p); got != quiero {
		t.Errorf("%s\nse esperaba %s", got, quiero)
	}
	j, _ := json.Marshal(p)
	if s := strings.ToLower(string(j)); strings.Contains(s, "alcohol") || strings.Contains(s, "tabaco") {
		t.Errorf("el pulso del menor nombra una categoría no apta: %s", j)
	}
	if len(c.personas) != 1 || c.personas[0] != persona {
		t.Errorf("catálogo pedido para %v", c.personas)
	}
	// Sin gasto en ninguna visible: lista vacía aunque la no apta traiga monto.
	solo := datosDelPulso(false, nil, map[int]int64{alcohol: 5000}, nil)
	s, _ = servicioDePulso(&repoFalso{presupuesto: solo}, visibles)
	if p, err := s.Pulso(context.Background(), persona); err != nil || categoriasDelPulso(t, p) != `[]` {
		t.Errorf("solo no apta: %s, %v", categoriasDelPulso(t, p), err)
	}
}

func slicesSinCategoria(lista []registro.Categoria, ids ...int) []registro.Categoria {
	var r []registro.Categoria
	for _, c := range lista {
		quitar := false
		for _, id := range ids {
			quitar = quitar || c.ID == id
		}
		if !quitar {
			r = append(r, c)
		}
	}
	return r
}

// El pulso y el desglose del chat salen de la misma selección: con los mismos datos, los mismos nombres y montos en el mismo orden,
// también con empates y en la cuenta de un menor.
func TestPulsoYDesgloseElegiganLoMismo(t *testing.T) {
	adulta := datosDelPulso(true, []int64{1}, map[int]int64{hogar: 400, transporte: 400, alimentacion: 400, servicios: 400, recreacion: 100, educacion: 100}, nil)
	menor := datosDelPulso(false, nil, map[int]int64{alcohol: 9000, alimentacion: 300, transporte: 300, hogar: 300, servicios: 300}, nil)
	visibles := todasLasVisibles()
	visibles.Gasto = slicesSinCategoria(visibles.Gasto, alcohol)
	for nombre, d := range map[string]presupuesto.DatosDelPresupuesto{"adulta": adulta, "menor": menor} {
		t.Run(nombre, func(t *testing.T) {
			s, c := servicioDePulso(&repoFalso{presupuesto: d}, visibles)
			p, err := s.Pulso(context.Background(), persona)
			if err != nil {
				t.Fatal(err)
			}
			m, err := s.DelMes(context.Background(), persona)
			if err != nil {
				t.Fatal(err)
			}
			if !m.Adulta {
				m = m.SoloVisibles(c.visibles)
			}
			dg := m.Desglose()
			if len(p.Categorias) != len(dg.Filas) || len(dg.Filas) == 0 {
				t.Fatalf("pulso %d categorías, desglose %d filas", len(p.Categorias), len(dg.Filas))
			}
			for i, f := range dg.Filas {
				if p.Categorias[i].Nombre != f.Nombre || p.Categorias[i].Gastado.Cmp(f.Gastado) != 0 || p.Categorias[i].Otras != f.Otras {
					t.Errorf("fila %d: pulso %+v, desglose %+v", i, p.Categorias[i], f)
				}
			}
		})
	}
}

// Sin catálogo de visibles el servicio no sabe qué ve la persona: falla cerrado, sin leer nada, en vez de mostrar categorías de más.
func TestPulsoSinCatalogoFallaCerradoYUnaFallaDelCatalogoSePropaga(t *testing.T) {
	repo := &repoFalso{presupuesto: datosDelPulso(false, nil, map[int]int64{alcohol: 5000}, nil)}
	if _, err := presupuesto.NuevoServicio(repo, relojDelDos()).Pulso(context.Background(), persona); !errors.Is(err, presupuesto.ErrSinCatalogo) || len(repo.meses) != 0 {
		t.Errorf("sin catálogo: %v, lecturas %v", err, repo.meses)
	}
	h := apiSinCatalogo(t, repo, dosDeNoviembre)
	if codigo, cuerpo, _ := llamar(h, "GET", "/api/v1/pulso", ""); codigo != 500 || cuerpo != `{"error":"error_interno"}` {
		t.Errorf("HTTP sin catálogo: %d %s", codigo, cuerpo)
	}
	roto := errors.New("el catálogo no responde")
	s, c := servicioDePulso(repo, todasLasVisibles())
	c.err = roto
	if _, err := s.Pulso(context.Background(), persona); !errors.Is(err, roto) {
		t.Errorf("falla del catálogo en la cuenta de un menor: %v", err)
	}
}

// Las sumas son exactas (más que un int64) también en «Otras».
func TestPulsoCategoriasSumasExactas(t *testing.T) {
	d := datosDelPulso(true, nil, nil, nil)
	d.Gastado = map[int]*big.Int{arriendo: grande("18446744073709551614"), alimentacion: grande("18446744073709551614"), hogar: big.NewInt(3), transporte: big.NewInt(2), servicios: big.NewInt(1)}
	s, _ := servicioDePulso(&repoFalso{presupuesto: d}, todasLasVisibles())
	p, err := s.Pulso(context.Background(), persona)
	if err != nil || len(p.Categorias) != 4 || p.Categorias[3].Gastado.Int64() != 3 || p.Categorias[0].Gastado.String() != "18446744073709551614" {
		t.Errorf("%s, %v", categoriasDelPulso(t, p), err)
	}
}

// Una lectura por pulso, del mes de hoy en Colombia: las categorías no piden nada más al repositorio.
func TestPulsoConCategoriasLeeUnaSolaVez(t *testing.T) {
	repo := &repoFalso{presupuesto: datosDelPulso(true, []int64{100}, map[int]int64{alimentacion: 50}, nil)}
	s := presupuesto.NuevoServicio(repo, &relojtest.Fijo{T: time.Date(2026, 11, 1, 4, 0, 0, 0, time.UTC)}).ConCatalogo(&catalogoFalso{})
	if _, err := s.Pulso(context.Background(), persona); err != nil || len(repo.meses) != 1 || repo.meses[0] != "2026-10" {
		t.Errorf("%v, lecturas %v", err, repo.meses)
	}
}

// La forma del JSON de un mes sin nada: `categorias` es `[]` y `con_movimientos` es `false`, las cuatro categorías como máximo.
func TestPulsoPorHTTPDeUnMesSinMovimientos(t *testing.T) {
	h := api(t, &repoFalso{presupuesto: datosDelPulso(true, nil, nil, nil)}, dosDeNoviembre)
	codigo, cuerpo, _ := llamar(h, "GET", "/api/v1/pulso", "")
	const quiero = `{"periodo":"2026-11","ingresos_centavos":0,"gastado_centavos":0,"por_gastar_centavos":0,"faltan_centavos":0,"quedan_centavos":0,"estado":"quedan","con_presupuesto":false,` +
		`"con_movimientos":false,"categorias":[]}`
	if codigo != 200 || cuerpo != quiero {
		t.Errorf("%d %s", codigo, cuerpo)
	}
}
