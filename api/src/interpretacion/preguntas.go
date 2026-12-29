package interpretacion

import (
	_ "embed" // preguntas.json va dentro del binario
	"encoding/json"
	"errors"
	"fmt"
	"regexp"
	"slices"
	"strings"
	"unicode"
	"unicode/utf8"

	"golang.org/x/text/unicode/norm"
)

// preguntasIncluidas es preguntas.json: las preguntas guionadas del chat de Inicio. Es un archivo propio del chat y no parte de
// reglas.json (D-1.0, congelado y con su SHA-256). Ninguna pregunta se escribe a mano en el código.
//
//go:embed preguntas.json
var preguntasIncluidas []byte

// PreguntasIncluidasJSON devuelve una copia del preguntas.json que va dentro del binario.
func PreguntasIncluidasJSON() []byte { return slices.Clone(preguntasIncluidas) }

// PreguntasIncluidas carga y compila el preguntas.json del binario. Se hace una vez al arrancar.
func PreguntasIncluidas() (*ConjuntoDePreguntas, error) { return CargarPreguntas(preguntasIncluidas) }

type archivoDePreguntas struct {
	Version      string            `json:"version"`
	Definiciones map[string]string `json:"definiciones"`
	Ingresos     *struct {
		Pista    string   `json:"pista"`
		Patrones []string `json:"patrones"`
	} `json:"ingresos"`
	Preguntas []struct {
		Herramienta string   `json:"herramienta"`
		Pregunta    string   `json:"pregunta"`
		Patrones    []string `json:"patrones"`
	} `json:"preguntas"`
}

type preguntaGuionada struct {
	herramienta string
	pregunta    string
	patrones    []*regexp.Regexp
}

// ConjuntoDePreguntas son las preguntas guionadas ya leídas y con los patrones compilados. No tiene estado que cambie: se
// comparte entre llamadas y entre goroutines.
type ConjuntoDePreguntas struct {
	version   string
	patrones  []string
	preguntas []preguntaGuionada
	pista     string // lo que se antepone a un mensaje que coincide con `ingresos`
	ingresos  []*regexp.Regexp
}

// CargarPreguntas lee un preguntas.json con el mismo compilador que las reglas: expande las macros `<<NOMBRE>>` y compila cada
// patrón con RE2 dentro del subconjunto portable. Además falla si no hay versión ni preguntas, si una pregunta no trae
// herramienta, texto o patrones, si repite una herramienta, si un patrón no va anclado (`^…$`: la lista es cerrada), o si los
// patrones de una pregunta no reconocen su propio texto.
func CargarPreguntas(datos []byte) (*ConjuntoDePreguntas, error) {
	var a archivoDePreguntas
	if err := json.Unmarshal(datos, &a); err != nil {
		return nil, fmt.Errorf("preguntas: %w", err)
	}
	if a.Version == "" {
		return nil, errors.New("preguntas: falta la versión")
	}
	if len(a.Preguntas) == 0 {
		return nil, errors.New("preguntas: no hay ninguna pregunta")
	}
	c := &ConjuntoDePreguntas{version: a.Version}
	k := &compilador{definiciones: a.Definiciones, patrones: &c.patrones}
	if a.Ingresos != nil {
		if strings.TrimSpace(a.Ingresos.Pista) == "" || len(a.Ingresos.Patrones) == 0 {
			return nil, errors.New("preguntas: «ingresos» lleva pista y patrones")
		}
		for _, patron := range a.Ingresos.Patrones {
			if !strings.HasPrefix(patron, "^") {
				return nil, fmt.Errorf("preguntas: el patrón de ingresos %q no empieza en ^", patron)
			}
		}
		c.pista, c.ingresos = a.Ingresos.Pista, k.compilarTodos(a.Ingresos.Patrones)
		if k.err != nil {
			return nil, fmt.Errorf("preguntas: %w", k.err)
		}
	}
	vistas := map[string]bool{}
	for _, p := range a.Preguntas {
		if p.Herramienta == "" || strings.TrimSpace(p.Pregunta) == "" || len(p.Patrones) == 0 {
			return nil, errors.New("preguntas: cada pregunta lleva herramienta, texto y patrones")
		}
		if vistas[p.Herramienta] {
			return nil, fmt.Errorf("preguntas: la herramienta %q está repetida", p.Herramienta)
		}
		vistas[p.Herramienta] = true
		for _, patron := range p.Patrones {
			if !strings.HasPrefix(patron, "^") || !strings.HasSuffix(patron, "$") {
				return nil, fmt.Errorf("preguntas: el patrón %q no va anclado (^…$)", patron)
			}
		}
		g := preguntaGuionada{herramienta: p.Herramienta, pregunta: p.Pregunta, patrones: k.compilarTodos(p.Patrones)}
		if k.err != nil {
			return nil, fmt.Errorf("preguntas: %w", k.err)
		}
		if !g.reconoce(NormalizarPregunta(p.Pregunta)) {
			return nil, fmt.Errorf("preguntas: los patrones de %q no reconocen su propio texto", p.Herramienta)
		}
		c.preguntas = append(c.preguntas, g)
	}
	return c, nil
}

func (g preguntaGuionada) reconoce(normalizado string) bool {
	return slices.ContainsFunc(g.patrones, func(re *regexp.Regexp) bool { return re.MatchString(normalizado) })
}

// Version es la versión de las preguntas.
func (c *ConjuntoDePreguntas) Version() string { return c.version }

// Patrones devuelve los patrones ya expandidos, en el orden en que se compilaron.
func (c *ConjuntoDePreguntas) Patrones() []string { return slices.Clone(c.patrones) }

// Herramientas son las herramientas de las preguntas, en el orden del archivo.
func (c *ConjuntoDePreguntas) Herramientas() []string {
	res := make([]string, 0, len(c.preguntas))
	for _, p := range c.preguntas {
		res = append(res, p.herramienta)
	}
	return res
}

// Pregunta es el texto con que el chat ofrece la pregunta de una herramienta.
func (c *ConjuntoDePreguntas) Pregunta(herramienta string) (string, bool) {
	for _, p := range c.preguntas {
		if p.herramienta == herramienta {
			return p.pregunta, true
		}
	}
	return "", false
}

// Herramienta es la herramienta de la primera pregunta que reconoce el texto, ya normalizado aquí. Lo que no coincide con
// ninguna no se adivina: devuelve falso.
func (c *ConjuntoDePreguntas) Herramienta(texto string) (string, bool) {
	n := NormalizarPregunta(texto)
	for _, p := range c.preguntas {
		if p.reconoce(n) {
			return p.herramienta, true
		}
	}
	return "", false
}

// NormalizarPregunta escribe el texto en minúsculas, sin tildes, sin signos y con un solo espacio entre palabras: la forma sobre
// la que se leen los patrones de preguntas.json.
func NormalizarPregunta(texto string) string {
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

// preguntasDelBinario se cargan al arrancar: un archivo malo se ve en el despliegue y no en el mensaje de una persona.
var preguntasDelBinario = func() *ConjuntoDePreguntas {
	c, err := PreguntasIncluidas()
	if err != nil {
		panic(err.Error())
	}
	return c
}()

// AclararIngreso es ConjuntoDePreguntas.AclararIngreso con las preguntas del binario. La usa el registro, para el chat y el formulario.
func AclararIngreso(texto string) string { return preguntasDelBinario.AclararIngreso(texto) }

// AclararIngreso antepone la pista («recibí») al mensaje que dice que registra un ingreso, para que las reglas, que están congeladas y
// solo reconocen verbos, no lo propongan como gasto. Cualquier otro mensaje vuelve tal cual, y también uno que con la pista pasaría del
// largo máximo.
func (c *ConjuntoDePreguntas) AclararIngreso(texto string) string {
	n := NormalizarPregunta(texto)
	if !slices.ContainsFunc(c.ingresos, func(re *regexp.Regexp) bool { return re.MatchString(n) }) {
		return texto
	}
	if aclarado := c.pista + " " + texto; utf8.RuneCountInString(aclarado) <= MaxCaracteres {
		return aclarado
	}
	return texto
}
