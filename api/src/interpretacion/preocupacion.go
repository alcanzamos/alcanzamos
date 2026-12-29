package interpretacion

import (
	_ "embed" // preocupacion.json va dentro del binario
	"encoding/json"
	"errors"
	"fmt"
	"regexp"
	"slices"
	"strings"
)

// preocupacionIncluida es preocupacion.json: las frases de quien cuenta que sus deudas lo angustian o que la plata no le alcanza,
// con el texto aprobado de cada caso. No es una crisis: crisis.json se comprueba antes y gana.
//
//go:embed preocupacion.json
var preocupacionIncluida []byte

// CasoDePreocupacion dice de qué habla la persona.
type CasoDePreocupacion string

const (
	PreocupacionPorDeudas CasoDePreocupacion = "deudas"
	NoAlcanza             CasoDePreocupacion = "no_alcanza"
)

type casoDePreocupacion struct {
	caso   CasoDePreocupacion
	texto  string
	frases []*regexp.Regexp
	salvo  []*regexp.Regexp // con una de estas el caso no aplica
}

// DetectorDePreocupacion tiene los casos en el orden del archivo. No tiene estado que cambie: se comparte entre goroutines.
type DetectorDePreocupacion struct {
	casos     []casoDePreocupacion
	registros []*regexp.Regexp
}

// CargarPreocupacion lee un preocupacion.json con el mismo compilador que las reglas. Falla si falta la versión, si no trae una vez
// cada caso con su texto y sus frases, o si un patrón no compila o sale del subconjunto portable.
func CargarPreocupacion(datos []byte) (*DetectorDePreocupacion, error) {
	var a struct {
		Version      string            `json:"version"`
		Definiciones map[string]string `json:"definiciones"`
		Registros    []string          `json:"registros"`
		Casos        []struct {
			Caso   CasoDePreocupacion `json:"caso"`
			Texto  string             `json:"texto"`
			Frases []string           `json:"frases"`
			Salvo  []string           `json:"salvo"`
		} `json:"casos"`
	}
	if err := json.Unmarshal(datos, &a); err != nil {
		return nil, fmt.Errorf("preocupación: %w", err)
	}
	if a.Version == "" {
		return nil, errors.New("preocupación: falta la versión")
	}
	faltan := map[CasoDePreocupacion]bool{PreocupacionPorDeudas: true, NoAlcanza: true}
	var patrones []string
	k := &compilador{definiciones: a.Definiciones, patrones: &patrones}
	d := &DetectorDePreocupacion{registros: k.compilarTodos(a.Registros)}
	for _, c := range a.Casos {
		if !faltan[c.Caso] || strings.TrimSpace(c.Texto) == "" || len(c.Frases) == 0 {
			return nil, fmt.Errorf("preocupación: el caso %q no existe, está repetido o no trae texto y frases", c.Caso)
		}
		delete(faltan, c.Caso)
		d.casos = append(d.casos, casoDePreocupacion{caso: c.Caso, texto: c.Texto, frases: k.compilarTodos(c.Frases), salvo: k.compilarTodos(c.Salvo)})
	}
	if len(faltan) > 0 {
		return nil, errors.New("preocupación: falta un caso")
	}
	if k.err != nil {
		return nil, fmt.Errorf("preocupación: %w", k.err)
	}
	return d, nil
}

// Reconoce devuelve el primer caso que coincide y su texto. Un mensaje que cuenta un pago o un ingreso ya hecho no es ninguno: se
// tiene que poder registrar. No guarda ni registra lo que la persona escribió.
func (d *DetectorDePreocupacion) Reconoce(texto string) (CasoDePreocupacion, string, bool) {
	n := NormalizarPregunta(texto)
	coincide := func(re *regexp.Regexp) bool { return re.MatchString(n) }
	if slices.ContainsFunc(d.registros, coincide) {
		return "", "", false
	}
	for _, c := range d.casos {
		if slices.ContainsFunc(c.frases, coincide) && !slices.ContainsFunc(c.salvo, coincide) {
			return c.caso, c.texto, true
		}
	}
	return "", "", false
}

// detectorDePreocupacion se carga al arrancar: un archivo malo se ve en el despliegue y no en el mensaje de una persona.
var detectorDePreocupacion = func() *DetectorDePreocupacion {
	d, err := CargarPreocupacion(preocupacionIncluida)
	if err != nil {
		panic(err.Error())
	}
	return d
}()

// Preocupacion dice si el mensaje es de alguien angustiado por sus deudas o a quien la plata no le alcanza, y el texto que recibe.
// Quien llama comprueba EsCrisis antes.
func Preocupacion(texto string) (CasoDePreocupacion, string, bool) {
	return detectorDePreocupacion.Reconoce(texto)
}
