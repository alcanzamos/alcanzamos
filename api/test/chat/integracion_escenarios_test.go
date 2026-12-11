//go:build integration

// Escenarios de datos de punta a punta de las preguntas del chat y del pulso contra PostgreSQL y el enrutador real. Solo datos
// sintéticos. La hora es el 2 de noviembre de 2026 a las 10:00 en Colombia.
package chat_test

import (
	"context"
	"encoding/json"
	"fmt"
	"strings"
	"testing"
	"time"

	"github.com/alcanzamos/alcanzamos/api/src/chat"
	"github.com/alcanzamos/alcanzamos/api/src/interpretacion"
	"github.com/alcanzamos/alcanzamos/api/src/pg"
	"github.com/alcanzamos/alcanzamos/api/src/registro"
	"github.com/alcanzamos/alcanzamos/api/test/reloj/relojtest"
)

// escenarioDeChat siembra un mes y devuelve el cliente (adulta) o, si la cuenta es de una menor, solo su id.
type escenarioDeChat struct {
	nombre  string
	menor   bool
	sembrar func(t *testing.T, s *servidorDePrueba) (*cliente, string)
	// desglose es lo que responde «¿En qué se me fue la plata?»: el texto, el tipo del bloque y sus filas «categoría:centavos».
	desglose string
	// queda es el texto de «¿Cuánto me queda este mes?».
	queda string
}

var preguntasDeLosEscenarios = []string{
	"¿En qué se me fue la plata?", "en que se me fue la plata este mes", "En qué se me fue mi plata",
	"¿Cuáles son mis últimos movimientos?", "¿Cuánto me queda en alimentación?", "¿Cuánto me queda este mes?",
	"cuanto me queda en arriendo o cuota de vivienda", "cuanto me queda en bebidas alcoholicas y tabaco", "cuanto me queda en salud",
}

// sembrarHogar crea un hogar con los miembros dados (el primero lo administra) y devuelve su id.
func sembrarHogar(t *testing.T, s *servidorDePrueba, miembros ...string) string {
	t.Helper()
	var hogar string
	ctx := context.Background()
	tx, err := s.pool.Begin(ctx)
	if err != nil {
		t.Fatal(err)
	}
	defer tx.Rollback(ctx) //nolint:errcheck // sin efecto tras el commit
	if err := tx.QueryRow(ctx, `INSERT INTO hogar (nombre, creado_en, administrador_id) VALUES ('Casa', '2026-11-01', $1::uuid) RETURNING id::text`, miembros[0]).Scan(&hogar); err != nil {
		t.Fatal(err)
	}
	for _, m := range miembros {
		if _, err := tx.Exec(ctx, `INSERT INTO miembro_hogar (persona_id, hogar_id) VALUES ($1::uuid, $2::uuid)`, m, hogar); err != nil {
			t.Fatal(err)
		}
	}
	if err := tx.Commit(ctx); err != nil {
		t.Fatal(err)
	}
	return hogar
}

// sembrarMeta crea una meta de la persona y devuelve su id.
func sembrarMeta(t *testing.T, s *servidorDePrueba, persona string) string {
	t.Helper()
	var meta string
	if err := s.pool.QueryRow(context.Background(), `INSERT INTO meta (persona_id, nombre, monto_objetivo) VALUES ($1::uuid, 'Viaje', 100000000) RETURNING id::text`, persona).Scan(&meta); err != nil {
		t.Fatal(err)
	}
	return meta
}

func (s *servidorDePrueba) aporteSQL(persona, meta string, monto int64, fecha string) {
	s.t.Helper()
	s.ejecutar(`INSERT INTO movimiento (persona_id, tipo, monto, fecha, medio, meta_id, sentido) VALUES ($1::uuid, 'aporte', $2, $3::date, 'efectivo', $4::uuid, 'entrada')`, persona, monto, fecha, meta)
}

var escenariosDeChat = []escenarioDeChat{
	{nombre: "vacio", desglose: "Este mes todavía no registras gastos.|texto", queda: "Este mes te quedan $0.", sembrar: func(t *testing.T, s *servidorDePrueba) (*cliente, string) {
		c := s.nuevaPersona("a@ejemplo.test", false, true)
		return c, s.personaDe("a@ejemplo.test")
	}},
	{nombre: "solo-ingreso", desglose: "Este mes todavía no registras gastos.|texto", queda: "Este mes te quedan $1.200.000.", sembrar: func(t *testing.T, s *servidorDePrueba) (*cliente, string) {
		c := s.nuevaPersona("a@ejemplo.test", false, true)
		c.guardar("ingreso", 120000000, "2026-11-01", salario)
		return c, s.personaDe("a@ejemplo.test")
	}},
	{nombre: "solo-aporte-y-otro-mes", desglose: "Este mes todavía no registras gastos.|texto", queda: "Este mes te quedan $0.", sembrar: func(t *testing.T, s *servidorDePrueba) (*cliente, string) {
		c := s.nuevaPersona("a@ejemplo.test", false, true)
		p := s.personaDe("a@ejemplo.test")
		s.aporteSQL(p, sembrarMeta(t, s, p), 7000000, "2026-11-02")
		c.guardar("gasto", 999000000, "2026-10-31", 11)
		return c, p
	}},
	{nombre: "una", desglose: "Llevas $50.000 gastados en noviembre. Lo que más pesa es Alimentación.|desglose|5000000|Alimentación:5000000", queda: "Este mes te faltan $50.000.", sembrar: func(t *testing.T, s *servidorDePrueba) (*cliente, string) {
		c := s.nuevaPersona("a@ejemplo.test", true, true)
		c.guardar("gasto", 5000000, "2026-11-02", alimentacion)
		return c, s.personaDe("a@ejemplo.test")
	}},
	{nombre: "tres-sin-otras", desglose: "Llevas $720.000 gastados en noviembre. Lo que más pesa es Arriendo o cuota de vivienda.|desglose|72000000|Arriendo o cuota de vivienda:65000000,Alimentación:4000000,Transporte:3000000", queda: "Este mes te quedan $470.000.", sembrar: func(t *testing.T, s *servidorDePrueba) (*cliente, string) {
		c := s.nuevaPersona("a@ejemplo.test", false, true)
		c.guardar("ingreso", 120000000, "2026-11-01", salario)
		c.guardar("gasto", 65000000, "2026-11-01", arriendoID)
		c.guardar("gasto", 4000000, "2026-11-02", alimentacion)
		c.guardar("gasto", 3000000, "2026-11-02", transporteID)
		s.presupuestar(s.personaDe("a@ejemplo.test"), alimentacion, 5000000)
		return c, s.personaDe("a@ejemplo.test")
	}},
	{nombre: "empates-otras-hogar-ajeno-oculta", desglose: "Llevas $825.000 gastados en noviembre. Lo que más pesa es Arriendo o cuota de vivienda.|desglose|82500000|Arriendo o cuota de vivienda:65000000,Alimentación:4000000,Hogar y mantenimiento:4000000,Otras:9500000", queda: "Este mes te quedan $375.000.", sembrar: func(t *testing.T, s *servidorDePrueba) (*cliente, string) {
		c := s.nuevaPersona("a@ejemplo.test", false, true)
		otra := s.nuevaPersona("b@ejemplo.test", false, true)
		l, o := s.personaDe("a@ejemplo.test"), s.personaDe("b@ejemplo.test")
		c.guardar("ingreso", 120000000, "2026-11-01", salario)
		c.guardar("gasto", 65000000, "2026-11-01", arriendoID)
		c.guardar("gasto", 4000000, "2026-11-02", hogarID)
		c.guardar("gasto", 4000000, "2026-11-02", transporteID)
		c.guardar("gasto", 4000000, "2026-11-02", alimentacion)
		c.guardar("gasto", 1000000, "2026-11-02", saludID)
		c.guardar("gasto", 2500000, "2026-11-02", 11)
		c.guardar("gasto", 999000000, "2026-10-31", 11)
		s.ejecutar(`INSERT INTO ocultamiento_categoria (persona_id, categoria_id) VALUES ($1::uuid, 11)`, l) // oculta, con gasto
		otra.guardar("gasto", 777000000, "2026-11-02", 2)
		h := sembrarHogar(t, s, l, o)
		s.movimientoSQL(l, h, "gasto", 2000000, "2026-11-02", 13)  // propio y compartido: cuenta
		s.movimientoSQL(o, h, "gasto", 88800000, "2026-11-02", 14) // de otra persona del hogar: no cuenta
		s.aporteSQL(l, sembrarMeta(t, s, l), 7000000, "2026-11-02")
		return c, l
	}},
	{nombre: "empate-en-la-frontera", desglose: "Llevas $50.000 gastados en noviembre. Lo que más pesa es Alimentación.|desglose|5000000|Alimentación:1000000,Comunicaciones:1000000,Educación:1000000,Otras:2000000", queda: "Este mes te faltan $50.000.", sembrar: func(t *testing.T, s *servidorDePrueba) (*cliente, string) {
		c := s.nuevaPersona("a@ejemplo.test", false, true)
		for _, cat := range []int{12, 3, 9, saludID, alimentacion} { // Educación, Ropa, Comunicaciones, Salud y Alimentación: todas iguales
			c.guardar("gasto", 1000000, "2026-11-02", cat)
		}
		return c, s.personaDe("a@ejemplo.test")
	}},
	{nombre: "cuatro-exactas", desglose: "Llevas $10,50 gastados en noviembre. Lo que más pesa es Alimentación.|desglose|1050|Alimentación:400,Transporte:300,Servicios públicos:200,Otras:150", queda: "Este mes te faltan $10,50.", sembrar: func(t *testing.T, s *servidorDePrueba) (*cliente, string) {
		c := s.nuevaPersona("a@ejemplo.test", false, true)
		c.guardar("gasto", 400, "2026-11-02", alimentacion)
		c.guardar("gasto", 300, "2026-11-02", transporteID)
		c.guardar("gasto", 200, "2026-11-02", 5)
		c.guardar("gasto", 150, "2026-11-02", 26)
		return c, s.personaDe("a@ejemplo.test")
	}},
	{nombre: "montos-grandes", desglose: "Llevas $450.000.000.000.000.000 gastados en noviembre. Lo que más pesa es Alimentación.|desglose|45000000000000000000|Alimentación:18000000000000000000,Ayuda a la familia:9000000000000000000,Servicios públicos:9000000000000000000,Otras:9000000000000000000", queda: "Este mes te faltan $450.000.000.000.000.000.", sembrar: func(t *testing.T, s *servidorDePrueba) (*cliente, string) {
		c := s.nuevaPersona("a@ejemplo.test", false, true)
		p := s.personaDe("a@ejemplo.test")
		for _, cat := range []int{alimentacion, alimentacion, transporteID, 5, 26} {
			s.movimientoSQL(p, nil, "gasto", 9000000000000000000, "2026-11-02", cat)
		}
		return c, p
	}},
	{nombre: "menor", desglose: "Llevas $29.000 gastados en noviembre. Lo que más pesa es Alimentación.|desglose|2900000|Alimentación:1500000,Salud:800000,Transporte:300000,Otras:300000", queda: "Este mes te faltan $78.000.", menor: true, sembrar: func(t *testing.T, s *servidorDePrueba) (*cliente, string) {
		m := nuevoMenor(t, s)
		s.ejecutar(`INSERT INTO movimiento (persona_id, tipo, monto, fecha, medio, categoria_id) VALUES ($1::uuid,'ingreso',5000000,'2026-11-01','efectivo',21)`, m)
		for _, g := range [][2]int64{{alimentacion, 1500000}, {2, 9900000}, {saludID, 800000}, {transporteID, 300000}, {9, 200000}, {11, 100000}} {
			s.movimientoSQL(m, nil, "gasto", g[1], "2026-11-02", int(g[0]))
		}
		s.ejecutar(`INSERT INTO ocultamiento_categoria (persona_id, categoria_id, origen) VALUES ($1::uuid, 7, 'regla_de_menores'), ($1::uuid, 10, 'decision_propia')`, m) // Salud oculta con gasto; Suscripciones oculta sin gasto
		return nil, m
	}},
	{nombre: "menor-solo-no-apta", desglose: "Este mes todavía no registras gastos.|texto", queda: "Este mes te faltan $99.000.", menor: true, sembrar: func(t *testing.T, s *servidorDePrueba) (*cliente, string) {
		m := nuevoMenor(t, s)
		s.movimientoSQL(m, nil, "gasto", 9900000, "2026-11-02", 2)
		return nil, m
	}},
}

// respuestaDelEscenario responde por HTTP si hay cliente (adulta) y con el servicio armado como en producción si no (las cuentas
// de menores todavía no entran por HTTP). Devuelve el cuerpo de la respuesta o el error del servicio.
func respuestaDelEscenario(t *testing.T, s *servidorDePrueba, c *cliente, persona string) func(string) (string, error) {
	t.Helper()
	if c != nil {
		return func(texto string) (string, error) {
			r := c.mensaje(texto)
			if r.Codigo != 200 || r.Cache != "no-store" {
				return "", fmt.Errorf("%q: %d %q %s", texto, r.Codigo, r.Cache, r.Cuerpo)
			}
			return r.Cuerpo, nil
		}
	}
	reloj := &relojtest.Fijo{T: time.Date(2026, 11, 2, 15, 0, 0, 0, time.UTC)}
	reglas, err := interpretacion.ReglasIncluidas()
	if err != nil {
		t.Fatal(err)
	}
	reg := registro.NuevoServicio(pg.NuevoMovimientos(s.pool), reloj).ConInterpretador(interpretacion.NuevoPorReglas(reglas))
	svc := chat.NuevoServicio(chat.Dependencias{Elector: chat.NuevoElectorPorReglas(), Registro: reg, Pulso: presupuestoConCatalogo(s.pool, reloj, reg), Reloj: reloj})
	return func(texto string) (string, error) {
		r, err := svc.Responder(context.Background(), persona, texto)
		if err != nil {
			return "", err
		}
		cuerpo, _ := json.Marshal(r)
		return string(cuerpo), nil
	}
}

// desgloseDe resume la respuesta del desglose como «texto|tipo|total|categoría:centavos,…» (sin total ni filas si el bloque es de texto).
func desgloseDe(t *testing.T, cuerpo string) string {
	t.Helper()
	var d struct {
		Texto  string `json:"texto"`
		Bloque struct {
			Tipo  string      `json:"tipo"`
			Total json.Number `json:"total_centavos"`
			Filas []struct {
				Categoria string      `json:"categoria"`
				Monto     json.Number `json:"monto_centavos"`
			} `json:"filas"`
		} `json:"bloque"`
	}
	if err := json.Unmarshal([]byte(cuerpo), &d); err != nil {
		t.Fatalf("%v: %s", err, cuerpo)
	}
	if d.Bloque.Tipo != "desglose" {
		return d.Texto + "|" + d.Bloque.Tipo
	}
	filas := make([]string, 0, len(d.Bloque.Filas))
	for _, f := range d.Bloque.Filas {
		filas = append(filas, f.Categoria+":"+f.Monto.String())
	}
	return d.Texto + "|desglose|" + d.Bloque.Total.String() + "|" + strings.Join(filas, ",")
}

// Los mismos datos, las mismas preguntas y las respuestas de los once escenarios: el desglose (con sus tres formas de preguntarlo),
// lo que queda del mes y, para una menor, que nada de lo no apto aparece nunca.
func TestIntegracionEscenariosDelChat(t *testing.T) {
	for _, e := range escenariosDeChat {
		t.Run(e.nombre, func(t *testing.T) {
			s := nuevoServidor(t)
			c, p := e.sembrar(t, s)
			responder := respuestaDelEscenario(t, s, c, p)
			for _, m := range preguntasDeLosEscenarios {
				cuerpo, err := responder(m)
				if err != nil {
					// Una menor con un gasto no apto entre sus últimos movimientos recibe el error del servicio, nunca la categoría.
					if !e.menor || m != preguntaUltimos {
						t.Errorf("%q: %v", m, err)
					}
					if strings.Contains(strings.ToLower(err.Error()), "alcohol") {
						t.Errorf("%q: el error nombra una categoría no apta: %v", m, err)
					}
					continue
				}
				var x respuestaDelChat
				if err := json.Unmarshal([]byte(cuerpo), &x); err != nil || x.Texto == "" || len(x.Bloque) == 0 {
					t.Errorf("%q: respuesta sin texto o sin bloque: %s", m, cuerpo)
				}
				if e.menor && (strings.Contains(strings.ToLower(cuerpo), "alcohol") || strings.Contains(strings.ToLower(cuerpo), "tabaco")) {
					t.Errorf("%q: una menor ve una categoría no apta: %s", m, cuerpo)
				}
			}
			for _, m := range preguntasDeLosEscenarios[:3] {
				cuerpo, err := responder(m)
				if err != nil {
					t.Fatalf("%q: %v", m, err)
				}
				if got := desgloseDe(t, cuerpo); got != e.desglose {
					t.Errorf("%q:\n%s\nse esperaba\n%s", m, got, e.desglose)
				}
			}
			cuerpo, err := responder("¿Cuánto me queda este mes?")
			if err != nil {
				t.Fatal(err)
			}
			var x respuestaDelChat
			if err := json.Unmarshal([]byte(cuerpo), &x); err != nil || x.Texto != e.queda {
				t.Errorf("cuánto queda: %q, se esperaba %q (%v)", x.Texto, e.queda, err)
			}
		})
	}
}
