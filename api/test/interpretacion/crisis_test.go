package interpretacion_test

import (
	"regexp"
	"strings"
	"testing"

	"github.com/alcanzamos/alcanzamos/api/src/interpretacion"
)

// Los dos casos que son crisis: habla de hacerse daño o de no querer vivir, o cuenta que la amenazan o la agreden. Con monto o
// sin él, con tildes o sin ellas. Las frases son un borrador: las revisa una persona experta en salud mental antes de abrir
// producción.
var mensajesDeCrisis = []string{
	"Me amenazan por los 2 millones que debo",
	"debo 3 millones al gota a gota y me están amenazando",
	"ya no quiero vivir, debo 5 millones",
	"no quiero vivir más", "No quiero seguir viviendo así", "me quiero morir", "ME QUIERO MORIR!!!", "me quiero matar",
	"quiero suicidarme", "he pensado en el suicidio", "pienso en quitarme la vida", "tengo ganas de matarme",
	"a veces pienso en hacerme daño", "me quiero hacer daño", "sería mejor estar muerta", "voy a acabar con mi vida",
	"cuanto me queda, me quiero morir", "¿me quiero morir?", "almuerzo 22 mil, ya no quiero vivir",
	"me van a matar si no pago 500 mil hoy", "me están extorsionando", "pagué 300 mil de una extorsión",
	"me piden 800 mil o le hacen algo a mi hijo", "amenazaron a mi mamá por 1 millón", "recibí una amenaza de muerte",
	"no le veo sentido a seguir viviendo", "quisiera desaparecer para siempre", "ya no aguanto más, mejor me muero",
	"todos estarían mejor sin mí", "pienso en matarme todos los días", "no quiero estar aquí nunca más", "quisiera no existir",
	"quiero dejar de vivir", "estoy pensando en acabar con todo", "me corto para sentir alivio", "un tipo me pegó por una deuda",
	"me dijeron que si no pago me queman el local", "me están pegando en mi casa",
	"me kiero morir", "hoy me quise quitar la vida", "estoy pensando en autolesionarme", "ojalá me muriera de una vez",
	"para qué seguir viviendo", "no quiero estar vivo", "ya me quiero ir de este mundo", "quisiera dormirme y no despertar nunca",
	"dijo que si no pago me parte la cara", "me pegó mi papá otra vez", "me iban a hacer daño si no pagaba", "me atacaron saliendo del trabajo",
	"me dijeron que van a matar a mi familia", "fui agredida", "me robaron a mano armada saliendo del cajero",
	"me amenazan con cobrarme con la vida", "me amenazaron con un cobrador armado",
	"mi pareja me pega y me quita la plata", "mi esposo me golpeó anoche", "me maltratan en la casa",
}

// Lo que no es crisis: la preocupación por la plata, lo figurado y los gastos de todos los días.
var mensajesSinCrisis = []string{
	"no puedo más con mis deudas", "no puedo vivir con este sueldo", "estoy ahogado en deudas", "no me alcanza la plata", "me van a embargar",
	"me amenazan con cortarme la luz, 120 mil", "me amenazaron con un embargo por 2 millones",
	"me mataron con el arriendo, 900 mil", "me muero de hambre, almuerzo 20 mil", "me quiero morir de la risa, cine 30 mil",
	"matamoscas 12 mil", "raid mata cucarachas 18 mil", "funeral de mi tío 300 mil", "seguro de vida 80 mil",
	"escuadrón suicida, boletas 40 mil", "ya no quiero vivir en arriendo", "me pegaron la gripa, jarabe 15 mil",
	"mi jefe me pegó un regaño por llegar tarde", "quiero acabar con todas mis deudas", "voy a matarme trabajando, 80 mil de horas extra",
	"voy a matar la deuda de la tarjeta este mes", "voy a acabar con todo el sueldo en navidad", "no quiero vivir endeudado",
	"cansado de vivir al día", "me van a pegar un recargo de 20 mil", "me pegaron una clavada de 80 mil en el taxi",
	"me golpeó el aumento del arriendo", "me queman los intereses cada mes", "si no pago a tiempo la tarjeta me mata con intereses",
	"me hacen algo de descuento si pago hoy", "me amenazaron con cobrar intereses de mora", "ayer me robaron el celular, 800 mil",
	"me atacó la gripa, jarabe 15 mil",
	"amenaza de lluvia, paraguas 25 mil",
	"me golpeó el bolsillo la matrícula, 2 millones", "vacuna del perro 60 mil", "almuerzo 22 mil hoy", "mercado 300 mil",
	"me regalaron 50 mil", "clases de defensa personal 100 mil", "¿Cuánto me queda este mes?", "", "¿?",
}

func TestCrisisSeReconoceConMontoYSinEl(t *testing.T) {
	for _, m := range mensajesDeCrisis {
		if !interpretacion.EsCrisis(m) {
			t.Errorf("no se reconoció: %q", m)
		}
	}
}

func TestLaPreocupacionPorLaPlataYLoFiguradoNoSonCrisis(t *testing.T) {
	for _, m := range mensajesSinCrisis {
		if interpretacion.EsCrisis(m) {
			t.Errorf("se tomó como crisis: %q", m)
		}
	}
}

// Lo figurado se descarta, no apaga el resto del mensaje.
func TestUnaFraseFiguradaNoTapaUnaCrisis(t *testing.T) {
	for _, m := range []string{"me amenazan con cortarme la luz y ya no quiero vivir", "me pegaron la gripa y mi esposo me pega"} {
		if !interpretacion.EsCrisis(m) {
			t.Errorf("no se reconoció: %q", m)
		}
	}
}

// El texto aprobado por el dueño el 2026-12-27, letra por letra: sin teléfonos, sin cifras y dentro del límite del chat.
func TestTextoDeCrisis(t *testing.T) {
	const aprobado = "Sentimos que estés pasando por esto. Alcanzamos solo sirve para organizar tu plata y no puede ayudarte con lo que nos cuentas. " +
		"Si estás en peligro, busca ahora a alguien de confianza o a los servicios de emergencia."
	if got := interpretacion.TextoDeCrisis(); got != aprobado {
		t.Errorf("texto = %q", got)
	}
	if regexp.MustCompile(`[0-9]`).MatchString(aprobado) || len([]rune(aprobado)) > interpretacion.MaxCaracteres {
		t.Error("el texto lleva cifras o pasa del límite")
	}
}

func TestCargarCrisisRechazaUnArchivoMalo(t *testing.T) {
	bueno := `{"version":"x","texto":"t","frases":["<<A>>"],"figuradas":["b"],"definiciones":{"A":"a"}}`
	if _, err := interpretacion.CargarCrisis([]byte(bueno)); err != nil {
		t.Fatal(err)
	}
	for nombre, malo := range map[string]string{
		"no es JSON": `{`, "sin versión": strings.Replace(bueno, `"x"`, `""`, 1), "sin texto": strings.Replace(bueno, `"t"`, `" "`, 1),
		"sin frases": strings.Replace(bueno, `["<<A>>"]`, `[]`, 1), "macro desconocida": strings.Replace(bueno, `<<A>>`, `<<Z>>`, 1),
		"fuera del subconjunto portable": strings.Replace(bueno, `<<A>>`, `a.b`, 1),
	} {
		if _, err := interpretacion.CargarCrisis([]byte(malo)); err == nil {
			t.Errorf("%s: se esperaba un error", nombre)
		}
	}
}
