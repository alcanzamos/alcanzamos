package presupuesto_test

import (
	"fmt"
	"math/big"
	"strings"
	"testing"

	"github.com/alcanzamos/alcanzamos/api/src/presupuesto"
	"github.com/alcanzamos/alcanzamos/api/src/registro"
)

func gasto(id int, nombre string, centavos int64) presupuesto.CategoriaDelMes {
	return presupuesto.CategoriaDelMes{ID: id, Nombre: nombre, Tipo: registro.Gasto, Gastado: big.NewInt(centavos)}
}

// resumenDelDesglose es «total|Nombre:monto|…|Otras:monto*»; el asterisco marca la fila agregada.
func resumenDelDesglose(d presupuesto.Desglose) string {
	partes := []string{d.Total.String()}
	for _, f := range d.Filas {
		parte := fmt.Sprintf("%s:%s", f.Nombre, f.Gastado)
		if f.Otras {
			parte += "*"
		}
		partes = append(partes, parte)
	}
	return strings.Join(partes, "|")
}

// La selección única del desglose y del pulso: las tres categorías de mayor gasto, y «Otras» con el resto si queda alguna con gasto.
func TestDesgloseElige3MasOtras(t *testing.T) {
	casos := []struct {
		nombre string
		m      []presupuesto.CategoriaDelMes
		quiero string
	}{
		{"más de tres: las tres primeras y «Otras» con la suma del resto",
			[]presupuesto.CategoriaDelMes{gasto(4, "Arriendo", 65000000), gasto(1, "Alimentación", 12000000), gasto(6, "Hogar", 4000000), gasto(8, "Transporte", 3000000), gasto(9, "Salud", 1000000)},
			"85000000|Arriendo:65000000|Alimentación:12000000|Hogar:4000000|Otras:4000000*"},
		{"cuatro: la cuarta va sola en «Otras»",
			[]presupuesto.CategoriaDelMes{gasto(4, "Arriendo", 400), gasto(1, "Alimentación", 300), gasto(6, "Hogar", 200), gasto(8, "Transporte", 100)},
			"1000|Arriendo:400|Alimentación:300|Hogar:200|Otras:100*"},
		{"tres: sin «Otras»", []presupuesto.CategoriaDelMes{gasto(4, "Arriendo", 400), gasto(1, "Alimentación", 300), gasto(6, "Hogar", 200)},
			"900|Arriendo:400|Alimentación:300|Hogar:200"},
		{"una sola", []presupuesto.CategoriaDelMes{gasto(1, "Alimentación", 123450)}, "123450|Alimentación:123450"},
		{"empate: se conserva el orden que trae la lectura, también en el corte de «Otras»",
			[]presupuesto.CategoriaDelMes{gasto(6, "Hogar", 400), gasto(8, "Transporte", 400), gasto(1, "Alimentación", 400), gasto(9, "Comunicaciones", 400), gasto(7, "Salud", 400)},
			"2000|Hogar:400|Transporte:400|Alimentación:400|Otras:800*"},
		{"sin gasto: nada", []presupuesto.CategoriaDelMes{gasto(1, "Alimentación", 0), gasto(8, "Transporte", 0)}, "0"},
		{"sin categorías", nil, "0"},
		{"las de gasto en cero no cuentan para el corte",
			[]presupuesto.CategoriaDelMes{gasto(1, "Alimentación", 500), gasto(8, "Transporte", 0), gasto(9, "Salud", 0), gasto(7, "Hogar", 0), gasto(4, "Arriendo", 0)},
			"500|Alimentación:500"},
	}
	for _, c := range casos {
		t.Run(c.nombre, func(t *testing.T) {
			d := presupuesto.DelMes{Categorias: c.m}.Desglose()
			if got := resumenDelDesglose(d); got != c.quiero {
				t.Errorf("%s, se esperaba %s", got, c.quiero)
			}
			if d.Filas == nil {
				t.Error("Filas es nulo: debe ser una lista, vacía si no hay gasto")
			}
		})
	}
}

// Un ingreso no es un gasto, aunque traiga monto; las sumas son exactas y no comparten memoria con la lectura.
func TestDesgloseIgnoraIngresosSumaExactoYNoComparteMemoria(t *testing.T) {
	enorme := new(big.Int).Mul(big.NewInt(9e18), big.NewInt(10))
	sueldo := gasto(17, "Salario", 99999999)
	sueldo.Tipo = registro.Ingreso
	cs := []presupuesto.CategoriaDelMes{sueldo, {ID: 4, Nombre: "Arriendo", Tipo: registro.Gasto, Gastado: enorme}, gasto(1, "Alimentación", 123500)}
	d := presupuesto.DelMes{Categorias: cs}.Desglose()
	if got, quiero := d.Total.String(), new(big.Int).Add(enorme, big.NewInt(123500)).String(); got != quiero || len(d.Filas) != 2 {
		t.Fatalf("total %s (se esperaba %s), %d filas", got, quiero, len(d.Filas))
	}
	d.Total.SetInt64(1)
	d.Filas[0].Gastado.SetInt64(2)
	if enorme.Cmp(new(big.Int).Mul(big.NewInt(9e18), big.NewInt(10))) != 0 || cs[2].Gastado.Int64() != 123500 {
		t.Error("el desglose cambió lo que leyó")
	}
}

// RN-011: en la cuenta de un menor solo quedan las categorías que el registro le muestra, más la que ocultó y tiene gasto; la de una
// persona adulta no se toca.
func TestSoloVisiblesEnLaCuentaDeUnMenor(t *testing.T) {
	alcohol := gasto(2, "Bebidas alcohólicas y tabaco", 777000)
	oculta := gasto(8, "Transporte", 250000)
	oculta.Oculta = true
	ocultaSinGasto := gasto(7, "Salud", 0)
	ocultaSinGasto.Oculta = true
	mesada := presupuesto.CategoriaDelMes{ID: 21, Nombre: "Mesada", Tipo: registro.Ingreso, Gastado: big.NewInt(0)}
	lista := []presupuesto.CategoriaDelMes{alcohol, gasto(1, "Alimentación", 1500000), oculta, ocultaSinGasto, mesada, gasto(9, "Comunicaciones", 0)}
	visibles := registro.Catalogo{
		Gasto:   []registro.Categoria{{ID: 1, Nombre: "Alimentación", Tipo: registro.Gasto}, {ID: 9, Nombre: "Comunicaciones", Tipo: registro.Gasto}},
		Ingreso: []registro.Categoria{{ID: 21, Nombre: "Mesada", Tipo: registro.Ingreso}},
	}
	m := presupuesto.DelMes{Periodo: "2026-11", Adulta: false, Categorias: lista}.SoloVisibles(visibles)
	var nombres []string
	for _, c := range m.Categorias {
		nombres = append(nombres, c.Nombre)
	}
	if got := strings.Join(nombres, "|"); got != "Alimentación|Transporte|Mesada|Comunicaciones" || m.Periodo != "2026-11" || m.Adulta {
		t.Errorf("quedaron %s (periodo %q)", got, m.Periodo)
	}
	if len(lista) != 6 || lista[0].Nombre != alcohol.Nombre {
		t.Error("SoloVisibles cambió la lista que recibió")
	}
	adulta := presupuesto.DelMes{Adulta: true, Categorias: lista}.SoloVisibles(registro.Catalogo{})
	if len(adulta.Categorias) != 6 {
		t.Errorf("una persona adulta ve todo el catálogo: %d categorías", len(adulta.Categorias))
	}
}
