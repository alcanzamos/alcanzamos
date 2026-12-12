//go:build integration

// Pruebas contra PostgreSQL del orden de los últimos movimientos, de los nombres parciales de categoría y de las frases nuevas del
// chat. Solo datos sintéticos. La hora es el 2 de noviembre de 2026 a las 10:00 en Colombia.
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

// Movimientos con la misma fecha y el mismo instante de registro, con el corte de las cinco filas en medio del empate: siempre salen
// las mismas cinco, en el mismo orden (el id más alto primero), no las que el motor encuentre primero. Se guardan en orden contrario
// al que se espera, para que el orden físico de la tabla no dé la respuesta.
func TestChatUltimosMovimientosConEmpatesEnElCorteSiempreSonLosMismos(t *testing.T) {
	formas(t, func(t *testing.T, android bool) {
		s := nuevoServidor(t)
		c := s.nuevaPersona("laura@ejemplo.test", android, true)
		persona := s.personaDe("laura@ejemplo.test")
		insertar := func(id string, monto int64, creado string) {
			s.ejecutar(`INSERT INTO movimiento (id, persona_id, tipo, monto, fecha, medio, categoria_id, creado_en) VALUES ($1::uuid, $2::uuid, 'gasto', $3, '2026-11-02', 'efectivo', $4, $5::timestamptz)`,
				id, persona, monto, alimentacion, creado)
		}
		for i := int64(1); i <= 6; i++ { // el mismo instante: solo el id los distingue
			insertar(fmt.Sprintf("00000000-0000-4000-8000-%012d", i), i*1000, "2026-11-02T10:00:00Z")
		}
		insertar("00000000-0000-4000-8000-000000000099", 9000, "2026-11-02T10:00:01Z") // un segundo después: va primero
		insertar("00000000-0000-4000-8000-000000000000", 100, "2026-11-02T10:00:01Z")  // mismo instante que el anterior, id más bajo
		quiere := []int64{9000, 100, 6000, 5000, 4000}
		for vuelta := 0; vuelta < 3; vuelta++ {
			_, r := c.preguntar(preguntaUltimos)
			if got := montosDeLaLista(t, r.Cuerpo); fmt.Sprint(got) != fmt.Sprint(quiere) {
				t.Fatalf("vuelta %d: %v, se esperaba %v", vuelta, got, quiere)
			}
		}
	})
}

// Un nombre parcial que coincide con una sola categoría responde por esa categoría, también de punta a punta.
func TestChatNombreParcialDeCategoriaDePuntaAPunta(t *testing.T) {
	formas(t, func(t *testing.T, android bool) {
		s := nuevoServidor(t)
		c := s.nuevaPersona("laura@ejemplo.test", android, true)
		c.guardar(registro.Gasto, 65000000, "2026-11-02", arriendoID)
		c.guardar(registro.Gasto, 12000000, "2026-11-01", alimentacion)
		s.presupuestar(s.personaDe("laura@ejemplo.test"), arriendoID, 70000000)
		s.presupuestar(s.personaDe("laura@ejemplo.test"), alimentacion, 30000000)

		for _, texto := range []string{"¿Cuánto me queda en el arriendo?", "cuanto me queda en la vivienda", "CUÁNTO ME QUEDA EN ARRIENDO O CUOTA DE VIVIENDA"} {
			if x, r := c.preguntar(texto); x.Texto != "En Arriendo o cuota de vivienda te quedan $50.000 de $700.000." || !strings.Contains(r.Cuerpo, `"titulo":"Arriendo o cuota de vivienda"`) {
				t.Errorf("%q: %s", texto, r.Cuerpo)
			}
		}
		// Lo que no es una categoría sigue por «registrar», como antes.
		if x, r := c.preguntar("¿Cuánto me queda en vacaciones?"); strings.Contains(x.Texto, "te quedan") || strings.Contains(r.Cuerpo, `"tipo":"cifra"`) {
			t.Errorf("una categoría que no existe: %s", r.Cuerpo)
		}
		// Las dos frases nuevas.
		if x, _ := c.preguntar("cuánto me queda este mes en alimentación"); x.Texto != "En Alimentación te quedan $180.000 de $300.000." {
			t.Errorf("este mes en alimentación: %s", x.Texto)
		}
		x, r := c.preguntar("mis últimos movimientos del mes")
		if x.Texto != "Estos son tus últimos movimientos." || strings.Count(r.Cuerpo, `"categoria"`) != 2 || !strings.Contains(r.Cuerpo, `"tipo":"lista"`) {
			t.Errorf("últimos movimientos del mes: %s", r.Cuerpo)
		}
	})
}

// Un menor con un gasto que no es apto entre los últimos cinco (solo se puede guardar con SQL: el registro no lo admite) recibe la
// lista de lo demás, sin error y sin que se nombre la categoría, y sigue con el siguiente movimiento hasta completar cinco filas.
func TestChatUltimosMovimientosDeUnMenorSaltanLoQueNoEsApto(t *testing.T) {
	s := nuevoServidor(t)
	menor := nuevoMenor(t, s)
	reloj := &relojtest.Fijo{T: time.Date(2026, 11, 2, 15, 0, 0, 0, time.UTC)}
	reglas, err := interpretacion.ReglasIncluidas()
	if err != nil {
		t.Fatal(err)
	}
	reg := registro.NuevoServicio(pg.NuevoMovimientos(s.pool), reloj).ConInterpretador(interpretacion.NuevoPorReglas(reglas))
	svc := chat.NuevoServicio(chat.Dependencias{Elector: chat.NuevoElectorPorReglas(), Registro: reg, Pulso: presupuesto.NuevoServicio(pg.NuevoPresupuestos(s.pool), reloj), Reloj: reloj})
	// Todos de noviembre, del más reciente al más antiguo por la hora de registro: el no apto es el segundo.
	s.ejecutar(`INSERT INTO movimiento (persona_id, tipo, monto, fecha, medio, categoria_id, creado_en) VALUES
		($1::uuid,'gasto',1000,'2026-11-02','efectivo',$2,'2026-11-02T12:00:00Z'), ($1::uuid,'gasto',777000,'2026-11-02','efectivo',2,'2026-11-02T11:00:00Z'),
		($1::uuid,'gasto',3000,'2026-11-02','efectivo',$2,'2026-11-02T10:00:00Z'), ($1::uuid,'gasto',4000,'2026-11-02','efectivo',$2,'2026-11-02T09:00:00Z'),
		($1::uuid,'gasto',5000,'2026-11-02','efectivo',$2,'2026-11-02T08:00:00Z'), ($1::uuid,'gasto',6000,'2026-11-02','efectivo',$2,'2026-11-02T07:00:00Z'),
		($1::uuid,'gasto',7000,'2026-11-02','efectivo',$2,'2026-11-02T06:00:00Z')`, menor, alimentacion)
	r, err := svc.Responder(context.Background(), menor, preguntaUltimos)
	if err != nil {
		t.Fatalf("la lista falló: %v", err)
	}
	cuerpo, _ := json.Marshal(r)
	if got := montosDeLaLista(t, string(cuerpo)); fmt.Sprint(got) != "[1000 3000 4000 5000 6000]" || strings.Contains(strings.ToLower(string(cuerpo)), "alcohol") || strings.Contains(string(cuerpo), "777000") {
		t.Errorf("lista del menor: %s", cuerpo)
	}
}
