package cuenta_test

import (
	"bytes"
	"context"
	"errors"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/alcanzamos/alcanzamos/api/src/cuenta"
	"github.com/alcanzamos/alcanzamos/api/src/seguridad"
	"github.com/alcanzamos/alcanzamos/api/src/servidor"
	"github.com/alcanzamos/alcanzamos/api/src/sesion"
	"github.com/alcanzamos/alcanzamos/api/test/reloj/relojtest"
	"github.com/alcanzamos/alcanzamos/api/test/servidor/csrftest"
)

type repoDePerfilFalso struct {
	perfil cuenta.Perfil
	err    error
	de     []string
}

func (r *repoDePerfilFalso) PerfilDe(_ context.Context, persona string) (cuenta.Perfil, error) {
	r.de = append(r.de, persona)
	return r.perfil, r.err
}

func apiDePerfil(t *testing.T, repo *repoDePerfilFalso, registro *bytes.Buffer) (http.Handler, func() string) {
	t.Helper()
	log := slog.New(slog.NewJSONHandler(registro, nil))
	almacen := almacenFalso{}
	resolutor := sesion.NuevoResolutor(almacen, &relojtest.Fijo{T: ahoraDePrueba})
	enr := servidor.NuevoEnrutador(resolutor, seguridad.NuevoRegistro(log), log)
	cuenta.NuevoHandlerDePerfil(cuenta.NuevoServicioDePerfil(repo), log).Registrar(enr)
	h, err := enr.Construir()
	if err != nil {
		t.Fatal(err)
	}
	return csrftest.ConCabeceras(servidor.ManejadorConAPI(h)), func() string {
		token, huella := seguridad.NuevoTokenOpaco()
		almacen[string(huella)] = seguridad.Sujeto{Persona: personaQueBorra, Verificada: true, Autorizada: true}
		return token
	}
}

func pedirPerfil(h http.Handler, token string) *httptest.ResponseRecorder {
	r := httptest.NewRequest("GET", "/api/v1/cuenta", nil)
	if token != "" {
		r.AddCookie(&http.Cookie{Name: "__Host-sesion", Value: token})
	}
	rr := httptest.NewRecorder()
	h.ServeHTTP(rr, r)
	return rr
}

func TestGetCuentaDaElNombreYElCorreoDeLaPersonaDeLaSesion(t *testing.T) {
	registro := &bytes.Buffer{}
	correo := "laura@ejemplo.test"
	repo := &repoDePerfilFalso{perfil: cuenta.Perfil{Nombre: "Laura «la mayor»", Correo: &correo}}
	h, token := apiDePerfil(t, repo, registro)
	rr := pedirPerfil(h, token())
	if rr.Code != 200 || strings.TrimSpace(rr.Body.String()) != `{"nombre":"Laura «la mayor»","correo":"laura@ejemplo.test"}` {
		t.Fatalf("%d %s", rr.Code, rr.Body)
	}
	if rr.Header().Get("Cache-Control") != "no-store" || !strings.HasPrefix(rr.Header().Get("Content-Type"), "application/json") {
		t.Errorf("cabeceras: %v", rr.Header())
	}
	if len(repo.de) != 1 || repo.de[0] != personaQueBorra {
		t.Errorf("se lee la persona de la sesión: %v", repo.de)
	}
	if strings.Contains(registro.String(), "Laura") || strings.Contains(registro.String(), correo) {
		t.Errorf("registro con datos personales: %s", registro)
	}
}

func TestGetCuentaSinCorreoDaCorreoNulo(t *testing.T) {
	h, token := apiDePerfil(t, &repoDePerfilFalso{perfil: cuenta.Perfil{Nombre: "Mateo"}}, &bytes.Buffer{})
	rr := pedirPerfil(h, token())
	if rr.Code != 200 || strings.TrimSpace(rr.Body.String()) != `{"nombre":"Mateo","correo":null}` {
		t.Fatalf("%d %s", rr.Code, rr.Body)
	}
}

func TestGetCuentaIgnoraLoQueVengaEnElPedido(t *testing.T) {
	repo := &repoDePerfilFalso{perfil: cuenta.Perfil{Nombre: "Laura"}}
	h, token := apiDePerfil(t, repo, &bytes.Buffer{})
	r := httptest.NewRequest("GET", "/api/v1/cuenta?persona=otra&id=otra", nil)
	r.Header.Set("X-Persona", "otra")
	r.AddCookie(&http.Cookie{Name: "__Host-sesion", Value: token()})
	rr := httptest.NewRecorder()
	h.ServeHTTP(rr, r)
	if rr.Code != 200 || len(repo.de) != 1 || repo.de[0] != personaQueBorra {
		t.Errorf("%d %v", rr.Code, repo.de)
	}
}

func TestGetCuentaSinSesionDa401YConErroresNoFiltraNada(t *testing.T) {
	registro := &bytes.Buffer{}
	repo := &repoDePerfilFalso{perfil: cuenta.Perfil{Nombre: "Laura"}}
	h, token := apiDePerfil(t, repo, registro)
	rr := pedirPerfil(h, "")
	if rr.Code != 401 || len(repo.de) != 0 || strings.Contains(rr.Body.String(), "Laura") {
		t.Errorf("sin sesión: %d %s", rr.Code, rr.Body)
	}
	for err, quiere := range map[error]int{cuenta.ErrNoExiste: 401, errors.New("falla de la base con secreto"): 500} {
		repo.err = err
		rr := pedirPerfil(h, token())
		if rr.Code != quiere || strings.Contains(rr.Body.String(), "Laura") || strings.Contains(rr.Body.String(), "secreto") {
			t.Errorf("%v: %d %s", err, rr.Code, rr.Body)
		}
	}
	if strings.Contains(registro.String(), "Laura") || strings.Contains(registro.String(), personaQueBorra) {
		t.Errorf("registro con el nombre o el id de la persona: %s", registro)
	}
}

func TestUnMetodoNoAdmitidoEnCuentaDaElErrorDelEnrutadorSinDatosPersonales(t *testing.T) {
	registro := &bytes.Buffer{}
	repo := &repoDePerfilFalso{perfil: cuenta.Perfil{Nombre: "Laura"}}
	h, token := apiDePerfil(t, repo, registro)
	r := httptest.NewRequest("POST", "/api/v1/cuenta", strings.NewReader(`{"nombre":"otro"}`))
	r.AddCookie(&http.Cookie{Name: "__Host-sesion", Value: token()})
	rr := httptest.NewRecorder()
	h.ServeHTTP(rr, r)
	// El Enrutador no declara el método: lo atiende su 404 en JSON de todo lo no registrado bajo /api/.
	if rr.Code != http.StatusNotFound || strings.TrimSpace(rr.Body.String()) != `{"error":"no_encontrado"}` {
		t.Errorf("estado %d, se esperaba 404 no_encontrado: %s", rr.Code, rr.Body)
	}
	if strings.Contains(rr.Body.String(), "Laura") || strings.Contains(rr.Body.String(), "otro") || len(repo.de) != 0 {
		t.Errorf("datos personales o lectura de la base: %s %v", rr.Body, repo.de)
	}
}

func TestSinSujetoEnElContextoDa401SinTocarElRepositorio(t *testing.T) {
	repo := &repoDePerfilFalso{perfil: cuenta.Perfil{Nombre: "Laura"}}
	h := cuenta.NuevoHandlerDePerfil(cuenta.NuevoServicioDePerfil(repo), slog.New(slog.NewJSONHandler(&bytes.Buffer{}, nil)))
	vacio := seguridad.Sujeto{Verificada: true, Autorizada: true}
	for nombre, ctx := range map[string]context.Context{
		"sin sujeto":        context.Background(),
		"con persona vacía": servidor.ConSujeto(context.Background(), vacio),
	} {
		rr := httptest.NewRecorder()
		h.ServeHTTP(rr, httptest.NewRequest("GET", "/api/v1/cuenta", nil).WithContext(ctx))
		if rr.Code != 401 || strings.TrimSpace(rr.Body.String()) != `{"error":"sin_sesion"}` || len(repo.de) != 0 {
			t.Errorf("%s: %d %s, lecturas %v", nombre, rr.Code, rr.Body, repo.de)
		}
	}
}
