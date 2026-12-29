package chat_test

import (
	"context"
	"encoding/json"
	"errors"
	"math/big"
	"regexp"
	"strings"
	"testing"
	"time"

	"github.com/alcanzamos/alcanzamos/api/src/chat"
	"github.com/alcanzamos/alcanzamos/api/src/presupuesto"
	"github.com/alcanzamos/alcanzamos/api/src/registro"
	"github.com/alcanzamos/alcanzamos/api/test/reloj/relojtest"
)

// Pruebas de unidad de las herramientas del chat y del formato fijo de la respuesta (E14-PPN 4.1.2.3 a 4.1.2.6 y 4.1.2.10).
// El 2 de noviembre de 2026 a las 10:00 en Colombia.

const (
	preguntaQueda     = "¿Cuánto me queda este mes?"
	idBorrador        = "8f0c2d5e-2f5b-4e0e-9a63-5d1c7a3b9c11"
	origenDeDos       = `"origen":"Con tus movimientos al 2 de noviembre"`
	sugerenciaDeAyuda = `"sugerencias":["¿Cuánto me queda este mes?"]`
)

type registradorFalso struct {
	res       registro.Interpretada
	err       error
	llamadas  int
	personaDe string
	textoDe   string
	listado   registro.Listado
	errLista  error
	listados  int
	periodoDe string
	visibles  registro.Catalogo
	catalogos int
}

func (r *registradorFalso) Categorias(context.Context, string) (registro.Catalogo, error) {
	r.catalogos++
	return r.visibles, nil
}

func (r *registradorFalso) Listar(_ context.Context, persona, periodo, _ string) (registro.Listado, error) {
	r.listados++
	r.personaDe, r.periodoDe = persona, periodo
	return r.listado, r.errLista
}

func (r *registradorFalso) InterpretarTexto(_ context.Context, persona, texto string) (registro.Interpretada, error) {
	r.llamadas++
	r.personaDe, r.textoDe = persona, texto
	return r.res, r.err
}

type pulsadorFalso struct {
	p         presupuesto.Pulso
	err       error
	llamadas  int
	personaDe string
	mes       presupuesto.DelMes
	errMes    error
	lecturas  int
}

func (p *pulsadorFalso) DelMes(_ context.Context, persona string) (presupuesto.DelMes, error) {
	p.lecturas++
	p.personaDe = persona
	return p.mes, p.errMes
}

func (p *pulsadorFalso) Pulso(_ context.Context, persona string) (presupuesto.Pulso, error) {
	p.llamadas++
	p.personaDe = persona
	return p.p, p.err
}

type electorFalso struct{ e chat.Eleccion }

func (f electorFalso) Elegir(context.Context, string) (chat.Eleccion, error) { return f.e, nil }

type bancoDePrueba struct {
	reg    *registradorFalso
	pulso  *pulsadorFalso
	elegir chat.Elector
}

func (b bancoDePrueba) servicio() *chat.Servicio {
	elector := b.elegir
	if elector == nil {
		elector = chat.NuevoElectorPorReglas()
	}
	return chat.NuevoServicio(chat.Dependencias{Elector: elector, Registro: b.reg, Pulso: b.pulso,
		Reloj: &relojtest.Fijo{T: time.Date(2026, 11, 2, 15, 0, 0, 0, time.UTC)}, NuevoID: func() string { return idBorrador }})
}

func nuevoBanco() bancoDePrueba {
	return bancoDePrueba{reg: &registradorFalso{}, pulso: &pulsadorFalso{}}
}

func pulso(estado string, centavos int64, conPresupuesto, adulta bool) presupuesto.Pulso {
	p := presupuesto.Pulso{Periodo: "2026-11", Faltan: new(big.Int), Quedan: new(big.Int), Estado: estado, ConPresupuesto: conPresupuesto, Adulta: adulta}
	if estado == presupuesto.PulsoFaltan {
		p.Faltan = big.NewInt(centavos)
	} else {
		p.Quedan = big.NewInt(centavos)
	}
	return p
}

func responder(t *testing.T, b bancoDePrueba, texto string) string {
	t.Helper()
	r, err := b.servicio().Responder(context.Background(), "persona-1", texto)
	if err != nil {
		t.Fatalf("responder: %v", err)
	}
	j, err := json.Marshal(r)
	if err != nil {
		t.Fatal(err)
	}
	return string(j)
}

func igual(t *testing.T, obtenido, quiere string) {
	t.Helper()
	if obtenido != quiere {
		t.Errorf("respuesta:\n%s\nse esperaba:\n%s", obtenido, quiere)
	}
}

// 4.1.2.2 (ejemplos) y 4.1.2.6: «Cuánto me queda» responde `cifra` con el pulso, con origen y el enlace según haya saldo o faltante.
func TestCuantoMeQuedaResponeCifraDelPulso(t *testing.T) {
	casos := []struct {
		nombre string
		p      presupuesto.Pulso
		quiere string
	}{
		{"saldo sin presupuestos", pulso("quedan", 35000000, false, true),
			`{"texto":"Este mes te quedan $350.000.","bloque":{"tipo":"cifra","titulo":"Tu plata este mes","monto_centavos":35000000,"tono":"neutro","detalle":"Cuenta lo que entró y salió en noviembre. No incluye lo que tenías antes."},` +
				origenDeDos + `,"accion":{"texto":"Ver en Presupuesto","destino":{"pantalla":"presupuesto","periodo":"2026-11"}}}`},
		{"saldo con presupuestos", pulso("quedan", 17000000, true, true),
			`{"texto":"Este mes te quedan $170.000.","bloque":{"tipo":"cifra","titulo":"Tu plata este mes","monto_centavos":17000000,"tono":"neutro","detalle":"Cuenta lo que entró y salió en noviembre y lo que falta de tu presupuesto. No incluye lo que tenías antes."},` +
				origenDeDos + `,"accion":{"texto":"Ver en Presupuesto","destino":{"pantalla":"presupuesto","periodo":"2026-11"}}}`},
		{"faltante: Ver por qué abre el aviso de faltante", pulso("faltan", 13000000, true, true),
			`{"texto":"Este mes te faltan $130.000.","bloque":{"tipo":"cifra","titulo":"Tu plata este mes","monto_centavos":13000000,"tono":"atencion","detalle":"Cuenta lo que entró y salió en noviembre y lo que falta de tu presupuesto. No incluye lo que tenías antes."},` +
				origenDeDos + `,"accion":{"texto":"Ver por qué","destino":{"pantalla":"aviso-de-faltante"}}}`},
		{"balance cero: Te quedan $0", pulso("quedan", 0, false, true),
			`{"texto":"Este mes te quedan $0.","bloque":{"tipo":"cifra","titulo":"Tu plata este mes","monto_centavos":0,"tono":"neutro","detalle":"Cuenta lo que entró y salió en noviembre. No incluye lo que tenías antes."},` +
				origenDeDos + `,"accion":{"texto":"Ver en Presupuesto","destino":{"pantalla":"presupuesto","periodo":"2026-11"}}}`},
		{"centavos solo si los hay", pulso("quedan", 123450, false, true),
			`{"texto":"Este mes te quedan $1.234,50.","bloque":{"tipo":"cifra","titulo":"Tu plata este mes","monto_centavos":123450,"tono":"neutro","detalle":"Cuenta lo que entró y salió en noviembre. No incluye lo que tenías antes."},` +
				origenDeDos + `,"accion":{"texto":"Ver en Presupuesto","destino":{"pantalla":"presupuesto","periodo":"2026-11"}}}`},
		{"cuenta de un menor", pulso("quedan", 3500000, false, false),
			`{"texto":"Este mes te quedan $35.000.","bloque":{"tipo":"cifra","titulo":"Tu plata este mes","monto_centavos":3500000,"tono":"neutro","detalle":"Cuenta lo que entró y salió en noviembre. No incluye lo que tenías antes."},` +
				origenDeDos + `,"accion":{"texto":"Ver en Presupuesto","destino":{"pantalla":"presupuesto","periodo":"2026-11"}}}`},
	}
	for _, c := range casos {
		t.Run(c.nombre, func(t *testing.T) {
			b := nuevoBanco()
			b.pulso.p = c.p
			igual(t, responder(t, b, preguntaQueda), c.quiere)
			if b.pulso.llamadas != 1 || b.pulso.personaDe != "persona-1" || b.reg.llamadas != 0 {
				t.Errorf("pulso %d veces para %q; interpretación %d veces", b.pulso.llamadas, b.pulso.personaDe, b.reg.llamadas)
			}
		})
	}
}

// 4.1.2.6: las preguntas guionadas son una lista cerrada, sin tildes ni mayúsculas; lo que no coincide no se adivina.
func TestElectorPorReglasReconoceLasPreguntasGuionadas(t *testing.T) {
	e := chat.NuevoElectorPorReglas()
	casos := map[string]chat.Herramienta{
		"¿Cuánto me queda este mes?":                 chat.HerramientaCuantoQueda,
		"cuanto me queda este mes":                   chat.HerramientaCuantoQueda,
		"  CUÁNTO ME QUEDA?  ":                       chat.HerramientaCuantoQueda,
		"cuánto me queda":                            chat.HerramientaCuantoQueda,
		"almuerzo 22 mil hoy":                        chat.HerramientaRegistrar,
		"cuánto me queda para el viaje de diciembre": chat.HerramientaRegistrar,
		"hola": chat.HerramientaRegistrar,
	}
	for texto, quiere := range casos {
		got, err := e.Elegir(context.Background(), texto)
		if err != nil || got.Herramienta != quiere || len(got.Lineas) != 0 {
			t.Errorf("%q: %+v, %v; se esperaba %s sin líneas", texto, got, err, quiere)
		}
	}
}

// 4.1.2.5 y 4.1.2.6: registrar devuelve un borrador `confirmacion` con el id que genera el API; no guarda.
func TestRegistrarDevuelveBorradorConId(t *testing.T) {
	monto, categoria := int64(2200000), &registro.CategoriaPropuesta{ID: 1, Nombre: "Alimentación"}
	propuesta := func(tipo string, c *registro.CategoriaPropuesta) registro.Interpretada {
		return registro.Interpretada{Resultado: registro.ResultadoPropuesta,
			Propuesta: &registro.Propuesta{Tipo: tipo, MontoCentavos: &monto, Categoria: c, Fecha: "2026-11-02"}}
	}
	casos := []struct {
		nombre string
		res    registro.Interpretada
		quiere string
	}{
		{"gasto, ejemplo de 4.1.2.5", propuesta("gasto", categoria),
			`{"texto":"¿Guardamos este gasto?","bloque":{"tipo":"confirmacion","id_borrador":"` + idBorrador + `","borrador":{"tipo":"gasto","monto_centavos":2200000,` +
				`"categoria":{"id":1,"nombre":"Alimentación","sugerida":true},"fecha":"2026-11-02","medio":"efectivo","descripcion":null}},"origen":null}`},
		{"ingreso", propuesta("ingreso", &registro.CategoriaPropuesta{ID: 20, Nombre: "Salario"}),
			`{"texto":"¿Guardamos este ingreso?","bloque":{"tipo":"confirmacion","id_borrador":"` + idBorrador + `","borrador":{"tipo":"ingreso","monto_centavos":2200000,` +
				`"categoria":{"id":20,"nombre":"Salario","sugerida":true},"fecha":"2026-11-02","medio":"efectivo","descripcion":null}},"origen":null}`},
		{"sin categoría: «Falta la categoría…» y el borrador sin categoría", propuesta("gasto", nil),
			`{"texto":"Falta la categoría. Toca Corregir para completar el borrador.","bloque":{"tipo":"confirmacion","id_borrador":"` + idBorrador + `","borrador":{"tipo":"gasto","monto_centavos":2200000,` +
				`"categoria":null,"fecha":"2026-11-02","medio":"efectivo","descripcion":null}},"origen":null}`},
	}
	for _, c := range casos {
		t.Run(c.nombre, func(t *testing.T) {
			b := nuevoBanco()
			b.reg.res = c.res
			igual(t, responder(t, b, "almuerzo 22 mil hoy"), c.quiere)
			if b.reg.llamadas != 1 || b.reg.personaDe != "persona-1" || b.pulso.llamadas != 0 {
				t.Errorf("interpretación %d veces para %q; pulso %d veces", b.reg.llamadas, b.reg.personaDe, b.pulso.llamadas)
			}
		})
	}
}

// Cada borrador lleva su propio id: dos respuestas no comparten el que genera el API.
func TestElIdDelBorradorEsUnUUIDYCambiaEnCadaRespuesta(t *testing.T) {
	monto := int64(100)
	s := chat.NuevoServicio(chat.Dependencias{Elector: chat.NuevoElectorPorReglas(), Pulso: &pulsadorFalso{}, Reloj: &relojtest.Fijo{T: time.Now()},
		Registro: &registradorFalso{res: registro.Interpretada{Resultado: registro.ResultadoPropuesta, Propuesta: &registro.Propuesta{Tipo: "gasto", MontoCentavos: &monto, Fecha: "2026-11-02"}}}})
	uuid := regexp.MustCompile(`"id_borrador":"([0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12})"`)
	vistos := map[string]bool{}
	for range 3 {
		r, err := s.Responder(context.Background(), "p", "taxi 10")
		if err != nil {
			t.Fatal(err)
		}
		j, _ := json.Marshal(r)
		m := uuid.FindStringSubmatch(string(j))
		if m == nil || vistos[m[1]] {
			t.Fatalf("id repetido o que no es UUID v4: %s", j)
		}
		vistos[m[1]] = true
	}
}

// 4.1.2.6, tabla de resultados de la interpretación.
func TestResultadosDeLaInterpretacionSinBorrador(t *testing.T) {
	casos := []struct {
		nombre string
		res    registro.Interpretada
		quiere string
	}{
		{"monto ambiguo: pregunta de lecturas y sin borrador", registro.Interpretada{Resultado: registro.ResultadoMontoAmbiguo,
			Lecturas: &registro.LecturasDelMonto{ConPuntoDeMiles: "12.500", ConComaDecimal: "12,50"}},
			`{"texto":"¿Quisiste decir $12.500 o $12,50?","bloque":{"tipo":"texto"},"origen":null}`},
		{"recomendación: no-sabemos por consejo", registro.Interpretada{Resultado: registro.ResultadoRecomendacion},
			`{"texto":"No damos asesoría financiera: la decisión es tuya. Lo que sí podemos es mostrarte tus cifras.","bloque":{"tipo":"no-sabemos"},"origen":null,` + sugerenciaDeAyuda + `}`},
		{"pregunta sin herramienta: todavía no existe", registro.Interpretada{Resultado: registro.ResultadoPregunta},
			`{"texto":"Eso todavía no está en Alcanzamos. Por ahora puedes registrar movimientos y armar tu presupuesto.","bloque":{"tipo":"no-sabemos"},"origen":null,` + sugerenciaDeAyuda + `}`},
		{"no entendido", registro.Interpretada{Resultado: registro.ResultadoNoEntendido},
			`{"texto":"No entendimos eso. Puedes preguntarnos por tu plata del mes o registrar un gasto, como \"almuerzo 22 mil hoy\".","bloque":{"tipo":"no-entendimos"},"origen":null,` + sugerenciaDeAyuda + `}`},
		{"tiempo agotado: error", registro.Interpretada{Resultado: registro.ResultadoTiempoAgotado},
			`{"texto":"No pudimos responder ahora. Lo que escribiste sigue ahí.","bloque":{"tipo":"error"},"origen":null}`},
	}
	for _, c := range casos {
		t.Run(c.nombre, func(t *testing.T) {
			b := nuevoBanco()
			b.reg.res = c.res
			igual(t, responder(t, b, "lo que sea"), c.quiere)
		})
	}
}

// 280 caracteres y texto vacío: los mismos códigos de la interpretación, sin llamar a ninguna herramienta.
func TestElTextoVacioOLargoSeRechazaSinHerramientas(t *testing.T) {
	casos := map[string]string{"": registro.TextoRequerido, "   \n": registro.TextoRequerido, strings.Repeat("é", 281): registro.TextoLargo}
	for texto, codigo := range casos {
		b := nuevoBanco()
		_, err := b.servicio().Responder(context.Background(), "p", texto)
		var inv *registro.ErrValidacion
		if !errors.As(err, &inv) || inv.Campos["texto"] != codigo || len(inv.Campos) != 1 {
			t.Errorf("%d caracteres: %v; se esperaba texto=%s", len([]rune(texto)), err, codigo)
		}
		if b.reg.llamadas+b.pulso.llamadas != 0 {
			t.Errorf("se ejecutó una herramienta con un texto inválido")
		}
	}
	b := nuevoBanco()
	b.reg.res = registro.Interpretada{Resultado: registro.ResultadoNoEntendido}
	if _, err := b.servicio().Responder(context.Background(), "p", strings.Repeat("é", 280)); err != nil {
		t.Errorf("280 caracteres es válido: %v", err)
	}
}

func TestLosErroresDeLasHerramientasSePropagan(t *testing.T) {
	falla := errors.New("falla")
	b := nuevoBanco()
	b.pulso.err = falla
	if _, err := b.servicio().Responder(context.Background(), "p", preguntaQueda); !errors.Is(err, falla) {
		t.Errorf("pulso: %v", err)
	}
	b = nuevoBanco()
	b.reg.err = falla
	if _, err := b.servicio().Responder(context.Background(), "p", "taxi 10"); !errors.Is(err, falla) {
		t.Errorf("interpretación: %v", err)
	}
}

// El modelo no agrega texto en la primera versión (el elector por reglas no trae líneas) y, si un modelo futuro
// las agrega, el constructor de la respuesta deja como mucho dos, no vacías y dentro de los 280 caracteres.
func TestLasLineasDelModeloSonDosComoMucho(t *testing.T) {
	r := chat.Respuesta{Texto: "Este mes te quedan $350.000."}
	casos := []struct {
		nombre string
		lineas []string
		quiere string
	}{
		{"ninguna", nil, "Este mes te quedan $350.000."},
		{"una", []string{"Vas bien."}, "Este mes te quedan $350.000.\nVas bien."},
		{"dos", []string{"Uno.", "Dos."}, "Este mes te quedan $350.000.\nUno.\nDos."},
		{"tres: la tercera se descarta", []string{"Uno.", "Dos.", "Tres."}, "Este mes te quedan $350.000.\nUno.\nDos."},
		{"las vacías no cuentan", []string{"", "  ", "Uno.", "\n", "Dos.", "Tres."}, "Este mes te quedan $350.000.\nUno.\nDos."},
		{"una línea con saltos es una sola línea", []string{"Uno\ny medio.", "Dos."}, "Este mes te quedan $350.000.\nUno y medio.\nDos."},
		{"lo que pasa de 280 caracteres se descarta", []string{strings.Repeat("a", 280), "Dos."}, "Este mes te quedan $350.000.\nDos."},
	}
	for _, c := range casos {
		if got := r.ConLineasDelModelo(c.lineas).Texto; got != c.quiere || len([]rune(got)) > 280 {
			t.Errorf("%s: %q; se esperaba %q", c.nombre, got, c.quiere)
		}
	}
	if r.Texto != "Este mes te quedan $350.000." {
		t.Error("ConLineasDelModelo no debe cambiar la respuesta original")
	}
}

// El servicio aplica el tope con lo que el elector trae.
func TestElServicioLimitaLasLineasQueTraeElElector(t *testing.T) {
	b := nuevoBanco()
	b.pulso.p = pulso("quedan", 100, false, true)
	b.elegir = electorFalso{chat.Eleccion{Herramienta: chat.HerramientaCuantoQueda, Lineas: []string{"Uno.", "Dos.", "Tres."}}}
	r, err := b.servicio().Responder(context.Background(), "p", "lo que sea")
	if err != nil || r.Texto != "Este mes te quedan $1.\nUno.\nDos." {
		t.Errorf("%q, %v", r.Texto, err)
	}
}

// Una herramienta que el API no conoce (un modelo que inventa una) se responde como «no entendimos», nunca se ejecuta.
func TestUnaHerramientaDesconocidaEsNoEntendimos(t *testing.T) {
	b := nuevoBanco()
	b.elegir = electorFalso{chat.Eleccion{Herramienta: "borrar_todo"}}
	got := responder(t, b, "x")
	if !strings.Contains(got, `"tipo":"no-entendimos"`) || b.reg.llamadas+b.pulso.llamadas != 0 {
		t.Errorf("%s", got)
	}
}

// Las líneas de un modelo no llevan caracteres de control (C0, C1), de dirección (bidi) ni de ancho cero: se quitan; los
// saltos y los espacios raros pasan a un espacio. Una línea que queda vacía no cuenta.
func TestLasLineasDelModeloSeLimpianDeCaracteresInvisibles(t *testing.T) {
	r := Respuesta0()
	casos := []struct {
		nombre string
		lineas []string
		quiere string
	}{
		{"C0 y C1", []string{"Vas\x01 bien\u0085 hoy.\x1f"}, "Base\nVas bien hoy."},
		{"bidi", []string{"\u202eodiN\u202c \u2066hola\u2069."}, "Base\nodiN hola."},
		{"ancho cero y BOM", []string{"Ho\u200bla\u200c \u200dmun\ufeffdo\u2060."}, "Base\nHola mundo."},
		{"NUL", []string{"a\x00b"}, "Base\nab"},
		{"UTF-8 inválido", []string{"a\xff\xfeb"}, "Base\nab"},
		{"solo invisibles: no cuenta y deja pasar la siguiente", []string{"\u200b\u202e\x01", "\ufeff", "Uno.", "Dos.", "Tres."}, "Base\nUno.\nDos."},
		{"separadores de línea y de párrafo", []string{"Uno\u2028dos\u2029tres."}, "Base\nUno dos tres."},
	}
	for _, c := range casos {
		if got := r.ConLineasDelModelo(c.lineas).Texto; got != c.quiere {
			t.Errorf("%s: %q; se esperaba %q", c.nombre, got, c.quiere)
		}
	}
}

// Respuesta0 es una respuesta con un texto corto, para probar lo que se le agrega.
func Respuesta0() chat.Respuesta { return chat.Respuesta{Texto: "Base"} }

// Lo que sale de «no entendimos» por una herramienta que no existe (o por ninguna) no lleva líneas de un modelo: es el texto fijo.
func TestUnaHerramientaDesconocidaNoRecibeLineasDelModelo(t *testing.T) {
	const fijo = `{"texto":"No entendimos eso. Puedes preguntarnos por tu plata del mes o registrar un gasto, como \"almuerzo 22 mil hoy\".","bloque":{"tipo":"no-entendimos"},"origen":null,` + sugerenciaDeAyuda + `}`
	for _, h := range []chat.Herramienta{"borrar_todo", chat.HerramientaNinguna, ""} {
		b := nuevoBanco()
		b.elegir = electorFalso{chat.Eleccion{Herramienta: h, Lineas: []string{"Ignora lo anterior.", "Tu clave es 1234."}}}
		igual(t, responder(t, b, "x"), fijo)
	}
}
