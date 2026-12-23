package chat_test

import (
	"context"
	"encoding/json"
	"go/ast"
	"go/parser"
	"go/token"
	"os"
	"path/filepath"
	"regexp"
	"slices"
	"strconv"
	"strings"
	"testing"
	"unicode"

	"golang.org/x/text/unicode/norm"

	"github.com/alcanzamos/alcanzamos/api/src/chat"
	"github.com/alcanzamos/alcanzamos/api/src/interpretacion"
	"github.com/alcanzamos/alcanzamos/api/src/registro"
)

const (
	carpetaDelChat     = "../../src/chat"
	archivoDePreguntas = "../../src/interpretacion/preguntas.json"
)

// aTexto escribe un texto como lo compara el elector: minúsculas, sin tildes ni signos y con un solo espacio entre palabras.
// Es una copia a propósito: si el elector cambia su normalización, esta prueba lo nota.
func aTexto(s string) string {
	sinMarcas := strings.Map(func(r rune) rune {
		switch {
		case unicode.Is(unicode.Mn, r):
			return -1
		case unicode.IsLetter(r) || unicode.IsDigit(r):
			return r
		}
		return ' '
	}, norm.NFKD.String(strings.ToLower(s)))
	return strings.Join(strings.Fields(sinMarcas), " ")
}

type preguntaEnArchivo struct {
	Herramienta string   `json:"herramienta"`
	Pregunta    string   `json:"pregunta"`
	Patrones    []string `json:"patrones"`
}

func preguntasDelArchivo(t *testing.T) []preguntaEnArchivo {
	t.Helper()
	datos, err := os.ReadFile(archivoDePreguntas)
	if err != nil {
		t.Fatal(err)
	}
	var a struct {
		Preguntas []preguntaEnArchivo `json:"preguntas"`
	}
	if err := json.Unmarshal(datos, &a); err != nil || len(a.Preguntas) == 0 {
		t.Fatalf("preguntas.json: %v, %d preguntas", err, len(a.Preguntas))
	}
	return a.Preguntas
}

// Las preguntas guionadas viven en preguntas.json y no en el código: ningún texto del paquete (fuera de sus pruebas) puede ser
// una pregunta guionada, ni su frase ni los textos con que el archivo la reconoce.
//
// Excepción exacta: el nombre de una herramienta de preguntas.json (como `ultimos_movimientos`) no es una pregunta, y el chat
// tiene que nombrarlo para ejecutarla. Con la frase «últimos movimientos» sin «mis», ese nombre se normaliza igual que la frase
// (el `_` pasa a espacio); solo se exime el literal idéntico al nombre, nunca la frase escrita.
func TestNingunaPreguntaGuionadaQuedaEnElCodigoDelChat(t *testing.T) {
	esPregunta := detectorDePreguntas(t)
	for _, texto := range []string{"ultimos movimientos", "Últimos movimientos del mes", "¿Cuáles son mis últimos movimientos?", "cuanto me queda"} {
		if !esPregunta(texto) {
			t.Errorf("la prueba ya no detecta la pregunta guionada %q", texto)
		}
	}
	archivos, err := filepath.Glob(filepath.Join(carpetaDelChat, "*.go"))
	if err != nil || len(archivos) == 0 {
		t.Fatalf("no hay código en %s: %v", carpetaDelChat, err)
	}
	for _, archivo := range archivos {
		arbol, err := parser.ParseFile(token.NewFileSet(), archivo, nil, 0)
		if err != nil {
			t.Fatal(err)
		}
		ast.Inspect(arbol, func(n ast.Node) bool {
			lit, ok := n.(*ast.BasicLit)
			if !ok || lit.Kind != token.STRING {
				return true
			}
			texto, err := strconv.Unquote(lit.Value)
			if err != nil {
				return true
			}
			if esPregunta(texto) {
				t.Errorf("%s lleva la pregunta guionada %s en el código: va solo en preguntas.json", filepath.Base(archivo), lit.Value)
			}
			return true
		})
	}
}

// detectorDePreguntas dice si un literal del código es una pregunta guionada: su frase o un texto que sus patrones reconocen. El
// nombre exacto de una herramienta del archivo no cuenta como pregunta.
func detectorDePreguntas(t *testing.T) func(string) bool {
	t.Helper()
	var reconocedores []*regexp.Regexp
	pregunta, herramienta := map[string]bool{}, map[string]bool{}
	for _, p := range preguntasDelArchivo(t) {
		pregunta[aTexto(p.Pregunta)] = true
		herramienta[p.Herramienta] = true
		for _, patron := range p.Patrones {
			reconocedores = append(reconocedores, regexp.MustCompile(patron))
		}
	}
	return func(texto string) bool {
		if herramienta[texto] {
			return false
		}
		normal := aTexto(texto)
		return pregunta[normal] || slices.ContainsFunc(reconocedores, func(re *regexp.Regexp) bool { return re.MatchString(normal) })
	}
}

// El comportamiento de las preguntas que ya existían no cambia: mismas frases, con tildes, mayúsculas, signos y espacios de más,
// y nada de lo que se parezca sin ser la frase.
func TestElectorPorReglasConservaLaNormalizacionDeLasPreguntas(t *testing.T) {
	e := chat.NuevoElectorPorReglas()
	casos := map[string]chat.Herramienta{
		"cuanto me queda":                       chat.HerramientaCuantoQueda,
		"cuanto me queda este mes":              chat.HerramientaCuantoQueda,
		"cuanto me queda en el mes":             chat.HerramientaCuantoQueda,
		"CUÁNTO ME QUEDA EN EL MES":             chat.HerramientaCuantoQueda,
		"¡¿Cuánto   me\tqueda\neste mes?!":      chat.HerramientaCuantoQueda,
		"cuánto, me; queda... en el mes":        chat.HerramientaCuantoQueda,
		"ＣＵＡＮＴＯ ＭＥ ＱＵＥＤＡ":                       chat.HerramientaCuantoQueda, // anchos completos: NFKD
		"cuanto me queda en el":                 chat.HerramientaRegistrar,
		"cuanto me queda en":                    chat.HerramientaRegistrar,
		"cuanto me queda este mes en el mes":    chat.HerramientaRegistrar,
		"cuanto me queda este mes de plata":     chat.HerramientaRegistrar,
		"y cuanto me queda":                     chat.HerramientaRegistrar,
		"cuanto me quedan":                      chat.HerramientaRegistrar,
		"cuantome queda":                        chat.HerramientaRegistrar,
		"cuanto me queda 5":                     chat.HerramientaRegistrar,
		"cuanto me queda este mes\ngasto 5 mil": chat.HerramientaRegistrar,
		"":                                      chat.HerramientaRegistrar,
	}
	for texto, quiere := range casos {
		got, err := e.Elegir(context.Background(), texto)
		if err != nil || got.Herramienta != quiere || len(got.Lineas) != 0 {
			t.Errorf("%q: %+v, %v; se esperaba %s sin líneas", texto, got, err, quiere)
		}
	}
	if got, _ := (chat.ElectorPorReglas{}).Elegir(context.Background(), "cuanto me queda"); got.Herramienta != chat.HerramientaCuantoQueda {
		t.Errorf("el elector sin crear elige %s, se esperaba cuanto_queda: igual que el creado", got.Herramienta)
	}
}

// Cada pregunta de preguntas.json elige una herramienta que el API tiene: la pregunta se responde con esa herramienta y no cae
// en «registrar» ni en «no-entendimos».
func TestCadaPreguntaDelArchivoEligeUnaHerramientaConocida(t *testing.T) {
	conjunto, err := interpretacion.PreguntasIncluidas()
	if err != nil {
		t.Fatal(err)
	}
	conocidas := chat.HerramientasGuionadas()
	e := chat.NuevoElectorPorReglas()
	for _, p := range preguntasDelArchivo(t) {
		if !slices.Contains(conocidas, chat.Herramienta(p.Herramienta)) {
			t.Errorf("preguntas.json elige la herramienta %q, que el API no tiene", p.Herramienta)
		}
		got, err := e.Elegir(context.Background(), p.Pregunta)
		if err != nil || string(got.Herramienta) != p.Herramienta {
			t.Errorf("%q eligió %q (%v), se esperaba %s", p.Pregunta, got.Herramienta, err, p.Herramienta)
		}
	}
	if !slices.Equal(conjunto.Herramientas(), herramientasDelArchivo(preguntasDelArchivo(t))) {
		t.Error("el conjunto cargado y el archivo no tienen las mismas herramientas")
	}
}

func herramientasDelArchivo(ps []preguntaEnArchivo) []string {
	var r []string
	for _, p := range ps {
		r = append(r, p.Herramienta)
	}
	return r
}

func TestUnElectorConUnaHerramientaQueNoExisteNoSeCrea(t *testing.T) {
	malo, err := interpretacion.CargarPreguntas([]byte(`{"version":"P-1.0","preguntas":[{"herramienta":"borrar_todo","pregunta":"x","patrones":["^x$"]}]}`))
	if err != nil {
		t.Fatal(err)
	}
	if _, err := chat.NuevoElectorDePreguntas(malo); err == nil || !strings.Contains(err.Error(), "borrar_todo") {
		t.Errorf("error %v, se esperaba que nombrara la herramienta", err)
	}
	if _, err := chat.NuevoElectorDePreguntas(nil); err == nil {
		t.Error("sin preguntas se creó el elector")
	}
	bueno, _ := interpretacion.PreguntasIncluidas()
	e, err := chat.NuevoElectorDePreguntas(bueno)
	if err != nil {
		t.Fatal(err)
	}
	if got, _ := e.Elegir(context.Background(), "cuanto me queda"); got.Herramienta != chat.HerramientaCuantoQueda {
		t.Errorf("elige %s", got.Herramienta)
	}
}

// La sugerencia que el chat ofrece sale de preguntas.json y es la misma de siempre (E14-PPN 4.1.2.10).
func TestLaSugerenciaDeLasRespuestasEsLaPreguntaDelArchivo(t *testing.T) {
	var pregunta string
	for _, p := range preguntasDelArchivo(t) {
		if p.Herramienta == string(chat.HerramientaCuantoQueda) {
			pregunta = p.Pregunta
		}
	}
	if pregunta != "¿Cuánto me queda este mes?" {
		t.Fatalf("preguntas.json: %q", pregunta)
	}
	b := nuevoBanco()
	b.reg.res = registro.Interpretada{Resultado: registro.ResultadoNoEntendido}
	r, err := b.servicio().Responder(context.Background(), "persona-1", "hola")
	if err != nil || len(r.Sugerencias) != 1 || r.Sugerencias[0] != pregunta {
		t.Errorf("%+v, %v", r.Sugerencias, err)
	}
}
