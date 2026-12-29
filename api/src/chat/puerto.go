package chat

import (
	"context"
	"errors"
	"fmt"
	"slices"
	"sync"

	"github.com/alcanzamos/alcanzamos/api/src/interpretacion"
)

// Herramienta es lo que el API sabe ejecutar. Quien elige (el Elector) solo escoge una de la lista; el API la ejecuta con los
// permisos de la persona y arma la respuesta con formato fijo. Una que no esté aquí no se ejecuta.
type Herramienta string

// Las herramientas de la primera versión (E14-PPN 4.1.2.6).
const (
	// HerramientaRegistrar interpreta el texto como un movimiento y devuelve un borrador (`POST /movimientos/interpretacion`);
	// de lo que la interpretación no entiende, responde `no-sabemos`, `no-entendimos` o `error`.
	HerramientaRegistrar Herramienta = "registrar"
	// HerramientaCuantoQueda responde con el pulso del mes.
	HerramientaCuantoQueda Herramienta = "cuanto_queda"
	// HerramientaDesglose responde en qué se fue la plata del mes: `desglose` con las tres categorías de mayor gasto y «Otras».
	HerramientaDesglose Herramienta = "desglose"
	// HerramientaUltimosMovimientos responde con `lista`: los cinco movimientos más recientes del mes, sin aportes.
	HerramientaUltimosMovimientos Herramienta = "ultimos_movimientos"
	// HerramientaPresupuestoCategoria responde con lo que queda del presupuesto de una categoría que la persona ve.
	HerramientaPresupuestoCategoria Herramienta = "presupuesto_categoria"
	// HerramientaNinguna es no haber entendido: `no-entendimos`.
	HerramientaNinguna Herramienta = "ninguna"
)

// Las guías (SC-E21-32, parte A): un texto fijo sobre cómo usar la app. No leen datos de la persona ni dicen qué le conviene.
const (
	GuiaEmpezar       Herramienta = "guia_empezar"
	GuiaQuePuedoHacer Herramienta = "guia_que_puedo_hacer"
	GuiaIngreso       Herramienta = "guia_ingreso"
	GuiaGasto         Herramienta = "guia_gasto"
	GuiaPresupuesto   Herramienta = "guia_presupuesto"
)

// Guias son las guías del chat.
func Guias() []Herramienta {
	return []Herramienta{GuiaEmpezar, GuiaQuePuedoHacer, GuiaIngreso, GuiaGasto, GuiaPresupuesto}
}

// Eleccion es lo único que el Elector devuelve: la herramienta y, si es un modelo, hasta dos líneas de texto que se agregan a la
// respuesta (el servicio aplica el tope). El elector por reglas nunca trae líneas.
type Eleccion struct {
	Herramienta Herramienta
	Lineas      []string
}

// Elector es el puerto detrás del cual entra, más adelante, un modelo externo (con los topes de uso_ia del worker y sin llevar
// a la bitácora lo escrito): decide qué herramienta usar para un texto. No recibe la persona ni ningún dato financiero, no
// ejecuta nada ni arma la respuesta. La implementación de hoy son las reglas y no sale nada del servidor.
type Elector interface {
	Elegir(ctx context.Context, texto string) (Eleccion, error)
}

// ElectorPorReglas es el Elector de la primera versión: las preguntas guionadas (la lista cerrada de
// `interpretacion/preguntas.json`) eligen su herramienta y todo lo demás pasa a «registrar», cuyo intérprete de reglas
// (api/src/interpretacion) decide si es un registro o no. Sin crear (valor cero) usa las preguntas incluidas en el binario.
type ElectorPorReglas struct {
	preguntas *interpretacion.ConjuntoDePreguntas
}

// preguntasIncluidas carga una sola vez las preguntas del binario. Si el archivo está mal, el programa no arranca: el error se
// ve en el despliegue y no en el mensaje de una persona (igual que las reglas).
var preguntasIncluidas = sync.OnceValue(func() *interpretacion.ConjuntoDePreguntas {
	p, err := interpretacion.PreguntasIncluidas()
	if err == nil {
		err = comprobarHerramientas(p)
	}
	if err != nil {
		panic("chat: preguntas guionadas: " + err.Error())
	}
	return p
})

// HerramientasGuionadas son las herramientas y las guías que una pregunta guionada puede elegir. `registrar` no está: es lo que pasa con
// todo lo que no es una pregunta.
func HerramientasGuionadas() []Herramienta {
	return append(Guias(), HerramientaCuantoQueda, HerramientaDesglose, HerramientaUltimosMovimientos, HerramientaPresupuestoCategoria)
}

func comprobarHerramientas(p *interpretacion.ConjuntoDePreguntas) error {
	for _, h := range p.Herramientas() {
		if !slices.Contains(HerramientasGuionadas(), Herramienta(h)) {
			return fmt.Errorf("la herramienta %q de una pregunta no existe", h)
		}
	}
	return nil
}

// NuevoElectorPorReglas crea el elector de la primera versión con las preguntas del binario.
func NuevoElectorPorReglas() ElectorPorReglas {
	return ElectorPorReglas{preguntas: preguntasIncluidas()}
}

// NuevoElectorDePreguntas crea el elector con unas preguntas dadas. Falla si alguna elige una herramienta que el API no tiene.
func NuevoElectorDePreguntas(p *interpretacion.ConjuntoDePreguntas) (ElectorPorReglas, error) {
	if p == nil {
		return ElectorPorReglas{}, errors.New("faltan las preguntas")
	}
	if err := comprobarHerramientas(p); err != nil {
		return ElectorPorReglas{}, err
	}
	return ElectorPorReglas{preguntas: p}, nil
}

// Elegir no falla ni mira el contexto: es una búsqueda en una lista cerrada. No guarda ni registra el texto.
func (e ElectorPorReglas) Elegir(_ context.Context, texto string) (Eleccion, error) {
	p := e.preguntas
	if p == nil {
		p = preguntasIncluidas()
	}
	if h, ok := p.Herramienta(texto); ok {
		return Eleccion{Herramienta: Herramienta(h)}, nil
	}
	return Eleccion{Herramienta: HerramientaRegistrar}, nil
}

// pregunta es la pregunta guionada de una herramienta, tal como la escribe preguntas.json: la sugerencia que el chat ofrece.
func pregunta(h Herramienta) string {
	t, _ := preguntasIncluidas().Pregunta(string(h))
	return t
}
