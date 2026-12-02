//go:build integration

package app_test

import (
	"context"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/jackc/pgx/v5/pgxpool"

	"github.com/alcanzamos/alcanzamos/api/src/seguridad"
	"github.com/alcanzamos/alcanzamos/api/test/pgtest"
)

// sembrarPersona crea una persona con las tres autorizaciones (otorgadas por `otorgante`, o por ella misma si va vacío)
// y una sesión, y devuelve su id y la cookie. `correo` vacío no crea correo.
func sembrarPersona(t *testing.T, pool *pgxpool.Pool, nombre, correo, otorgante string) (string, *http.Cookie) {
	t.Helper()
	ctx := context.Background()
	tx, err := pool.Begin(ctx)
	if err != nil {
		t.Fatal(err)
	}
	var id string
	if err := tx.QueryRow(ctx, `INSERT INTO persona (nombre, etapa) VALUES ($1, $2) RETURNING id::text`, nombre,
		map[bool]string{true: "menor", false: "adulta"}[otorgante != ""]).Scan(&id); err != nil {
		t.Fatal(err)
	}
	if otorgante == "" {
		otorgante = id
	}
	switch {
	case correo != "":
		if _, err := tx.Exec(ctx, `INSERT INTO perfil_adulto (persona_id, correo, correo_verificado) VALUES ($1::uuid, $2, true)`, id, correo); err != nil {
			t.Fatal(err)
		}
	case otorgante != id:
		// Un menor: su perfil trae un correo opcional que esta ruta no entrega.
		if _, err := tx.Exec(ctx, `INSERT INTO perfil_menor (persona_id, nombre_de_usuario, correo_opcional) VALUES ($1::uuid, $2, 'tutor.de.mateo@ejemplo.test')`, id, "mateo.uno"); err != nil {
			t.Fatal(err)
		}
		if _, err := tx.Exec(ctx, `INSERT INTO nacimiento_menor (persona_id, valor_cifrado, version_clave) VALUES ($1::uuid, decode(repeat('ab', 38), 'hex'), 1)`, id); err != nil {
			t.Fatal(err)
		}
		if _, err := tx.Exec(ctx, `INSERT INTO tutoria (tutor_id, menor_id, declaro_escuchar_al_menor, declaro_representacion, autorizacion_expresa, version_declaracion, inicio)
			VALUES ($1::uuid, $2::uuid, true, true, true, 'v1', current_date)`, otorgante, id); err != nil {
			t.Fatal(err)
		}
	default:
		// Una adulta que pasó de menor y todavía no escribió su correo.
		if _, err := tx.Exec(ctx, `INSERT INTO perfil_adulto (persona_id, fecha_de_paso) VALUES ($1::uuid, current_date)`, id); err != nil {
			t.Fatal(err)
		}
	}
	for _, f := range []string{"cuenta_y_acceso", "funciones_financieras", "transmision_a_encargados"} {
		if _, err := tx.Exec(ctx, `INSERT INTO autorizacion (titular_id, otorgante_id, finalidad, version_del_texto, otorgada_en) VALUES ($1::uuid, $2::uuid, $3, $4, now() - interval '1 day')`,
			id, otorgante, f, versionTexto); err != nil {
			t.Fatal(err)
		}
	}
	if err := tx.Commit(ctx); err != nil {
		t.Fatal(err)
	}
	token, huella := seguridad.NuevoTokenOpaco()
	if _, err := pool.Exec(ctx, `INSERT INTO sesion (hash_token, persona_id, vence_en) VALUES ($1, $2::uuid, now() + interval '1 day')`, huella, id); err != nil {
		t.Fatal(err)
	}
	return id, &http.Cookie{Name: "__Host-sesion", Value: token}
}

func TestLaCuentaPropiaDaElNombreYElCorreoSoloDeQuienPide(t *testing.T) {
	pool := pgtest.Nueva(t)
	laura, cookieLaura := sembrarPersona(t, pool, "Laura Ríos", "laura@ejemplo.test", "")
	pedro, cookiePedro := sembrarPersona(t, pool, "Pedro Gómez", "pedro@ejemplo.test", "")
	llamar, registro := servir(t, pool)

	rr := llamar("GET", "/api/v1/cuenta", "", cookieLaura)
	if rr.Code != 200 || strings.TrimSpace(rr.Body.String()) != `{"nombre":"Laura Ríos","correo":"laura@ejemplo.test"}` {
		t.Fatalf("Laura: %d %s", rr.Code, rr.Body)
	}
	if rr.Header().Get("Cache-Control") != "no-store" || !strings.HasPrefix(rr.Header().Get("Content-Type"), "application/json") {
		t.Errorf("cabeceras: %v", rr.Header())
	}
	rr = llamar("GET", "/api/v1/cuenta", "", cookiePedro)
	if rr.Code != 200 || strings.TrimSpace(rr.Body.String()) != `{"nombre":"Pedro Gómez","correo":"pedro@ejemplo.test"}` {
		t.Fatalf("Pedro: %d %s", rr.Code, rr.Body)
	}

	// Nada del pedido cambia de quién son los datos: solo cuenta la sesión.
	for _, ruta := range []string{"/api/v1/cuenta?persona=" + pedro, "/api/v1/cuenta?id=" + pedro + "&persona_id=" + pedro} {
		if rr := llamar("GET", ruta, "", cookieLaura); rr.Code != 200 || strings.Contains(rr.Body.String(), "Pedro") || strings.Contains(rr.Body.String(), "pedro") {
			t.Errorf("%s: %d %s", ruta, rr.Code, rr.Body)
		}
	}

	// Ni nombre ni correo, ni el id de la cuenta, quedan en el registro.
	for _, dato := range []string{"Laura", "laura@", "Pedro", "pedro@", laura, pedro, cookieLaura.Value} {
		if strings.Contains(registro.String(), dato) {
			t.Errorf("el registro lleva %q:\n%s", dato, registro)
		}
	}
}

func TestLaCuentaPropiaConBearerDaLosDatosDeQuienPide(t *testing.T) {
	pool := pgtest.Nueva(t)
	_, cookieLaura := sembrarPersona(t, pool, "Laura Ríos", "laura@ejemplo.test", "")
	_, cookiePedro := sembrarPersona(t, pool, "Pedro Gómez", "pedro@ejemplo.test", "")
	api, registro := armarAPI(t, pool)

	// Android no usa cookie: solo el token en Authorization.
	pedir := func(token string) *httptest.ResponseRecorder {
		r := httptest.NewRequest("GET", "/api/v1/cuenta", nil)
		r.RemoteAddr = "203.0.113.7:4321"
		r.Header.Set("Authorization", "Bearer "+token)
		rr := httptest.NewRecorder()
		api.ServeHTTP(rr, r)
		return rr
	}
	rr := pedir(cookieLaura.Value)
	if rr.Code != 200 || strings.TrimSpace(rr.Body.String()) != `{"nombre":"Laura Ríos","correo":"laura@ejemplo.test"}` || rr.Header().Get("Cache-Control") != "no-store" {
		t.Fatalf("Laura: %d %s %v", rr.Code, rr.Body, rr.Header())
	}
	if rr := pedir(cookiePedro.Value); rr.Code != 200 || !strings.Contains(rr.Body.String(), "Pedro Gómez") || strings.Contains(rr.Body.String(), "Laura") {
		t.Errorf("Pedro: %d %s", rr.Code, rr.Body)
	}
	if rr := pedir(strings.Repeat("a", 43)); rr.Code != 401 || strings.Contains(rr.Body.String(), "Laura") {
		t.Errorf("token desconocido: %d %s", rr.Code, rr.Body)
	}
	for _, dato := range []string{"Laura", "laura@", "Pedro", "pedro@", cookieLaura.Value, cookiePedro.Value} {
		if strings.Contains(registro.String(), dato) {
			t.Errorf("el registro lleva %q:\n%s", dato, registro)
		}
	}
}

func TestLaCuentaPropiaSinSesionOConLaCuentaBorradaDa401(t *testing.T) {
	pool := pgtest.Nueva(t)
	_, cookie := sembrarPersona(t, pool, "Laura Ríos", "laura@ejemplo.test", "")
	llamar, _ := servir(t, pool)

	for nombre, cookies := range map[string][]*http.Cookie{
		"sin cookie":         nil,
		"cookie desconocida": {{Name: "__Host-sesion", Value: strings.Repeat("a", 43)}},
	} {
		rr := llamar("GET", "/api/v1/cuenta", "", cookies...)
		if rr.Code != 401 || strings.TrimSpace(rr.Body.String()) != `{"error":"sin_sesion"}` || strings.Contains(rr.Body.String(), "Laura") {
			t.Errorf("%s: %d %s", nombre, rr.Code, rr.Body)
		}
	}
	if _, err := pool.Exec(context.Background(), `DELETE FROM persona`); err != nil {
		t.Fatal(err)
	}
	if rr := llamar("GET", "/api/v1/cuenta", "", cookie); rr.Code != 401 || strings.Contains(rr.Body.String(), "Laura") {
		t.Errorf("cuenta borrada: %d %s", rr.Code, rr.Body)
	}
}

// Hoy solo la cuenta con el correo verificado llega a una ruta que pide autorización: un menor o una adulta sin correo
// reciben el mismo 403 que en cualquier otra ruta, sin ningún dato.
func TestLaCuentaPropiaSinCorreoVerificadoNoEntregaNada(t *testing.T) {
	pool := pgtest.Nueva(t)
	tutora, _ := sembrarPersona(t, pool, "Ana Ruiz", "ana@ejemplo.test", "")
	_, cookieMenor := sembrarPersona(t, pool, "Mateo", "", tutora)
	_, cookieSinCorreo := sembrarPersona(t, pool, "Sara", "", "")
	llamar, _ := servir(t, pool)

	for nombre, cookie := range map[string]*http.Cookie{"menor": cookieMenor, "adulta sin correo": cookieSinCorreo} {
		rr := llamar("GET", "/api/v1/cuenta", "", cookie)
		if rr.Code != 403 || strings.TrimSpace(rr.Body.String()) != `{"error":"verificacion_pendiente"}` {
			t.Errorf("%s: %d %s", nombre, rr.Code, rr.Body)
		}
	}
}
