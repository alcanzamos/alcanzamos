package presupuesto_test

import (
	"context"
	"math/big"
	"testing"
	"time"

	"github.com/alcanzamos/alcanzamos/api/src/presupuesto"
	"github.com/alcanzamos/alcanzamos/api/src/registro"
	"github.com/alcanzamos/alcanzamos/api/test/reloj/relojtest"
)

// relojDelDos es el 2 de noviembre de 2026 a las 10:00 en Colombia.
func relojDelDos() *relojtest.Fijo {
	return &relojtest.Fijo{T: time.Date(2026, 11, 2, 15, 0, 0, 0, time.UTC)}
}

// datosDelPulso arma lo que el repositorio lee: `ingresos` registrados, `gastado` por categoría y presupuestos por categoría.
func datosDelPulso(adulta bool, ingresos []int64, gastado, presupuestado map[int]int64) presupuesto.DatosDelPresupuesto {
	d := presupuesto.DatosDelPresupuesto{Adulta: adulta, Categorias: catalogo(), Gastado: map[int]*big.Int{}}
	for _, m := range ingresos {
		d.Ingresos = append(d.Ingresos, presupuesto.IngresoRegistrado{Monto: m, CategoriaID: salario})
	}
	for c, m := range gastado {
		d.Gastado[c] = big.NewInt(m)
	}
	for c, m := range presupuestado {
		d.Presupuestos = append(d.Presupuestos, presupuesto.Guardado{CategoriaID: c, Monto: m})
	}
	return d
}

// E14-PPA 4.1.2.2, ejemplos de prueba: los ingresos son $1.200.000 y lo gastado $850.000 (sección 9.2).
func TestPulsoDelMesFormula(t *testing.T) {
	casos := []struct {
		nombre                                       string
		d                                            presupuesto.DatosDelPresupuesto
		ingresos, gastado, porGastar, faltan, quedan int64
		estado                                       string
		conPresupuesto                               bool
	}{
		{"sin presupuestos: Te quedan $350.000", datosDelPulso(true, []int64{120000000}, map[int]int64{arriendo: 65000000, alimentacion: 12000000, transporte: 4000000, hogar: 4000000}, nil),
			120000000, 85000000, 0, 0, 35000000, "quedan", false},
		{"con presupuestos: Te quedan $170.000; Transporte pasado no resta de otra", datosDelPulso(true, []int64{120000000},
			map[int]int64{arriendo: 65000000, alimentacion: 12000000, transporte: 4000000, hogar: 4000000},
			map[int]int64{alimentacion: 30000000, transporte: 3000000}),
			120000000, 85000000, 18000000, 0, 17000000, "quedan", true},
		{"con faltante: Te faltan $130.000", datosDelPulso(true, []int64{120000000}, map[int]int64{alimentacion: 12000000, arriendo: 73000000},
			map[int]int64{alimentacion: 60000000}),
			120000000, 85000000, 48000000, 13000000, 0, "faltan", true},
		{"balance 0: Te quedan $0", datosDelPulso(true, []int64{100}, map[int]int64{alimentacion: 100}, nil), 100, 100, 0, 0, 0, "quedan", false},
		{"sin movimientos", datosDelPulso(true, nil, nil, nil), 0, 0, 0, 0, 0, "quedan", false},
		{"menor: lo que le entró menos lo que gastó, sin presupuesto", datosDelPulso(false, []int64{5000000}, map[int]int64{alimentacion: 1500000}, nil),
			5000000, 1500000, 0, 0, 3500000, "quedan", false},
		{"menor que gastó de más: Te faltan", datosDelPulso(false, []int64{1000}, map[int]int64{alimentacion: 1500}, nil), 1000, 1500, 0, 500, 0, "faltan", false},
	}
	for _, c := range casos {
		t.Run(c.nombre, func(t *testing.T) {
			repo := &repoFalso{presupuesto: c.d}
			s, _ := servicioDePulso(repo, todasLasVisibles())
			p, err := s.Pulso(context.Background(), persona)
			if err != nil {
				t.Fatal(err)
			}
			vistos := []int64{p.Ingresos.Int64(), p.Gastado.Int64(), p.PorGastar.Int64(), p.Faltan.Int64(), p.Quedan.Int64()}
			quiero := []int64{c.ingresos, c.gastado, c.porGastar, c.faltan, c.quedan}
			for i := range vistos {
				if vistos[i] != quiero[i] {
					t.Fatalf("ingresos, gastado, por gastar, faltan, quedan: %v, quiero %v", vistos, quiero)
				}
			}
			if p.Estado != c.estado || p.ConPresupuesto != c.conPresupuesto || p.Periodo != "2026-11" {
				t.Errorf("estado %q, con presupuesto %v, periodo %q", p.Estado, p.ConPresupuesto, p.Periodo)
			}
			if len(repo.meses) != 1 || repo.meses[0] != "2026-11" {
				t.Errorf("periodo leído: %v", repo.meses)
			}
		})
	}
}

// Una cuenta de menor no tiene presupuesto: aunque la lectura traiga presupuestos, no restan ni cuentan.
func TestPulsoDeUnMenorIgnoraLosPresupuestos(t *testing.T) {
	d := datosDelPulso(false, []int64{5000000}, map[int]int64{alimentacion: 1500000}, map[int]int64{alimentacion: 4000000, transporte: 900000})
	p, err := pulsoCon(&repoFalso{presupuesto: d}).Pulso(context.Background(), persona)
	if err != nil {
		t.Fatal(err)
	}
	if p.PorGastar.Sign() != 0 || p.ConPresupuesto || p.Quedan.Int64() != 3500000 || p.Faltan.Sign() != 0 || p.Estado != "quedan" {
		t.Errorf("%+v", p)
	}
}

// D-091: lo esperado y lo por confirmar no son ingreso del pulso.
func TestPulsoNoCuentaLoEsperadoNiLoPorConfirmar(t *testing.T) {
	d := datosDelPulso(true, []int64{120000000}, map[int]int64{alimentacion: 85000000}, nil)
	d.Recurrentes = []registro.Recurrente{salarioQuincenal()}
	p, err := pulsoCon(&repoFalso{presupuesto: d}).Pulso(context.Background(), persona)
	if err != nil || p.Ingresos.Int64() != 120000000 || p.Quedan.Int64() != 35000000 {
		t.Errorf("%+v, %v", p, err)
	}
}

// RNF-002: las sumas son exactas aunque no quepan en int64.
func TestPulsoSumasExactas(t *testing.T) {
	d := datosDelPulso(true, nil, nil, nil)
	d.Gastado = map[int]*big.Int{transporte: grande("18446744073709551614")}
	p, err := pulsoCon(&repoFalso{presupuesto: d}).Pulso(context.Background(), persona)
	if err != nil || p.Faltan.String() != "18446744073709551614" {
		t.Errorf("%+v, %v", p, err)
	}
}

func TestPulsoPropagaElErrorDelRepositorio(t *testing.T) {
	if _, err := pulsoCon(&repoFalso{error: registro.ErrSinCuenta}).Pulso(context.Background(), persona); err != registro.ErrSinCuenta {
		t.Errorf("%v", err)
	}
}

// pulsoCon es el servicio de producción del pulso: con el catálogo de visibles.
func pulsoCon(repo presupuesto.Repositorio) *presupuesto.Servicio {
	s, _ := servicioDePulso(repo, todasLasVisibles())
	return s
}

func TestPulsoPorHTTP(t *testing.T) {
	h := api(t, &repoFalso{presupuesto: datosDelPulso(true, []int64{120000000}, map[int]int64{arriendo: 85000000}, nil)}, dosDeNoviembre)
	codigo, cuerpo, cabeceras := llamar(h, "GET", "/api/v1/pulso", "")
	const quiero = `{"periodo":"2026-11","ingresos_centavos":120000000,"gastado_centavos":85000000,"por_gastar_centavos":0,"faltan_centavos":0,"quedan_centavos":35000000,"estado":"quedan","con_presupuesto":false,` +
		`"con_movimientos":true,"categorias":[{"nombre":"Arriendo o cuota de vivienda","gastado_centavos":85000000,"otras":false}]}`
	if codigo != 200 || cuerpo != quiero || cabeceras.Get("Cache-Control") != "no-store" {
		t.Errorf("%d %s %q", codigo, cuerpo, cabeceras.Get("Cache-Control"))
	}
}
