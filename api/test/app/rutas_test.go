package app_test

import (
	"context"
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/jackc/pgx/v5/pgxpool"

	"github.com/alcanzamos/alcanzamos/api/src/app"
	"github.com/alcanzamos/alcanzamos/api/src/config"
	"github.com/alcanzamos/alcanzamos/api/src/seguridad"
	"github.com/alcanzamos/alcanzamos/api/src/servidor"
	"github.com/alcanzamos/alcanzamos/api/test/servidor/accesotest"
	"github.com/alcanzamos/alcanzamos/api/test/servidor/csrftest"
)

// Esta tabla es el inventario de /api/: añadir una ruta obliga a añadirla aquí con su nivel (RNF-012, D-138).
var rutasEsperadas = []servidor.Ruta{
	{Patron: "POST /api/v1/cuentas", Nivel: seguridad.Publica},
	{Patron: "POST /api/v1/cuentas/verificacion", Nivel: seguridad.Publica},
	{Patron: "POST /api/v1/cuentas/verificacion/reenvio", Nivel: seguridad.Publica},
	{Patron: "POST /api/v1/sesiones", Nivel: seguridad.Publica},
	{Patron: "DELETE /api/v1/sesiones/actual", Nivel: seguridad.SinAutorizacion},
	{Patron: "GET /api/v1/cuenta/seguridad", Nivel: seguridad.RequiereAutorizacion},
	{Patron: "POST /api/v1/recuperacion", Nivel: seguridad.Publica},
	{Patron: "POST /api/v1/recuperacion/contrasena", Nivel: seguridad.Publica},
	{Patron: "POST /api/v1/cuenta/contrasena", Nivel: seguridad.RequiereAutorizacion},
	{Patron: "GET /api/v1/autorizaciones", Nivel: seguridad.SinAutorizacion},
	{Patron: "POST /api/v1/autorizaciones", Nivel: seguridad.SinAutorizacion},
	{Patron: "POST /api/v1/autorizaciones/rechazo", Nivel: seguridad.SinAutorizacion},
	{Patron: "GET /api/v1/categorias", Nivel: seguridad.RequiereAutorizacion},
	{Patron: "POST /api/v1/movimientos", Nivel: seguridad.RequiereAutorizacion},
	{Patron: "POST /api/v1/movimientos/interpretacion", Nivel: seguridad.RequiereAutorizacion},
	{Patron: "GET /api/v1/movimientos", Nivel: seguridad.RequiereAutorizacion},
	{Patron: "GET /api/v1/movimientos/{id}", Nivel: seguridad.RequiereAutorizacion},
	{Patron: "PUT /api/v1/movimientos/{id}", Nivel: seguridad.RequiereAutorizacion},
	{Patron: "DELETE /api/v1/movimientos/{id}", Nivel: seguridad.RequiereAutorizacion},
	{Patron: "GET /api/v1/repeticiones/proximas", Nivel: seguridad.RequiereAutorizacion},
	{Patron: "GET /api/v1/repeticiones/pendientes", Nivel: seguridad.RequiereAutorizacion},
	{Patron: "POST /api/v1/repeticiones/{id}/confirmacion", Nivel: seguridad.RequiereAutorizacion},
	{Patron: "POST /api/v1/repeticiones/{id}/omision", Nivel: seguridad.RequiereAutorizacion},
	{Patron: "POST /api/v1/repeticiones/decisiones", Nivel: seguridad.RequiereAutorizacion},
	{Patron: "GET /api/v1/presupuestos", Nivel: seguridad.RequiereAutorizacion},
	{Patron: "GET /api/v1/ingresos", Nivel: seguridad.RequiereAutorizacion},
	{Patron: "GET /api/v1/pulso", Nivel: seguridad.RequiereAutorizacion},
	{Patron: "POST /api/v1/presupuestos", Nivel: seguridad.RequiereAutorizacion},
	{Patron: "PUT /api/v1/presupuestos/{id}", Nivel: seguridad.RequiereAutorizacion},
	{Patron: "DELETE /api/v1/presupuestos/{id}", Nivel: seguridad.RequiereAutorizacion},
	{Patron: "POST /api/v1/presupuestos/en-cero", Nivel: seguridad.RequiereAutorizacion},
	{Patron: "POST /api/v1/chat/mensajes", Nivel: seguridad.RequiereAutorizacion},
	// SC-E21-25, criterio 3: la cuenta sin una aceptación nueva descarga sus datos y borra su cuenta desde la hoja de «No autorizo».
	{Patron: "GET /api/v1/cuenta/borrado", Nivel: seguridad.SinAutorizacion},
	{Patron: "POST /api/v1/cuenta/borrado", Nivel: seguridad.SinAutorizacion},
	{Patron: "GET /api/v1/cuenta/datos", Nivel: seguridad.SinAutorizacion},
	{Patron: "GET /api/v1/cuenta", Nivel: seguridad.RequiereAutorizacion},
	{Patron: "PUT /api/v1/dispositivos/{dispositivo_id}/token", Nivel: seguridad.RequiereAutorizacion},
}

func enrutadorDePrueba(t *testing.T) *servidor.Enrutador {
	t.Helper()
	// El pool no se conecta hasta que se usa: estas pruebas no necesitan base.
	pool, err := pgxpool.New(context.Background(), "postgres://nadie@127.0.0.1:1/nada")
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(pool.Close)
	entorno := map[string]string{
		"CORREO_SMTP": "127.0.0.1:1", "CORREO_REMITENTE": "a@b.test", "CORREO_PRIVACIDAD": "p@b.test",
		"URL_PUBLICA": "https://app.b.test",
	}
	cfg, err := config.Cargar(func(k string) string { return entorno[k] })
	if err != nil {
		t.Fatal(err)
	}
	e, _, err := app.ArmarEnrutador(context.Background(), cfg, pool, slog.New(slog.NewJSONHandler(io.Discard, nil)))
	if err != nil {
		t.Fatal(err)
	}
	return e
}

func TestTodaRutaDeAPITieneSuNivelDeclarado(t *testing.T) {
	e := enrutadorDePrueba(t)
	if _, err := e.Construir(); err != nil {
		t.Fatalf("el servidor no arrancaría: %v", err)
	}
	obtenidas := e.Rutas()
	if len(obtenidas) != len(rutasEsperadas) {
		t.Fatalf("rutas registradas: %+v", obtenidas)
	}
	for i, r := range rutasEsperadas {
		if obtenidas[i] != r {
			t.Errorf("ruta %d: %+v, se esperaba %+v", i, obtenidas[i], r)
		}
	}
}

// Ruta por ruta (SEG-010): cada ruta registrada responde lo que le toca a cada clase de Sujeto.
func TestCadaRutaRespondeSegunSuNivelParaCadaSujeto(t *testing.T) {
	accesotest.ProbarRutas(t, enrutadorDePrueba(t).Rutas())
}

// «Nada se guarda antes de autorizar» (US-50, Ley 1581): solo estas rutas están por debajo de `requiere_autorizacion`, y
// ninguna guarda datos personales o financieros de la persona más allá de lo que hace falta para llegar a PN-64: crear
// la cuenta y verificar el correo (lo borra «No autorizo» o la tarea de 7 días, D-135), entrar, recuperar el acceso,
// cerrar sesión y las tres de la autorización. Una ruta nueva que escriba datos debe declararse `requiere_autorizacion`;
// si de verdad pertenece al ingreso, se suma aquí con la razón.
var rutasAntesDeAutorizar = map[string]bool{
	"POST /api/v1/cuentas":                      true, // pide la verificación del correo (PN-58)
	"POST /api/v1/cuentas/verificacion":         true, // completa la cuenta con el enlace: contraseña, nombre y correo verificado (PN-74)
	"POST /api/v1/cuentas/verificacion/reenvio": true, // enlace nuevo
	"POST /api/v1/sesiones":                     true, // entrar
	"DELETE /api/v1/sesiones/actual":            true, // salir
	"POST /api/v1/recuperacion":                 true, // pide el enlace
	"POST /api/v1/recuperacion/contrasena":      true, // elige la contraseña con el enlace
	"GET /api/v1/autorizaciones":                true, // PN-64: solo lee
	"POST /api/v1/autorizaciones":               true, // PN-64: autorizar
	"POST /api/v1/autorizaciones/rechazo":       true, // PN-64: «No autorizo», borra
	// SC-E21-25, criterio 3 y sección 5: la hoja de «No autorizo» de la cuenta a la que le falta una aceptación nueva.
	"GET /api/v1/cuenta/borrado":  true, // lo que PN-69 dice del hogar y de los menores: solo lee
	"POST /api/v1/cuenta/borrado": true, // borrar la cuenta con la contraseña: no guarda datos, los borra
	"GET /api/v1/cuenta/datos":    true, // «Descargar mis datos» (RF-032): solo lee lo de la propia persona
}

func TestSoloLasRutasDelIngresoNoExigenAutorizacion(t *testing.T) {
	for _, r := range enrutadorDePrueba(t).Rutas() {
		if r.Nivel != seguridad.RequiereAutorizacion && !rutasAntesDeAutorizar[r.Patron] {
			t.Errorf("%s es %s: lo que guarda datos de la persona debe ser requiere_autorizacion", r.Patron, r.Nivel)
		}
		if r.Nivel == seguridad.RequiereAutorizacion && rutasAntesDeAutorizar[r.Patron] {
			t.Errorf("%s está en la lista del ingreso pero exige autorización", r.Patron)
		}
	}
}

// SEG-016 (E17 3.15, D-173, D-194): la lista de rutas que cambian algo (todo método que no es GET) sale del Enrutador de
// producción, así que una ruta nueva sin la defensa, sea cual sea su método, hace fallar esta prueba. La base
// no está: un rechazo no llega al manejador, y por eso no la toca.
func TestTodaRutaDeLaAPIQueCambiaAlgoRechazaLoQueLaDefensaContraCSRFRechaza(t *testing.T) {
	e := enrutadorDePrueba(t)
	api, err := e.Construir()
	if err != nil {
		t.Fatal(err)
	}
	csrftest.ProbarDefensa(t, servidor.ManejadorConAPI(api), e.Rutas(), "https://app.b.test", nil)
}

// El Enrutador de producción manda CORS al origen de URL_PUBLICA (E11-INF 2.16): el preflight de cada ruta que cambia algo
// recibe 204 con credenciales, sin llegar al servicio (no hay base) ni a la defensa contra CSRF, y otro origen no recibe nada.
func TestElEnrutadorDeProduccionRespondeAlPreflightDeLaWeb(t *testing.T) {
	e := enrutadorDePrueba(t)
	api, err := e.Construir()
	if err != nil {
		t.Fatal(err)
	}
	h := servidor.ManejadorConAPI(api)
	for _, ruta := range e.Rutas() {
		metodo, camino, _ := strings.Cut(ruta.Patron, " ")
		camino = strings.NewReplacer("{id}", "0192f3c4-0000-7000-8000-0000000000ee").Replace(camino)
		for origen, esperado := range map[string]bool{"https://app.b.test": true, "https://atacante.example": false} {
			r := httptest.NewRequest(http.MethodOptions, camino, nil)
			r.Header.Set("Origin", origen)
			r.Header.Set("Access-Control-Request-Method", metodo)
			rr := httptest.NewRecorder()
			h.ServeHTTP(rr, r)
			if esperado {
				if rr.Code != http.StatusNoContent || rr.Header().Get("Access-Control-Allow-Origin") != origen || rr.Header().Get("Access-Control-Allow-Credentials") != "true" {
					t.Errorf("%s: preflight %d %v", ruta.Patron, rr.Code, rr.Header())
				}
			} else if rr.Code == http.StatusNoContent || rr.Header().Get("Access-Control-Allow-Origin") != "" {
				t.Errorf("%s: el preflight de %s recibió %d %v", ruta.Patron, origen, rr.Code, rr.Header())
			}
		}
	}
}
