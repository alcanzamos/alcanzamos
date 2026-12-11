//go:build integration

// Pruebas de punta a punta de las preguntas guionadas con datos (E14-PPN 4.1.2.6) contra PostgreSQL y el enrutador real: web con
// cookie y Android con Bearer. Solo datos sintéticos. La hora es el 2 de noviembre de 2026 a las 10:00 en Colombia.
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
	"github.com/alcanzamos/alcanzamos/api/src/presupuesto"
	"github.com/alcanzamos/alcanzamos/api/src/registro"
	"github.com/alcanzamos/alcanzamos/api/test/reloj/relojtest"
)

const (
	transporteID = 8
	hogarID      = 6
	arriendoID   = 4
	saludID      = 7
)

type respuestaDelChat struct {
	Texto  string          `json:"texto"`
	Bloque json.RawMessage `json:"bloque"`
	Origen *string         `json:"origen"`
	Accion *struct {
		Texto   string `json:"texto"`
		Destino struct{ Pantalla, Periodo string }
	} `json:"accion"`
	Sugerencias []string `json:"sugerencias"`
}

func (c *cliente) preguntar(texto string) (respuestaDelChat, respuestaHTTP) {
	c.s.t.Helper()
	r := c.mensaje(texto)
	var x respuestaDelChat
	if r.Codigo != 200 || r.Cache != "no-store" || json.Unmarshal([]byte(r.Cuerpo), &x) != nil {
		c.s.t.Fatalf("%q: %d %q %s", texto, r.Codigo, r.Cache, r.Cuerpo)
	}
	return x, r
}

func (s *servidorDePrueba) presupuestar(persona string, categoria int, monto int64) {
	s.t.Helper()
	s.ejecutar(`INSERT INTO presupuesto (persona_id, categoria_id, periodo, monto_asignado) VALUES ($1::uuid, $2, '2026-11-01', $3)`, persona, categoria, monto)
}

// Las tres preguntas exigen sesión (401) y autorización (403) antes de leer nada.
func TestChatConsultasExigenSesionYAutorizacion(t *testing.T) {
	s := nuevoServidor(t)
	for _, p := range []string{preguntaGasto, preguntaUltimos, preguntaCategoria} {
		if r := (&cliente{s: s}).mensaje(p); r.Codigo != 401 {
			t.Errorf("%q sin sesión: %d %s", p, r.Codigo, r.Cuerpo)
		}
		if r := s.nuevaPersona(fmt.Sprintf("a%d@ejemplo.test", len(p)), false, false).mensaje(p); r.Codigo != 403 {
			t.Errorf("%q sin autorizar: %d %s", p, r.Codigo, r.Cuerpo)
		}
	}
}

// Cada persona ve solo lo suyo: el desglose, los últimos movimientos y el presupuesto de una categoría no mezclan lo de otra, y lo
// de otro mes tampoco cuenta.
func TestChatConsultasUsanSoloLosDatosDeLaPersona(t *testing.T) {
	formas(t, func(t *testing.T, android bool) {
		s := nuevoServidor(t)
		laura := s.nuevaPersona("laura@ejemplo.test", android, true)
		otra := s.nuevaPersona("otra@ejemplo.test", android, true)
		laura.guardar(registro.Gasto, 65000000, "2026-11-02", arriendoID)
		laura.guardar(registro.Gasto, 12000000, "2026-11-01", alimentacion)
		laura.guardar(registro.Gasto, 99900000, "2026-10-31", alimentacion) // de otro mes
		laura.guardar(registro.Ingreso, 120000000, "2026-11-01", salario)
		otra.guardar(registro.Gasto, 777000000, "2026-11-02", transporteID)
		s.presupuestar(s.personaDe("laura@ejemplo.test"), alimentacion, 30000000)
		s.presupuestar(s.personaDe("otra@ejemplo.test"), transporteID, 1000000)

		x, r := laura.preguntar(preguntaGasto)
		const bloque = `{"tipo":"desglose","total_centavos":77000000,"filas":[{"categoria":"Arriendo o cuota de vivienda","monto_centavos":65000000},{"categoria":"Alimentación","monto_centavos":12000000}]}`
		if string(x.Bloque) != bloque || x.Texto != "Llevas $770.000 gastados en noviembre. Lo que más pesa es Arriendo o cuota de vivienda." || strings.Contains(r.Cuerpo, "Transporte") ||
			x.Accion == nil || x.Accion.Destino.Pantalla != "movimientos" || x.Accion.Destino.Periodo != "2026-11" || x.Origen == nil || *x.Origen != "Con tus movimientos al 2 de noviembre" {
			t.Errorf("desglose de laura: %s", r.Cuerpo)
		}
		// Del mismo día no hay un orden que probar aquí: la fila más reciente va primero y salen las tres del mes.
		if x, r = laura.preguntar(preguntaUltimos); x.Texto != "Estos son tus últimos movimientos." || strings.Contains(r.Cuerpo, "777000000") || strings.Contains(r.Cuerpo, "99900000") ||
			strings.Count(r.Cuerpo, `"categoria"`) != 3 || !strings.Contains(r.Cuerpo, `"filas":[{"categoria":"Arriendo o cuota de vivienda","tipo":"gasto","fecha":"2026-11-02","fecha_en_palabras":"2 de noviembre","monto_centavos":65000000}`) ||
			!strings.Contains(r.Cuerpo, `{"categoria":"Salario","tipo":"ingreso","fecha":"2026-11-01","fecha_en_palabras":"1 de noviembre","monto_centavos":120000000}`) {
			t.Errorf("últimos de laura: %s", r.Cuerpo)
		}
		if x, r = laura.preguntar(preguntaCategoria); x.Texto != "En Alimentación te quedan $180.000 de $300.000." || strings.Contains(r.Cuerpo, "777000000") ||
			!strings.Contains(r.Cuerpo, `"barra":{"gastado_centavos":12000000,"presupuestado_centavos":30000000}`) || x.Accion.Destino.Pantalla != "presupuesto" {
			t.Errorf("categoría de laura: %s", r.Cuerpo)
		}
		// La otra persona ve lo suyo, y de Alimentación no tiene presupuesto.
		if x, r = otra.preguntar(preguntaGasto); x.Texto != "Llevas $7.770.000 gastados en noviembre. Lo que más pesa es Transporte." || strings.Contains(r.Cuerpo, "Alimentación") {
			t.Errorf("desglose de la otra: %s", r.Cuerpo)
		}
		if x, _ = otra.preguntar(preguntaCategoria); x.Texto != "No tienes presupuesto en Alimentación. Este mes llevas $0." {
			t.Errorf("categoría de la otra: %s", x.Texto)
		}
		if x, _ = otra.preguntar("cuánto me queda en transporte"); x.Texto != "En Transporte llevas $7.770.000, más que los $10.000 que presupuestaste." {
			t.Errorf("transporte superado: %s", x.Texto)
		}
	})
}

// Hogar compartido: lo propio que se comparte con el hogar cuenta (como el pulso y Presupuesto); lo de otra persona del hogar no.
func TestChatConsultasHogarCompartido(t *testing.T) {
	s := nuevoServidor(t)
	laura := s.nuevaPersona("laura@ejemplo.test", false, true)
	s.nuevaPersona("marta@ejemplo.test", true, true)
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
	ins := func(persona, h any, monto int64, cat int) {
		s.ejecutar(`INSERT INTO movimiento (persona_id, hogar_id, tipo, monto, fecha, medio, categoria_id) VALUES ($1::uuid,$2::uuid,'gasto',$3,'2026-11-02','efectivo',$4)`, persona, h, monto, cat)
	}
	ins(l, nil, 1000000, transporteID)
	ins(l, hogar, 30000000, alimentacion) // propio compartido: cuenta
	ins(m, hogar, 999000000, alimentacion)
	ins(m, nil, 888000000, hogarID)
	x, r := laura.preguntar(preguntaGasto)
	if x.Texto != "Llevas $310.000 gastados en noviembre. Lo que más pesa es Alimentación." || strings.Contains(r.Cuerpo, "999000000") || strings.Contains(r.Cuerpo, "888000000") {
		t.Errorf("desglose: %s", r.Cuerpo)
	}
	if _, r = laura.preguntar(preguntaUltimos); strings.Count(r.Cuerpo, `"categoria"`) != 2 || strings.Contains(r.Cuerpo, "999000000") {
		t.Errorf("últimos: %s", r.Cuerpo)
	}
}

// Un mes sin movimientos: el estado vacío aprobado y nada más; sin presupuesto, la categoría dice que llevas $0.
func TestChatConsultasDeUnMesVacio(t *testing.T) {
	s := nuevoServidor(t)
	c := s.nuevaPersona("laura@ejemplo.test", true, true)
	for p, quiere := range map[string]string{preguntaGasto: sinGastos, preguntaUltimos: vacioDelMes} {
		if x, r := c.preguntar(p); x.Texto != quiere || string(x.Bloque) != `{"tipo":"texto"}` || x.Origen != nil || x.Accion != nil || strings.Contains(r.Cuerpo, "no-sabemos") {
			t.Errorf("%q: %s", p, r.Cuerpo)
		}
	}
	// Solo del mes pasado: también está vacío.
	c.guardar(registro.Gasto, 5000, "2026-10-31", alimentacion)
	if x, _ := c.preguntar(preguntaGasto); x.Texto != sinGastos {
		t.Errorf("mes pasado: %s", x.Texto)
	}
}

// Empates entre las categorías de mayor gasto: el orden es siempre el mismo (por nombre) y «Otras» es lo que queda.
func TestChatDesgloseConEmpatesEsDeterminista(t *testing.T) {
	s := nuevoServidor(t)
	c := s.nuevaPersona("laura@ejemplo.test", false, true)
	for _, cat := range []int{transporteID, hogarID, arriendoID, alimentacion, saludID} {
		c.guardar(registro.Gasto, 4000000, "2026-11-02", cat)
	}
	const bloque = `{"tipo":"desglose","total_centavos":20000000,"filas":[{"categoria":"Alimentación","monto_centavos":4000000},{"categoria":"Arriendo o cuota de vivienda","monto_centavos":4000000},` +
		`{"categoria":"Hogar y mantenimiento","monto_centavos":4000000},{"categoria":"Otras","monto_centavos":8000000}]}`
	for i := 0; i < 3; i++ {
		if x, r := c.preguntar(preguntaGasto); string(x.Bloque) != bloque || !strings.HasPrefix(x.Texto, "Llevas $200.000 gastados en noviembre. Lo que más pesa es Alimentación.") {
			t.Fatalf("vuelta %d: %s", i, r.Cuerpo)
		}
	}
}

// Más de cinco movimientos: solo los cinco más recientes, del más nuevo al más viejo, y los del mismo día con el último primero.
func TestChatUltimosMovimientosMaximoCinco(t *testing.T) {
	s := nuevoServidor(t)
	c := s.nuevaPersona("laura@ejemplo.test", false, true)
	for dia := 1; dia <= 7; dia++ {
		c.guardar(registro.Gasto, int64(dia)*1000, fmt.Sprintf("2026-11-%02d", dia), alimentacion)
	}
	c.guardar(registro.Gasto, 9999, "2026-11-02", transporteID)
	_, r := c.preguntar(preguntaUltimos)
	var x struct {
		Bloque struct {
			Filas []struct {
				Fecha string `json:"fecha"`
				Monto int64  `json:"monto_centavos"`
			} `json:"filas"`
		} `json:"bloque"`
	}
	if err := json.Unmarshal([]byte(r.Cuerpo), &x); err != nil || len(x.Bloque.Filas) != 5 {
		t.Fatalf("%v: %s", err, r.Cuerpo)
	}
	for i, quiere := range []int64{7000, 6000, 5000, 4000, 3000} {
		if x.Bloque.Filas[i].Monto != quiere {
			t.Errorf("fila %d: %d, quería %d", i, x.Bloque.Filas[i].Monto, quiere)
		}
	}
}

// La cuenta de un menor (todavía sin acceso por HTTP: las cuentas de menores llegan después): el desglose y los últimos movimientos
// son los suyos; el presupuesto de una categoría sigue el mismo camino que el de un adulto (hoy sin presupuesto en la base, porque la base no admite los de un menor).
func TestChatConsultasEnLaCuentaDeUnMenor(t *testing.T) {
	s := nuevoServidor(t)
	menor := nuevoMenor(t, s)
	reloj := &relojtest.Fijo{T: time.Date(2026, 11, 2, 15, 0, 0, 0, time.UTC)}
	reglas, err := interpretacion.ReglasIncluidas()
	if err != nil {
		t.Fatal(err)
	}
	reg := registro.NuevoServicio(pg.NuevoMovimientos(s.pool), reloj).ConInterpretador(interpretacion.NuevoPorReglas(reglas))
	svc := chat.NuevoServicio(chat.Dependencias{Elector: chat.NuevoElectorPorReglas(), Registro: reg, Pulso: presupuesto.NuevoServicio(pg.NuevoPresupuestos(s.pool), reloj).ConCatalogo(reg), Reloj: reloj})
	s.ejecutar(`INSERT INTO movimiento (persona_id, tipo, monto, fecha, medio, categoria_id) VALUES ($1::uuid,'ingreso',5000000,'2026-11-01','efectivo',$2), ($1::uuid,'gasto',1500000,'2026-11-02','efectivo',$3)`, menor, 21, alimentacion)
	responder := func(texto string) string {
		r, err := svc.Responder(context.Background(), menor, texto)
		if err != nil {
			t.Fatalf("%q: %v", texto, err)
		}
		cuerpo, _ := json.Marshal(r)
		return string(cuerpo)
	}
	if r := responder(preguntaGasto); !strings.Contains(r, "Llevas $15.000 gastados en noviembre. Lo que más pesa es Alimentación.") {
		t.Errorf("desglose: %s", r)
	}
	if r := responder(preguntaUltimos); !strings.Contains(r, "Estos son tus últimos movimientos.") || !strings.Contains(r, "Mesada") {
		t.Errorf("últimos: %s", r)
	}
	// RN-011: lo que no es apto para un menor no aparece nunca. Preguntar por ello se responde como por una categoría que no existe.
	noExiste := responder("¿Cuánto me queda en vacaciones?")
	for _, p := range []string{"¿Cuánto me queda en bebidas alcohólicas y tabaco?", "cuanto me queda en el tabaco y bebidas alcoholicas"} {
		if r := responder(p); strings.Contains(strings.ToLower(r), "alcohol") || strings.Contains(r, "No tienes presupuesto") || r != noExiste {
			t.Errorf("%q: %s\nse esperaba lo mismo que para una categoría que no existe:\n%s", p, r, noExiste)
		}
	}
	for _, p := range []string{preguntaGasto, preguntaUltimos, "cuanto me queda en alimentacion"} {
		if r := responder(p); strings.Contains(strings.ToLower(r), "alcohol") || strings.Contains(strings.ToLower(r), "tabaco") {
			t.Errorf("%q nombra una categoría no apta: %s", p, r)
		}
	}
	r := responder(preguntaCategoria)
	if !strings.Contains(r, `"texto":"No tienes presupuesto en Alimentación. Este mes llevas $15.000."`) || strings.Contains(r, "Tu plata este mes") || strings.Contains(r, "barra") {
		t.Errorf("categoría: %s", r)
	}
}
