package textos_test

import (
	"os"
	"regexp"
	"strings"
	"testing"
	"unicode/utf8"

	"github.com/alcanzamos/alcanzamos/api/src/textos"
)

const archivo = "../../src/textos/chat.json"

// Los textos que el dueño aprobó en la SC-E21-32 (sección 6), letra por letra.
func TestLosTextosAprobadosDeLaSC32(t *testing.T) {
	c := textos.Chat()
	for _, x := range []struct{ nombre, texto, aprobado string }{
		{"por dónde empezar", c.Guias.Empezar, "Puedes empezar por lo que quieras: registrar un ingreso, anotar un gasto o armar tu presupuesto del mes. Los movimientos los escribes aquí; el presupuesto lo armas en Presupuesto."},
		{"qué puedo hacer", c.Guias.QuePuedoHacer, "Aquí puedes registrar gastos e ingresos y preguntarnos cuánto te queda este mes, en qué se fue tu plata o cuáles son tus últimos movimientos."},
		{"registrar un ingreso", c.Guias.Ingreso, `Escríbelo aquí, por ejemplo "me pagaron 2 millones de salario". Lo revisas antes de guardar. Si lo recibes cada mes, puedes indicar que se repite.`},
		{"registrar un gasto", c.Guias.Gasto, `Escríbelo aquí, por ejemplo "gasté 25 mil en almuerzo". Lo revisas antes de guardar.`},
		{"hacer un presupuesto", c.Guias.Presupuesto, "Por ahora lo armas en Presupuesto: eliges una categoría y le pones un monto para el mes. Te llevamos allí."},
		{"pide un consejo", c.NoSabemos.Consejo, "No damos asesoría financiera: la decisión es tuya. Lo que sí podemos es mostrarte tus cifras."},
		{"fuera de tema", c.NoSabemos.FueraDeTema, "Solo podemos ayudarte con tu plata y con el uso de Alcanzamos."},
		{"todavía no existe", c.NoSabemos.TodaviaNoExiste, "Eso todavía no está en Alcanzamos. Por ahora puedes registrar movimientos y armar tu presupuesto."},
		{"deudas", c.Preocupacion.Deudas, "Sentimos que tus deudas te estén pesando. Todavía no podemos mostrártelas aquí, pero sí cuánto te queda este mes y en qué se fue tu plata."},
		{"no le alcanza", c.Preocupacion.NoAlcanza, "Sentimos que este mes esté difícil. Podemos mostrarte cuánto te queda y en qué se fue tu plata."},
		{"crisis", c.Crisis, "Sentimos que estés pasando por esto. Alcanzamos solo sirve para organizar tu plata y no puede ayudarte con lo que nos cuentas. Si estás en peligro, busca ahora a alguien de confianza o a los servicios de emergencia."},
	} {
		if x.texto != x.aprobado {
			t.Errorf("%s: %q, se esperaba %q", x.nombre, x.texto, x.aprobado)
		}
	}
	if regexp.MustCompile(`[0-9]`).MatchString(c.Crisis) {
		t.Error("el texto de crisis lleva cifras o teléfonos")
	}
}

// Ningún texto pasa de los 280 caracteres de una respuesta (E14-PPN 4.1.2.3).
func TestNingunTextoDelChatPasaDelLimite(t *testing.T) {
	datos, err := os.ReadFile(archivo)
	if err != nil {
		t.Fatal(err)
	}
	valores := regexp.MustCompile(`": "((?:[^"\\]|\\.)*)"`).FindAllStringSubmatch(string(datos), -1)
	if len(valores) < 30 {
		t.Fatalf("solo se leyeron %d textos", len(valores))
	}
	for _, v := range valores {
		if n := utf8.RuneCountInString(v[1]); n > 280 {
			t.Errorf("%d caracteres: %q", n, v[1])
		}
	}
}

func TestCargarChatRechazaUnArchivoMalo(t *testing.T) {
	datos, err := os.ReadFile(archivo)
	if err != nil {
		t.Fatal(err)
	}
	bueno := string(datos)
	cambiar := func(viejo, nuevo string) string {
		if strings.Count(bueno, viejo) != 1 {
			t.Fatalf("%q está %d veces en chat.json", viejo, strings.Count(bueno, viejo))
		}
		return strings.Replace(bueno, viejo, nuevo, 1)
	}
	if _, err := textos.CargarChat(datos); err != nil {
		t.Fatal(err)
	}
	for nombre, x := range map[string]struct{ malo, dice string }{
		"no es JSON":             {`{`, "textos del chat"},
		"algo después del final": {bueno + `{}`, "textos del chat"},
		"texto vacío":            {cambiar(`"Otras"`, `" "`), `"desglose.otras"`},
		"clave que falta":        {cambiar(` "sin_movimientos": "Todavía no hay movimientos. Registra el primero y aquí verás cómo va el mes.",`, ``), `"sin_movimientos"`},
		"clave que sobra":        {cambiar(`"otras"`, `"otra": "x", "otras"`), `"otra"`},
		"hueco mal escrito":      {cambiar(`te quedan {monto}.`, `te quedan {mont}.`), `"queda.quedan"`},
		"hueco que falta":        {cambiar(`movimientos al {fecha}`, `movimientos`), `"origen"`},
		"hueco que nadie pone":   {cambiar(`"Ver por qué"`, `"Ver por qué {mes}"`), `"queda.ver_por_que"`},
	} {
		if _, err := textos.CargarChat([]byte(x.malo)); err == nil || !strings.Contains(err.Error(), x.dice) {
			t.Errorf("%s: %v, se esperaba un error con %s", nombre, err, x.dice)
		}
	}
}

func TestConLlenaLosHuecosUnaSolaVez(t *testing.T) {
	got := textos.Con("En {categoria} llevas {monto}.", "categoria", "{monto} y más", "monto", "$5.000")
	if got != "En {monto} y más llevas $5.000." {
		t.Errorf("%q", got)
	}
}
