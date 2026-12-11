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
	"github.com/alcanzamos/alcanzamos/api/src/seguridad"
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
	ConMovimientos bool        `json:"con_movimientos"`
	Categorias     []struct {
		Nombre  string      `json:"nombre"`
		Gastado json.Number `json:"gastado_centavos"`
		Otras   bool        `json:"otras"`
	} `json:"categorias"`
}

// desglose resume las categorías como «Nombre:monto» y «Otras:monto*».
func (p pulsoLeido) desglose() string {
	var partes []string
	for _, c := range p.Categorias {
		parte := c.Nombre + ":" + c.Gastado.String()
		if c.Otras {
			parte += "*"
		}
		partes = append(partes, parte)
	}
	return strings.Join(partes, " ")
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
	servicio := presupuesto.NuevoServicio(pg.NuevoPresupuestos(s.pool), s.reloj).ConCatalogo(registro.NuevoServicio(pg.NuevoMovimientos(s.pool), s.reloj))
	p, err := servicio.Pulso(context.Background(), menor)
	if err != nil || p.Ingresos.Int64() != 5000000 || p.Gastado.Int64() != 1500000 || p.PorGastar.Sign() != 0 || p.Quedan.Int64() != 3500000 || p.ConPresupuesto {
		t.Errorf("%+v, %v", p, err)
	}
	const nadie = "0192f3c4-0000-7000-8000-0000000000ff"
	if _, err := servicio.Pulso(context.Background(), nadie); err != registro.ErrSinCuenta {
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

// Las categorías del pulso son solo de lo propio: los movimientos de la persona, también los que comparte con el hogar, del mes de hoy
// en Colombia, de dos personas distintas y del mismo hogar sin mezclarse; lo de otro mes, un ingreso, un aporte y un movimiento del
// hogar sin persona no cuentan. Tres categorías más «Otras» como máximo, por gasto.
func TestIntegracionPulsoCategoriasSoloDeLoPropio(t *testing.T) {
	formas(t, func(t *testing.T, android bool) {
		s := nuevoServidor(t)
		c := s.nuevaPersona("laura@ejemplo.test", android, true)
		otra := s.nuevaPersona("otra@ejemplo.test", android, true)
		c.registrar(registro.Ingreso, 120000000, "2026-11-01", salario, "")
		c.registrar(registro.Gasto, 65000000, "2026-11-01", arriendo, "")
		c.registrar(registro.Gasto, 12000000, "2026-11-02", alimentacion, "")
		c.registrar(registro.Gasto, 4000000, "2026-11-02", hogar, "")
		c.registrar(registro.Gasto, 3000000, "2026-11-02", transporte, "")
		c.registrar(registro.Gasto, 1000000, "2026-11-02", servicios, "")
		c.registrar(registro.Gasto, 777000000, "2026-10-30", recreacion, "") // otro mes
		otra.registrar(registro.Gasto, 555000000, "2026-11-02", alimentacion, "")
		hogarID := s.nuevoHogar(c.persona)
		s.ejecutar(`INSERT INTO miembro_hogar (persona_id, hogar_id) VALUES ($1::uuid, $2::uuid)`, otra.persona, hogarID)
		// Lo propio que se comparte con el hogar cuenta (en la cuenta de quien lo registró); lo del hogar sin persona, no, ni lo de la otra
		// persona del hogar en la cuenta de Laura.
		s.ejecutar(`INSERT INTO movimiento (persona_id, hogar_id, tipo, monto, fecha, medio, categoria_id) VALUES
			($1::uuid, $2::uuid, 'gasto', 2000000, '2026-11-02', 'efectivo', $3),
			(NULL, $2::uuid, 'gasto', 999000000, '2026-11-02', 'efectivo', $3),
			($4::uuid, $2::uuid, 'gasto', 888000000, '2026-11-02', 'efectivo', $3)`, c.persona, hogarID, arriendo, otra.persona)
		var meta string
		if err := s.pool.QueryRow(context.Background(), `INSERT INTO meta (persona_id, nombre, monto_objetivo) VALUES ($1::uuid, 'Viaje', 100000000) RETURNING id::text`, c.persona).Scan(&meta); err != nil {
			t.Fatal(err)
		}
		s.ejecutar(`INSERT INTO movimiento (persona_id, tipo, monto, fecha, medio, meta_id, sentido) VALUES ($1::uuid, 'aporte', 70000000, '2026-11-02', 'efectivo', $2::uuid, 'entrada')`, c.persona, meta)

		p := s.pulso(c)
		if got := p.desglose(); got != "Arriendo o cuota de vivienda:67000000 Alimentación:12000000 Hogar y mantenimiento:4000000 Otras:4000000*" || !p.ConMovimientos {
			t.Errorf("laura: %s (con movimientos %v)", got, p.ConMovimientos)
		}
		if got := s.pulso(otra); got.desglose() != "Arriendo o cuota de vivienda:888000000 Alimentación:555000000" || !got.ConMovimientos {
			t.Errorf("otra: %s", got.desglose())
		}
	})
}

// Un mes sin movimientos: `categorias` es `[]` y `con_movimientos` es `false`; con un solo ingreso, `con_movimientos` es `true` y sigue sin
// categorías; lo de otro mes no cuenta.
func TestIntegracionPulsoSinMovimientosYConSoloIngresos(t *testing.T) {
	s := nuevoServidor(t)
	c := s.nuevaPersona("laura@ejemplo.test", false, true)
	r := c.llamar("GET", "/api/v1/pulso", "")
	if !strings.HasSuffix(r.Cuerpo, `"con_movimientos":false,"categorias":[]}`) {
		t.Errorf("mes vacío: %s", r.Cuerpo)
	}
	c.registrar(registro.Gasto, 5000, "2026-10-31", alimentacion, "")
	if p := s.pulso(c); p.ConMovimientos || len(p.Categorias) != 0 {
		t.Errorf("solo otro mes: %+v", p)
	}
	c.registrar(registro.Ingreso, 120000000, "2026-11-01", salario, "")
	if r := c.llamar("GET", "/api/v1/pulso", ""); !strings.HasSuffix(r.Cuerpo, `"con_movimientos":true,"categorias":[]}`) {
		t.Errorf("solo un ingreso: %s", r.Cuerpo)
	}
}

// RN-011: el pulso de un menor nunca incluye una categoría no apta, ni siquiera si la base trae un gasto en ella (no lo admite el
// registro, pero la lectura no lo supone); sí incluye la que el menor ocultó y tiene gasto. Va contra el servicio con la base y el
// catálogo del registro, porque una cuenta de menor todavía no inicia sesión (I11).
func TestIntegracionPulsoDeUnMenorNuncaTraeUnaCategoriaNoApta(t *testing.T) {
	s := nuevoServidor(t)
	menor := s.nuevoMenor()
	s.ejecutar(`INSERT INTO movimiento (persona_id, tipo, monto, fecha, medio, categoria_id) VALUES
		($1::uuid, 'ingreso', 5000000, '2026-11-01', 'efectivo', 21),
		($1::uuid, 'gasto', 99000000, '2026-11-02', 'efectivo', 2),
		($1::uuid, 'gasto', 1500000, '2026-11-02', 'efectivo', $2),
		($1::uuid, 'gasto', 900000, '2026-11-02', 'efectivo', $3),
		($1::uuid, 'gasto', 800000, '2026-11-02', 'efectivo', $4),
		($1::uuid, 'gasto', 700000, '2026-11-02', 'efectivo', $5)`, menor, alimentacion, transporte, hogar, servicios)
	s.ejecutar(`INSERT INTO ocultamiento_categoria (persona_id, categoria_id) VALUES ($1::uuid, $2)`, menor, transporte)
	servicio := presupuesto.NuevoServicio(pg.NuevoPresupuestos(s.pool), s.reloj).ConCatalogo(registro.NuevoServicio(pg.NuevoMovimientos(s.pool), s.reloj))
	p, err := servicio.Pulso(context.Background(), menor)
	if err != nil {
		t.Fatal(err)
	}
	j, _ := json.Marshal(p)
	var leido pulsoLeido
	if err := json.Unmarshal(j, &leido); err != nil {
		t.Fatal(err)
	}
	if got := leido.desglose(); got != "Alimentación:1500000 Transporte:900000 Hogar y mantenimiento:800000 Otras:700000*" || !leido.ConMovimientos {
		t.Errorf("menor: %s", got)
	}
	if strings.Contains(strings.ToLower(string(j)), "alcohol") {
		t.Errorf("el pulso del menor nombra una categoría no apta: %s", j)
	}
	// Una persona adulta, en cambio, ve todo el catálogo.
	adulta := s.nuevaPersona("laura@ejemplo.test", false, true)
	s.ejecutar(`INSERT INTO movimiento (persona_id, tipo, monto, fecha, medio, categoria_id) VALUES ($1::uuid, 'gasto', 99000000, '2026-11-02', 'efectivo', 2)`, adulta.persona)
	if got := s.pulso(adulta).desglose(); got != "Bebidas alcohólicas y tabaco:99000000" {
		t.Errorf("adulta: %s", got)
	}
}

// Una cuenta de menor todavía no entra a la API con sesión: el pulso le responde 403 y no entrega datos.
func TestIntegracionPulsoNoEntregaNadaAUnaSesionDeMenor(t *testing.T) {
	s := nuevoServidor(t)
	menor := s.nuevoMenor()
	s.ejecutar(`INSERT INTO movimiento (persona_id, tipo, monto, fecha, medio, categoria_id) VALUES ($1::uuid, 'gasto', 1500000, '2026-11-02', 'efectivo', $2)`, menor, alimentacion)
	token, huella := seguridad.NuevoTokenOpaco()
	s.ejecutar(`INSERT INTO sesion (hash_token, persona_id, creada_en, ultimo_uso_en, vence_en) VALUES ($1, $2::uuid, $3, $3, $3::timestamptz + interval '30 days')`, huella, menor, s.reloj.T)
	r := (&cliente{s: s, android: true, token: token, persona: menor}).llamar("GET", "/api/v1/pulso", "")
	if r.Codigo != 403 || strings.Contains(r.Cuerpo, "categorias") || strings.Contains(r.Cuerpo, "Alimentación") {
		t.Errorf("sesión de menor: %d %s", r.Codigo, r.Cuerpo)
	}
}
