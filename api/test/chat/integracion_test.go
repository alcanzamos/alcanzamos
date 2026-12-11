//go:build integration

// Pruebas de punta a punta de `POST /api/v1/chat/mensajes` (SC-E21-27) contra PostgreSQL y el enrutador real, de caja
// negra: web con cookie y Android con Bearer. Solo datos sintéticos. La hora es el 2 de noviembre de 2026 a las 10:00 en Colombia.
package chat_test

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/jackc/pgx/v5/pgxpool"

	"github.com/alcanzamos/alcanzamos/api/src/autorizacion"
	"github.com/alcanzamos/alcanzamos/api/src/chat"
	"github.com/alcanzamos/alcanzamos/api/src/interpretacion"
	"github.com/alcanzamos/alcanzamos/api/src/pg"
	"github.com/alcanzamos/alcanzamos/api/src/presupuesto"
	"github.com/alcanzamos/alcanzamos/api/src/registro"
	"github.com/alcanzamos/alcanzamos/api/src/reloj"
	"github.com/alcanzamos/alcanzamos/api/src/seguridad"
	"github.com/alcanzamos/alcanzamos/api/src/servidor"
	"github.com/alcanzamos/alcanzamos/api/src/sesion"
	"github.com/alcanzamos/alcanzamos/api/test/pgtest"
	"github.com/alcanzamos/alcanzamos/api/test/reloj/relojtest"
)

const (
	ruta         = "/api/v1/chat/mensajes"
	urlPublica   = "https://app.ej.test"
	alimentacion = 1
	salario      = 17
)

type servidorDePrueba struct {
	t    *testing.T
	pool *pgxpool.Pool
	h    http.Handler
	log  *bytes.Buffer
}

func nuevoServidor(t *testing.T) *servidorDePrueba {
	t.Helper()
	pool := pgtest.Nueva(t)
	registroDelLog := &bytes.Buffer{}
	log := slog.New(slog.NewJSONHandler(registroDelLog, &slog.HandlerOptions{Level: slog.LevelDebug}))
	reloj := &relojtest.Fijo{T: time.Date(2026, 11, 2, 15, 0, 0, 0, time.UTC)}
	reglas, err := interpretacion.ReglasIncluidas()
	if err != nil {
		t.Fatal(err)
	}
	reg := registro.NuevoServicio(pg.NuevoMovimientos(pool), reloj).ConInterpretador(interpretacion.NuevoPorReglas(reglas))
	pre := presupuestoConCatalogo(pool, reloj, reg)
	enr := servidor.NuevoEnrutador(sesion.NuevoResolutor(pg.NuevoSesiones(pool), reloj), seguridad.NuevoRegistro(log), log).ConURLPublica(urlPublica)
	registro.NuevoHandler(reg, log).Registrar(enr)
	presupuesto.NuevoHandler(pre, log).Registrar(enr)
	chat.NuevoHandler(chat.NuevoServicio(chat.Dependencias{Elector: chat.NuevoElectorPorReglas(), Registro: reg, Pulso: pre, Reloj: reloj}), log).Registrar(enr)
	api, err := enr.Construir()
	if err != nil {
		t.Fatal(err)
	}
	return &servidorDePrueba{t: t, pool: pool, h: servidor.ManejadorConAPI(api), log: registroDelLog}
}

// presupuestoConCatalogo arma el servicio del pulso con el catálogo del registro, como en producción.
func presupuestoConCatalogo(pool *pgxpool.Pool, r reloj.Reloj, reg *registro.Servicio) *presupuesto.Servicio {
	return presupuesto.NuevoServicio(pg.NuevoPresupuestos(pool), r).ConCatalogo(reg)
}

type cliente struct {
	s       *servidorDePrueba
	android bool
	token   string
}

// nuevaPersona siembra una persona adulta con la sesión; `autorizada` dice si aceptó los textos vigentes (bug 308).
func (s *servidorDePrueba) nuevaPersona(correo string, android, autorizada bool) *cliente {
	s.t.Helper()
	ctx := context.Background()
	tx, err := s.pool.Begin(ctx)
	if err != nil {
		s.t.Fatal(err)
	}
	defer tx.Rollback(ctx)
	var id string
	if err := tx.QueryRow(ctx, `INSERT INTO persona (nombre, etapa) VALUES ('Laura', 'adulta') RETURNING id::text`).Scan(&id); err != nil {
		s.t.Fatal(err)
	}
	if _, err := tx.Exec(ctx, `INSERT INTO perfil_adulto (persona_id, correo, correo_verificado) VALUES ($1::uuid, $2, true)`, id, correo); err != nil {
		s.t.Fatal(err)
	}
	if err := tx.Commit(ctx); err != nil {
		s.t.Fatal(err)
	}
	if autorizada {
		for _, f := range []string{"cuenta_y_acceso", "funciones_financieras", "transmision_a_encargados"} {
			s.ejecutar(`INSERT INTO autorizacion (titular_id, otorgante_id, finalidad, version_del_texto, otorgada_en) VALUES ($1::uuid, $1::uuid, $2, $3, $4)`,
				id, f, autorizacion.VersionActual.Texto(), time.Date(2026, 11, 2, 15, 0, 0, 0, time.UTC))
		}
	}
	token, huella := seguridad.NuevoTokenOpaco()
	s.ejecutar(`INSERT INTO sesion (hash_token, persona_id, creada_en, ultimo_uso_en, vence_en) VALUES ($1, $2::uuid, $3, $3, $3::timestamptz + interval '30 days')`,
		huella, id, time.Date(2026, 11, 2, 15, 0, 0, 0, time.UTC))
	return &cliente{s: s, android: android, token: token}
}

func (s *servidorDePrueba) ejecutar(sql string, args ...any) {
	s.t.Helper()
	if _, err := s.pool.Exec(context.Background(), sql, args...); err != nil {
		s.t.Fatalf("%s: %v", sql, err)
	}
}

type respuestaHTTP struct {
	Codigo int
	Cuerpo string
	Cache  string
}

func (c *cliente) llamar(metodo, ruta, cuerpo string) respuestaHTTP {
	c.s.t.Helper()
	r := httptest.NewRequest(metodo, ruta, strings.NewReader(cuerpo))
	r.RemoteAddr = "10.2.0.1:1"
	if c.android {
		r.Header.Set(sesion.EncabezadoDeCliente, sesion.ClienteAndroid)
		if c.token != "" {
			r.Header.Set("Authorization", "Bearer "+c.token)
		}
	} else {
		if c.token != "" {
			r.AddCookie(sesion.Cookie(c.token))
		}
		r.Header.Set("Sec-Fetch-Site", "same-origin")
	}
	if metodo != http.MethodGet {
		r.Header.Set("Content-Type", "application/json")
	}
	rr := httptest.NewRecorder()
	c.s.h.ServeHTTP(rr, r)
	return respuestaHTTP{rr.Code, strings.TrimSpace(rr.Body.String()), rr.Header().Get("Cache-Control")}
}

func (c *cliente) mensaje(texto string) respuestaHTTP {
	c.s.t.Helper()
	cuerpo, _ := json.Marshal(map[string]string{"texto": texto})
	return c.llamar("POST", ruta, string(cuerpo))
}

func (c *cliente) guardar(tipo string, monto int64, fecha string, categoria int) {
	c.s.t.Helper()
	medio := "efectivo"
	if tipo == registro.Ingreso {
		medio = "transferencia"
	}
	if r := c.llamar("POST", "/api/v1/movimientos", fmt.Sprintf(`{"tipo":%q,"monto_centavos":%d,"fecha":%q,"categoria_id":%d,"medio":%q}`, tipo, monto, fecha, categoria, medio)); r.Codigo != 201 {
		c.s.t.Fatalf("guardar: %d %s", r.Codigo, r.Cuerpo)
	}
}

func formas(t *testing.T, prueba func(t *testing.T, android bool)) {
	for nombre, android := range map[string]bool{"web": false, "android": true} {
		t.Run(nombre, func(t *testing.T) { prueba(t, android) })
	}
}

func (s *servidorDePrueba) contar(tabla string) int {
	s.t.Helper()
	var n int
	if err := s.pool.QueryRow(context.Background(), `SELECT count(*) FROM `+tabla).Scan(&n); err != nil {
		s.t.Fatal(err)
	}
	return n
}

// Nivel `requiere_autorizacion`: sin sesión 401 y sin autorizar 403, y no se ejecuta ninguna herramienta.
func TestChatExigeSesionYAutorizacion(t *testing.T) {
	s := nuevoServidor(t)
	if r := (&cliente{s: s}).mensaje("hola"); r.Codigo != 401 {
		t.Errorf("sin sesión: %d %s", r.Codigo, r.Cuerpo)
	}
	if r := s.nuevaPersona("ana@ejemplo.test", false, false).mensaje("hola"); r.Codigo != 403 {
		t.Errorf("sin autorizar: %d %s", r.Codigo, r.Cuerpo)
	}
}

// «¿Cuánto me queda este mes?» usa solo los movimientos de quien pregunta, con el pulso del mes: ingresos $1.200.000 y gastos
// $850.000 de Laura dan «Te quedan $350.000»; lo de otra persona (aunque sea mayor) no cuenta.
func TestChatCuantoMeQuedaUsaSoloLosDatosDeLaPersona(t *testing.T) {
	formas(t, func(t *testing.T, android bool) {
		s := nuevoServidor(t)
		laura := s.nuevaPersona("laura@ejemplo.test", android, true)
		otra := s.nuevaPersona("otra@ejemplo.test", android, true)
		laura.guardar(registro.Ingreso, 120000000, "2026-11-01", salario)
		laura.guardar(registro.Gasto, 85000000, "2026-11-02", alimentacion)
		otra.guardar(registro.Ingreso, 777000000, "2026-11-01", salario)
		otra.guardar(registro.Gasto, 555000000, "2026-11-02", alimentacion)

		r := laura.mensaje("¿Cuánto me queda este mes?")
		const quiere = `{"texto":"Este mes te quedan $350.000.","bloque":{"tipo":"cifra","titulo":"Tu plata este mes","monto_centavos":35000000,"tono":"neutro",` +
			`"detalle":"Cuenta lo que entró y salió en noviembre. No incluye lo que tenías antes."},"origen":"Con tus movimientos al 2 de noviembre",` +
			`"accion":{"texto":"Ver en Presupuesto","destino":{"pantalla":"presupuesto","periodo":"2026-11"}}}`
		if r.Codigo != 200 || r.Cache != "no-store" || r.Cuerpo != quiere {
			t.Errorf("laura: %d %q\n%s\nse esperaba\n%s", r.Codigo, r.Cache, r.Cuerpo, quiere)
		}
		// La otra persona, con sus propios datos, ve los suyos: $777.000 − $555.000 = $222.000.
		if r := otra.mensaje("cuánto me queda"); !strings.Contains(r.Cuerpo, `"monto_centavos":22200000`) || r.Codigo != 200 {
			t.Errorf("otra: %d %s", r.Codigo, r.Cuerpo)
		}
		// Con faltante: Te faltan y el enlace «Ver por qué».
		sola := s.nuevaPersona("sola@ejemplo.test", android, true)
		sola.guardar(registro.Gasto, 5000000, "2026-11-02", alimentacion)
		if r := sola.mensaje("cuanto me queda este mes"); r.Codigo != 200 || !strings.Contains(r.Cuerpo, `"texto":"Este mes te faltan $50.000."`) ||
			!strings.Contains(r.Cuerpo, `"tono":"atencion"`) || !strings.Contains(r.Cuerpo, `"accion":{"texto":"Ver por qué","destino":{"pantalla":"aviso-de-faltante"}}`) {
			t.Errorf("faltante: %d %s", r.Codigo, r.Cuerpo)
		}
	})
}

// Registrar solo devuelve el borrador: no guarda nada (RN-001) y cada respuesta trae su propio id.
func TestChatRegistrarDevuelveBorradorYNoGuarda(t *testing.T) {
	formas(t, func(t *testing.T, android bool) {
		s := nuevoServidor(t)
		c := s.nuevaPersona("laura@ejemplo.test", android, true)
		var primero, segundo struct {
			Texto  string `json:"texto"`
			Bloque struct {
				Tipo      string `json:"tipo"`
				ID        string `json:"id_borrador"`
				Categoria *struct {
					Nombre   string `json:"nombre"`
					Sugerida bool   `json:"sugerida"`
				}
				Borrador struct {
					Tipo  string                   `json:"tipo"`
					Monto int64                    `json:"monto_centavos"`
					Fecha string                   `json:"fecha"`
					Medio string                   `json:"medio"`
					Cat   *struct{ Nombre string } `json:"categoria"`
				} `json:"borrador"`
			} `json:"bloque"`
		}
		for _, d := range []any{&primero, &segundo} {
			r := c.mensaje("almuerzo 22 mil hoy")
			if r.Codigo != 200 || json.Unmarshal([]byte(r.Cuerpo), d) != nil {
				t.Fatalf("%d %s", r.Codigo, r.Cuerpo)
			}
		}
		b := primero.Bloque
		if primero.Texto != "¿Guardamos este gasto?" || b.Tipo != "confirmacion" || b.Borrador.Tipo != "gasto" || b.Borrador.Monto != 2200000 ||
			b.Borrador.Fecha != "2026-11-02" || b.Borrador.Medio != "efectivo" || b.Borrador.Cat == nil || b.Borrador.Cat.Nombre != "Restaurantes y hoteles" {
			t.Errorf("borrador: %+v", primero)
		}
		if b.ID == "" || b.ID == segundo.Bloque.ID {
			t.Errorf("ids: %q y %q", b.ID, segundo.Bloque.ID)
		}
		for _, tabla := range []string{"movimiento", "movimiento_recurrente"} {
			if n := s.contar(tabla); n != 0 {
				t.Errorf("el chat escribió en %s: %d filas", tabla, n)
			}
		}
		if r := c.mensaje("qué pasará con el dólar"); r.Codigo != 200 || !strings.Contains(r.Cuerpo, `"tipo":"no-entendimos"`) && !strings.Contains(r.Cuerpo, `"tipo":"no-sabemos"`) {
			t.Errorf("sin herramienta: %d %s", r.Codigo, r.Cuerpo)
		}
	})
}

// Texto vacío y de más de 280 caracteres: 422 con los códigos de la interpretación; 280 pasa; un campo ajeno es 400.
func TestChatValidaElTexto(t *testing.T) {
	s := nuevoServidor(t)
	c := s.nuevaPersona("laura@ejemplo.test", false, true)
	if r := c.mensaje("   "); r.Codigo != 422 || r.Cuerpo != `{"campos":{"texto":"texto_requerido"},"error":"datos_invalidos"}` {
		t.Errorf("vacío: %d %s", r.Codigo, r.Cuerpo)
	}
	if r := c.mensaje(strings.Repeat("é", 281)); r.Codigo != 422 || r.Cuerpo != `{"campos":{"texto":"texto_largo"},"error":"datos_invalidos"}` {
		t.Errorf("281: %d %s", r.Codigo, r.Cuerpo)
	}
	if r := c.mensaje(strings.Repeat("é", 280)); r.Codigo != 200 {
		t.Errorf("280: %d %s", r.Codigo, r.Cuerpo)
	}
	if r := c.llamar("POST", ruta, `{"texto":"hola","persona_id":"x"}`); r.Codigo != 400 {
		t.Errorf("campo ajeno: %d %s", r.Codigo, r.Cuerpo)
	}
}

// RNF-005, E12 §6.2: lo que la persona escribe no llega a la bitácora, ni en la respuesta ni en el error.
func TestChatNoRegistraElTexto(t *testing.T) {
	s := nuevoServidor(t)
	c := s.nuevaPersona("laura@ejemplo.test", false, true)
	const secreto = "pagué 31.337 pesos al doctor Zubiría"
	for _, texto := range []string{secreto, "cuánto me queda este mes secretoqueda", strings.Repeat("secreto", 100)} {
		c.mensaje(texto)
	}
	if bitacora := s.log.String(); strings.Contains(bitacora, "Zubiría") || strings.Contains(bitacora, "31.337") || strings.Contains(bitacora, "secreto") {
		t.Errorf("la bitácora trae el texto escrito:\n%s", bitacora)
	}
}
