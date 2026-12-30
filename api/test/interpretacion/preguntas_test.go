package interpretacion_test

import (
	"regexp"
	"slices"
	"strings"
	"testing"

	"github.com/alcanzamos/alcanzamos/api/src/interpretacion"
)

// preguntas.json se carga con el mismo compilador que las reglas: todo patrón expandido compila con RE2 y está en el subconjunto
// portable, y cada pregunta reconoce su propio texto.
func TestLasPreguntasIncluidasCargan(t *testing.T) {
	p, err := interpretacion.PreguntasIncluidas()
	if err != nil {
		t.Fatal(err)
	}
	if p.Version() != "P-1.2" || len(p.Patrones()) == 0 {
		t.Fatalf("versión %q con %d patrones", p.Version(), len(p.Patrones()))
	}
	for _, patron := range p.Patrones() {
		if _, err := regexp.Compile(patron); err != nil {
			t.Errorf("RE2 no compila %q: %v", patron, err)
		}
		if err := interpretacion.EsPortable(patron); err != nil {
			t.Errorf("%q sale del subconjunto portable: %v", patron, err)
		}
	}
	for _, h := range p.Herramientas() {
		texto, ok := p.Pregunta(h)
		got, reconocida := p.Herramienta(texto)
		if !ok || !reconocida || got != h {
			t.Errorf("la pregunta %q de %s no se reconoce a sí misma: %q, %v", texto, h, got, reconocida)
		}
	}
	if _, ok := p.Pregunta("no_existe"); ok {
		t.Error("una herramienta que no está tiene pregunta")
	}
}

// reglas.json no cambia: las preguntas guionadas son un archivo aparte y la copia embebida de D-1.0 sigue siendo la misma.
func TestLasPreguntasNoEstanEnLasReglas(t *testing.T) {
	if strings.Contains(string(interpretacion.ReglasIncluidasJSON()), `"preguntas"`) {
		t.Error("reglas.json lleva preguntas guionadas: van en preguntas.json")
	}
	if slices.Equal(interpretacion.ReglasIncluidasJSON(), interpretacion.PreguntasIncluidasJSON()) {
		t.Error("preguntas.json es una copia de reglas.json")
	}
}

func TestNormalizarPregunta(t *testing.T) {
	casos := map[string]string{
		"¿Cuánto me queda este mes?": "cuanto me queda este mes",
		"  CUÁNTO\tME   QUEDA!!  ":   "cuanto me queda",
		"Ñandú, ¡año 2026!":          "nandu ano 2026",
		"ＣＵＡＮＴＯ":                     "cuanto",
		"":                           "",
		"¿?":                         "",
	}
	for entrada, quiere := range casos {
		if got := interpretacion.NormalizarPregunta(entrada); got != quiere {
			t.Errorf("%q: %q, se esperaba %q", entrada, got, quiere)
		}
	}
}

const base = `{"version":"P-1.0","definiciones":{"MES":"este mes|en el mes"},"preguntas":[` +
	`{"herramienta":"a","pregunta":"¿Cuánto queda este mes?","patrones":["^cuanto queda (?:<<MES>>)$"]}%s]}`

func TestCargarPreguntasExpandeMacrosYNoAdivina(t *testing.T) {
	p, err := interpretacion.CargarPreguntas([]byte(strings.Replace(base, "%s", "", 1)))
	if err != nil {
		t.Fatal(err)
	}
	if h, ok := p.Herramienta("¿Cuánto queda EN EL MES?"); !ok || h != "a" {
		t.Errorf("la macro no se expandió: %q, %v", h, ok)
	}
	if h, ok := p.Herramienta("cuanto queda este mes de plata"); ok {
		t.Errorf("una frase que no está se adivinó como %q", h)
	}
}

func TestCargarPreguntasRechazaLoQueEstaMal(t *testing.T) {
	otra := `,{"herramienta":"b","pregunta":"Hola","patrones":["^hola$"]}`
	casos := map[string]string{
		"no es JSON":           `{`,
		"sin versión":          `{"preguntas":[{"herramienta":"a","pregunta":"x","patrones":["^x$"]}]}`,
		"sin preguntas":        `{"version":"P-1.0","preguntas":[]}`,
		"sin herramienta":      `{"version":"P-1.0","preguntas":[{"pregunta":"x","patrones":["^x$"]}]}`,
		"sin texto":            `{"version":"P-1.0","preguntas":[{"herramienta":"a","pregunta":" ","patrones":["^x$"]}]}`,
		"sin patrones":         `{"version":"P-1.0","preguntas":[{"herramienta":"a","pregunta":"x","patrones":[]}]}`,
		"herramienta repetida": strings.Replace(base, "%s", strings.Replace(otra, `"b"`, `"a"`, 1), 1),
		"patrón sin anclar":    `{"version":"P-1.0","preguntas":[{"herramienta":"a","pregunta":"x","patrones":["x"]}]}`,
		"patrón no portable":   `{"version":"P-1.0","preguntas":[{"herramienta":"a","pregunta":"x","patrones":["^\\bx$"]}]}`,
		"macro sin definir":    `{"version":"P-1.0","preguntas":[{"herramienta":"a","pregunta":"x","patrones":["^<<NADA>>$"]}]}`,
		"no reconoce su texto": `{"version":"P-1.0","preguntas":[{"herramienta":"a","pregunta":"x","patrones":["^y$"]}]}`,
		"ingreso sin anclar":   `{"version":"P-1.0","ingresos":{"pista":"recibí","patrones":["ingreso"]},"preguntas":[{"herramienta":"a","pregunta":"x","patrones":["^x$"]}]}`,
		"ingreso sin pista":    `{"version":"P-1.0","ingresos":{"pista":" ","patrones":["^ingreso"]},"preguntas":[{"herramienta":"a","pregunta":"x","patrones":["^x$"]}]}`,
		"RE2 no compila":       `{"version":"P-1.0","preguntas":[{"herramienta":"a","pregunta":"x","patrones":["^(x$"]}]}`,
	}
	for nombre, datos := range casos {
		if _, err := interpretacion.CargarPreguntas([]byte(datos)); err == nil {
			t.Errorf("%s: se cargó y debía fallar", nombre)
		}
	}
	if _, err := interpretacion.CargarPreguntas([]byte(strings.Replace(base, "%s", otra, 1))); err != nil {
		t.Errorf("dos preguntas distintas deben cargar: %v", err)
	}
}

// CON-16 (SC-E21-32, criterio 2): quien escribe que registra un ingreso recibe un ingreso, con el monto y la categoría de siempre. Las
// reglas (D-1.0, congeladas) no cambian: el registro antepone «recibí» a lo que les pasa.
func TestQuienDiceQueEsUnIngresoRecibeUnIngreso(t *testing.T) {
	p, err := interpretacion.PreguntasIncluidas()
	if err != nil {
		t.Fatal(err)
	}
	motor := motorReal(t)
	for texto, quiere := range map[string]struct {
		monto     int64
		categoria string
	}{
		"registrar ingreso 2 millones salario":                    {2_000_000_00, "Salario"},
		"Registrar un ingreso de 500 mil":                         {500_000_00, "Otros ingresos"},
		"hola, quiero registrar un ingreso de 300 mil por ventas": {300_000_00, "Trabajo independiente o ventas"},
		"agregar ingreso: 500.000 arriendo":                       {500_000_00, "Otros ingresos"},
		"anotar ingreso 12.500 ayer":                              {12_500_00, "Otros ingresos"},
		"ingreso 2 millones salario":                              {2_000_000_00, "Salario"},
		"nuevo ingreso 500 mil":                                   {500_000_00, "Otros ingresos"},
		"ingreso de 500 mil":                                      {500_000_00, "Otros ingresos"},
		"ingreso extra 100 mil":                                   {100_000_00, "Otros ingresos"},
		"registrar mi sueldo de 2 millones":                       {2_000_000_00, "Salario"},
	} {
		res := interpretar(t, motor, p.AclararIngreso(texto))
		if res.Tipo != interpretacion.Ingreso || res.Monto == nil || *res.Monto != quiere.monto || res.Categoria != quiere.categoria {
			t.Errorf("%q: %+v, se esperaba un ingreso de %d en %s", texto, res, quiere.monto, quiere.categoria)
		}
	}
}

// «ingreso» también es una entrada («ingreso al parque») y un salario se le puede pagar a otra persona: eso no se toca.
func TestLoQueNoDiceQueEsUnIngresoPasaIgual(t *testing.T) {
	p, err := interpretacion.PreguntasIncluidas()
	if err != nil {
		t.Fatal(err)
	}
	for _, m := range []string{
		"ingreso al parque 20 mil", "registrar ingreso al gimnasio 80 mil", "registrar ingreso a cine 30 mil", "ingreso para dos al museo 40 mil", "ingreso museo 15 mil",
		"registrar el salario de la empleada 1 millón", "salario de la empleada 1 millón", "registrar gasto 25 mil almuerzo", "almuerzo 22 mil hoy",
		"me pagaron 2 millones de salario", "pagué 200 mil, no fue un ingreso", "¿cómo registro un ingreso de 2 millones?", "",
		"registrar ingreso " + strings.Repeat("x", interpretacion.MaxCaracteres-18), // con la pista pasaría del límite
	} {
		if got := p.AclararIngreso(m); got != m {
			t.Errorf("%q pasó como %q", m, got)
		}
	}
}
