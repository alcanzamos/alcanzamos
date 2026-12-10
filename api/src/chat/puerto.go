package chat

import (
	"context"
	"strings"
	"unicode"

	"golang.org/x/text/unicode/norm"
)

// Herramienta es lo que el API sabe ejecutar. Quien elige (el Elector) solo escoge una de la lista; el API la ejecuta con los
// permisos de la persona y arma la respuesta con formato fijo (S2). Una que no esté aquí no se ejecuta.
type Herramienta string

// Las herramientas de esta entrega (E3). «En qué se me fue la plata», los últimos movimientos y el presupuesto de una
// categoría llegan en E4.
const (
	// HerramientaRegistrar interpreta el texto como un movimiento y devuelve un borrador (`POST /movimientos/interpretacion`);
	// de lo que la interpretación no entiende, responde `no-sabemos`, `no-entendimos` o `error`.
	HerramientaRegistrar Herramienta = "registrar"
	// HerramientaCuantoQueda responde con el pulso del mes.
	HerramientaCuantoQueda Herramienta = "cuanto_queda"
	// HerramientaNinguna es no haber entendido: `no-entendimos`.
	HerramientaNinguna Herramienta = "ninguna"
)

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

// preguntasGuionadas es la lista cerrada de frases de «cuánto me queda» (E14-PPN 4.1.2.6), ya normalizadas. Una pregunta que no
// coincide con ninguna no se adivina: sigue el camino de la interpretación.
var preguntasGuionadas = map[string]bool{
	"cuanto me queda":           true,
	"cuanto me queda este mes":  true,
	"cuanto me queda en el mes": true,
}

// ElectorPorReglas es el Elector de la primera versión: las preguntas guionadas eligen su herramienta y todo lo demás pasa a
// «registrar», cuyo intérprete de reglas (api/src/interpretacion) decide si es un registro o no.
type ElectorPorReglas struct{}

// NuevoElectorPorReglas crea el elector de la primera versión.
func NuevoElectorPorReglas() ElectorPorReglas { return ElectorPorReglas{} }

// Elegir no falla ni mira el contexto: es una búsqueda en una lista cerrada. No guarda ni registra el texto.
func (ElectorPorReglas) Elegir(_ context.Context, texto string) (Eleccion, error) {
	if preguntasGuionadas[normalizar(texto)] {
		return Eleccion{Herramienta: HerramientaCuantoQueda}, nil
	}
	return Eleccion{Herramienta: HerramientaRegistrar}, nil
}

// normalizar escribe el texto en minúsculas, sin tildes, sin signos y con un solo espacio entre palabras.
func normalizar(texto string) string {
	sinMarcas := strings.Map(func(r rune) rune {
		switch {
		case unicode.Is(unicode.Mn, r):
			return -1
		case unicode.IsLetter(r) || unicode.IsDigit(r):
			return r
		}
		return ' '
	}, norm.NFKD.String(strings.ToLower(texto)))
	return strings.Join(strings.Fields(sinMarcas), " ")
}
