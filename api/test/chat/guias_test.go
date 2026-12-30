package chat_test

import (
	"context"
	"encoding/json"
	"go/ast"
	"go/parser"
	"go/token"
	"os"
	"path/filepath"
	"slices"
	"strconv"
	"strings"
	"testing"

	"github.com/alcanzamos/alcanzamos/api/src/chat"
	"github.com/alcanzamos/alcanzamos/api/src/registro"
	"github.com/alcanzamos/alcanzamos/api/src/textos"
)

func respuestaDeGuia(t *testing.T, texto, accion string) string {
	t.Helper()
	j, err := json.Marshal(texto)
	if err != nil {
		t.Fatal(err)
	}
	return `{"texto":` + string(j) + `,"bloque":{"tipo":"texto"},"origen":null` + accion + `}`
}

// SC-E21-32, parte A y criterio 1: las guías responden con su texto fijo, sin IA y sin leer datos de la persona. Las cuatro primeras
// frases son las del dueño. Solo la del presupuesto lleva un botón.
func TestLasGuiasDelChat(t *testing.T) {
	g := textos.Chat().Guias
	const aPresupuesto = `,"accion":{"texto":"Ver en Presupuesto","destino":{"pantalla":"presupuesto","periodo":"2026-11"}}`
	for _, c := range []struct {
		texto, accion string
		mensajes      []string
	}{
		{g.Empezar, "", []string{"¿por donde empezamos?", "¿Por dónde empiezo?", "hola, por dónde empiezo", "cómo empiezo", "como empezar a usar la app",
			"por dónde puedo empezar", "quiero empezar", "¿qué hago primero?", "soy nueva aquí", "acabo de crear mi cuenta", "por donde empesamos", "por dónde arrancamos"}},
		{g.QuePuedoHacer, "", []string{"que puedo hacer contigo?", "¿Qué puedo hacer aquí?", "qué puedes hacer", "¿para qué sirve esta app?", "cómo funciona esto",
			"qué te puedo preguntar", "¿Qué es Alcanzamos?", "en qué me puedes ayudar", "hola, qué sabes hacer"}},
		{g.Ingreso, "", []string{"como puedo registrar mi ingreso base?", "registrar ingreso", "¿Cómo registro un ingreso?", "quiero registrar mi salario", "agregar un ingreso",
			"dónde anoto mi sueldo", "cómo hago para registrar mis ingresos mensuales", "ayúdame a registrar mi sueldo", "nuevo ingreso"}},
		{g.Gasto, "", []string{"¿Cómo registro un gasto?", "registrar gasto", "quiero anotar un gasto", "cómo puedo registrar mis gastos", "agregar una compra", "dónde registro los gastos", "nuevo gasto"}},
		{g.Presupuesto, aPresupuesto, []string{"¿Cómo hago un presupuesto?", "quiero hacer un presupuesto", "crear presupuesto", "cómo armo mi presupuesto del mes",
			"ayúdame a hacer mi presupuesto", "hacer un presupuesto", "cómo funciona el presupuesto"}},
	} {
		quiere := respuestaDeGuia(t, c.texto, c.accion)
		for _, m := range c.mensajes {
			b := nuevoBanco()
			if got := responder(t, b, m); got != quiere {
				t.Errorf("%q:\n%s\nse esperaba:\n%s", m, got, quiere)
			}
			if b.reg.llamadas+b.reg.listados+b.pulso.llamadas+b.pulso.lecturas != 0 {
				t.Errorf("%q: una guía no lee datos de la persona", m)
			}
		}
	}
}

// Lo que se parece a una guía y no lo es sigue el camino de siempre: un registro con su monto, una pregunta sobre las finanzas de la
// persona o algo que no se adivina. «registrar» solo no dice qué.
func TestLoQueNoEsUnaGuiaSigueSuCamino(t *testing.T) {
	for _, m := range []string{
		"registrar ingreso 2 millones salario", "registrar gasto 25 mil almuerzo", "registrar un gasto de 20 mil", "nuevo ingreso 500 mil", "ingreso 2 millones",
		"por dónde empiezo a pagar mis deudas", "por dónde empiezo a ahorrar", "cómo empiezo a invertir", "qué puedo hacer con mis ahorros", "qué puedo hacer para ahorrar",
		"qué puedo hacer con 2 millones", "cómo hago para gastar menos", "hacer un presupuesto de 300 mil en mercado", "registrar", "guardar gasto", "guardar el gasto", "ayuda", "hola", "almuerzo 22 mil hoy",
	} {
		b := nuevoBanco()
		b.reg.res = registro.Interpretada{Resultado: registro.ResultadoNoEntendido}
		if got := responder(t, b, m); !strings.Contains(got, `"tipo":"no-entendimos"`) || b.reg.llamadas != 1 {
			t.Errorf("%q no llegó al registro (%d veces): %s", m, b.reg.llamadas, got)
		}
	}
}

// La crisis y la preocupación por la plata van antes que las guías.
func TestLaCrisisYLaPreocupacionGananALasGuias(t *testing.T) {
	c := textos.Chat()
	igual(t, responder(t, nuevoBanco(), "no quiero vivir, por dónde empiezo"), respuestaDeGuia(t, c.Crisis, ""))
	if got := responder(t, nuevoBanco(), "no me alcanza la plata, por dónde empiezo"); !strings.Contains(got, c.Preocupacion.NoAlcanza) {
		t.Errorf("%s", got)
	}
}

// Un modelo no le agrega líneas a una guía: el texto es el aprobado.
func TestUnaGuiaNoRecibeLineasDeUnModelo(t *testing.T) {
	for _, h := range chat.Guias() {
		b := nuevoBanco()
		b.elegir = electorFalso{chat.Eleccion{Herramienta: h, Lineas: []string{"línea del modelo"}}}
		got := responder(t, b, "lo que sea")
		if strings.Contains(got, "línea del modelo") || !strings.Contains(got, `"bloque":{"tipo":"texto"}`) {
			t.Errorf("%s: %s", h, got)
		}
	}
}

// Los textos que responde el chat viven en src/textos/chat.json (E14-PPN 4.1.2.10): el código del chat no lleva ninguno. Un texto es un
// literal con un espacio; los de un error, un pánico o la bitácora no los ve la persona.
func TestNingunTextoDelChatQuedaEnElCodigo(t *testing.T) {
	interno := map[string]bool{"New": true, "Errorf": true, "panic": true, "ErrorContext": true, "InfoContext": true}
	permitidos := map[string]bool{"POST /api/v1/chat/mensajes": true, "falló la herramienta «": true, "%d de %s": true} // la ruta, un error y el formato de una fecha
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
			switch x := n.(type) {
			case *ast.CallExpr:
				switch f := x.Fun.(type) {
				case *ast.SelectorExpr:
					return !interno[f.Sel.Name]
				case *ast.Ident:
					return !interno[f.Name]
				}
			case *ast.BasicLit:
				if x.Kind != token.STRING {
					return true
				}
				s, err := strconv.Unquote(x.Value)
				if err == nil && strings.Contains(strings.TrimSpace(s), " ") && !permitidos[s] {
					t.Errorf("%s lleva el texto %s en el código: va en src/textos/chat.json", filepath.Base(archivo), x.Value)
				}
			}
			return true
		})
	}
}

// CON-16: el chat le pasa al registro el mensaje tal como se escribió; que es un ingreso lo aclara el registro, igual que en el formulario.
func TestElChatPasaElMensajeTalComoSeEscribio(t *testing.T) {
	b := nuevoBanco()
	b.reg.res = registro.Interpretada{Resultado: registro.ResultadoNoEntendido}
	responder(t, b, "registrar ingreso 2 millones salario")
	if b.reg.textoDe != "registrar ingreso 2 millones salario" {
		t.Errorf("llegó como %q", b.reg.textoDe)
	}
}

// Cada ejemplo recibe su guía, y los que se parecen a una guía sin serlo no reciben ninguna.
func TestLosEjemplosDeLasGuias(t *testing.T) {
	datos, err := os.ReadFile("ejemplos-de-guias.txt")
	if err != nil {
		t.Fatal(err)
	}
	e, n := chat.NuevoElectorPorReglas(), 0
	for _, linea := range strings.Split(strings.TrimSpace(string(datos)), "\n") {
		if strings.HasPrefix(linea, "#") {
			continue
		}
		quiere, texto, ok := strings.Cut(linea, "|")
		if !ok {
			t.Fatalf("la línea %q no lleva «opción|mensaje»", linea)
		}
		n++
		got, err := e.Elegir(context.Background(), texto)
		if err != nil {
			t.Fatal(err)
		}
		esGuia := slices.Contains(chat.Guias(), got.Herramienta)
		if quiere == "no_es_guia" && esGuia || quiere != "no_es_guia" && string(got.Herramienta) != quiere {
			t.Errorf("%q eligió %s, se esperaba %s", texto, got.Herramienta, quiere)
		}
	}
	if n < 300 {
		t.Errorf("solo se leyeron %d ejemplos", n)
	}
}
