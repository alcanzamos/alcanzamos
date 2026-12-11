package registro_test

import (
	"errors"
	"strings"
	"testing"

	"github.com/alcanzamos/alcanzamos/api/src/registro"
)

const (
	rutaDeMovimientos = "/api/v1/movimientos"
	claveDelBorrador  = "0192f3c4-aaaa-4000-8000-000000000001"
	otraClave         = "0192f3c4-aaaa-4000-8000-000000000002"
)

func conClave(clave string) string { return `,"clave_idempotencia":"` + clave + `"` }

// La clave es el `id_borrador` del chat: llega al repositorio en minúscula, tal como un uuid se guarda, y sin clave el
// guardado es el de siempre.
func TestLaClaveDeIdempotenciaLlegaAlRepositorioEnMinuscula(t *testing.T) {
	repo := &repoFalso{}
	h := api(t, repo, hoy)
	for _, extra := range []string{conClave(strings.ToUpper(claveDelBorrador)), `,"clave_idempotencia":null`, ""} {
		if codigo, resp, _ := llamar(h, "POST", rutaDeMovimientos, cuerpo(extra)); codigo != 201 {
			t.Fatalf("%q: %d %s", extra, codigo, resp)
		}
	}
	if len(repo.guardados) != 3 || repo.guardados[0].Clave != claveDelBorrador || repo.guardados[1].Clave != "" || repo.guardados[2].Clave != "" {
		t.Errorf("claves guardadas: %+v", repo.guardados)
	}
}

// Una clave que no es un uuid es un 422 del campo, con los demás campos inválidos a la vez, y no guarda nada.
func TestUnaClaveQueNoEsUnUUIDEsUn422YNoGuardaNada(t *testing.T) {
	repo := &repoFalso{}
	h := api(t, repo, hoy)
	for _, clave := range []string{"", " ", "no-es-un-uuid", claveDelBorrador + "0", claveDelBorrador[:35], "{" + claveDelBorrador + "}", " " + claveDelBorrador, "0192f3c4aaaa40008000000000000001", "0192f3c4-aaaa-4000-8000-00000000000g", "00000000-0000-0000-0000-000000000000"} {
		codigo, resp, _ := llamar(h, "POST", rutaDeMovimientos, cuerpo(conClave(clave)))
		if codigo != 422 || resp != `{"campos":{"clave_idempotencia":"clave_idempotencia_invalida"},"error":"datos_invalidos"}` {
			t.Errorf("clave %q: %d %s", clave, codigo, resp)
		}
	}
	codigo, resp, _ := llamar(h, "POST", rutaDeMovimientos, `{"tipo":"","monto_centavos":0,"fecha":"2026-02-30","medio":"efectivo","clave_idempotencia":"x"}`)
	if codigo != 422 || !strings.Contains(resp, `"clave_idempotencia":"clave_idempotencia_invalida"`) || !strings.Contains(resp, `"tipo":"tipo_requerido"`) || !strings.Contains(resp, `"fecha":"fecha_invalida"`) {
		t.Errorf("todos los campos a la vez: %d %s", codigo, resp)
	}
	// Un número no es una clave: el cuerpo no tiene la forma del contrato.
	if codigo, resp, _ := llamar(h, "POST", rutaDeMovimientos, cuerpo(`,"clave_idempotencia":5`)); codigo != 400 || resp != `{"error":"solicitud_invalida"}` {
		t.Errorf("clave numérica: %d %s", codigo, resp)
	}
	if len(repo.guardados) != 0 {
		t.Errorf("no se guarda nada: %+v", repo.guardados)
	}
}

// Guardar dos veces el mismo borrador: la misma respuesta 201, en el mismo formato, y una sola fila. Un guardado repetido no
// compara el cuerpo (la clave identifica el borrador): responde lo que ya estaba.
func TestGuardarDosVecesLaMismaClaveResponde201IgualYGuardaUnaVez(t *testing.T) {
	repo := &repoFalso{}
	h := api(t, repo, hoy)
	c1, r1, cab1 := llamar(h, "POST", rutaDeMovimientos, cuerpo(conClave(claveDelBorrador)))
	c2, r2, cab2 := llamar(h, "POST", rutaDeMovimientos, cuerpo(conClave(claveDelBorrador)))
	const quiere = `{"movimiento_id":"m-1","recurrente_id":null,"proximas":[],"pendientes":[]}`
	if c1 != 201 || c2 != 201 || r1 != quiere || r2 != quiere || cab1.Get("Cache-Control") != "no-store" || cab2.Get("Cache-Control") != "no-store" {
		t.Fatalf("primera: %d %s; repetida: %d %s", c1, r1, c2, r2)
	}
	if len(repo.guardados) != 1 {
		t.Errorf("guardados: %d, se esperaba 1", len(repo.guardados))
	}
	// Con el mismo contenido escrito de otra forma (la descripción vacía o con blancos, la clave en mayúscula) es el mismo guardado.
	for _, extra := range []string{`,"descripcion":"   "`, `,"descripcion":""`, `,"descripcion":null`} {
		if c3, r3, _ := llamar(h, "POST", rutaDeMovimientos, cuerpo(conClave(strings.ToUpper(claveDelBorrador))+extra)); c3 != 201 || r3 != quiere || len(repo.guardados) != 1 {
			t.Errorf("mismo contenido %s: %d %s (guardados %d)", extra, c3, r3, len(repo.guardados))
		}
	}
	// Otra clave es otro movimiento; sin clave se guarda siempre.
	llamar(h, "POST", rutaDeMovimientos, cuerpo(conClave(otraClave)))
	llamar(h, "POST", rutaDeMovimientos, cuerpo(""))
	llamar(h, "POST", rutaDeMovimientos, cuerpo(""))
	if len(repo.guardados) != 4 {
		t.Errorf("guardados: %d, se esperaban 4", len(repo.guardados))
	}
}

// Un guardado repetido con repetición: los ids son los ya guardados y las próximas fechas y las pendientes se calculan otra
// vez, con la repetición que quedó guardada y no con la del cuerpo; con la fecha de ahora, no con la del primer guardado.
func TestUnGuardadoRepetidoConRepeticionCalculaOtraVezLasFechas(t *testing.T) {
	repo := &repoFalso{}
	const arriendoAgosto = `{"tipo":"gasto","monto_centavos":65000000,"fecha":"2026-08-15","categoria_id":4,"medio":"transferencia","repeticion":{"periodicidad":"mensual"},"clave_idempotencia":"` + claveDelBorrador + `"}`
	codigo, resp, _ := llamar(api(t, repo, hoy), "POST", rutaDeMovimientos, arriendoAgosto)
	const primera = `{"movimiento_id":"m-1","recurrente_id":"r-1","proximas":["2026-11-15","2026-12-15","2027-01-15"],"pendientes":[]}`
	if codigo != 201 || resp != primera {
		t.Fatalf("primera: %d %s", codigo, resp)
	}
	// El mismo guardado, repetido: igual respuesta.
	if codigo, resp, _ := llamar(api(t, repo, hoy), "POST", rutaDeMovimientos, arriendoAgosto); codigo != 201 || resp != primera {
		t.Errorf("repetido: %d %s", codigo, resp)
	}
	// El 20 de noviembre ya llegó el 15: queda pendiente, y las próximas son las de ese día.
	const despues = `{"movimiento_id":"m-1","recurrente_id":"r-1","proximas":["2026-12-15","2027-01-15","2027-02-15"],"pendientes":["2026-11-15"]}`
	if codigo, resp, _ := llamar(api(t, repo, "2026-11-20T15:00:00Z"), "POST", rutaDeMovimientos, arriendoAgosto); codigo != 201 || resp != despues {
		t.Errorf("repetido el 20 de noviembre: %d %s, se esperaba %s", codigo, resp, despues)
	}
	if len(repo.guardados) != 1 {
		t.Errorf("guardados: %d, se esperaba 1", len(repo.guardados))
	}
}

// Una repetición con fecha futura no crea movimiento: la clave protege la repetición y la respuesta repetida lo dice igual.
func TestUnGuardadoRepetidoDeUnaRepeticionFuturaResponde201SinMovimiento(t *testing.T) {
	repo := &repoFalso{}
	h := api(t, repo, hoy)
	const futura = `{"tipo":"gasto","monto_centavos":65000000,"fecha":"2026-11-01","categoria_id":4,"medio":"efectivo","repeticion":{"periodicidad":"mensual"},"clave_idempotencia":"` + claveDelBorrador + `"}`
	const quiere = `{"movimiento_id":null,"recurrente_id":"r-1","proximas":["2026-11-01","2026-12-01","2027-01-01"],"pendientes":[]}`
	for i := range 2 {
		if codigo, resp, _ := llamar(h, "POST", rutaDeMovimientos, futura); codigo != 201 || resp != quiere {
			t.Errorf("guardado %d: %d %s, se esperaba %s", i+1, codigo, resp, quiere)
		}
	}
	if len(repo.guardados) != 1 || repo.guardados[0].ConMovimiento {
		t.Errorf("guardados: %+v", repo.guardados)
	}
}

// Si la repetición ya no está (la persona la borró entre los dos guardados), el guardado repetido responde sus ids sin fechas.
func TestUnGuardadoRepetidoSinSuRepeticionNoInventaFechas(t *testing.T) {
	repo := &repoFalso{}
	h := api(t, repo, hoy)
	const arriendo = `{"tipo":"gasto","monto_centavos":65000000,"fecha":"2026-08-15","categoria_id":4,"medio":"transferencia","repeticion":{"periodicidad":"mensual"},"clave_idempotencia":"` + claveDelBorrador + `"}`
	llamar(h, "POST", rutaDeMovimientos, arriendo)
	repo.recurrentes = nil
	if codigo, resp, _ := llamar(h, "POST", rutaDeMovimientos, arriendo); codigo != 201 || resp != `{"movimiento_id":"m-1","recurrente_id":"r-1","proximas":[],"pendientes":[]}` {
		t.Errorf("%d %s", codigo, resp)
	}
}

// Las claves son por persona: el repositorio las recibe con la persona de la sesión (que nunca viene en el cuerpo).
func TestLaClaveSeGuardaConLaPersonaDeLaSesion(t *testing.T) {
	repo := &repoFalso{}
	llamar(api(t, repo, hoy), "POST", rutaDeMovimientos, cuerpo(conClave(claveDelBorrador)))
	if len(repo.guardados) != 1 || repo.guardados[0].Persona != persona || repo.guardados[0].Clave != claveDelBorrador {
		t.Errorf("guardado: %+v", repo.guardados)
	}
}

// Un fallo al leer la repetición ya guardada es un 500 sin detalles, no un 201 con fechas inventadas.
func TestUnFalloAlLeerLaRepeticionYaGuardadaEsUn500(t *testing.T) {
	repo := &repoFalso{}
	h := api(t, repo, hoy)
	const arriendo = `{"tipo":"gasto","monto_centavos":65000000,"fecha":"2026-08-15","categoria_id":4,"medio":"transferencia","repeticion":{"periodicidad":"mensual"},"clave_idempotencia":"` + claveDelBorrador + `"}`
	llamar(h, "POST", rutaDeMovimientos, arriendo)
	repo.errorAlLeerRepeticiones = errors.New("sin base")
	if codigo, resp, _ := llamar(h, "POST", rutaDeMovimientos, arriendo); codigo != 500 || resp != `{"error":"error_interno"}` {
		t.Errorf("%d %s", codigo, resp)
	}
}

// Si el guardado que ganó la carrera con la misma clave desaparece antes de leerlo, el repositorio lo dice y la ruta responde
// un 409 reintentable, no un 500.
func TestUnConflictoConcurrenteAlGuardarDa409(t *testing.T) {
	repo := &repoFalso{error: registro.ErrConflictoConcurrente}
	if codigo, resp, _ := llamar(api(t, repo, hoy), "POST", rutaDeMovimientos, cuerpo(conClave(claveDelBorrador))); codigo != 409 || resp != `{"error":"conflicto_concurrente"}` {
		t.Errorf("%d %s", codigo, resp)
	}
}

// La misma persona con la misma clave y otro contenido (cualquier campo, o con y sin repetición) es un 409 y no guarda nada; el
// guardado original sigue respondiendo lo suyo.
func TestLaMismaClaveConOtroContenidoEs409YNoGuardaNada(t *testing.T) {
	repo := &repoFalso{}
	h := api(t, repo, hoy)
	const original = `{"tipo":"gasto","monto_centavos":65000000,"fecha":"2026-10-26","categoria_id":4,"medio":"efectivo","descripcion":"mercado"`
	primera := original + `,"clave_idempotencia":"` + claveDelBorrador + `"}`
	codigo, quiere, _ := llamar(h, "POST", rutaDeMovimientos, primera)
	if codigo != 201 {
		t.Fatalf("primer guardado: %d %s", codigo, quiere)
	}
	otros := map[string]string{
		"tipo":            `{"tipo":"ingreso","monto_centavos":65000000,"fecha":"2026-10-26","categoria_id":17,"medio":"efectivo","descripcion":"mercado"`,
		"monto":           `{"tipo":"gasto","monto_centavos":65000001,"fecha":"2026-10-26","categoria_id":4,"medio":"efectivo","descripcion":"mercado"`,
		"fecha":           `{"tipo":"gasto","monto_centavos":65000000,"fecha":"2026-10-25","categoria_id":4,"medio":"efectivo","descripcion":"mercado"`,
		"categoría":       `{"tipo":"gasto","monto_centavos":65000000,"fecha":"2026-10-26","categoria_id":5,"medio":"efectivo","descripcion":"mercado"`,
		"medio":           `{"tipo":"gasto","monto_centavos":65000000,"fecha":"2026-10-26","categoria_id":4,"medio":"transferencia","descripcion":"mercado"`,
		"descripción":     `{"tipo":"gasto","monto_centavos":65000000,"fecha":"2026-10-26","categoria_id":4,"medio":"efectivo","descripcion":"Mercado"`,
		"sin descripción": `{"tipo":"gasto","monto_centavos":65000000,"fecha":"2026-10-26","categoria_id":4,"medio":"efectivo"`,
		"con repetición":  original + `,"repeticion":{"periodicidad":"mensual"}`,
	}
	for campo, cuerpo := range otros {
		if c, r, _ := llamar(h, "POST", rutaDeMovimientos, cuerpo+`,"clave_idempotencia":"`+claveDelBorrador+`"}`); c != 409 || r != `{"error":"clave_idempotencia_reutilizada"}` {
			t.Errorf("otro %s: %d %s", campo, c, r)
		}
	}
	if len(repo.guardados) != 1 {
		t.Errorf("guardados: %d, se esperaba 1", len(repo.guardados))
	}
	if c, r, _ := llamar(h, "POST", rutaDeMovimientos, primera); c != 201 || r != quiere {
		t.Errorf("el original sigue respondiendo lo suyo: %d %s", c, r)
	}
}

// Una repetición guardada con otra periodicidad, o el mismo movimiento ahora con repetición, es otro contenido.
func TestLaMismaClaveConOtraRepeticionEs409(t *testing.T) {
	repo := &repoFalso{}
	h := api(t, repo, hoy)
	const con = `{"tipo":"gasto","monto_centavos":65000000,"fecha":"2026-08-15","categoria_id":4,"medio":"transferencia","repeticion":{"periodicidad":"%s"},"clave_idempotencia":"` + claveDelBorrador + `"}`
	if c, r, _ := llamar(h, "POST", rutaDeMovimientos, strings.Replace(con, "%s", "mensual", 1)); c != 201 {
		t.Fatalf("%d %s", c, r)
	}
	for _, p := range []string{"semanal", "anual"} {
		if c, r, _ := llamar(h, "POST", rutaDeMovimientos, strings.Replace(con, "%s", p, 1)); c != 409 || r != `{"error":"clave_idempotencia_reutilizada"}` {
			t.Errorf("periodicidad %s: %d %s", p, c, r)
		}
	}
	sin := `{"tipo":"gasto","monto_centavos":65000000,"fecha":"2026-08-15","categoria_id":4,"medio":"transferencia","clave_idempotencia":"` + claveDelBorrador + `"}`
	if c, r, _ := llamar(h, "POST", rutaDeMovimientos, sin); c != 409 || r != `{"error":"clave_idempotencia_reutilizada"}` {
		t.Errorf("sin repetición: %d %s", c, r)
	}
	if len(repo.guardados) != 1 {
		t.Errorf("guardados: %d, se esperaba 1", len(repo.guardados))
	}
}
