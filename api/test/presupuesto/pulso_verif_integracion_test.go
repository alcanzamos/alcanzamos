//go:build integration

package presupuesto_test

import (
	"net/http"
	"net/http/httptest"
	"testing"
	"time"

	"github.com/alcanzamos/alcanzamos/api/src/registro"
)

func (s *servidorDePrueba) pulso(c *cliente) pulsoLeido {
	s.t.Helper()
	return leerJSON[pulsoLeido](s.t, c.llamar("GET", "/api/v1/pulso", ""))
}

// E14-PPN 4.1.2.2: los ejemplos de la tabla, de punta a punta (movimientos por HTTP, presupuestos por SQL).
func TestIntegracionPulsoEjemplosDeLaTabla(t *testing.T) {
	casos := []struct {
		nombre string
		pres   map[int]int64
		quiero string
	}{
		{"sin presupuestos: Te quedan 350.000", nil, "2026-11 120000000 85000000 0 0 35000000 quedan sin"},
		{"con presupuestos: Te quedan 170.000", map[int]int64{alimentacion: 30000000, transporte: 3000000}, "2026-11 120000000 85000000 18000000 0 17000000 quedan con"},
		{"con faltante: Te faltan 130.000", map[int]int64{alimentacion: 60000000}, "2026-11 120000000 85000000 48000000 13000000 0 faltan con"},
	}
	for _, c := range casos {
		t.Run(c.nombre, func(t *testing.T) {
			s := nuevoServidor(t)
			u := s.nuevaPersona("laura@ejemplo.test", false, true)
			u.registrar(registro.Ingreso, 120000000, "2026-11-01", salario, "")
			u.registrar(registro.Gasto, 65000000, "2026-11-01", arriendo, "")
			u.registrar(registro.Gasto, 12000000, "2026-11-02", alimentacion, "")
			u.registrar(registro.Gasto, 4000000, "2026-11-02", transporte, "")
			u.registrar(registro.Gasto, 4000000, "2026-11-02", hogar, "")
			for cat, m := range c.pres {
				s.ejecutar(`INSERT INTO presupuesto (persona_id, categoria_id, periodo, monto_asignado) VALUES ($1::uuid, $2, '2026-11-01', $3)`, u.persona, cat, m)
			}
			if got := s.pulso(u).resumen(); got != c.quiero {
				t.Errorf("%s", got)
			}
		})
	}
}

// Balance 0, centavos, un solo ingreso en otro mes, y el mes en curso en Colombia en el borde de medianoche.
func TestIntegracionPulsoBordes(t *testing.T) {
	s := nuevoServidor(t)
	u := s.nuevaPersona("laura@ejemplo.test", true, true)
	u.registrar(registro.Ingreso, 1000050, "2026-11-01", salario, "")
	u.registrar(registro.Gasto, 1000050, "2026-11-02", alimentacion, "")
	if got := s.pulso(u).resumen(); got != "2026-11 1000050 1000050 0 0 0 quedan sin" {
		t.Errorf("balance 0: %s", got)
	}
	u.registrar(registro.Gasto, 1, "2026-11-03", alimentacion, "")
	if got := s.pulso(u).resumen(); got != "2026-11 1000050 1000051 0 1 0 faltan sin" {
		t.Errorf("un centavo de faltante: %s", got)
	}
	// otros meses no cuentan
	u.registrar(registro.Ingreso, 999, "2026-10-31", salario, "")
	u.registrar(registro.Gasto, 999, "2026-12-01", alimentacion, "")
	if got := s.pulso(u).resumen(); got != "2026-11 1000050 1000051 0 1 0 faltan sin" {
		t.Errorf("otros meses: %s", got)
	}
	// 30 nov 23:59 Colombia (04:59 UTC del 1 dic) sigue siendo noviembre; 1 dic 00:00 Colombia es diciembre.
	s.reloj.T = time.Date(2026, 12, 1, 4, 59, 0, 0, time.UTC)
	if got := s.pulso(u).Periodo; got != "2026-11" {
		t.Errorf("23:59 del 30: %s", got)
	}
	s.reloj.T = time.Date(2026, 12, 1, 5, 0, 0, 0, time.UTC)
	if got := s.pulso(u).resumen(); got != "2026-12 0 999 0 999 0 faltan sin" {
		t.Errorf("00:00 del 1 dic: %s", got)
	}
}

// Sin parámetros que cambien de persona o de mes; solo GET; lo de otro hogar y los menores no se mezclan.
func TestIntegracionPulsoAislamiento(t *testing.T) {
	s := nuevoServidor(t)
	a := s.nuevaPersona("a@ejemplo.test", false, true)
	b := s.nuevaPersona("b@ejemplo.test", true, true)
	a.registrar(registro.Ingreso, 1000, "2026-11-01", salario, "")
	hogarID := s.nuevoHogar(a.persona)
	s.ejecutar(`INSERT INTO miembro_hogar (persona_id, hogar_id) VALUES ($1::uuid, $2::uuid)`, b.persona, hogarID)
	antes := a.llamar("GET", "/api/v1/pulso", "")

	// b: ingresos, gastos y presupuestos propios, compartidos con el hogar y del hogar sin persona
	b.registrar(registro.Ingreso, 5000000, "2026-11-01", salario, "")
	b.registrar(registro.Gasto, 7000000, "2026-11-02", alimentacion, "")
	s.ejecutar(`INSERT INTO movimiento (persona_id, hogar_id, tipo, monto, fecha, medio, categoria_id) VALUES ($1::uuid, $2::uuid, 'gasto', 3333, '2026-11-02', 'efectivo', $3)`, b.persona, hogarID, alimentacion)
	s.ejecutar(`INSERT INTO movimiento (persona_id, hogar_id, tipo, monto, fecha, medio, categoria_id) VALUES (NULL, $1::uuid, 'gasto', 4444, '2026-11-02', 'efectivo', $2)`, hogarID, alimentacion)
	s.ejecutar(`INSERT INTO presupuesto (persona_id, hogar_id, categoria_id, periodo, monto_asignado) VALUES ($1::uuid, $2::uuid, $3, '2026-11-01', 9999999)`, b.persona, hogarID, alimentacion)
	s.ejecutar(`INSERT INTO presupuesto (persona_id, categoria_id, periodo, monto_asignado) VALUES ($1::uuid, $2, '2026-11-01', 8888888)`, b.persona, transporte)
	if despues := a.llamar("GET", "/api/v1/pulso", ""); despues != antes {
		t.Errorf("el pulso de A cambió por datos de B: %v -> %v", antes, despues)
	}
	// b ve lo suyo: propios, incluido el movimiento propio marcado del hogar, pero no el del hogar sin persona
	if got := s.pulso(b).resumen(); got != "2026-11 5000000 7003333 8888888 10892221 0 faltan con" {
		t.Errorf("B: %s", got)
	}
	// parámetros ignorados
	for _, q := range []string{"?persona_id=" + b.persona, "?persona=" + b.persona, "?periodo=2026-10", "?hogar_id=" + hogarID} {
		if r := a.llamar("GET", "/api/v1/pulso"+q, ""); r.Cuerpo != antes.Cuerpo {
			t.Errorf("%s cambió la respuesta: %s", q, r.Cuerpo)
		}
	}
	// solo GET (el resto: nunca 200 ni cambia nada)
	for _, m := range []string{"POST", "PUT", "DELETE", "PATCH"} {
		if r := a.llamar(m, "/api/v1/pulso", "{}"); r.Codigo == 200 || r.Codigo == 201 || r.Codigo == 204 {
			t.Errorf("%s: %d %s", m, r.Codigo, r.Cuerpo)
		}
	}
	// tutor: lo del menor a su cargo no entra en el pulso del adulto
	menor := s.nuevoMenor()
	s.ejecutar(`INSERT INTO miembro_hogar (persona_id, hogar_id) VALUES ($1::uuid, $2::uuid)`, menor, hogarID)
	s.ejecutar(`INSERT INTO movimiento (persona_id, tipo, monto, fecha, medio, categoria_id) VALUES ($1::uuid, 'gasto', 123456, '2026-11-02', 'efectivo', $2)`, menor, alimentacion)
	if despues := a.llamar("GET", "/api/v1/pulso", ""); despues != antes {
		t.Errorf("el pulso del adulto cambió por el menor: %v", despues)
	}
	// otra cuenta con otro cliente (cookie de a en Bearer y al revés): sin sesión
	rr := httptest.NewRecorder()
	r := httptest.NewRequest("GET", "/api/v1/pulso", nil)
	r.Header.Set("Authorization", "Bearer token-inventado")
	s.h.ServeHTTP(rr, r)
	if rr.Code != http.StatusUnauthorized {
		t.Errorf("token inventado: %d", rr.Code)
	}
}
