//go:build integration

// El pulso y el desglose del chat sobre los mismos escenarios de datos (los de `integracion_escenarios_test.go`), contra PostgreSQL y
// el enrutador real. Solo datos sintéticos.
package chat_test

import (
	"context"
	"encoding/json"
	"errors"
	"io"
	"log/slog"
	"math/big"
	"strings"
	"testing"
	"time"

	"github.com/alcanzamos/alcanzamos/api/src/pg"
	"github.com/alcanzamos/alcanzamos/api/src/presupuesto"
	"github.com/alcanzamos/alcanzamos/api/src/registro"
	"github.com/alcanzamos/alcanzamos/api/src/seguridad"
	"github.com/alcanzamos/alcanzamos/api/src/servidor"
	"github.com/alcanzamos/alcanzamos/api/src/sesion"
	"github.com/alcanzamos/alcanzamos/api/test/reloj/relojtest"
)

type pulsoDelEscenario struct {
	Gastado        json.Number `json:"gastado_centavos"`
	ConMovimientos *bool       `json:"con_movimientos"`
	Categorias     []struct {
		Nombre  string      `json:"nombre"`
		Gastado json.Number `json:"gastado_centavos"`
		Otras   *bool       `json:"otras"`
	} `json:"categorias"`
}

// escenariosSinMovimientos son los que no tienen ningún ingreso ni gasto en el mes en curso (un aporte a una meta no cuenta).
var escenariosSinMovimientos = map[string]bool{"vacio": true, "solo-aporte-y-otro-mes": true}

// cuerpoDelPulso trae el pulso por HTTP si hay cliente (adulta) y del servicio si no (las cuentas de menores todavía no entran por HTTP).
func cuerpoDelPulso(t *testing.T, s *servidorDePrueba, c *cliente, persona string) string {
	t.Helper()
	if c != nil {
		r := c.llamar("GET", "/api/v1/pulso", "")
		if r.Codigo != 200 {
			t.Fatalf("pulso: %d %s", r.Codigo, r.Cuerpo)
		}
		return r.Cuerpo
	}
	reloj := &relojtest.Fijo{T: time.Date(2026, 11, 2, 15, 0, 0, 0, time.UTC)}
	reg := registro.NuevoServicio(pg.NuevoMovimientos(s.pool), reloj)
	pulso, err := presupuestoConCatalogo(s.pool, reloj, reg).Pulso(context.Background(), persona)
	if err != nil {
		t.Fatal(err)
	}
	cuerpo, _ := json.Marshal(pulso)
	return string(cuerpo)
}

// Las categorías del pulso son las filas del desglose del chat, con los mismos datos, en los once escenarios: mismas categorías, mismo
// orden y mismos montos; «Otras» solo en la cuarta fila; nunca más de cuatro; y una menor no ve lo no apto.
func TestIntegracionElPulsoTraeLasFilasDelDesgloseDelChat(t *testing.T) {
	for _, e := range escenariosDeChat {
		t.Run(e.nombre, func(t *testing.T) {
			s := nuevoServidor(t)
			c, p := e.sembrar(t, s)
			cuerpo := cuerpoDelPulso(t, s, c, p)
			if strings.Contains(cuerpo, `"categorias":null`) {
				t.Errorf("categorias es null: %s", cuerpo)
			}
			var pulso pulsoDelEscenario
			if err := json.Unmarshal([]byte(cuerpo), &pulso); err != nil {
				t.Fatal(err)
			}
			if pulso.ConMovimientos == nil {
				t.Fatalf("sin con_movimientos: %s", cuerpo)
			}
			if quiere := !escenariosSinMovimientos[e.nombre]; *pulso.ConMovimientos != quiere {
				t.Errorf("con_movimientos %v, se esperaba %v: %s", *pulso.ConMovimientos, quiere, cuerpo)
			}
			if len(pulso.Categorias) > 4 {
				t.Errorf("más de cuatro categorías: %s", cuerpo)
			}
			if e.menor && strings.Contains(strings.ToLower(cuerpo), "alcoh") {
				t.Errorf("una menor ve una categoría no apta: %s", cuerpo)
			}

			respuesta, err := respuestaDelEscenario(t, s, c, p)(preguntaGasto)
			if err != nil {
				t.Fatal(err)
			}
			var desglose struct {
				Bloque struct {
					Tipo  string      `json:"tipo"`
					Total json.Number `json:"total_centavos"`
					Filas []struct {
						Categoria string      `json:"categoria"`
						Monto     json.Number `json:"monto_centavos"`
					} `json:"filas"`
				} `json:"bloque"`
			}
			if err := json.Unmarshal([]byte(respuesta), &desglose); err != nil {
				t.Fatalf("%v: %s", err, respuesta)
			}
			var delChat, delPulso []string
			for _, f := range desglose.Bloque.Filas {
				delChat = append(delChat, f.Categoria+":"+f.Monto.String())
			}
			suma := new(big.Int)
			for i, f := range pulso.Categorias {
				if f.Otras == nil {
					t.Fatalf("sin otras: %s", cuerpo)
				}
				delPulso = append(delPulso, f.Nombre+":"+f.Gastado.String())
				if *f.Otras != (f.Nombre == "Otras" && i == 3) {
					t.Errorf("«otras» mal puesto en la fila %d: %s", i, cuerpo)
				}
				n, ok := new(big.Int).SetString(f.Gastado.String(), 10)
				if !ok {
					t.Fatalf("monto que no es un entero: %s", f.Gastado)
				}
				suma.Add(suma, n)
			}
			if strings.Join(delChat, "|") != strings.Join(delPulso, "|") {
				t.Errorf("chat:  %v\npulso: %v", delChat, delPulso)
			}
			if desglose.Bloque.Tipo == "desglose" && desglose.Bloque.Total.String() != suma.String() {
				t.Errorf("total del chat %s, suma de las categorías del pulso %s", desglose.Bloque.Total, suma)
			}
			if !e.menor && pulso.Gastado.String() != suma.String() {
				t.Errorf("gastado %s, suma de las categorías %s", pulso.Gastado, suma)
			}
			if e.nombre == "menor" && !strings.Contains(cuerpo, `"nombre":"Salud"`) {
				t.Errorf("Salud, oculta pero con gasto, no aparece: %s", cuerpo)
			}
		})
	}
}

// El mes del pulso y del chat es el de hoy en Bogotá (UTC−5), en los dos lados del cambio de mes.
func TestIntegracionElPulsoUsaElMesDeBogota(t *testing.T) {
	for _, c := range []struct {
		ahora   time.Time
		periodo string
		quiere  string
	}{
		{time.Date(2026, 12, 1, 4, 59, 59, 0, time.UTC), "2026-11", "Alimentación:1100"},
		{time.Date(2026, 12, 1, 5, 0, 0, 0, time.UTC), "2026-12", "Transporte:2200"},
	} {
		s := nuevoServidor(t)
		s.nuevaPersona("a@ejemplo.test", false, true)
		p := s.personaDe("a@ejemplo.test")
		s.movimientoSQL(p, nil, "gasto", 1100, "2026-11-30", alimentacion)
		s.movimientoSQL(p, nil, "gasto", 2200, "2026-12-01", transporteID)
		reloj := &relojtest.Fijo{T: c.ahora}
		reg := registro.NuevoServicio(pg.NuevoMovimientos(s.pool), reloj)
		pulso, err := presupuestoConCatalogo(s.pool, reloj, reg).Pulso(context.Background(), p)
		if err != nil {
			t.Fatal(err)
		}
		var got []string
		for _, f := range pulso.Categorias {
			got = append(got, f.Nombre+":"+f.Gastado.String())
		}
		if pulso.Periodo != c.periodo || strings.Join(got, "|") != c.quiere || !pulso.ConMovimientos {
			t.Errorf("%v: periodo %s, categorías %v, con movimientos %v", c.ahora, pulso.Periodo, got, pulso.ConMovimientos)
		}
		if r := servicioConReloj(t, s, reloj)(p, preguntaGasto); !strings.Contains(r, strings.Split(c.quiere, ":")[0]) {
			t.Errorf("chat %v: %s", c.ahora, r)
		}
	}
}

type catalogoQueFalla struct{}

func (catalogoQueFalla) Categorias(context.Context, string) (registro.Catalogo, error) {
	return registro.Catalogo{}, errors.New("catálogo caído")
}

// Falla cerrado: sin catálogo el pulso no responde categorías (ni en el servicio ni por HTTP, donde es un 500 sin detalle), y con un
// catálogo que falla al leer la cuenta de una menor tampoco.
func TestIntegracionElPulsoFallaCerradoSinCatalogo(t *testing.T) {
	s := nuevoServidor(t)
	c := s.nuevaPersona("a@ejemplo.test", false, true)
	c.guardar("gasto", 5000000, "2026-11-02", alimentacion)
	p := s.personaDe("a@ejemplo.test")
	m := nuevoMenor(t, s)
	s.movimientoSQL(m, nil, "gasto", 1000, "2026-11-02", alimentacion)
	reloj := &relojtest.Fijo{T: time.Date(2026, 11, 2, 15, 0, 0, 0, time.UTC)}
	sin := presupuesto.NuevoServicio(pg.NuevoPresupuestos(s.pool), reloj)
	for _, persona := range []string{p, m} {
		if _, err := sin.Pulso(context.Background(), persona); !errors.Is(err, presupuesto.ErrSinCatalogo) {
			t.Errorf("sin catálogo %s: %v", persona, err)
		}
	}
	if _, err := sin.ConCatalogo(catalogoQueFalla{}).Pulso(context.Background(), m); err == nil {
		t.Error("una menor con el catálogo caído: sin error")
	}

	log := slog.New(slog.NewJSONHandler(io.Discard, nil))
	enr := servidor.NuevoEnrutador(sesion.NuevoResolutor(pg.NuevoSesiones(s.pool), reloj), seguridad.NuevoRegistro(log), log).ConURLPublica(urlPublica)
	presupuesto.NuevoHandler(presupuesto.NuevoServicio(pg.NuevoPresupuestos(s.pool), reloj), log).Registrar(enr)
	api, err := enr.Construir()
	if err != nil {
		t.Fatal(err)
	}
	sinCatalogo := *c
	sinCatalogo.s = &servidorDePrueba{t: t, pool: s.pool, h: servidor.ManejadorConAPI(api), log: s.log}
	if r := sinCatalogo.llamar("GET", "/api/v1/pulso", ""); r.Codigo != 500 || r.Cuerpo != `{"error":"error_interno"}` {
		t.Errorf("HTTP sin catálogo: %d %s", r.Codigo, r.Cuerpo)
	}
}
