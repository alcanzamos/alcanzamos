package chat_test

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"strings"
	"testing"

	"github.com/alcanzamos/alcanzamos/api/src/chat"
	"github.com/alcanzamos/alcanzamos/api/src/registro"
)

// Pruebas de unidad de las frases nuevas del chat, de los nombres parciales de categoría y de los últimos movimientos de un menor.
// El 2 de noviembre de 2026 a las 10:00 en Colombia.

const (
	preguntaParcial = "¿Cuánto me queda en el arriendo?"
	sinPresupuesto  = "No tienes presupuesto en "
)

// Las dos frases nuevas se reconocen con la normalización de siempre; lo que se les parece sin serlo sigue por «registrar».
func TestElectorPorReglasReconoceLasFrasesDelMesYDeUnaCategoria(t *testing.T) {
	e := chat.NuevoElectorPorReglas()
	casos := map[string]chat.Herramienta{
		"mis últimos movimientos del mes":                   chat.HerramientaUltimosMovimientos,
		"¿Cuáles son mis últimos movimientos del mes?":      chat.HerramientaUltimosMovimientos,
		"MIS ÚLTIMOS MOVIMIENTOS DE ESTE MES":               chat.HerramientaUltimosMovimientos,
		"mis ultimos movimientos este mes":                  chat.HerramientaUltimosMovimientos,
		"cuales son mis ultimos movimientos en el mes":      chat.HerramientaUltimosMovimientos,
		"mis ultimos movimientos":                           chat.HerramientaUltimosMovimientos,
		"cuánto me queda este mes en alimentación":          chat.HerramientaPresupuestoCategoria,
		"¿Cuánto me queda este mes en alimentación?":        chat.HerramientaPresupuestoCategoria,
		"CUANTO ME QUEDA ESTE MES EN LA ALIMENTACION":       chat.HerramientaPresupuestoCategoria,
		"cuanto me queda este mes en el transporte":         chat.HerramientaPresupuestoCategoria,
		"cuanto me queda este mes en hogar y mantenimiento": chat.HerramientaPresupuestoCategoria,
		"cuanto me queda en el mes en alimentacion":         chat.HerramientaPresupuestoCategoria,
		"cuanto me queda este mes":                          chat.HerramientaCuantoQueda,
		"cuanto me queda en el":                             chat.HerramientaRegistrar,
		"cuanto me queda este mes en el":                    chat.HerramientaRegistrar,
		"cuanto me queda este mes en":                       chat.HerramientaRegistrar,
		"cuanto me queda este mes en el mes":                chat.HerramientaRegistrar,
		"mis ultimos movimientos del":                       chat.HerramientaRegistrar,
		"mis ultimos movimientos del mes pasado":            chat.HerramientaRegistrar,
		"mis ultimos movimientos del mes y gasto 5 mil hoy": chat.HerramientaRegistrar,
		"y cuanto me queda este mes en alimentacion":        chat.HerramientaRegistrar,
		// Cambio a propósito de la prueba del #168 (el dueño, 2026-12-22): «Agrega «últimos movimientos» como frase en
		// preguntas.json, sin una regla general de palabra opcional. Cambia a propósito la prueba del #168, con una nota que cite
		// esta respuesta, para que «ultimos movimientos del mes» también responda los últimos movimientos.»
		"ultimos movimientos del mes":                        chat.HerramientaUltimosMovimientos,
		"en que se me fue la plata este mes en alimentacion": chat.HerramientaRegistrar,
	}
	for texto, quiere := range casos {
		got, err := e.Elegir(context.Background(), texto)
		if err != nil || got.Herramienta != quiere || len(got.Lineas) != 0 {
			t.Errorf("%q: %+v, %v; se esperaba %s sin líneas", texto, got, err, quiere)
		}
	}
}

// «últimos movimientos» es una frase propia de preguntas.json, con y sin «mis» y con y sin tilde (el dueño, 2026-12-22: «Solo
// «mis» opcional […] Agrega «últimos movimientos» como frase en preguntas.json, sin una regla general de palabra opcional.»).
// No es una palabra opcional en general: «cuales son ultimos movimientos» y lo que no es la frase siguen por «registrar», igual
// que un registro.
func TestUltimosMovimientosConYSinMisYConYSinTilde(t *testing.T) {
	e := chat.NuevoElectorPorReglas()
	casos := map[string]chat.Herramienta{
		"ultimos movimientos":                     chat.HerramientaUltimosMovimientos,
		"últimos movimientos":                     chat.HerramientaUltimosMovimientos,
		"Últimos movimientos":                     chat.HerramientaUltimosMovimientos,
		"¿Últimos movimientos?":                   chat.HerramientaUltimosMovimientos,
		"ultimos movimientos del mes":             chat.HerramientaUltimosMovimientos,
		"últimos movimientos de este mes":         chat.HerramientaUltimosMovimientos,
		"ultimos movimientos este mes":            chat.HerramientaUltimosMovimientos,
		"ÚLTIMOS MOVIMIENTOS EN EL MES":           chat.HerramientaUltimosMovimientos,
		"mis ultimos movimientos":                 chat.HerramientaUltimosMovimientos,
		"mis últimos movimientos":                 chat.HerramientaUltimosMovimientos,
		"¿Cuáles son mis últimos movimientos?":    chat.HerramientaUltimosMovimientos,
		"cuales son mis ultimos movimientos":      chat.HerramientaUltimosMovimientos,
		"cuales son ultimos movimientos":          chat.HerramientaRegistrar,
		"¿Cuáles son últimos movimientos?":        chat.HerramientaRegistrar,
		"ultimos movimientos de ayer":             chat.HerramientaRegistrar,
		"ultimos movimientos del mes pasado":      chat.HerramientaRegistrar,
		"ultimos movimientos del":                 chat.HerramientaRegistrar,
		"ultimos movimientos y gasto 5 mil hoy":   chat.HerramientaRegistrar,
		"movimientos":                             chat.HerramientaRegistrar,
		"ultimos":                                 chat.HerramientaRegistrar,
		"almuerzo 22 mil hoy":                     chat.HerramientaRegistrar,
		"ultimos movimientos almuerzo 22 mil hoy": chat.HerramientaRegistrar,
		"cuanto me queda este mes":                chat.HerramientaCuantoQueda,
		"¿En qué se me fue la plata?":             chat.HerramientaDesglose,
		"¿Cuánto me queda en alimentación?":       chat.HerramientaPresupuestoCategoria,
	}
	for texto, quiere := range casos {
		got, err := e.Elegir(context.Background(), texto)
		if err != nil || got.Herramienta != quiere || len(got.Lineas) != 0 {
			t.Errorf("%q: %+v, %v; se esperaba %s sin líneas", texto, got, err, quiere)
		}
	}
}

// «ultimos movimientos», sin «mis» ni tilde, llega hasta la lista del mes sin pasar por «registrar» (hallazgo de la sesión 8 del
// celular: antes respondía «No entendimos eso.»).
func TestUltimosMovimientosSinMisNiTildeSeResponde(t *testing.T) {
	for _, texto := range []string{"ultimos movimientos", "últimos movimientos del mes"} {
		b := bancoConMes(true, cat(1, "Alimentación", 12000000, 30000000))
		b.reg.listado = registro.Listado{Periodo: "2026-11", Movimientos: []registro.Movimiento{mov("1", "gasto", 5, "2026-11-02", 1)}}
		if r := responder(t, b, texto); !strings.Contains(r, `"tipo":"lista"`) || !strings.Contains(r, `"texto":"Estos son tus últimos movimientos."`) ||
			b.reg.llamadas != 0 || b.reg.listados != 1 {
			t.Errorf("%q: interpretación %d veces, listados %d; %s", texto, b.reg.llamadas, b.reg.listados, r)
		}
	}
	// PRESERVE: un registro sigue siendo un borrador de «registrar», como antes.
	b := nuevoBanco()
	monto := int64(2200000)
	b.reg.res = registro.Interpretada{Resultado: registro.ResultadoPropuesta, Propuesta: &registro.Propuesta{Tipo: registro.Gasto,
		MontoCentavos: &monto, Categoria: &registro.CategoriaPropuesta{ID: 1, Nombre: "Alimentación"}, Fecha: "2026-11-02"}}
	if r := responder(t, b, "almuerzo 22 mil hoy"); !strings.Contains(r, `"tipo":"confirmacion"`) || b.reg.llamadas != 1 || b.reg.listados != 0 {
		t.Errorf("registro: interpretación %d veces, listados %d; %s", b.reg.llamadas, b.reg.listados, r)
	}
}

// Las dos frases nuevas llegan hasta la respuesta: la lista del mes y la cifra de la categoría, sin pasar por «registrar».
func TestLasFrasesNuevasSeResponden(t *testing.T) {
	b := bancoConMes(true, cat(1, "Alimentación", 12000000, 30000000), cat(8, "Transporte", 0))
	b.reg.listado = registro.Listado{Periodo: "2026-11", Movimientos: []registro.Movimiento{mov("1", "gasto", 5, "2026-11-02", 1)}}
	if r := responder(t, b, "mis últimos movimientos del mes"); !strings.Contains(r, `"tipo":"lista"`) || !strings.Contains(r, `"texto":"Estos son tus últimos movimientos."`) {
		t.Errorf("lista: %s", r)
	}
	if r := responder(t, b, "cuánto me queda este mes en alimentación"); !strings.Contains(r, `"texto":"En Alimentación te quedan $180.000 de $300.000."`) {
		t.Errorf("categoría: %s", r)
	}
	if b.reg.llamadas != 0 {
		t.Errorf("las frases nuevas pasaron %d veces por registrar", b.reg.llamadas)
	}
}

func bancoDeLaVivienda() bancoDePrueba {
	return bancoConMes(true, cat(4, "Arriendo o cuota de vivienda", 65000000, 70000000), cat(1, "Alimentación", 12000000, 30000000),
		cat(5, "Servicios públicos", 100), cat(14, "Pagos de deudas", 200), cat(16, "Otros gastos", 300), ingreso(25, "Otros ingresos"))
}

func (b bancoDePrueba) conRegistrar(resultado string) bancoDePrueba {
	b.reg.res = registro.Interpretada{Resultado: resultado}
	return b
}

// Un nombre parcial que coincide con una sola categoría que la persona ve responde por esa categoría, sin importar tildes,
// mayúsculas ni artículos.
func TestUnNombreParcialQueCoincideConUnaSolaCategoriaLaEncuentra(t *testing.T) {
	for _, texto := range []string{preguntaParcial, "cuanto me queda en arriendo", "CUÁNTO ME QUEDA EN LA VIVIENDA", "cuanto me queda en cuota de vivienda",
		"cuánto me queda este mes en el arriendo", "cuanto me queda en la cuota"} {
		b := bancoDeLaVivienda()
		r := responder(t, b, texto)
		if !strings.Contains(r, `"texto":"En Arriendo o cuota de vivienda te quedan $50.000 de $700.000."`) || !strings.Contains(r, `"titulo":"Arriendo o cuota de vivienda"`) ||
			b.reg.llamadas != 0 || b.pulso.lecturas != 1 {
			t.Errorf("%q: interpretación %d veces; %s", texto, b.reg.llamadas, r)
		}
	}
	// «Otros gastos» y «Otros ingresos» comparten «otros»: solo la de gasto es una categoría por la que se pregunta.
	if r := responder(t, bancoDeLaVivienda(), "cuanto me queda en otros"); !strings.Contains(r, `"texto":"No tienes presupuesto en Otros gastos. Este mes llevas $3."`) {
		t.Errorf("otros: %s", r)
	}
}

// El nombre completo sigue funcionando y gana sobre el parcial: «Ayuda» es un nombre completo aunque también esté en
// «Ayuda a la familia».
func TestElNombreCompletoSigueGanandoAlParcial(t *testing.T) {
	b := bancoDeLaVivienda()
	if r := responder(t, b, "cuanto me queda en arriendo o cuota de vivienda"); !strings.Contains(r, `"titulo":"Arriendo o cuota de vivienda"`) {
		t.Errorf("nombre completo: %s", r)
	}
	b = bancoConMes(true, cat(26, "Ayuda", 100, 900), cat(27, "Ayuda a la familia", 200, 900))
	if r := responder(t, b, "cuanto me queda en ayuda"); !strings.Contains(r, `"titulo":"Ayuda"`) || b.reg.llamadas != 0 {
		t.Errorf("ayuda: %s", r)
	}
	if r := responder(t, b, "cuanto me queda en la familia"); !strings.Contains(r, `"titulo":"Ayuda a la familia"`) {
		t.Errorf("familia: %s", r)
	}
}

// Regla del dueño: un nombre parcial que coincide con dos o más categorías no se adivina. La respuesta es la misma que para una
// categoría que no existe: sigue por «registrar», sin nombrar ninguna de las dos.
func TestUnNombreParcialAmbiguoSigueElCaminoDeRegistrar(t *testing.T) {
	casos := []struct {
		nombre string
		banco  func() bancoDePrueba
		texto  string
	}{
		{"dos categorías reales que comparten «de»", bancoDeLaVivienda, "cuanto me queda en de"},
		{"dos categorías reales que comparten «y»", func() bancoDePrueba {
			return bancoConMes(true, cat(3, "Ropa y calzado", 100, 500), cat(6, "Hogar y mantenimiento", 100, 500), cat(1, "Alimentación", 100, 500))
		}, "cuanto me queda en y"},
		{"una palabra de dos categorías", func() bancoDePrueba {
			return bancoConMes(true, cat(5, "Servicios públicos", 100, 500), cat(28, "Servicios del hogar", 100, 500), cat(1, "Alimentación", 100, 500))
		}, "cuanto me queda en servicios"},
	}
	for _, c := range casos {
		t.Run(c.nombre, func(t *testing.T) {
			// El elector ya escogió presupuesto_categoria: lo que se prueba es que el servicio no adivine.
			elector := electorFalso{chat.Eleccion{Herramienta: chat.HerramientaPresupuestoCategoria}}
			b := c.banco().conRegistrar(registro.ResultadoPregunta)
			b.elegir = elector
			ambiguo := responder(t, b, c.texto)

			sinCategoria := c.banco().conRegistrar(registro.ResultadoPregunta)
			sinCategoria.elegir = elector
			noExiste := responder(t, sinCategoria, "cuanto me queda en vacaciones")

			if ambiguo != noExiste || b.reg.llamadas != 1 || !strings.Contains(ambiguo, `"tipo":"no-sabemos"`) || strings.Contains(ambiguo, sinPresupuesto) ||
				strings.Contains(ambiguo, "te quedan") {
				t.Errorf("interpretación %d veces; respuesta:\n%s\nse esperaba la de una categoría que no existe:\n%s", b.reg.llamadas, ambiguo, noExiste)
			}
		})
	}
	// El mismo caso por el camino completo, con el elector de verdad.
	b := bancoConMes(true, cat(5, "Servicios públicos", 100, 500), cat(28, "Servicios del hogar", 100, 500)).conRegistrar(registro.ResultadoPregunta)
	if r := responder(t, b, "¿Cuánto me queda en los servicios?"); b.reg.llamadas != 1 || !strings.Contains(r, `"tipo":"no-sabemos"`) {
		t.Errorf("interpretación %d veces; %s", b.reg.llamadas, r)
	}
}

// Solo cuentan las categorías de gasto que la persona ve: una oculta no coincide ni hace ambigua a otra.
func TestUnNombreParcialSoloCuentaLasCategoriasQueLaPersonaVe(t *testing.T) {
	oculta := cat(3, "Ropa y calzado", 100, 500)
	oculta.Oculta = true
	b := bancoConMes(true, oculta, cat(29, "Ropa deportiva", 200, 500))
	if r := responder(t, b, "cuanto me queda en ropa"); !strings.Contains(r, `"titulo":"Ropa deportiva"`) {
		t.Errorf("con una oculta: %s", r)
	}
	b = bancoConMes(true, oculta).conRegistrar(registro.ResultadoPregunta)
	if r := responder(t, b, "cuanto me queda en calzado"); b.reg.llamadas != 1 || !strings.Contains(r, `"tipo":"no-sabemos"`) {
		t.Errorf("solo una oculta: interpretación %d veces; %s", b.reg.llamadas, r)
	}
}

// RN-011: en la cuenta de un menor solo coinciden las categorías aptas. Una que no es apta no se encuentra por un nombre parcial,
// ni se nombra, ni hace ambigua a una apta.
func TestUnMenorSoloEncuentraPorUnNombreParcialLasCategoriasAptas(t *testing.T) {
	noExiste := responder(t, bancoDeUnMenorConAlcohol().conRegistrar(registro.ResultadoPregunta), "cuanto me queda en vacaciones")
	for _, texto := range []string{"cuanto me queda en bebidas", "cuanto me queda en el tabaco", "cuanto me queda en alcoholicas"} {
		b := bancoDeUnMenorConAlcohol().conRegistrar(registro.ResultadoPregunta)
		if r := responder(t, b, texto); r != noExiste || b.reg.llamadas != 1 || strings.Contains(strings.ToLower(r), "alcohol") || strings.Contains(r, sinPresupuesto) || strings.Contains(r, "777") {
			t.Errorf("%q: interpretación %d veces; %s\nse esperaba lo mismo que para una categoría que no existe:\n%s", texto, b.reg.llamadas, r, noExiste)
		}
	}
	// Una persona adulta sí la encuentra por el nombre parcial, y para ella no se consulta el catálogo.
	adulta := bancoConMes(true, cat(2, "Bebidas alcohólicas y tabaco", 0, 500000))
	if r := responder(t, adulta, "cuanto me queda en bebidas"); !strings.Contains(r, `"titulo":"Bebidas alcohólicas y tabaco"`) || adulta.reg.catalogos != 0 {
		t.Errorf("adulta: catálogo %d veces; %s", adulta.reg.catalogos, r)
	}
	// Una categoría apta, también por un nombre parcial; y la que el menor no ve no la vuelve ambigua.
	b := bancoDeUnMenorConAlcohol()
	b.pulso.mes.Categorias = append(b.pulso.mes.Categorias, cat(30, "Bebidas saludables", 100000))
	b.reg.visibles.Gasto = append(b.reg.visibles.Gasto, registro.Categoria{ID: 30, Nombre: "Bebidas saludables", Tipo: registro.Gasto})
	r := responder(t, b, "cuanto me queda en bebidas")
	if !strings.Contains(r, "No tienes presupuesto en Bebidas saludables. Este mes llevas $1.000.") || strings.Contains(strings.ToLower(r), "alcohol") || b.reg.llamadas != 0 {
		t.Errorf("apta: interpretación %d veces; %s", b.reg.llamadas, r)
	}
	// La persona adulta ve las dos: dos coincidencias no se adivinan.
	adulta = bancoConMes(true, cat(2, "Bebidas alcohólicas y tabaco", 0, 500000), cat(30, "Bebidas saludables", 100000)).conRegistrar(registro.ResultadoPregunta)
	if r := responder(t, adulta, "cuanto me queda en bebidas"); adulta.reg.llamadas != 1 || !strings.Contains(r, `"tipo":"no-sabemos"`) {
		t.Errorf("adulta ambigua: interpretación %d veces; %s", adulta.reg.llamadas, r)
	}
}

// Regla del dueño: al saltar un movimiento no apto, la lista sigue con el siguiente y muestra cinco filas, no cuatro. Siete
// movimientos, uno de ellos no apto entre los cinco más recientes: salen cinco aptos, en el orden del listado.
func TestUltimosMovimientosDeUnMenorCompletanCincoAlSaltarUnoNoApto(t *testing.T) {
	b := bancoDeUnMenorConAlcohol()
	b.reg.listado = registro.Listado{Periodo: "2026-11", Movimientos: []registro.Movimiento{
		mov("1", "gasto", 1000, "2026-11-02", 1), mov("2", "gasto", 777000, "2026-11-02", 2), mov("3", "gasto", 3000, "2026-11-01", 1),
		mov("4", "gasto", 4000, "2026-10-31", 8), mov("5", "gasto", 5000, "2026-10-30", 1), mov("6", "gasto", 6000, "2026-10-29", 1),
		mov("7", "gasto", 7000, "2026-10-28", 1)}}
	r := responder(t, b, preguntaUltimos)
	if got := montosDeLaLista(t, r); fmt.Sprint(got) != "[1000 3000 4000 5000 6000]" || strings.Contains(strings.ToLower(r), "alcohol") || strings.Contains(r, "777") {
		t.Errorf("se esperaban cinco filas aptas [1000 3000 4000 5000 6000]: %v\n%s", got, r)
	}
}

// Un menor con un gasto que no es apto entre los últimos (solo posible con SQL): la lista lo salta, sin error y sin nombrarlo, y
// sigue completando las cinco filas con lo que sí puede ver.
func TestUltimosMovimientosDeUnMenorSaltanLoQueNoEsApto(t *testing.T) {
	b := bancoDeUnMenorConAlcohol()
	b.reg.listado = registro.Listado{Periodo: "2026-11", Movimientos: []registro.Movimiento{
		mov("1", "gasto", 777000, "2026-11-02", 2), mov("2", "gasto", 1000, "2026-11-02", 1), mov("3", "gasto", 666000, "2026-11-01", 2),
		mov("4", "gasto", 2000, "2026-11-01", 1), mov("5", "gasto", 3000, "2026-10-31", 1), mov("6", "gasto", 4000, "2026-10-30", 1),
		mov("7", "gasto", 5000, "2026-10-29", 1), mov("8", "gasto", 6000, "2026-10-28", 1)}}
	r := responder(t, b, preguntaUltimos)
	if strings.Contains(strings.ToLower(r), "alcohol") || strings.Contains(r, "777") || strings.Contains(r, "666") || strings.Count(r, `"categoria"`) != 5 ||
		!strings.Contains(r, `"monto_centavos":1000}`) || !strings.Contains(r, `"monto_centavos":5000}`) || strings.Contains(r, `"monto_centavos":6000}`) {
		t.Errorf("se esperaban las cinco filas aptas más recientes:\n%s", r)
	}
	// Si lo reciente no es apto, no hay nada que mostrar: el estado vacío, y no un error.
	b.reg.listado = registro.Listado{Movimientos: []registro.Movimiento{mov("1", "gasto", 777000, "2026-11-02", 2)}}
	if r := responder(t, b, preguntaUltimos); !strings.Contains(r, vacioDelMes) || strings.Contains(strings.ToLower(r), "alcohol") {
		t.Errorf("solo no aptos: %s", r)
	}
}

// Para una persona adulta, una categoría que el catálogo no tiene sigue siendo un error de la herramienta: no se salta.
func TestUltimosMovimientosDeUnaPersonaAdultaConCategoriaDesconocidaSigueFallando(t *testing.T) {
	b := bancoConMes(true, cat(1, "Alimentación", 0))
	b.reg.listado = registro.Listado{Movimientos: []registro.Movimiento{mov("1", "gasto", 5, "2026-11-02", 99), mov("2", "gasto", 6, "2026-11-01", 1)}}
	_, err := b.servicio().Responder(context.Background(), "persona-1", preguntaUltimos)
	var falla *chat.ErrDeHerramienta
	if !errors.As(err, &falla) || falla.Herramienta != chat.HerramientaUltimosMovimientos {
		t.Errorf("categoría sin catálogo: %v", err)
	}
}

func montosDeLaLista(t *testing.T, cuerpo string) []int64 {
	t.Helper()
	var x struct {
		Bloque struct {
			Filas []struct {
				Monto int64 `json:"monto_centavos"`
			} `json:"filas"`
		} `json:"bloque"`
	}
	if err := json.Unmarshal([]byte(cuerpo), &x); err != nil {
		t.Fatalf("%v: %s", err, cuerpo)
	}
	montos := make([]int64, len(x.Bloque.Filas))
	for i, f := range x.Bloque.Filas {
		montos[i] = f.Monto
	}
	return montos
}
