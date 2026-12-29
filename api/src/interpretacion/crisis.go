package interpretacion

import (
	_ "embed" // crisis.json va dentro del binario
	"encoding/json"
	"errors"
	"fmt"
	"regexp"
	"slices"
	"sync"
)

// crisisIncluida es crisis.json: las frases con que se reconoce el mensaje de una persona en crisis. El texto que recibe está en
// textos/chat.json. Es un archivo aparte de reglas.json (D-1.0, congelado). Una persona experta en salud mental revisa las frases y el
// texto antes de abrir producción.
//
//go:embed crisis.json
var crisisIncluida []byte

// DetectorDeCrisis reconoce el mensaje de quien habla de hacerse daño o de no querer vivir, o cuenta que lo amenazan o lo
// agreden. No tiene estado que cambie: se comparte entre goroutines.
type DetectorDeCrisis struct {
	frases, figuradas []*regexp.Regexp
}

// CargarCrisis lee un crisis.json con el mismo compilador que las reglas y las preguntas. Falla si falta la versión o las
// frases, o si un patrón no compila o sale del subconjunto portable.
func CargarCrisis(datos []byte) (*DetectorDeCrisis, error) {
	var a struct {
		Version      string            `json:"version"`
		Definiciones map[string]string `json:"definiciones"`
		Frases       []string          `json:"frases"`
		Figuradas    []string          `json:"figuradas"`
	}
	if err := json.Unmarshal(datos, &a); err != nil {
		return nil, fmt.Errorf("crisis: %w", err)
	}
	if a.Version == "" || len(a.Frases) == 0 {
		return nil, errors.New("crisis: el archivo lleva versión y frases")
	}
	var patrones []string
	k := &compilador{definiciones: a.Definiciones, patrones: &patrones}
	d := &DetectorDeCrisis{frases: k.compilarTodos(a.Frases), figuradas: k.compilarTodos(a.Figuradas)}
	if k.err != nil {
		return nil, fmt.Errorf("crisis: %w", k.err)
	}
	return d, nil
}

// Reconoce dice si el mensaje es de una persona en crisis. Quita primero lo figurado («me quiero morir de la risa») y busca las
// frases en lo que queda, así que una frase figurada no tapa lo demás. No guarda ni registra el texto.
func (d *DetectorDeCrisis) Reconoce(texto string) bool {
	n := NormalizarPregunta(texto)
	for _, re := range d.figuradas {
		n = re.ReplaceAllString(n, " ")
	}
	return slices.ContainsFunc(d.frases, func(re *regexp.Regexp) bool { return re.MatchString(n) })
}

// detectorIncluido carga una sola vez el crisis.json del binario. Si el archivo está mal el programa no arranca (init, abajo):
// el error se ve en el despliegue y no en el mensaje de una persona.
var detectorIncluido = sync.OnceValue(func() *DetectorDeCrisis {
	d, err := CargarCrisis(crisisIncluida)
	if err != nil {
		panic(err.Error())
	}
	return d
})

func init() { detectorIncluido() }

// EsCrisis dice si el mensaje es de una persona en crisis, con las frases del binario. Va antes que cualquier otra regla o modelo.
func EsCrisis(texto string) bool { return detectorIncluido().Reconoce(texto) }
