package chat_test

import (
	"bytes"
	"context"
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/alcanzamos/alcanzamos/api/src/chat"
	"github.com/alcanzamos/alcanzamos/api/src/presupuesto"
	"github.com/alcanzamos/alcanzamos/api/src/registro"
	"github.com/alcanzamos/alcanzamos/api/src/seguridad"
	"github.com/alcanzamos/alcanzamos/api/src/servidor"
	"github.com/alcanzamos/alcanzamos/api/test/reloj/relojtest"
	"github.com/alcanzamos/alcanzamos/api/test/servidor/csrftest"
)

const rutaDelChat = "/api/v1/chat/mensajes"

type sesionDePrueba struct{}

func (sesionDePrueba) SujetoDe(*http.Request) (seguridad.Sujeto, error) {
	return seguridad.Sujeto{Persona: "persona-1", Verificada: true, Autorizada: true}, nil
}

func servicioDelHandler(b bancoDePrueba) *chat.Servicio {
	return chat.NuevoServicio(chat.Dependencias{Elector: chat.NuevoElectorPorReglas(), Registro: b.reg, Pulso: b.pulso,
		Reloj: &relojtest.Fijo{T: time.Date(2026, 11, 2, 15, 0, 0, 0, time.UTC)}})
}

func enrutadorDelChat(t *testing.T, b bancoDePrueba, log *slog.Logger) http.Handler {
	t.Helper()
	e := servidor.NuevoEnrutador(sesionDePrueba{}, seguridad.NuevoRegistro(log), log).ConURLPublica("https://app.ej.test")
	chat.NuevoHandler(servicioDelHandler(b), log).Registrar(e)
	h, err := e.Construir()
	if err != nil {
		t.Fatal(err)
	}
	return servidor.ManejadorConAPI(h)
}

func publicar(h http.Handler, cuerpo string) *httptest.ResponseRecorder {
	rr := httptest.NewRecorder()
	csrftest.ConCabeceras(h).ServeHTTP(rr, httptest.NewRequest("POST", rutaDelChat, strings.NewReader(cuerpo)))
	return rr
}

func sinLog() *slog.Logger { return slog.New(slog.NewJSONHandler(io.Discard, nil)) }

// Sin sujeto en el contexto (un cableado sin el middleware de acceso) el chat responde 401 con el cuerpo del middleware y no
// ejecuta nada: nunca llama al servicio con una persona vacía.
func TestHandlerSinSujetoResponde401YNoEjecutaNada(t *testing.T) {
	b := nuevoBanco()
	rr := httptest.NewRecorder()
	r := httptest.NewRequest("POST", rutaDelChat, strings.NewReader(`{"texto":"¿Cuánto me queda este mes?"}`))
	chat.NuevoHandler(servicioDelHandler(b), sinLog()).Mensaje(rr, r)
	if rr.Code != 401 || strings.TrimSpace(rr.Body.String()) != `{"error":"sin_sesion"}` {
		t.Errorf("%d %s", rr.Code, rr.Body.String())
	}
	if b.pulso.llamadas+b.reg.llamadas != 0 {
		t.Errorf("se ejecutó una herramienta sin persona")
	}
}

// El pulso con montos sin llenar (un Pulsador que devuelve el valor cero) es un error del servidor, no un pánico.
func TestUnPulsoSinMontosEsUnErrorYNoUnPanico(t *testing.T) {
	b := nuevoBanco() // el pulsador falso devuelve presupuesto.Pulso{}
	if _, err := b.servicio().Responder(context.Background(), "p", preguntaQueda); err == nil {
		t.Error("se esperaba un error")
	}
	for _, estado := range []string{presupuesto.PulsoFaltan, presupuesto.PulsoQuedan} {
		b.pulso.p = presupuesto.Pulso{Estado: estado, Adulta: true}
		if _, err := b.servicio().Responder(context.Background(), "p", preguntaQueda); err == nil {
			t.Errorf("%s sin monto: se esperaba un error", estado)
		}
	}
	rr := publicar(enrutadorDelChat(t, b, sinLog()), `{"texto":"cuánto me queda"}`)
	if rr.Code != 500 || strings.TrimSpace(rr.Body.String()) != `{"error":"error_interno"}` {
		t.Errorf("%d %s", rr.Code, rr.Body.String())
	}
}

// La bitácora de una falla trae la herramienta y nunca el texto.
func TestHandlerRegistraLaHerramientaDeLaFallaYNoElTexto(t *testing.T) {
	var bitacora bytes.Buffer
	log := slog.New(slog.NewJSONHandler(&bitacora, nil))
	b := nuevoBanco()
	rr := publicar(enrutadorDelChat(t, b, log), `{"texto":"cuánto me queda este mes"}`)
	if rr.Code != 500 || !strings.Contains(bitacora.String(), `"herramienta":"cuanto_queda"`) || strings.Contains(bitacora.String(), "cuánto me queda") {
		t.Errorf("pulso: %d\n%s", rr.Code, bitacora.String())
	}
	bitacora.Reset()
	b.reg.err = io.ErrUnexpectedEOF
	rr = publicar(enrutadorDelChat(t, b, log), `{"texto":"almuerzo 22 mil secretísimo"}`)
	if rr.Code != 500 || !strings.Contains(bitacora.String(), `"herramienta":"registrar"`) || strings.Contains(bitacora.String(), "secretísimo") {
		t.Errorf("registrar: %d\n%s", rr.Code, bitacora.String())
	}
}

// El contrato HTTP del handler sin PostgreSQL: 200 con no-store, 422 con los códigos del texto y 400 con un campo ajeno.
func TestHandlerResponde200422Y400(t *testing.T) {
	b := nuevoBanco()
	b.pulso.p = pulso("quedan", 100, false, true)
	b.reg.res = registro.Interpretada{Resultado: registro.ResultadoNoEntendido}
	h := enrutadorDelChat(t, b, sinLog())
	casos := []struct {
		cuerpo string
		codigo int
		quiere string
	}{
		{`{"texto":"cuánto me queda"}`, 200, `"texto":"Este mes te quedan $1."`},
		{`{"texto":"hola"}`, 200, `"tipo":"no-entendimos"`},
		{`{"texto":" "}`, 422, `{"campos":{"texto":"texto_requerido"},"error":"datos_invalidos"}`},
		{`{"texto":"` + strings.Repeat("a", 281) + `"}`, 422, `{"campos":{"texto":"texto_largo"},"error":"datos_invalidos"}`},
		{`{"texto":"a","persona_id":"x"}`, 400, `solicitud_invalida`},
	}
	for _, c := range casos {
		rr := publicar(h, c.cuerpo)
		if rr.Code != c.codigo || !strings.Contains(rr.Body.String(), c.quiere) || (c.codigo == 200) != (rr.Header().Get("Cache-Control") == "no-store") {
			t.Errorf("%.40s: %d %s (%q)", c.cuerpo, rr.Code, rr.Body.String(), rr.Header().Get("Cache-Control"))
		}
	}
}
