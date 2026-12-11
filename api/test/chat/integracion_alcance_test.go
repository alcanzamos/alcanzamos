//go:build integration

package chat_test

import (
	"context"
	"encoding/json"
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

// servicioConReloj arma el chat real sobre PostgreSQL con un reloj que la prueba mueve.
func servicioConReloj(t *testing.T, s *servidorDePrueba, reloj *relojtest.Fijo) func(persona, texto string) string {
	t.Helper()
	reglas, err := interpretacion.ReglasIncluidas()
	if err != nil {
		t.Fatal(err)
	}
	reg := registro.NuevoServicio(pg.NuevoMovimientos(s.pool), reloj).ConInterpretador(interpretacion.NuevoPorReglas(reglas))
	svc := chat.NuevoServicio(chat.Dependencias{Elector: chat.NuevoElectorPorReglas(), Registro: reg,
		Pulso: presupuesto.NuevoServicio(pg.NuevoPresupuestos(s.pool), reloj).ConCatalogo(reg), Reloj: reloj})
	return func(persona, texto string) string {
		r, err := svc.Responder(context.Background(), persona, texto)
		if err != nil {
			t.Fatalf("%q: %v", texto, err)
		}
		b, _ := json.Marshal(r)
		return string(b)
	}
}

func (s *servidorDePrueba) movimientoSQL(persona string, hogar any, tipo string, monto int64, fecha string, categoria int) {
	s.t.Helper()
	s.ejecutar(`INSERT INTO movimiento (persona_id, hogar_id, tipo, monto, fecha, medio, categoria_id) VALUES ($1::uuid,$2::uuid,$3,$4,$5::date,'efectivo',$6)`,
		persona, hogar, tipo, monto, fecha, categoria)
}

// Mes en curso: el corte de mes es el de Colombia (UTC−5) en las tres preguntas y en el detalle del pulso.
func TestChatConsultasCortanElMesEnHoraDeColombia(t *testing.T) {
	s := nuevoServidor(t)
	s.nuevaPersona("laura@ejemplo.test", false, true)
	l := s.personaDe("laura@ejemplo.test")
	reloj := &relojtest.Fijo{T: time.Date(2026, 12, 1, 4, 59, 0, 0, time.UTC)} // 30 de noviembre, 23:59 en Colombia
	responder := servicioConReloj(t, s, reloj)
	s.movimientoSQL(l, nil, "gasto", 1000000, "2026-11-30", alimentacion)
	s.movimientoSQL(l, nil, "gasto", 2000000, "2026-12-01", transporteID)
	s.movimientoSQL(l, nil, "gasto", 700000, "2026-10-31", hogarID)
	if r := responder(l, preguntaGasto); !strings.Contains(r, `"texto":"Llevas $10.000 gastados en noviembre. Lo que más pesa es Alimentación."`) ||
		!strings.Contains(r, `"origen":"Con tus movimientos al 30 de noviembre"`) || !strings.Contains(r, `"periodo":"2026-11"`) {
		t.Errorf("desglose del 30 de noviembre: %s", r)
	}
	if r := responder(l, preguntaUltimos); strings.Count(r, `"categoria"`) != 1 || !strings.Contains(r, `"fecha":"2026-11-30"`) {
		t.Errorf("últimos del 30 de noviembre: %s", r)
	}
	reloj.T = time.Date(2026, 12, 1, 5, 0, 0, 0, time.UTC) // 1 de diciembre, 00:00 en Colombia
	if r := responder(l, preguntaGasto); !strings.Contains(r, `"texto":"Llevas $20.000 gastados en diciembre. Lo que más pesa es Transporte."`) ||
		!strings.Contains(r, `"origen":"Con tus movimientos al 1 de diciembre"`) || !strings.Contains(r, `"periodo":"2026-12"`) {
		t.Errorf("desglose del 1 de diciembre: %s", r)
	}
	if r := responder(l, preguntaQueda); !strings.Contains(r, `"detalle":"Cuenta lo que entró y salió en diciembre. No incluye lo que tenías antes."`) {
		t.Errorf("detalle del pulso: %s", r)
	}
}

// Alcance: un presupuesto compartido con el hogar (hogar_id) no es un presupuesto propio; una categoría que la persona ocultó
// sigue contando en el desglose (es plata gastada) pero no se responde como «presupuesto de una categoría».
func TestChatConsultasSinPresupuestosDelHogarYConCategoriasOcultas(t *testing.T) {
	s := nuevoServidor(t)
	laura := s.nuevaPersona("laura@ejemplo.test", false, true)
	s.nuevaPersona("marta@ejemplo.test", true, true)
	l, m := s.personaDe("laura@ejemplo.test"), s.personaDe("marta@ejemplo.test")
	ctx := context.Background()
	tx, err := s.pool.Begin(ctx)
	if err != nil {
		t.Fatal(err)
	}
	var hogar string
	if err := tx.QueryRow(ctx, `INSERT INTO hogar (nombre, creado_en, administrador_id) VALUES ('Casa', '2026-11-01', $1::uuid) RETURNING id::text`, l).Scan(&hogar); err != nil {
		t.Fatal(err)
	}
	if _, err := tx.Exec(ctx, `INSERT INTO miembro_hogar (persona_id, hogar_id) VALUES ($1::uuid,$3::uuid), ($2::uuid,$3::uuid)`, l, m, hogar); err != nil {
		t.Fatal(err)
	}
	if err := tx.Commit(ctx); err != nil {
		t.Fatal(err)
	}
	s.ejecutar(`INSERT INTO presupuesto (persona_id, hogar_id, categoria_id, periodo, monto_asignado) VALUES (NULL, $1::uuid, $2, '2026-11-01', 5000000)`, hogar, alimentacion)
	s.ejecutar(`INSERT INTO ocultamiento_categoria (persona_id, categoria_id) VALUES ($1::uuid, $2)`, l, saludID)
	laura.guardar(registro.Gasto, 1300000, "2026-11-02", alimentacion)
	s.movimientoSQL(l, nil, "gasto", 500000, "2026-11-01", saludID)
	if x, r := laura.preguntar(preguntaCategoria); x.Texto != "No tienes presupuesto en Alimentación. Este mes llevas $13.000." || strings.Contains(r.Cuerpo, "5000000") {
		t.Errorf("presupuesto del hogar: %s", r.Cuerpo)
	}
	if x, r := laura.preguntar(preguntaGasto); x.Texto != "Llevas $18.000 gastados en noviembre. Lo que más pesa es Alimentación." || !strings.Contains(r.Cuerpo, `"categoria":"Salud"`) {
		t.Errorf("desglose con categoría oculta: %s", r.Cuerpo)
	}
	if x, _ := laura.preguntar("cuánto me queda en salud"); strings.HasPrefix(x.Texto, "No tienes presupuesto") || strings.HasPrefix(x.Texto, "En Salud") {
		t.Errorf("categoría oculta respondida como presupuesto: %s", x.Texto)
	}
}

// Un mes con ingresos y sin gastos no es «Todavía no hay movimientos»: la persona sí registró movimientos. Responde el texto propio del desglose, haya o no ingresos.
func TestChatDesgloseConSoloIngresosNoDiceQueNoHayMovimientos(t *testing.T) {
	s := nuevoServidor(t)
	c := s.nuevaPersona("pedro@ejemplo.test", true, true)
	c.guardar(registro.Ingreso, 5000000, "2026-11-02", salario)
	if x, r := c.preguntar(preguntaGasto); x.Texto != sinGastos || string(x.Bloque) != `{"tipo":"texto"}` || x.Origen != nil || x.Accion != nil {
		t.Errorf("con un ingreso del mes y sin gastos: %s", r.Cuerpo)
	}
}
