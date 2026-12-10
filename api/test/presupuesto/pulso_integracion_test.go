//go:build integration

package presupuesto_test

import (
	"context"
	"encoding/json"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/alcanzamos/alcanzamos/api/src/pg"
	"github.com/alcanzamos/alcanzamos/api/src/presupuesto"
	"github.com/alcanzamos/alcanzamos/api/src/registro"
)

type pulsoLeido struct {
	Periodo        string      `json:"periodo"`
	Ingresos       json.Number `json:"ingresos_centavos"`
	Gastado        json.Number `json:"gastado_centavos"`
	PorGastar      json.Number `json:"por_gastar_centavos"`
	Faltan         json.Number `json:"faltan_centavos"`
	Quedan         json.Number `json:"quedan_centavos"`
	Estado         string      `json:"estado"`
	ConPresupuesto bool        `json:"con_presupuesto"`
}

// resumen: «ingresos gastado porGastar faltan quedan estado conPresupuesto».
func (p pulsoLeido) resumen() string {
	return strings.Join([]string{p.Periodo, p.Ingresos.String(), p.Gastado.String(), p.PorGastar.String(), p.Faltan.String(), p.Quedan.String(), p.Estado}, " ") +
		map[bool]string{true: " con", false: " sin"}[p.ConPresupuesto]
}

// El pulso por HTTP, con la cookie y con Bearer: ingresos registrados del mes menos gastado menos por gastar; lo esperado,
// lo de otro mes, los aportes a metas y lo de otra persona del mismo hogar no cuentan (D-091, RN-013); un presupuesto
// compartido con el hogar tampoco (solo los propios, E12-DOO 5.4); lo propio sí, aunque el movimiento sea del hogar.
func TestIntegracionPulsoDelMes(t *testing.T) {
	formas(t, func(t *testing.T, android bool) {
		s := nuevoServidor(t)
		c := s.nuevaPersona("laura@ejemplo.test", android, true)
		otra := s.nuevaPersona("otra@ejemplo.test", android, true)
		c.registrar(registro.Ingreso, 120000000, "2026-11-01", salario, "")
		c.registrar(registro.Ingreso, 99900000, "2026-10-31", salario, "")
		c.registrar(registro.Gasto, 12000000, "2026-11-02", alimentacion, "")
		c.registrar(registro.Gasto, 4000000, "2026-11-02", transporte, "")
		c.registrar(registro.Gasto, 69000000, "2026-10-30", arriendo, "")
		otra.registrar(registro.Ingreso, 777000000, "2026-11-01", salario, "")
		otra.registrar(registro.Gasto, 555000000, "2026-11-02", alimentacion, "")
		var meta string
		if err := s.pool.QueryRow(context.Background(), `INSERT INTO meta (persona_id, nombre, monto_objetivo) VALUES ($1::uuid, 'Viaje', 100000000) RETURNING id::text`, c.persona).Scan(&meta); err != nil {
			t.Fatal(err)
		}
		s.ejecutar(`INSERT INTO movimiento (persona_id, tipo, monto, fecha, medio, meta_id, sentido) VALUES ($1::uuid, 'aporte', 7000000, '2026-11-02', 'efectivo', $2::uuid, 'entrada')`, c.persona, meta)
		hogarID := s.nuevoHogar(c.persona)
		s.ejecutar(`INSERT INTO presupuesto (persona_id, hogar_id, categoria_id, periodo, monto_asignado) VALUES
			($1::uuid, NULL, $3, '2026-11-01', 30000000), ($1::uuid, NULL, $4, '2026-11-01', 3000000), ($1::uuid, $2::uuid, $5, '2026-11-01', 90000000)`,
			c.persona, hogarID, alimentacion, transporte, educacion)
		s.ejecutar(`INSERT INTO presupuesto (persona_id, categoria_id, periodo, monto_asignado) VALUES ($1::uuid, $2, '2026-11-01', 8000000)`, otra.persona, educacion)

		p := leerJSON[pulsoLeido](t, c.llamar("GET", "/api/v1/pulso", ""))
		// Alimentación 30.000.000−12.000.000 = 18.000.000; Transporte pasado: 0; Educación compartida: no cuenta.
		if got := p.resumen(); got != "2026-11 120000000 16000000 18000000 0 86000000 quedan con" {
			t.Errorf("pulso: %s", got)
		}
		// Otra persona ve lo suyo: 777.000.000 − 555.000.000 − 8.000.000 de Educación.
		if got := leerJSON[pulsoLeido](t, otra.llamar("GET", "/api/v1/pulso", "")).resumen(); got != "2026-11 777000000 555000000 8000000 0 214000000 quedan con" {
			t.Errorf("otra persona: %s", got)
		}
	})
}

func TestIntegracionPulsoConFaltante(t *testing.T) {
	s := nuevoServidor(t)
	c := s.nuevaPersona("laura@ejemplo.test", false, true)
	c.registrar(registro.Ingreso, 120000000, "2026-11-01", salario, "")
	c.registrar(registro.Gasto, 85000000, "2026-11-02", arriendo, "")
	s.ejecutar(`INSERT INTO presupuesto (persona_id, categoria_id, periodo, monto_asignado) VALUES ($1::uuid, $2, '2026-11-01', 60000000)`, c.persona, alimentacion)
	if got := leerJSON[pulsoLeido](t, c.llamar("GET", "/api/v1/pulso", "")).resumen(); got != "2026-11 120000000 85000000 60000000 25000000 0 faltan con" {
		t.Errorf("pulso: %s", got)
	}
}

// E14-PPA 4.1.2.2: la cuenta de un menor es lo que le entró menos lo que gastó, sin presupuesto y sin error.
func TestIntegracionPulsoDeUnMenor(t *testing.T) {
	s := nuevoServidor(t)
	menor := s.nuevoMenor()
	s.ejecutar(`INSERT INTO movimiento (persona_id, tipo, monto, fecha, medio, categoria_id) VALUES ($1::uuid, 'ingreso', 5000000, '2026-11-01', 'efectivo', $2), ($1::uuid, 'gasto', 1500000, '2026-11-02', 'efectivo', $3)`,
		menor, 21, alimentacion)
	p, err := presupuesto.NuevoServicio(pg.NuevoPresupuestos(s.pool), s.reloj).Pulso(context.Background(), menor)
	if err != nil || p.Ingresos.Int64() != 5000000 || p.Gastado.Int64() != 1500000 || p.PorGastar.Sign() != 0 || p.Quedan.Int64() != 3500000 || p.ConPresupuesto {
		t.Errorf("%+v, %v", p, err)
	}
	const nadie = "0192f3c4-0000-7000-8000-0000000000ff"
	if _, err := presupuesto.NuevoServicio(pg.NuevoPresupuestos(s.pool), s.reloj).Pulso(context.Background(), nadie); err != registro.ErrSinCuenta {
		t.Errorf("cuenta borrada: %v", err)
	}
}

func TestIntegracionPulsoSinSesionYSinAutorizar(t *testing.T) {
	s := nuevoServidor(t)
	sin := s.nuevaPersona("sin@ejemplo.test", false, false)
	if r := sin.llamar("GET", "/api/v1/pulso", ""); r.Codigo != 403 || r.Cuerpo != `{"error":"autorizacion_pendiente"}` {
		t.Errorf("sin autorizar: %d %s", r.Codigo, r.Cuerpo)
	}
	rr := httptest.NewRecorder()
	s.h.ServeHTTP(rr, httptest.NewRequest("GET", "/api/v1/pulso", nil))
	if rr.Code != 401 || strings.TrimSpace(rr.Body.String()) != `{"error":"sin_sesion"}` {
		t.Errorf("sin sesión: %d %s", rr.Code, rr.Body)
	}
}
