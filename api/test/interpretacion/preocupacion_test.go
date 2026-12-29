package interpretacion_test

import (
	"strings"
	"testing"

	"github.com/alcanzamos/alcanzamos/api/src/interpretacion"
)

const (
	textoDeDeudas    = "Sentimos que tus deudas te estén pesando. Todavía no podemos mostrártelas aquí, pero sí cuánto te queda este mes y en qué se fue tu plata."
	textoDeNoAlcanza = "Sentimos que este mes esté difícil. Podemos mostrarte cuánto te queda y en qué se fue tu plata."
)

// Los dos textos aprobados por el dueño el 2026-12-28, letra por letra. El de las deudas gana aunque haya un monto.
func TestLaPreocupacionPorLaPlataRecibeSuTexto(t *testing.T) {
	for caso, c := range map[interpretacion.CasoDePreocupacion]struct {
		texto    string
		mensajes []string
	}{
		interpretacion.PreocupacionPorDeudas: {textoDeDeudas, []string{
			"no puedo más con mis deudas", "Estoy ahogado en deudas", "las deudas me tienen mal", "debo 5 millones y no puedo más",
			"no aguanto estas deudas", "ya no puedo pagar mis deudas", "no sé qué hacer con tantas deudas", "estoy desesperada por las deudas",
			"me tienen loca las deudas", "me quitan el sueño las deudas", "estoy hasta el cuello de deudas", "no duermo pensando en las deudas",
			"debo 5 millones que me prestaron y no puedo más", "las deudas no me dejan dormir", "me estoy ahogando en deudas", "no me alcanza para pagar mis deudas",
		}},
		interpretacion.NoAlcanza: {textoDeNoAlcanza, []string{
			"no me alcanza la plata", "No me alcanza", "no me alcanza para nada", "el sueldo no me alcanza", "la plata no me rinde",
			"no llego a fin de mes", "nunca me alcanza la plata", "no me alcanza la plata para el pago del arriendo", "cada mes me alcanza menos", "no nos alcanza para el mercado",
		}},
	} {
		for _, m := range c.mensajes {
			got, texto, ok := interpretacion.Preocupacion(m)
			if !ok || got != caso || texto != c.texto {
				t.Errorf("%q: %q, %q, %v; se esperaba %q", m, got, texto, ok, caso)
			}
		}
	}
}

func TestUnRegistroOUnaPreguntaNoSonPreocupacion(t *testing.T) {
	for _, m := range []string{
		"pagué 200 mil de la deuda", "abono a la deuda 100 mil", "cuota de la tarjeta 300 mil", "debo 3 millones", "saldé mis deudas, 2 millones",
		"me prestaron 500 mil", "me alcanzó para el mercado, 80 mil", "no me alcanzó el tiempo, taxi 15 mil", "almuerzo 22 mil hoy",
		"domicilio 28 mil, el tiempo no me alcanza", "taxi 18 mil, el día no me rinde", "el tiempo no me da para nada, pedí domicilio 28 mil",
		"eché gasolina 60 mil y el carro no me rinde", "el internet no me da para nada, recarga de 20 mil", "debo pagar la luz, 85 mil, y estoy mamado",
		"no puedo más con este calor, debo comprar un ventilador, 120 mil", "debo 20 mil del almuerzo, estoy lleno",
		"cancelé 200 mil de la deuda y sigo ahogado en deudas",
		"acabo de pagar 200 mil de la deuda y sigo ahogado en deudas", "saldé 200 mil de la tarjeta y sigo ahogado en deudas",
		"hice un abono de 100 mil y no puedo más con mis deudas", "le di 50 mil a mi tío y sigo ahogado en deudas",
		"me depositaron 800 mil y las deudas me tienen mal", "cobré 800 mil y las deudas me tienen mal",
		"no me alcanza la plata para el taxi, bus 3 mil", "el tiempo no me alcanza para comer, empanada 4000",
		"cada vez me rinde menos la gasolina, 70 mil", "ya no me preocupan las deudas, cuota final 250 mil",
		"hoy no puedo pagar la cuota, la pago el lunes", "no puedo pagar la cuota del colegio hasta el viernes", "no sé qué hacer con la tarjeta, la perdí",
		"estoy cansado de las cuotas del carro, pagué 600 mil", "estoy preocupado por la tarjeta, no la encuentro",
		"no puedo con los préstamos de mi hermano, le pagué 200 mil", "debo 40 mil y no puedo más de la risa",
		"no me alcanzó la plata en efectivo, pagué 30 mil con la tarjeta", "no me alcanzó el dinero que llevaba, taxi 20 mil por nequi",
		"no me alcanza el mes para ahorrar, ahorré 50 mil", "pagué 200 mil, ya no puedo más con mis deudas",
		"¿Cuánto me queda este mes?", "me van a embargar", "¿me alcanza para un viaje?", "",
	} {
		if caso, _, ok := interpretacion.Preocupacion(m); ok {
			t.Errorf("%q se tomó como %q", m, caso)
		}
	}
}

func TestCargarPreocupacionRechazaUnArchivoMalo(t *testing.T) {
	bueno := `{"version":"x","casos":[{"caso":"deudas","texto":"t","frases":["a"]},{"caso":"no_alcanza","texto":"u","frases":["b"]}]}`
	if _, err := interpretacion.CargarPreocupacion([]byte(bueno)); err != nil {
		t.Fatal(err)
	}
	for nombre, malo := range map[string]string{
		"no es JSON": `{`, "sin versión": strings.Replace(bueno, `"x"`, `""`, 1), "sin texto": strings.Replace(bueno, `"t"`, `" "`, 1),
		"sin frases": strings.Replace(bueno, `["a"]`, `[]`, 1), "caso desconocido": strings.Replace(bueno, `"deudas"`, `"otro"`, 1),
		"caso repetido": strings.Replace(bueno, `"no_alcanza"`, `"deudas"`, 1), "falta un caso": `{"version":"x","casos":[{"caso":"deudas","texto":"t","frases":["a"]}]}`,
		"patrón malo": strings.Replace(bueno, `["a"]`, `["a.b"]`, 1),
	} {
		if _, err := interpretacion.CargarPreocupacion([]byte(malo)); err == nil {
			t.Errorf("%s: se esperaba un error", nombre)
		}
	}
}
