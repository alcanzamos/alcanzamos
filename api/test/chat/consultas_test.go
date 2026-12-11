package chat_test

import (
	"context"
	"errors"
	"fmt"
	"math/big"
	"strings"
	"testing"
	"time"

	"github.com/alcanzamos/alcanzamos/api/src/chat"
	"github.com/alcanzamos/alcanzamos/api/src/presupuesto"
	"github.com/alcanzamos/alcanzamos/api/src/registro"
	"github.com/alcanzamos/alcanzamos/api/test/reloj/relojtest"
)

// Pruebas de unidad de las tres preguntas guionadas con datos (E14-PPN 4.1.2.6): desglose, últimos movimientos y presupuesto
// de una categoría. El 2 de noviembre de 2026 a las 10:00 en Colombia.

const (
	preguntaGasto      = "¿En qué se me fue la plata?"
	preguntaUltimos    = "¿Cuáles son mis últimos movimientos?"
	preguntaCategoria  = "¿Cuánto me queda en alimentación?"
	sinGastos          = "Este mes todavía no registras gastos."
	vacioDelMes        = "Todavía no hay movimientos. Registra el primero y aquí verás cómo va el mes."
	origenDelDos       = `"origen":"Con tus movimientos al 2 de noviembre"`
	verMovimientos     = `"accion":{"texto":"Ver en Movimientos","destino":{"pantalla":"movimientos","periodo":"2026-11"}}`
	verPresupuesto     = `"accion":{"texto":"Ver en Presupuesto","destino":{"pantalla":"presupuesto","periodo":"2026-11"}}`
	sugerenciasDeCifra = `"sugerencias":["¿Cuánto me queda este mes?","¿En qué se me fue la plata?"]`
)

func cat(id int, nombre string, gastado int64, presupuestado ...int64) presupuesto.CategoriaDelMes {
	c := presupuesto.CategoriaDelMes{ID: id, Nombre: nombre, Tipo: registro.Gasto, Gastado: big.NewInt(gastado)}
	if len(presupuestado) > 0 {
		c.Presupuesto = big.NewInt(presupuestado[0])
	}
	return c
}

func ingreso(id int, nombre string) presupuesto.CategoriaDelMes {
	c := cat(id, nombre, 0)
	c.Tipo = registro.Ingreso
	return c
}

func bancoConMes(adulta bool, cs ...presupuesto.CategoriaDelMes) bancoDePrueba {
	b := nuevoBanco()
	b.pulso.mes = presupuesto.DelMes{Periodo: "2026-11", Adulta: adulta, Categorias: cs}
	b.pulso.p = pulso("quedan", 35000000, false, adulta)
	for _, c := range cs { // lo que el registro le muestra a un menor: todas las que se pasan, salvo que la prueba lo cambie
		if c.Tipo == registro.Gasto {
			b.reg.visibles.Gasto = append(b.reg.visibles.Gasto, registro.Categoria{ID: c.ID, Nombre: c.Nombre, Tipo: c.Tipo})
		} else {
			b.reg.visibles.Ingreso = append(b.reg.visibles.Ingreso, registro.Categoria{ID: c.ID, Nombre: c.Nombre, Tipo: c.Tipo})
		}
	}
	return b
}

func mov(id, tipo string, centavos int64, fecha string, categoria int) registro.Movimiento {
	return registro.Movimiento{ID: id, Tipo: tipo, MontoCentavos: centavos, Fecha: fecha, CategoriaID: &categoria}
}

// Las preguntas se reconocen con la normalización de siempre, y la herramienta de cada una es la que dice E14.
func TestElectorPorReglasReconoceLasPreguntasConDatos(t *testing.T) {
	e := chat.NuevoElectorPorReglas()
	casos := map[string]chat.Herramienta{
		preguntaGasto:                           chat.HerramientaDesglose,
		"en que se me fue la plata":             chat.HerramientaDesglose,
		"EN QUÉ SE ME FUE LA PLATA ESTE MES":    chat.HerramientaDesglose,
		"¿En qué se me fue la plata en el mes?": chat.HerramientaDesglose,
		preguntaUltimos:                         chat.HerramientaUltimosMovimientos,
		"cuales son mis ultimos movimientos":    chat.HerramientaUltimosMovimientos,
		"mis últimos movimientos":               chat.HerramientaUltimosMovimientos,
		preguntaCategoria:                       chat.HerramientaPresupuestoCategoria,
		"cuanto me queda en el transporte":      chat.HerramientaPresupuestoCategoria,
		"cuanto me queda en el mes":             chat.HerramientaCuantoQueda, // sigue siendo el pulso
		"cuanto me queda este mes":              chat.HerramientaCuantoQueda,
		"en que se me fue la plata de ayer":     chat.HerramientaRegistrar,
		"en que se me fue":                      chat.HerramientaRegistrar,
		"ultimos movimientos de ayer":           chat.HerramientaRegistrar,
		"cuanto me queda en":                    chat.HerramientaRegistrar,
	}
	for texto, quiere := range casos {
		got, err := e.Elegir(context.Background(), texto)
		if err != nil || got.Herramienta != quiere || len(got.Lineas) != 0 {
			t.Errorf("%q: %+v, %v; se esperaba %s sin líneas", texto, got, err, quiere)
		}
	}
}

// Ejemplo de 4.1.2.5: total, las tres categorías de mayor gasto y «Otras».
func TestDesgloseTresCategoriasMasOtras(t *testing.T) {
	b := bancoConMes(true, cat(4, "Arriendo o cuota de vivienda", 65000000), cat(1, "Alimentación", 12000000),
		cat(6, "Hogar y mantenimiento", 4000000), cat(8, "Transporte", 4000000), cat(9, "Comunicaciones", 0), cat(7, "Salud", 0))
	igual(t, responder(t, b, preguntaGasto),
		`{"texto":"Llevas $850.000 gastados en noviembre. Lo que más pesa es Arriendo o cuota de vivienda.",`+
			`"bloque":{"tipo":"desglose","total_centavos":85000000,"filas":[{"categoria":"Arriendo o cuota de vivienda","monto_centavos":65000000},`+
			`{"categoria":"Alimentación","monto_centavos":12000000},{"categoria":"Hogar y mantenimiento","monto_centavos":4000000},{"categoria":"Otras","monto_centavos":4000000}]},`+
			origenDelDos+`,`+verMovimientos+`,"sugerencias":["¿Cuánto me queda este mes?","¿Cuáles son mis últimos movimientos?"]}`)
	if b.pulso.lecturas != 1 || b.pulso.personaDe != "persona-1" || b.reg.llamadas != 0 || b.pulso.llamadas != 0 {
		t.Errorf("lecturas %d para %q; interpretación %d; pulso %d", b.pulso.lecturas, b.pulso.personaDe, b.reg.llamadas, b.pulso.llamadas)
	}
}

// Con tres categorías o menos no hay «Otras»; las sumas son exactas (más que un int64) y los centavos solo si los hay.
func TestDesgloseSinOtrasConSumasExactasYCentavos(t *testing.T) {
	enorme := new(big.Int).Mul(big.NewInt(9e18), big.NewInt(10))
	b := bancoConMes(true, cat(1, "Alimentación", 123450), cat(8, "Transporte", 50))
	b.pulso.mes.Categorias = append(b.pulso.mes.Categorias, presupuesto.CategoriaDelMes{ID: 4, Nombre: "Arriendo", Tipo: registro.Gasto, Gastado: enorme})
	total := new(big.Int).Add(enorme, big.NewInt(123500)).String()
	if r := responder(t, b, preguntaGasto); !strings.Contains(r, `"total_centavos":`+total+`,`) || strings.Contains(r, `"Otras"`) || strings.Count(r, `"categoria"`) != 3 {
		t.Errorf("tres categorías: %s", r)
	}
	b = bancoConMes(true, cat(1, "Alimentación", 123450))
	if r := responder(t, b, preguntaGasto); !strings.Contains(r, `"texto":"Llevas $1.234,50 gastados en noviembre. Lo que más pesa es Alimentación."`) {
		t.Errorf("centavos: %s", r)
	}
}

// Con empate, el orden que entrega el presupuesto se conserva: la primera categoría es la que «más pesa».
func TestDesgloseEmpateConservaElOrdenDelPresupuesto(t *testing.T) {
	b := bancoConMes(true, cat(6, "Hogar y mantenimiento", 4000000), cat(8, "Transporte", 4000000), cat(1, "Alimentación", 4000000), cat(9, "Comunicaciones", 4000000))
	r := responder(t, b, preguntaGasto)
	if !strings.Contains(r, "Lo que más pesa es Hogar y mantenimiento.") ||
		!strings.Contains(r, `[{"categoria":"Hogar y mantenimiento","monto_centavos":4000000},{"categoria":"Transporte","monto_centavos":4000000},{"categoria":"Alimentación","monto_centavos":4000000},{"categoria":"Otras","monto_centavos":4000000}]`) {
		t.Errorf("empate: %s", r)
	}
}

// Un mes sin gastos: el texto propio del desglose, sin cifras ni bloque de desglose.
func TestDesgloseDeUnMesSinGastos(t *testing.T) {
	igual(t, responder(t, bancoConMes(true, cat(1, "Alimentación", 0)), preguntaGasto),
		`{"texto":"`+sinGastos+`","bloque":{"tipo":"texto"},"origen":null,"sugerencias":["¿Cuánto me queda este mes?"]}`)
}

// Un ingreso no es un gasto: solo cuentan las categorías de gasto.
func TestDesgloseIgnoraLosIngresos(t *testing.T) {
	sueldo := ingreso(17, "Salario")
	sueldo.Gastado = big.NewInt(99999999)
	r := responder(t, bancoConMes(true, sueldo, cat(1, "Alimentación", 5000)), preguntaGasto)
	if !strings.Contains(r, `"total_centavos":5000`) || strings.Contains(r, "Salario") {
		t.Errorf("con un ingreso: %s", r)
	}
}

// Hasta cinco filas, del más reciente al más antiguo y sin aportes, con fecha en palabras y centavos.
func TestUltimosMovimientosMaximoCincoFilasSinAportes(t *testing.T) {
	b := bancoConMes(true, cat(1, "Alimentación", 0), cat(8, "Transporte", 0), ingreso(17, "Salario"))
	meta := registro.Movimiento{ID: "m", Tipo: registro.Aporte, MontoCentavos: 999, Fecha: "2026-11-02", Meta: &registro.MetaDeAporte{ID: "x", Nombre: "Viaje"}}
	b.reg.listado = registro.Listado{Periodo: "2026-11", Movimientos: []registro.Movimiento{
		meta, mov("1", "gasto", 2200000, "2026-11-02", 1), mov("2", "ingreso", 120000000, "2026-11-01", 17), mov("3", "gasto", 123450, "2026-10-31", 8),
		mov("4", "gasto", 100, "2026-10-30", 1), mov("5", "gasto", 200, "2026-10-29", 1), mov("6", "gasto", 300, "2026-10-28", 1), mov("7", "gasto", 400, "2026-10-27", 1)}}
	igual(t, responder(t, b, preguntaUltimos),
		`{"texto":"Estos son tus últimos movimientos.","bloque":{"tipo":"lista","filas":[`+
			`{"categoria":"Alimentación","tipo":"gasto","fecha":"2026-11-02","fecha_en_palabras":"2 de noviembre","monto_centavos":2200000},`+
			`{"categoria":"Salario","tipo":"ingreso","fecha":"2026-11-01","fecha_en_palabras":"1 de noviembre","monto_centavos":120000000},`+
			`{"categoria":"Transporte","tipo":"gasto","fecha":"2026-10-31","fecha_en_palabras":"31 de octubre","monto_centavos":123450},`+
			`{"categoria":"Alimentación","tipo":"gasto","fecha":"2026-10-30","fecha_en_palabras":"30 de octubre","monto_centavos":100},`+
			`{"categoria":"Alimentación","tipo":"gasto","fecha":"2026-10-29","fecha_en_palabras":"29 de octubre","monto_centavos":200}]},`+
			origenDelDos+`,`+verMovimientos+`,"sugerencias":["¿Cuánto me queda este mes?","¿En qué se me fue la plata?"]}`)
	if b.reg.listados != 1 || b.reg.periodoDe != "" || b.reg.personaDe != "persona-1" || b.reg.llamadas != 0 {
		t.Errorf("listados %d del periodo %q para %q; interpretaciones %d", b.reg.listados, b.reg.periodoDe, b.reg.personaDe, b.reg.llamadas)
	}
}

// Sin movimientos (o solo aportes) responde el estado vacío; una categoría que el catálogo no tiene es un error de la herramienta.
func TestUltimosMovimientosVacioYCategoriaSinCatalogo(t *testing.T) {
	b := bancoConMes(true, cat(1, "Alimentación", 0))
	b.reg.listado = registro.Listado{Movimientos: []registro.Movimiento{{ID: "a", Tipo: registro.Aporte, MontoCentavos: 5, Fecha: "2026-11-02"}}}
	igual(t, responder(t, b, preguntaUltimos), `{"texto":"`+vacioDelMes+`","bloque":{"tipo":"texto"},"origen":null,"sugerencias":["¿Cuánto me queda este mes?"]}`)

	b.reg.listado = registro.Listado{Movimientos: []registro.Movimiento{mov("1", "gasto", 5, "2026-11-02", 99)}}
	_, err := b.servicio().Responder(context.Background(), "persona-1", preguntaUltimos)
	var falla *chat.ErrDeHerramienta
	if !errors.As(err, &falla) || falla.Herramienta != chat.HerramientaUltimosMovimientos {
		t.Errorf("categoría sin catálogo: %v", err)
	}
}

// Presupuesto de una categoría: lo que queda con barra, usado todo, superado y sin presupuesto (textos de 4.1.2.10).
func TestPresupuestoDeUnaCategoria(t *testing.T) {
	casos := []struct{ nombre, texto, quiere string }{
		{"quedan, con barra", "¿Cuánto me queda en alimentación?",
			`{"texto":"En Alimentación te quedan $180.000 de $300.000.","bloque":{"tipo":"cifra","titulo":"Alimentación","monto_centavos":18000000,"tono":"neutro",` +
				`"barra":{"gastado_centavos":12000000,"presupuestado_centavos":30000000}},` + origenDelDos + `,` + verPresupuesto + `,` + sugerenciasDeCifra + `}`},
		{"el artículo y las tildes no importan", "cuanto me queda en la alimentacion", `"texto":"En Alimentación te quedan $180.000 de $300.000."`},
		{"usó todo: quedan $0", "cuanto me queda en transporte",
			`{"texto":"En Transporte te quedan $0 de $30.000.","bloque":{"tipo":"cifra","titulo":"Transporte","monto_centavos":0,"tono":"neutro",` +
				`"barra":{"gastado_centavos":3000000,"presupuestado_centavos":3000000}},` + origenDelDos + `,` + verPresupuesto + `,` + sugerenciasDeCifra + `}`},
		{"superado: sin signo menos", "cuanto me queda en el hogar y mantenimiento",
			`"texto":"En Hogar y mantenimiento llevas $45.000, más que los $30.000 que presupuestaste.","bloque":{"tipo":"cifra","titulo":"Hogar y mantenimiento","monto_centavos":4500000,"tono":"neutro"`},
		{"sin presupuesto: lo que lleva", "cuanto me queda en salud",
			`{"texto":"No tienes presupuesto en Salud. Este mes llevas $1.234,50.","bloque":{"tipo":"texto"},` + origenDelDos + `,` + verPresupuesto + `,` + sugerenciasDeCifra + `}`},
	}
	for _, c := range casos {
		t.Run(c.nombre, func(t *testing.T) {
			b := bancoConMes(true, cat(1, "Alimentación", 12000000, 30000000), cat(8, "Transporte", 3000000, 3000000),
				cat(6, "Hogar y mantenimiento", 4500000, 3000000), cat(7, "Salud", 123450))
			r := responder(t, b, c.texto)
			if strings.HasPrefix(c.quiere, "{") {
				igual(t, r, c.quiere)
			} else if !strings.Contains(r, c.quiere) {
				t.Errorf("respuesta:\n%s\nse esperaba que trajera:\n%s", r, c.quiere)
			}
			if b.pulso.lecturas != 1 || b.reg.llamadas != 0 || b.pulso.llamadas != 0 {
				t.Errorf("lecturas %d; interpretación %d; pulso %d", b.pulso.lecturas, b.reg.llamadas, b.pulso.llamadas)
			}
		})
	}
}

// Sin detalle que decir, el campo no se manda (ni vacío): la cifra de una categoría no lo lleva y la del pulso sí.
func TestLaCifraDeUnaCategoriaNoMandaDetalleVacio(t *testing.T) {
	b := bancoConMes(true, cat(1, "Alimentación", 1000, 5000))
	if r := responder(t, b, preguntaCategoria); strings.Contains(r, "detalle") || !strings.Contains(r, `"tipo":"cifra"`) {
		t.Errorf("categoría: %s", r)
	}
	b.pulso.p = pulso("quedan", 100, false, true)
	if r := responder(t, b, preguntaQueda); !strings.Contains(r, `"detalle":"Cuenta lo que entró`) {
		t.Errorf("pulso: %s", r)
	}
}

// Una categoría oculta, de ingreso o que no existe no es «una categoría que la persona ve»: la pregunta pasa por «registrar», como
// antes. Si dos nombres caben en la pregunta, gana el más largo.
func TestPresupuestoDeUnaCategoriaQueNoSeVePasaPorRegistrar(t *testing.T) {
	oculta := cat(3, "Ropa y calzado", 100, 500)
	oculta.Oculta = true
	for _, texto := range []string{"cuanto me queda en ropa y calzado", "cuanto me queda en salario", "cuanto me queda en vacaciones", "cuanto me queda en el"} {
		b := bancoConMes(true, oculta, ingreso(17, "Salario"), cat(1, "Alimentación", 1))
		b.reg.res = registro.Interpretada{Resultado: registro.ResultadoPregunta}
		r := responder(t, b, texto)
		if b.reg.llamadas != 1 || !strings.Contains(r, `"tipo":"no-sabemos"`) {
			t.Errorf("%q: interpretación %d veces; %s", texto, b.reg.llamadas, r)
		}
	}
	b := bancoConMes(true, cat(26, "Ayuda", 100, 900), cat(27, "Ayuda a la familia", 200, 900))
	if r := responder(t, b, "cuanto me queda en ayuda a la familia"); !strings.Contains(r, `"titulo":"Ayuda a la familia"`) {
		t.Errorf("nombre más largo: %s", r)
	}
}

// Un menor tiene presupuestos como una persona adulta: la pregunta por una categoría sigue el mismo camino. Sin presupuesto en esa
// categoría responde el texto de siempre, y no el pulso; con uno, la cifra con su barra.
func TestPresupuestoDeUnaCategoriaEnLaCuentaDeUnMenorEsComoLaDeUnAdulto(t *testing.T) {
	b := bancoConMes(false, cat(1, "Alimentación", 1500000), cat(8, "Transporte", 100000, 500000))
	b.pulso.p = pulso("quedan", 3500000, false, false)
	igual(t, responder(t, b, preguntaCategoria),
		`{"texto":"No tienes presupuesto en Alimentación. Este mes llevas $15.000.","bloque":{"tipo":"texto"},`+origenDelDos+`,`+verPresupuesto+`,`+sugerenciasDeCifra+`}`)
	if b.pulso.llamadas != 0 || b.reg.llamadas != 0 {
		t.Errorf("pulso %d veces; interpretación %d", b.pulso.llamadas, b.reg.llamadas)
	}
	if r := responder(t, b, "cuanto me queda en transporte"); !strings.Contains(r, `"texto":"En Transporte te quedan $4.000 de $5.000."`) ||
		!strings.Contains(r, `"barra":{"gastado_centavos":100000,"presupuestado_centavos":500000}`) {
		t.Errorf("con presupuesto: %s", r)
	}
}

// RN-011: una categoría que no es apta para un menor (por ejemplo «Bebidas alcohólicas y tabaco») queda oculta siempre en su cuenta.
// El banco de un menor ve el catálogo completo en `DelMes` (que no sabe de edades) y el chat deja solo lo que el registro le muestra.
func bancoDeUnMenorConAlcohol() bancoDePrueba {
	alcohol := cat(2, "Bebidas alcohólicas y tabaco", 777000, 500000)
	b := bancoConMes(false, alcohol, cat(1, "Alimentación", 1500000), cat(8, "Transporte", 0))
	b.reg.visibles = registro.Catalogo{Gasto: []registro.Categoria{{ID: 1, Nombre: "Alimentación", Tipo: registro.Gasto}, {ID: 8, Nombre: "Transporte", Tipo: registro.Gasto}}}
	return b
}

// Preguntar por una categoría no apta se trata como una oculta: sigue por «registrar», sin nombrarla ni decir que no hay presupuesto.
func TestUnMenorNoRecibeRespuestaDeUnaCategoriaNoApta(t *testing.T) {
	for _, texto := range []string{"¿Cuánto me queda en bebidas alcohólicas y tabaco?", "cuanto me queda en el tabaco y bebidas alcoholicas"} {
		b := bancoDeUnMenorConAlcohol()
		b.reg.res = registro.Interpretada{Resultado: registro.ResultadoPregunta}
		r := responder(t, b, texto)
		if b.reg.llamadas != 1 || !strings.Contains(r, `"tipo":"no-sabemos"`) || strings.Contains(r, "No tienes presupuesto") || strings.Contains(strings.ToLower(r), "alcohol") || strings.Contains(r, "777") {
			t.Errorf("%q: interpretación %d veces; %s", texto, b.reg.llamadas, r)
		}
	}
	// Una categoría apta sigue respondiéndose, y para una persona adulta no se consulta el catálogo.
	b := bancoDeUnMenorConAlcohol()
	if r := responder(t, b, "cuanto me queda en alimentacion"); !strings.Contains(r, "No tienes presupuesto en Alimentación. Este mes llevas $15.000.") {
		t.Errorf("apta: %s", r)
	}
	adulta := bancoConMes(true, cat(2, "Bebidas alcohólicas y tabaco", 0, 500000))
	if r := responder(t, adulta, "cuanto me queda en bebidas alcoholicas y tabaco"); !strings.Contains(r, "Bebidas alcohólicas y tabaco te quedan") || adulta.reg.catalogos != 0 {
		t.Errorf("adulta: catálogo %d veces; %s", adulta.reg.catalogos, r)
	}
}

// El desglose y la lista de un menor nunca traen una categoría no apta, aunque la lectura la trajera con montos.
func TestUnMenorNoVeUnaCategoriaNoAptaEnElDesgloseNiEnLaLista(t *testing.T) {
	b := bancoDeUnMenorConAlcohol()
	r := responder(t, b, preguntaGasto)
	if strings.Contains(strings.ToLower(r), "alcohol") || !strings.Contains(r, `"total_centavos":1500000`) || !strings.Contains(r, "Lo que más pesa es Alimentación.") {
		t.Errorf("desglose: %s", r)
	}
	b.reg.listado = registro.Listado{Movimientos: []registro.Movimiento{mov("1", "gasto", 1500000, "2026-11-02", 1)}}
	if r := responder(t, b, preguntaUltimos); strings.Contains(strings.ToLower(r), "alcohol") || !strings.Contains(r, `"categoria":"Alimentación"`) {
		t.Errorf("lista: %s", r)
	}
	b.reg.listado = registro.Listado{Movimientos: []registro.Movimiento{mov("2", "gasto", 5, "2026-11-02", 2)}}
	_, err := b.servicio().Responder(context.Background(), "persona-1", preguntaUltimos)
	if err == nil || strings.Contains(strings.ToLower(err.Error()), "alcohol") {
		t.Errorf("una fila de una categoría no apta no se muestra ni se nombra: %v", err)
	}
	// Una categoría que el menor ocultó y tiene gasto sigue en el desglose: es plata gastada y no es de las no aptas.
	oculta := cat(8, "Transporte", 250000)
	oculta.Oculta = true
	b = bancoDeUnMenorConAlcohol()
	b.pulso.mes.Categorias = append(b.pulso.mes.Categorias[:2], oculta)
	b.reg.visibles.Gasto = b.reg.visibles.Gasto[:1]
	if r := responder(t, b, preguntaGasto); !strings.Contains(r, `"total_centavos":1750000`) || !strings.Contains(r, "Transporte") {
		t.Errorf("oculta con gasto: %s", r)
	}
}

// El desglose y los últimos movimientos sí funcionan en la cuenta de un menor: son sus propios movimientos, sin presupuesto.
func TestDesgloseYUltimosEnLaCuentaDeUnMenor(t *testing.T) {
	b := bancoConMes(false, cat(1, "Alimentación", 1500000))
	if r := responder(t, b, preguntaGasto); !strings.Contains(r, `"tipo":"desglose"`) || !strings.Contains(r, `"total_centavos":1500000`) {
		t.Errorf("desglose: %s", r)
	}
	b.reg.listado = registro.Listado{Movimientos: []registro.Movimiento{mov("1", "gasto", 1500000, "2026-11-02", 1)}}
	if r := responder(t, b, preguntaUltimos); !strings.Contains(r, `"tipo":"lista"`) {
		t.Errorf("últimos: %s", r)
	}
}

// Ninguna de las tres preguntas responde «no-sabemos» ni «no-entendimos», ni trae un monto negativo.
func TestLasTresPreguntasNoSonNoSabemos(t *testing.T) {
	for _, p := range []string{preguntaGasto, preguntaUltimos, preguntaCategoria, "en que se me fue la plata", "cuanto me queda en transporte"} {
		b := bancoConMes(true, cat(1, "Alimentación", 100, 50), cat(8, "Transporte", 10, 20))
		b.reg.listado = registro.Listado{Movimientos: []registro.Movimiento{mov("1", "gasto", 5, "2026-11-02", 1)}}
		if r := responder(t, b, p); strings.Contains(r, "no-sabemos") || strings.Contains(r, "no-entendimos") || strings.Contains(r, `":-`) {
			t.Errorf("%q: %s", p, r)
		}
	}
}

// Una falla de la lectura es un error de la herramienta, con su nombre y sin el texto de la persona.
func TestFallasDeLasHerramientasNombranLaHerramienta(t *testing.T) {
	casos := []struct {
		texto  string
		quiere chat.Herramienta
		poner  func(b bancoDePrueba)
	}{
		{preguntaGasto, chat.HerramientaDesglose, func(b bancoDePrueba) { b.pulso.errMes = errors.New("cae") }},
		{preguntaCategoria, chat.HerramientaPresupuestoCategoria, func(b bancoDePrueba) { b.pulso.errMes = errors.New("cae") }},
		{preguntaUltimos, chat.HerramientaUltimosMovimientos, func(b bancoDePrueba) { b.reg.errLista = errors.New("cae") }},
		{preguntaUltimos, chat.HerramientaUltimosMovimientos, func(b bancoDePrueba) { b.pulso.errMes = errors.New("cae") }},
	}
	for i, c := range casos {
		b := bancoConMes(true, cat(1, "Alimentación", 1, 2))
		b.reg.listado = registro.Listado{Movimientos: []registro.Movimiento{mov("1", "gasto", 5, "2026-11-02", 1)}}
		c.poner(b)
		_, err := b.servicio().Responder(context.Background(), "persona-1", c.texto)
		var falla *chat.ErrDeHerramienta
		if !errors.As(err, &falla) || falla.Herramienta != c.quiere || strings.Contains(err.Error(), "alimentación") {
			t.Errorf("caso %d: %v", i, err)
		}
	}
}

// El detalle del pulso (4.1.2.2, aprobado): el mes va en minúscula y es el de la hora de Colombia, también cerca de la medianoche.
func TestElDetalleDelPulsoUsaElMesDeColombia(t *testing.T) {
	casos := []struct {
		ahora time.Time
		mes   string
	}{
		{time.Date(2026, 12, 1, 4, 59, 0, 0, time.UTC), "noviembre"}, // 23:59 del 30 de noviembre en Colombia
		{time.Date(2026, 12, 1, 5, 0, 0, 0, time.UTC), "diciembre"},
		{time.Date(2027, 1, 31, 23, 0, 0, 0, time.UTC), "enero"},
	}
	for _, c := range casos {
		for adulta, detalle := range map[bool]string{
			true:  "Cuenta lo que entró y salió en %s y lo que falta de tu presupuesto. No incluye lo que tenías antes.",
			false: "Cuenta lo que entró y salió en %s. No incluye lo que tenías antes.",
		} {
			b := nuevoBanco()
			b.pulso.p = pulso("quedan", 100, adulta, adulta)
			s := chat.NuevoServicio(chat.Dependencias{Elector: chat.NuevoElectorPorReglas(), Registro: b.reg, Pulso: b.pulso, Reloj: &relojtest.Fijo{T: c.ahora}})
			r, err := s.Responder(context.Background(), "persona-1", preguntaQueda)
			bloque, ok := r.Bloque.(chat.BloqueDeCifra)
			if want := fmt.Sprintf(detalle, c.mes); err != nil || !ok || bloque.Detalle != want {
				t.Errorf("%v adulta=%v: %q (%v); se esperaba %q", c.ahora, adulta, bloque.Detalle, err, want)
			}
		}
	}
}
