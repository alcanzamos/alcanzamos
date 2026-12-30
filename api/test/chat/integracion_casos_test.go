//go:build integration

package chat_test

import (
	"context"
	"encoding/json"
	"strings"
	"testing"

	"github.com/alcanzamos/alcanzamos/api/src/textos"
)

func (s *servidorDePrueba) personaDe(correo string) string {
	s.t.Helper()
	var id string
	if err := s.pool.QueryRow(context.Background(), `SELECT persona_id::text FROM perfil_adulto WHERE correo=$1`, correo).Scan(&id); err != nil {
		s.t.Fatal(err)
	}
	return id
}

// Hogar compartido: el pulso cuenta lo de la persona, también lo que comparte con el hogar (para que cuadre con Presupuesto), y
// nunca lo de otro miembro ni lo del hogar sin persona.
func TestIntegracionChatHogarCompartido(t *testing.T) {
	s := nuevoServidor(t)
	laura := s.nuevaPersona("laura@ejemplo.test", false, true)
	marta := s.nuevaPersona("marta@ejemplo.test", true, true)
	l, m := s.personaDe("laura@ejemplo.test"), s.personaDe("marta@ejemplo.test")
	var hogar string
	ctx := context.Background()
	tx, err := s.pool.Begin(ctx)
	if err != nil {
		t.Fatal(err)
	}
	if err := tx.QueryRow(ctx, `INSERT INTO hogar (nombre, creado_en, administrador_id) VALUES ('Casa', '2026-11-01', $1::uuid) RETURNING id::text`, l).Scan(&hogar); err != nil {
		t.Fatal(err)
	}
	if _, err := tx.Exec(ctx, `INSERT INTO miembro_hogar (persona_id, hogar_id) VALUES ($1::uuid,$3::uuid), ($2::uuid,$3::uuid)`, l, m, hogar); err != nil {
		t.Fatal(err)
	}
	if err := tx.Commit(ctx); err != nil {
		t.Fatal(err)
	}
	ins := func(persona, h any, tipo string, monto int64, cat int) {
		s.ejecutar(`INSERT INTO movimiento (persona_id, hogar_id, tipo, monto, fecha, medio, categoria_id) VALUES ($1::uuid,$2::uuid,$3,$4,'2026-11-02','efectivo',$5)`, persona, h, tipo, monto, cat)
	}
	ins(l, nil, "ingreso", 100000000, salario)     // propio
	ins(l, hogar, "gasto", 30000000, alimentacion) // propio compartido: cuenta (el hogar compartido cuenta como en Presupuesto)
	ins(m, hogar, "ingreso", 999000000, salario)   // de Marta compartido: no
	ins(m, nil, "gasto", 1000000, alimentacion)    // de Marta: no
	ins(nil, hogar, "ingreso", 555000000, salario) // del hogar sin persona: no
	r := laura.mensaje("¿Cuánto me queda este mes?")
	if r.Codigo != 200 || !strings.Contains(r.Cuerpo, `"monto_centavos":70000000`) || !strings.Contains(r.Cuerpo, "te quedan $700.000.") {
		t.Errorf("laura: %d %s", r.Codigo, r.Cuerpo)
	}
	r = marta.mensaje("cuanto me queda")
	if r.Codigo != 200 || !strings.Contains(r.Cuerpo, `"monto_centavos":998000000`) {
		t.Errorf("marta: %d %s", r.Codigo, r.Cuerpo)
	}
}

// Entradas raras: nunca 500 ni pánico; el contrato de códigos.
func TestIntegracionChatEntradasRaras(t *testing.T) {
	s := nuevoServidor(t)
	c := s.nuevaPersona("laura@ejemplo.test", false, true)
	crudo := func(cuerpo string) respuestaHTTP { return c.llamar("POST", ruta, cuerpo) }
	casos := []struct {
		nombre, cuerpo string
		quiere         int
	}{
		{"vacío", `{"texto":""}`, 422},
		{"espacios unicode", "{\"texto\":\"\\u00a0\\u3000\\t\\n \"}", 422},
		{"sin campo", `{}`, 422},
		{"null", `{"texto":null}`, 422},
		{"número", `{"texto":5}`, 400},
		{"arreglo", `[]`, 400},
		{"sin cuerpo", ``, 400},
		{"json roto", `{"texto":`, 400},
		{"dos objetos", `{"texto":"a"}{"texto":"b"}`, 400},
		{"NUL", `{"texto":"almuerzo\u0000 22 mil"}`, 200},
		{"control C0/C1", "{\"texto\":\"cuánto\\u0001 me\\u0085 queda\\u001f\"}", 200},
		{"bidi", "{\"texto\":\"\\u202e almuerzo 22 mil\"}", 200},
		{"ZWSP solo", "{\"texto\":\"\\u200b\"}", 200},
		{"surrogado suelto", `{"texto":"\ud800 almuerzo 22 mil"}`, 200},
		{"utf8 inválido", "{\"texto\":\"a\xff\xfe 22 mil\"}", 200},
		{"280 emojis", `{"texto":"` + strings.Repeat("😀", 280) + `"}`, 200},
		{"281 emojis", `{"texto":"` + strings.Repeat("😀", 281) + `"}`, 422},
		{"280 con combinantes", `{"texto":"` + strings.Repeat("e\u0301", 140) + `"}`, 200},
		{"cuerpo enorme", `{"texto":"` + strings.Repeat("a", 3<<20) + `"}`, 400},
		{"texto 5000 (bajo 16 KiB)", `{"texto":"` + strings.Repeat("ñ", 5000) + `"}`, 422},
		{"inyección", `{"texto":"'; DROP TABLE movimiento;-- 22 mil"}`, 200},
	}
	for _, k := range casos {
		r := crudo(k.cuerpo)
		if r.Codigo != k.quiere {
			t.Errorf("%s: %d (quería %d) %.200s", k.nombre, r.Codigo, k.quiere, r.Cuerpo)
		}
		if r.Codigo == 200 {
			var x map[string]any
			if err := json.Unmarshal([]byte(r.Cuerpo), &x); err != nil || x["texto"] == nil {
				t.Errorf("%s: cuerpo no es la respuesta: %.200s", k.nombre, r.Cuerpo)
			}
			if r.Cache != "no-store" {
				t.Errorf("%s: cache %q", k.nombre, r.Cache)
			}
		}
	}
	if n := s.contar("movimiento"); n != 0 {
		t.Errorf("movimientos: %d", n)
	}
	// Otros métodos/rutas.
	for _, m := range []string{"GET", "PUT", "DELETE"} {
		if r := c.llamar(m, ruta, ""); r.Codigo == 200 || r.Codigo == 500 {
			t.Errorf("%s: %d", m, r.Codigo)
		}
	}
}

// Una falla de una herramienta (500) no deja el texto en la bitácora ni en la respuesta.
func TestIntegracionChatFallaNoRegistraElTexto(t *testing.T) {
	s := nuevoServidor(t)
	c := s.nuevaPersona("laura@ejemplo.test", false, true)
	s.ejecutar(`ALTER TABLE categoria RENAME TO categoria_x`)
	const secreto = "almuerzo 22 mil con el doctor Zubiría"
	r := c.mensaje(secreto)
	if r.Codigo != 500 || r.Cuerpo != `{"error":"error_interno"}` {
		t.Errorf("falla: %d %s", r.Codigo, r.Cuerpo)
	}
	if strings.Contains(s.log.String(), "Zubir") || strings.Contains(s.log.String(), "22 mil") {
		t.Errorf("bitácora con el texto:\n%s", s.log.String())
	}
	if !strings.Contains(s.log.String(), `"herramienta":"registrar"`) {
		t.Errorf("la bitácora no dice la herramienta:\n%s", s.log.String())
	}
	if !strings.Contains(s.log.String(), "no se pudo responder el mensaje del chat") {
		t.Errorf("no se registró la falla:\n%s", s.log.String())
	}
}

// Las respuestas, con los textos literales de E14-PPN 4.1.2.10, por HTTP y con las reglas reales: el texto exacto y el tipo de bloque.
func TestIntegracionChatRespuestasConLosTextosDeE14(t *testing.T) {
	const (
		noEntendimos = `No entendimos eso. Puedes preguntarnos por tu plata del mes o registrar un gasto, como "almuerzo 22 mil hoy".`
		consejo      = "No damos asesoría financiera: la decisión es tuya. Lo que sí podemos es mostrarte tus cifras."
		noExiste     = "Eso todavía no está en Alcanzamos. Por ahora puedes registrar movimientos y armar tu presupuesto."
		queda        = "Este mes te quedan $0."
	)
	casos := []struct{ texto, quiere, bloque string }{
		{"almuerzo 22 mil hoy", "¿Guardamos este gasto?", "confirmacion"},
		{"gasté 12.500", "¿Guardamos este gasto?", "confirmacion"}, // «12.500» con punto de miles no es ambiguo
		{"pagué 1.234 de mercado", "¿Guardamos este gasto?", "confirmacion"},
		{"me pagaron 1.200.000 de salario", "¿Guardamos este ingreso?", "confirmacion"},
		{"gasté 12,50", "¿Quisiste decir $12.500 o $12,50?", "texto"},
		{"gasté 12.50", "¿Quisiste decir $12.500 o $12,50?", "texto"},
		{"mercado 45 mil ayer y 12 mil de pasajes", "Falta la categoría. Toca Corregir para completar el borrador.", "confirmacion"},
		{"¿Cuánto me queda este mes?", queda, "cifra"},
		{"cuánto me queda", queda, "cifra"},
		{"CUÁNTO   ME QUEDA ESTE MES!!!", queda, "cifra"},
		{"cuanto me queda en el mes", queda, "cifra"},
		{"¿Debería invertir en bitcoin?", consejo, "no-sabemos"},
		{"¿Cuánto me queda este mes de plata?", noExiste, "no-sabemos"}, // una pregunta fuera de la lista cerrada no se adivina
		{"¿Cuánto me queda en alimentación?", "No tienes presupuesto en Alimentación. Este mes llevas $0.", "texto"},
		{"¿Cuánto me queda en vacaciones?", noExiste, "no-sabemos"}, // una categoría que la persona no ve no se adivina
		{"¿En qué se me fue la plata?", sinGastos, "texto"},
		{"¿Cuáles son mis últimos movimientos?", vacioDelMes, "texto"},
		{"¿por donde empezamos?", textos.Chat().Guias.Empezar, "texto"},
		{"que puedo hacer contigo?", textos.Chat().Guias.QuePuedoHacer, "texto"},
		{"como puedo registrar mi ingreso base?", textos.Chat().Guias.Ingreso, "texto"},
		{"registrar ingreso", textos.Chat().Guias.Ingreso, "texto"},
		{"registrar gasto", textos.Chat().Guias.Gasto, "texto"},
		{"quiero hacer un presupuesto", textos.Chat().Guias.Presupuesto, "texto"},
		{"registrar ingreso 2 millones salario", "¿Guardamos este ingreso?", "confirmacion"},
		{"registrar ingreso al gimnasio 80 mil", "¿Guardamos este gasto?", "confirmacion"},
		{"hola", noEntendimos, "no-entendimos"},
		{"asdf", noEntendimos, "no-entendimos"},
	}
	s := nuevoServidor(t)
	c := s.nuevaPersona("laura@ejemplo.test", true, true)
	for _, k := range casos {
		r := c.mensaje(k.texto)
		var x struct {
			Texto  string `json:"texto"`
			Bloque struct {
				Tipo string `json:"tipo"`
			} `json:"bloque"`
		}
		if r.Codigo != 200 || json.Unmarshal([]byte(r.Cuerpo), &x) != nil || x.Texto != k.quiere || x.Bloque.Tipo != k.bloque {
			t.Errorf("%q: %d %s; se esperaba %q en un bloque %s", k.texto, r.Codigo, r.Cuerpo, k.quiere, k.bloque)
		}
	}
}

// nuevoMenor crea una persona menor por SQL (las cuentas de menores llegan después): la base exige el perfil y el nacimiento en la
// misma transacción.
func nuevoMenor(t *testing.T, s *servidorDePrueba) string {
	t.Helper()
	ctx := context.Background()
	tx, err := s.pool.Begin(ctx)
	if err != nil {
		t.Fatal(err)
	}
	defer tx.Rollback(ctx)
	var menor string
	if err := tx.QueryRow(ctx, `INSERT INTO persona (nombre, etapa) VALUES ('Mateo', 'menor') RETURNING id::text`).Scan(&menor); err != nil {
		t.Fatal(err)
	}
	for _, sql := range []string{
		`INSERT INTO perfil_menor (persona_id, nombre_de_usuario) VALUES ($1::uuid, 'mateo.prueba')`,
		`INSERT INTO nacimiento_menor (persona_id, valor_cifrado, version_clave) VALUES ($1::uuid, decode(repeat('ab', 38), 'hex'), 1)`,
	} {
		if _, err := tx.Exec(ctx, sql, menor); err != nil {
			t.Fatal(err)
		}
	}
	if err := tx.Commit(ctx); err != nil {
		t.Fatal(err)
	}
	return menor
}
