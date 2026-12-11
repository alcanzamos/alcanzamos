//go:build integration

// Guardar dos veces el mismo borrador, por HTTP y contra PostgreSQL: la clave de idempotencia de `POST /api/v1/movimientos`
// (el `id_borrador` de la respuesta del chat) deja una sola fila por persona y clave, en `movimiento` y en
// `movimiento_recurrente`. Solo datos sintéticos. La hora es el 26 de octubre de 2026 a las 10:00 en Colombia.
package registro_test

import (
	"context"
	"fmt"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/alcanzamos/alcanzamos/api/src/chat"
	"github.com/alcanzamos/alcanzamos/api/src/pg"
	"github.com/alcanzamos/alcanzamos/api/src/registro"
)

const claveA = "0192f3c4-bbbb-4000-8000-00000000000a"

func (s *servidorDePrueba) cuantosConClave(persona, clave string) int {
	s.t.Helper()
	return s.contar(`SELECT count(*) FROM movimiento WHERE persona_id = $1::uuid AND clave_idempotencia = $2::uuid`, persona, clave)
}

func (s *servidorDePrueba) repeticionesConClave(persona, clave string) int {
	s.t.Helper()
	return s.contar(`SELECT count(*) FROM movimiento_recurrente WHERE persona_id = $1::uuid AND clave_idempotencia = $2::uuid`, persona, clave)
}

func (s *servidorDePrueba) enviarSinContar(c *cliente, n int, cuerpo string) respuesta {
	return c.enviar("POST", rutaMovimientos, cuerpo, fmt.Sprintf("10.9.%d.%d:1", n/250, n%250), true)
}

// El `id_borrador` de una confirmación del chat es la clave: guardado dos veces por `POST /movimientos`, deja un solo
// movimiento y las dos respuestas son iguales.
func TestElIdBorradorDeLaConfirmacionGuardadoDosVecesDejaUnSoloMovimiento(t *testing.T) {
	formas(t, func(t *testing.T, android bool) {
		s := nuevoServidor(t)
		c, persona := s.nuevaCuenta("laura@ejemplo.test", android, true)
		registros := registro.NuevoServicio(pg.NuevoMovimientos(s.pool), s.reloj).ConInterpretador(motorReal(t))
		respuesta, err := chat.NuevoServicio(chat.Dependencias{Elector: chat.NuevoElectorPorReglas(), Registro: registros, Reloj: s.reloj}).Responder(context.Background(), persona, "almuerzo 22 mil hoy")
		if err != nil {
			t.Fatal(err)
		}
		borrador, ok := respuesta.Bloque.(chat.BloqueDeConfirmacion)
		if !ok || borrador.IDBorrador == "" || borrador.Borrador.Categoria == nil {
			t.Fatalf("se esperaba una confirmación con categoría: %+v", respuesta.Bloque)
		}
		if s.contar(`SELECT count(*) FROM movimiento`) != 0 {
			t.Fatal("el chat no guarda nada: el borrador vive en el teléfono")
		}
		guardar := fmt.Sprintf(`{"tipo":%q,"monto_centavos":%d,"fecha":%q,"categoria_id":%d,"medio":%q,"clave_idempotencia":%q}`,
			borrador.Borrador.Tipo, borrador.Borrador.MontoCentavos, borrador.Borrador.Fecha, borrador.Borrador.Categoria.ID, borrador.Borrador.Medio, borrador.IDBorrador)
		primera := c.llamar("POST", rutaMovimientos, guardar)
		repetida := c.llamar("POST", rutaMovimientos, guardar)
		if primera.Codigo != 201 || repetida.Codigo != 201 || primera.Cuerpo != repetida.Cuerpo || primera.Cache != "no-store" || repetida.Cache != "no-store" {
			t.Fatalf("primera: %d %s; repetida: %d %s", primera.Codigo, primera.Cuerpo, repetida.Codigo, repetida.Cuerpo)
		}
		if n := s.contar(`SELECT count(*) FROM movimiento`); n != 1 {
			t.Errorf("movimientos tras guardar dos veces el mismo borrador: %d, se esperaba 1", n)
		}
		if n := s.cuantosConClave(persona, borrador.IDBorrador); n != 1 {
			t.Errorf("movimientos con el id del borrador: %d, se esperaba 1", n)
		}
		var id string
		if err := s.pool.QueryRow(context.Background(), `SELECT id::text FROM movimiento`).Scan(&id); err != nil {
			t.Fatal(err)
		}
		if want := `{"movimiento_id":"` + id + `","recurrente_id":null,"proximas":[],"pendientes":[]}`; primera.Cuerpo != want {
			t.Errorf("respuesta %s, se esperaba %s", primera.Cuerpo, want)
		}
		if m := s.detalle(c, id); m.MontoCentavos != borrador.Borrador.MontoCentavos {
			t.Errorf("el movimiento guardado: %+v", m)
		}
	})
}

// La clave es por persona: otra persona que manda la misma clave guarda su propio movimiento y nunca recibe el ajeno; y la
// primera, al repetir, recibe el suyo.
func TestLaMismaClaveDeOtraPersonaGuardaSuPropioMovimiento(t *testing.T) {
	s := nuevoServidor(t)
	laura, idLaura := s.nuevaCuenta("laura@ejemplo.test", false, true)
	beto, idBeto := s.nuevaCuenta("beto@ejemplo.test", true, true)
	guardado := cuerpoDe("gasto", "1000", "2026-10-26", "4", conClave(claveA))
	deLaura, deBeto := s.crear(laura, guardado), s.crear(beto, cuerpoDe("gasto", "2000", "2026-10-26", "4", conClave(claveA)))
	if deLaura.MovimientoID == nil || deBeto.MovimientoID == nil || *deLaura.MovimientoID == *deBeto.MovimientoID {
		t.Fatalf("cada persona guarda el suyo: %+v %+v", deLaura, deBeto)
	}
	if again := s.crear(laura, guardado); again.MovimientoID == nil || *again.MovimientoID != *deLaura.MovimientoID {
		t.Errorf("Laura repite y recibe %+v, se esperaba el suyo %s", again, *deLaura.MovimientoID)
	}
	if n := s.cuantosConClave(idLaura, claveA) + s.cuantosConClave(idBeto, claveA); n != 2 {
		t.Errorf("movimientos con la clave: %d, se esperaban 2 (uno por persona)", n)
	}
	if m := s.detalle(beto, *deBeto.MovimientoID); m.MontoCentavos != 2000 {
		t.Errorf("el de Beto: %+v", m)
	}
	if r := laura.llamar("GET", rutaMovimientos+"/"+*deBeto.MovimientoID, ""); r.Codigo != 404 {
		t.Errorf("Laura no ve el de Beto: %d %s", r.Codigo, r.Cuerpo)
	}
}

// Sin clave el guardado no cambia: cada pedido crea su movimiento. Con una clave que no es un UUID, 422 y nada se guarda.
func TestSinClaveCadaGuardadoCreaSuMovimientoYUnaClaveInvalidaNoGuardaNada(t *testing.T) {
	s := nuevoServidor(t)
	c, _ := s.nuevaCuenta("laura@ejemplo.test", false, true)
	s.crear(c, cuerpoDe("gasto", "1000", "2026-10-26", "4", ""))
	s.crear(c, cuerpoDe("gasto", "1000", "2026-10-26", "4", ""))
	if n := s.contar(`SELECT count(*) FROM movimiento`); n != 2 {
		t.Errorf("sin clave: %d movimientos, se esperaban 2", n)
	}
	if n := s.contar(`SELECT count(*) FROM movimiento WHERE clave_idempotencia IS NOT NULL`); n != 0 {
		t.Errorf("sin clave, la fila no lleva clave: %d", n)
	}
	r := c.llamar("POST", rutaMovimientos, cuerpoDe("gasto", "1000", "2026-10-26", "4", conClave("no-es-un-uuid")))
	if r.Codigo != 422 || r.Cuerpo != `{"campos":{"clave_idempotencia":"clave_idempotencia_invalida"},"error":"datos_invalidos"}` {
		t.Errorf("clave inválida: %d %s", r.Codigo, r.Cuerpo)
	}
	if n := s.contar(`SELECT count(*) FROM movimiento`); n != 2 {
		t.Errorf("la clave inválida guardó algo: %d movimientos", n)
	}
}

// Con repetición, la clave queda en cada fila que se crea (el movimiento y la repetición) y un guardado repetido devuelve los
// mismos ids sin escribir; con una fecha futura solo hay repetición y la clave protege esa. Los ids y las fechas de la
// respuesta repetida son los de la primera, el mismo día.
func TestLaClaveProtegeElMovimientoYLaRepeticion(t *testing.T) {
	formas(t, func(t *testing.T, android bool) {
		s := nuevoServidor(t)
		c, persona := s.nuevaCuenta("laura@ejemplo.test", android, true)

		pasada := cuerpoDe("gasto", "65000000", "2026-08-15", "4", arriendo+conClave(claveA))
		primera, repetida := c.llamar("POST", rutaMovimientos, pasada), c.llamar("POST", rutaMovimientos, pasada)
		if primera.Codigo != 201 || repetida.Codigo != 201 || primera.Cuerpo != repetida.Cuerpo {
			t.Fatalf("con repetición pasada: %d %s y %d %s", primera.Codigo, primera.Cuerpo, repetida.Codigo, repetida.Cuerpo)
		}
		if s.cuantosConClave(persona, claveA) != 1 || s.repeticionesConClave(persona, claveA) != 1 || s.contar(`SELECT count(*) FROM movimiento`) != 1 || s.contar(`SELECT count(*) FROM movimiento_recurrente`) != 1 {
			t.Errorf("con repetición pasada quedó más de una fila: %d movimientos, %d repeticiones", s.contar(`SELECT count(*) FROM movimiento`), s.contar(`SELECT count(*) FROM movimiento_recurrente`))
		}
		var enlazado bool
		if err := s.pool.QueryRow(context.Background(), `SELECT m.recurrente_id = r.id FROM movimiento m, movimiento_recurrente r`).Scan(&enlazado); err != nil || !enlazado {
			t.Errorf("el movimiento debe quedar enlazado a su repetición: %v %v", enlazado, err)
		}

		const claveB = "0192f3c4-bbbb-4000-8000-00000000000b"
		futura := cuerpoDe("gasto", "65000000", "2026-11-01", "4", arriendo+conClave(claveB))
		primera, repetida = c.llamar("POST", rutaMovimientos, futura), c.llamar("POST", rutaMovimientos, futura)
		if primera.Codigo != 201 || repetida.Codigo != 201 || primera.Cuerpo != repetida.Cuerpo {
			t.Fatalf("con repetición futura: %d %s y %d %s", primera.Codigo, primera.Cuerpo, repetida.Codigo, repetida.Cuerpo)
		}
		if s.cuantosConClave(persona, claveB) != 0 || s.repeticionesConClave(persona, claveB) != 1 || s.contar(`SELECT count(*) FROM movimiento_recurrente`) != 2 || s.contar(`SELECT count(*) FROM movimiento`) != 1 {
			t.Errorf("con repetición futura: %d movimientos con la clave, %d repeticiones con la clave", s.cuantosConClave(persona, claveB), s.repeticionesConClave(persona, claveB))
		}

		// Otra persona con las mismas dos claves guarda lo suyo.
		otra, idOtra := s.nuevaCuenta("otra@ejemplo.test", android, true)
		s.crear(otra, pasada)
		s.crear(otra, futura)
		if s.cuantosConClave(idOtra, claveA) != 1 || s.repeticionesConClave(idOtra, claveA) != 1 || s.repeticionesConClave(idOtra, claveB) != 1 {
			t.Error("la otra persona debe guardar lo suyo con las mismas claves")
		}
	})
}

// Repetir con la categoría ya oculta (la persona la ocultó después del primer guardado) sigue respondiendo lo guardado: el
// guardado ya había pasado y repetirlo no es un guardado nuevo.
func TestRepetirUnGuardadoCuyaCategoriaSeOcultoDespuesResponde201(t *testing.T) {
	s := nuevoServidor(t)
	c, persona := s.nuevaCuenta("laura@ejemplo.test", false, true)
	guardado := cuerpoDe("gasto", "1000", "2026-10-26", "3", conClave(claveA))
	primera := c.llamar("POST", rutaMovimientos, guardado)
	if _, err := s.pool.Exec(context.Background(), `INSERT INTO ocultamiento_categoria (persona_id, categoria_id) VALUES ($1::uuid, 3)`, persona); err != nil {
		t.Fatal(err)
	}
	if repetida := c.llamar("POST", rutaMovimientos, guardado); repetida.Codigo != 201 || repetida.Cuerpo != primera.Cuerpo {
		t.Errorf("repetido con la categoría oculta: %d %s, se esperaba %s", repetida.Codigo, repetida.Cuerpo, primera.Cuerpo)
	}
	if nuevo := c.llamar("POST", rutaMovimientos, cuerpoDe("gasto", "1000", "2026-10-26", "3", conClave(otraClave))); nuevo.Codigo != 422 {
		t.Errorf("un guardado nuevo con la categoría oculta sigue siendo 422: %d %s", nuevo.Codigo, nuevo.Cuerpo)
	}
}

// Dos pedidos a la vez con la misma clave dejan una sola fila y las dos respuestas son iguales (la restricción única protege
// del doble toque simultáneo): un movimiento solo, una repetición con su movimiento y una repetición futura.
func TestDosPedidosALaVezConLaMismaClaveDejanUnaSolaFila(t *testing.T) {
	const simultaneos, rondas = 8, 6
	casos := []struct {
		nombre, cuerpo            string
		movimientos, repeticiones int
	}{
		{"movimiento solo", cuerpoDe("gasto", "1000", "2026-10-26", "4", ""), 1, 0},
		{"repetición con su movimiento", cuerpoDe("gasto", "65000000", "2026-08-15", "4", arriendo), 1, 1},
		{"repetición futura", cuerpoDe("gasto", "65000000", "2026-11-01", "4", arriendo), 0, 1},
	}
	s := nuevoServidor(t)
	c, persona := s.nuevaCuenta("laura@ejemplo.test", false, true)
	pedido := 0
	for _, caso := range casos {
		t.Run(caso.nombre, func(t *testing.T) {
			for ronda := range rondas {
				clave := fmt.Sprintf("0192f3c4-cccc-4000-8000-%012d", pedido)
				cuerpo := caso.cuerpo[:len(caso.cuerpo)-1] + conClave(clave) + "}"
				respuestas := make([]respuesta, simultaneos)
				var listos, salida sync.WaitGroup
				listos.Add(1)
				for i := range simultaneos {
					pedido++
					salida.Add(1)
					go func(i, n int) {
						defer salida.Done()
						listos.Wait() // todos salen a la vez
						respuestas[i] = s.enviarSinContar(c, n, cuerpo)
					}(i, pedido)
				}
				listos.Done()
				salida.Wait()
				for i, r := range respuestas {
					if r.Codigo != 201 || r.Cuerpo != respuestas[0].Cuerpo {
						t.Fatalf("ronda %d, pedido %d: %d %s; el primero: %s", ronda, i, r.Codigo, r.Cuerpo, respuestas[0].Cuerpo)
					}
				}
				if n := s.cuantosConClave(persona, clave); n != caso.movimientos {
					t.Errorf("ronda %d: %d movimientos con la clave, se esperaban %d", ronda, n, caso.movimientos)
				}
				if n := s.repeticionesConClave(persona, clave); n != caso.repeticiones {
					t.Errorf("ronda %d: %d repeticiones con la clave, se esperaban %d", ronda, n, caso.repeticiones)
				}
			}
		})
	}
	// Ninguna ronda dejó una repetición sin su movimiento ni un movimiento suelto de más.
	if n, quiere := s.contar(`SELECT count(*) FROM movimiento`), rondas*2; n != quiere {
		t.Errorf("movimientos en total: %d, se esperaban %d", n, quiere)
	}
	if n, quiere := s.contar(`SELECT count(*) FROM movimiento_recurrente`), rondas*2; n != quiere {
		t.Errorf("repeticiones en total: %d, se esperaban %d", n, quiere)
	}
}

// foto es lo guardado en las dos tablas, para comprobar que un guardado rechazado no cambia nada.
func (s *servidorDePrueba) foto() string {
	s.t.Helper()
	var f string
	if err := s.pool.QueryRow(context.Background(),
		`SELECT COALESCE((SELECT string_agg(to_jsonb(m)::text, '|' ORDER BY id) FROM movimiento m), '') || '#' || COALESCE((SELECT string_agg(to_jsonb(r)::text, '|' ORDER BY id) FROM movimiento_recurrente r), '')`).Scan(&f); err != nil {
		s.t.Fatal(err)
	}
	return f
}

const reutilizada = `{"error":"clave_idempotencia_reutilizada"}`

// La misma persona con la misma clave y otro contenido (tipo, monto, fecha, categoría, medio, descripción, o con y sin
// repetición, o con otra periodicidad) es un 409 `clave_idempotencia_reutilizada`: no se guarda nada y lo guardado no cambia.
// El mismo contenido, aunque venga escrito de otra forma, es el 201 de lo ya guardado.
func TestLaMismaClaveConOtroContenidoEs409EnLaBase(t *testing.T) {
	formas(t, func(t *testing.T, android bool) {
		s := nuevoServidor(t)
		c, _ := s.nuevaCuenta("laura@ejemplo.test", android, true)
		const descripcion = `,"descripcion":"mercado"`
		original := cuerpoDe("gasto", "1000", "2026-10-26", "4", descripcion+conClave(claveA))
		primera := c.llamar("POST", rutaMovimientos, original)
		if primera.Codigo != 201 {
			t.Fatalf("primer guardado: %d %s", primera.Codigo, primera.Cuerpo)
		}
		guardado := s.foto()

		mismo := map[string]string{
			"la descripción con blancos": cuerpoDe("gasto", "1000", "2026-10-26", "4", `,"descripcion":"  mercado  "`+conClave(claveA)),
			"la clave en mayúscula":      cuerpoDe("gasto", "1000", "2026-10-26", "4", descripcion+conClave(strings.ToUpper(claveA))),
		}
		for que, cuerpo := range mismo {
			if r := c.llamar("POST", rutaMovimientos, cuerpo); r.Codigo != 201 || r.Cuerpo != primera.Cuerpo {
				t.Errorf("el mismo contenido con %s: %d %s", que, r.Codigo, r.Cuerpo)
			}
		}
		otros := map[string]string{
			"el tipo":               cuerpoDe("ingreso", "1000", "2026-10-26", "17", descripcion+conClave(claveA)),
			"el monto":              cuerpoDe("gasto", "99900", "2026-10-26", "4", descripcion+conClave(claveA)),
			"la fecha":              cuerpoDe("gasto", "1000", "2026-10-20", "4", descripcion+conClave(claveA)),
			"la categoría":          cuerpoDe("gasto", "1000", "2026-10-26", "5", descripcion+conClave(claveA)),
			"el medio":              strings.Replace(cuerpoDe("gasto", "1000", "2026-10-26", "4", descripcion+conClave(claveA)), `"transferencia"`, `"efectivo"`, 1),
			"la descripción":        cuerpoDe("gasto", "1000", "2026-10-26", "4", `,"descripcion":"corregido"`+conClave(claveA)),
			"sin descripción":       cuerpoDe("gasto", "1000", "2026-10-26", "4", conClave(claveA)),
			"la repetición añadida": cuerpoDe("gasto", "1000", "2026-10-26", "4", descripcion+`,"repeticion":{"periodicidad":"mensual"}`+conClave(claveA)),
			"una repetición futura": cuerpoDe("gasto", "1000", "2026-11-26", "4", descripcion+`,"repeticion":{"periodicidad":"mensual"}`+conClave(claveA)),
		}
		for que, cuerpo := range otros {
			if r := c.llamar("POST", rutaMovimientos, cuerpo); r.Codigo != 409 || r.Cuerpo != reutilizada {
				t.Errorf("otro contenido en %s: %d %s", que, r.Codigo, r.Cuerpo)
			}
		}
		if s.foto() != guardado {
			t.Error("un guardado rechazado cambió lo guardado")
		}
		if r := c.llamar("POST", rutaMovimientos, original); r.Codigo != 201 || r.Cuerpo != primera.Cuerpo {
			t.Errorf("el original sigue respondiendo lo suyo: %d %s", r.Codigo, r.Cuerpo)
		}

		// Con repetición: otra periodicidad, otro monto o sin repetición es otro contenido; lo mismo es el mismo.
		const claveR = "0192f3c4-bbbb-4000-8000-0000000000c1"
		pasada := cuerpoDe("gasto", "65000000", "2026-08-15", "4", arriendo+conClave(claveR))
		rep := c.llamar("POST", rutaMovimientos, pasada)
		if rep.Codigo != 201 {
			t.Fatalf("repetición: %d %s", rep.Codigo, rep.Cuerpo)
		}
		guardado = s.foto()
		for que, cuerpo := range map[string]string{
			"otra periodicidad":        strings.Replace(pasada, `"mensual"`, `"semanal"`, 1),
			"sin repetición":           cuerpoDe("gasto", "65000000", "2026-08-15", "4", `,"descripcion":"Arriendo"`+conClave(claveR)),
			"otro monto de repetición": cuerpoDe("gasto", "65000001", "2026-08-15", "4", arriendo+conClave(claveR)),
			"otra fecha de inicio":     cuerpoDe("gasto", "65000000", "2026-08-16", "4", arriendo+conClave(claveR)),
		} {
			if r := c.llamar("POST", rutaMovimientos, cuerpo); r.Codigo != 409 || r.Cuerpo != reutilizada {
				t.Errorf("repetición, %s: %d %s", que, r.Codigo, r.Cuerpo)
			}
		}
		if s.foto() != guardado {
			t.Error("un guardado de repetición rechazado cambió lo guardado")
		}
		if r := c.llamar("POST", rutaMovimientos, pasada); r.Codigo != 201 || r.Cuerpo != rep.Cuerpo {
			t.Errorf("la repetición repetida: %d %s", r.Codigo, r.Cuerpo)
		}
	})
}

// Una repetición con fecha futura guardada y repetida días después, cuando esa fecha ya llegó, es el mismo contenido (sigue sin
// movimiento: es lo que se guardó) y no crea nada. Distinto contenido sigue siendo 409.
func TestUnaRepeticionFuturaRepetidaCuandoSuFechaYaLlegoEsElMismoGuardado(t *testing.T) {
	s := nuevoServidor(t)
	c, persona := s.nuevaCuenta("laura@ejemplo.test", false, true)
	cuerpo := cuerpoDe("gasto", "1000", "2026-10-27", "4", arriendo+conClave(claveA))
	primera := c.llamar("POST", rutaMovimientos, cuerpo)
	s.reloj.T = s.reloj.T.Add(48 * time.Hour)
	repetida := c.llamar("POST", rutaMovimientos, cuerpo)
	if primera.Codigo != 201 || repetida.Codigo != 201 || !strings.Contains(repetida.Cuerpo, `"movimiento_id":null`) {
		t.Fatalf("primera: %d %s; repetida: %d %s", primera.Codigo, primera.Cuerpo, repetida.Codigo, repetida.Cuerpo)
	}
	if s.cuantosConClave(persona, claveA) != 0 || s.repeticionesConClave(persona, claveA) != 1 {
		t.Errorf("la repetición repetida dejó %d movimientos y %d repeticiones con la clave", s.cuantosConClave(persona, claveA), s.repeticionesConClave(persona, claveA))
	}
	if r := c.llamar("POST", rutaMovimientos, cuerpoDe("gasto", "1001", "2026-10-27", "4", arriendo+conClave(claveA))); r.Codigo != 409 || r.Cuerpo != reutilizada {
		t.Errorf("otro monto: %d %s", r.Codigo, r.Cuerpo)
	}
}

// El UUID de ceros no es una clave; un valor que no es texto no tiene la forma del contrato.
func TestLaClaveNulaEsUn422YUnaClaveQueNoEsTextoUn400(t *testing.T) {
	s := nuevoServidor(t)
	c, _ := s.nuevaCuenta("laura@ejemplo.test", false, true)
	for _, clave := range []string{"00000000-0000-0000-0000-000000000000", "", "{" + claveA + "}", "urn:uuid:" + claveA, claveA + "x"} {
		if r := c.llamar("POST", rutaMovimientos, cuerpoDe("gasto", "1000", "2026-10-26", "4", conClave(clave))); r.Codigo != 422 || r.Cuerpo != `{"campos":{"clave_idempotencia":"clave_idempotencia_invalida"},"error":"datos_invalidos"}` {
			t.Errorf("clave %q: %d %s", clave, r.Codigo, r.Cuerpo)
		}
	}
	for _, extra := range []string{`,"clave_idempotencia":123`, `,"clave_idempotencia":["` + claveA + `"]`, `,"clave_idempotencia":true`} {
		if r := c.llamar("POST", rutaMovimientos, cuerpoDe("gasto", "1000", "2026-10-26", "4", extra)); r.Codigo != 400 || r.Cuerpo != `{"error":"solicitud_invalida"}` {
			t.Errorf("%s: %d %s", extra, r.Codigo, r.Cuerpo)
		}
	}
	r := c.llamar("POST", rutaMovimientos, cuerpoDe("gasto", "0", "2026-10-26", "4", `,"clave_idempotencia":"x"`))
	if r.Codigo != 422 || !strings.Contains(r.Cuerpo, `"clave_idempotencia":"clave_idempotencia_invalida"`) || !strings.Contains(r.Cuerpo, `"monto_centavos":"monto_no_positivo"`) {
		t.Errorf("una clave inválida con otro campo inválido: %d %s", r.Codigo, r.Cuerpo)
	}
	if s.contar(`SELECT count(*) FROM movimiento`)+s.contar(`SELECT count(*) FROM movimiento_recurrente`) != 0 {
		t.Error("ninguno de esos pedidos guarda nada")
	}
}

// Borrar el movimiento borra su clave: guardar otra vez con la misma crea otro (decisión del dueño: el reintento tras borrar no
// se reconoce).
func TestGuardarOtraVezTrasBorrarElMovimientoCreaOtro(t *testing.T) {
	s := nuevoServidor(t)
	c, persona := s.nuevaCuenta("laura@ejemplo.test", false, true)
	cuerpo := cuerpoDe("gasto", "1000", "2026-10-26", "4", conClave(claveA))
	primero := s.crear(c, cuerpo)
	if r := c.llamar("DELETE", rutaMovimientos+"/"+*primero.MovimientoID, ""); r.Codigo != 204 {
		t.Fatalf("borrar: %d %s", r.Codigo, r.Cuerpo)
	}
	otro := s.crear(c, cuerpo)
	if otro.MovimientoID == nil || *otro.MovimientoID == *primero.MovimientoID || s.cuantosConClave(persona, claveA) != 1 {
		t.Errorf("tras borrar, guardar otra vez crea otro: %+v y %+v, con la clave: %d", primero, otro, s.cuantosConClave(persona, claveA))
	}
}

// Dos pedidos a la vez con la misma clave y contenidos distintos, entre un movimiento solo y una repetición futura (que viven
// en tablas distintas, así que ninguna restricción los junta), dejan **un solo objeto**: uno gana con 201 y los demás de otro
// contenido reciben 409; los del contenido ganador reciben el mismo 201. Otra persona con la misma clave guarda lo suyo.
func TestPedidosALaVezConLaMismaClaveYOtroContenidoDejanUnSoloObjeto(t *testing.T) {
	const rondas = 15
	s := nuevoServidor(t)
	c, persona := s.nuevaCuenta("laura@ejemplo.test", false, true)
	otra, idOtra := s.nuevaCuenta("otra@ejemplo.test", true, true)
	n := 0
	for ronda := range rondas {
		clave := fmt.Sprintf("0192f3c4-eeee-4000-8000-%012d", ronda)
		cuerpos := []string{
			cuerpoDe("gasto", "1000", "2026-10-26", "4", conClave(clave)),
			cuerpoDe("gasto", "65000000", "2026-11-01", "4", arriendo+conClave(clave)),
			cuerpoDe("gasto", "65000000", "2026-08-15", "4", arriendo+conClave(clave)),
		}
		const pedidos = 9
		respuestas := make([]respuesta, pedidos+1)
		var listos, salida sync.WaitGroup
		listos.Add(1)
		for i := range pedidos + 1 {
			n++
			salida.Add(1)
			go func(i, n int) {
				defer salida.Done()
				listos.Wait()
				if i == pedidos { // la otra persona, con la misma clave y el primer contenido
					respuestas[i] = s.enviarSinContar(otra, n, cuerpos[0])
					return
				}
				respuestas[i] = s.enviarSinContar(c, n, cuerpos[i%3])
			}(i, n)
		}
		listos.Done()
		salida.Wait()

		movimientos, repeticiones := s.cuantosConClave(persona, clave), s.repeticionesConClave(persona, clave)
		ganador := -1
		switch {
		case movimientos == 1 && repeticiones == 0:
			ganador = 0
		case movimientos == 0 && repeticiones == 1:
			ganador = 1
		case movimientos == 1 && repeticiones == 1:
			// Un movimiento enlazado a su repetición es un solo guardado; sueltos serían dos (uno de cada contenido).
			if s.contar(`SELECT count(*) FROM movimiento m JOIN movimiento_recurrente r ON r.id = m.recurrente_id WHERE m.persona_id = $1::uuid AND m.clave_idempotencia = $2::uuid AND r.clave_idempotencia = $2::uuid`, persona, clave) != 1 {
				t.Fatalf("ronda %d: un movimiento y una repetición con la clave que no están enlazados: son dos objetos", ronda)
			}
			ganador = 2
		default:
			t.Fatalf("ronda %d: %d movimientos y %d repeticiones con la clave: debe quedar un solo objeto", ronda, movimientos, repeticiones)
		}
		var cuerpoGanador string
		for i, r := range respuestas[:pedidos] {
			if i%3 == ganador {
				if r.Codigo != 201 {
					t.Fatalf("ronda %d: el pedido %d (contenido ganador) dio %d %s", ronda, i, r.Codigo, r.Cuerpo)
				}
				if cuerpoGanador == "" {
					cuerpoGanador = r.Cuerpo
				}
				if r.Cuerpo != cuerpoGanador {
					t.Errorf("ronda %d: los 201 del contenido ganador difieren: %s y %s", ronda, r.Cuerpo, cuerpoGanador)
				}
			} else if r.Codigo != 409 || r.Cuerpo != reutilizada {
				t.Errorf("ronda %d: el pedido %d (otro contenido) dio %d %s, se esperaba 409", ronda, i, r.Codigo, r.Cuerpo)
			}
		}
		if o := respuestas[pedidos]; o.Codigo != 201 || s.cuantosConClave(idOtra, clave) != 1 {
			t.Errorf("ronda %d: la otra persona: %d %s, con la clave: %d", ronda, o.Codigo, o.Cuerpo, s.cuantosConClave(idOtra, clave))
		}
	}
}

// con pone la clave al final de un cuerpo JSON (que puede traer una repetición, con su propio objeto al final).
func con(cuerpo, clave string) string { return cuerpo[:len(cuerpo)-1] + conClave(clave) + "}" }

// Tabla de lo que es «el mismo contenido», contra la base y por HTTP: cada fila guarda `primero` con una clave y repite `repetido`
// con la misma clave. Con otro contenido, `409` y ni una fila nueva ni un cambio en lo guardado; con el mismo, `201` y el mismo
// cuerpo que la primera respuesta, también sin una fila nueva.
func TestLaTablaDeContenidoIgualYContenidoDistintoPorHTTP(t *testing.T) {
	s := nuevoServidor(t)
	c, _ := s.nuevaCuenta("laura@ejemplo.test", false, true)
	base := func(extra string) string { return cuerpoDe("gasto", "1000", "2026-10-26", "4", extra) }
	pasada := cuerpoDe("gasto", "65000000", "2026-08-15", "4", arriendo)
	futura := cuerpoDe("gasto", "65000000", "2026-11-01", "4", arriendo)
	casos := []struct {
		nombre, primero, repetido string
		igual                     bool
	}{
		{"idéntico", base(""), base(""), true},
		{"descripción omitida y null", base(""), base(`,"descripcion":null`), true},
		{"descripción omitida y vacía", base(""), base(`,"descripcion":""`), true},
		{"descripción omitida y con blancos", base(""), base(`,"descripcion":"   "`), true},
		{"descripción con blancos alrededor", base(`,"descripcion":" x "`), base(`,"descripcion":"x"`), true},
		{"repetición pasada idéntica", pasada, pasada, true},
		{"repetición futura idéntica", futura, futura, true},
		{"la descripción de una repetición futura no se guarda", futura, strings.Replace(futura, "Arriendo", "Otro", 1), true},
		{"descripción x y X", base(`,"descripcion":"x"`), base(`,"descripcion":"X"`), false},
		{"descripción x y omitida", base(`,"descripcion":"x"`), base(""), false},
		{"sin repetición y con repetición", base(""), base(arriendo), false},
		{"periodicidad distinta en una repetición pasada", pasada, strings.Replace(pasada, "mensual", "anual", 1), false},
		{"monto distinto en una repetición pasada", pasada, cuerpoDe("gasto", "65000001", "2026-08-15", "4", arriendo), false},
		{"descripción distinta en una repetición pasada", pasada, strings.Replace(pasada, "Arriendo", "Otro", 1), false},
		{"repetición pasada y movimiento solo", pasada, cuerpoDe("gasto", "65000000", "2026-08-15", "4", `,"descripcion":"Arriendo"`), false},
		{"monto distinto en una repetición futura", futura, cuerpoDe("gasto", "1", "2026-11-01", "4", arriendo), false},
		{"periodicidad distinta en una repetición futura", futura, strings.Replace(futura, "mensual", "anual", 1), false},
		{"monto distinto", base(""), cuerpoDe("gasto", "99900", "2026-10-26", "4", ""), false},
		{"fecha distinta", base(""), cuerpoDe("gasto", "1000", "2026-10-20", "4", ""), false},
		{"categoría distinta", base(""), cuerpoDe("gasto", "1000", "2026-10-26", "3", ""), false},
		{"medio distinto", base(""), strings.Replace(base(""), "transferencia", "efectivo", 1), false},
	}
	for i, caso := range casos {
		t.Run(caso.nombre, func(t *testing.T) {
			clave := fmt.Sprintf("0192f3c4-9999-4000-8000-%012d", i+1)
			primera := c.llamar("POST", rutaMovimientos, con(caso.primero, clave))
			if primera.Codigo != 201 {
				t.Fatalf("primer guardado: %d %s", primera.Codigo, primera.Cuerpo)
			}
			guardado, movimientos, repeticiones := s.foto(), s.contar(`SELECT count(*) FROM movimiento`), s.contar(`SELECT count(*) FROM movimiento_recurrente`)
			repetida := c.llamar("POST", rutaMovimientos, con(caso.repetido, clave))
			if caso.igual && (repetida.Codigo != 201 || repetida.Cuerpo != primera.Cuerpo) {
				t.Errorf("el mismo contenido: %d %s; se esperaba %s", repetida.Codigo, repetida.Cuerpo, primera.Cuerpo)
			}
			if !caso.igual && (repetida.Codigo != 409 || repetida.Cuerpo != reutilizada) {
				t.Errorf("otro contenido: %d %s; se esperaba 409 %s", repetida.Codigo, repetida.Cuerpo, reutilizada)
			}
			if m, r := s.contar(`SELECT count(*) FROM movimiento`), s.contar(`SELECT count(*) FROM movimiento_recurrente`); m != movimientos || r != repeticiones {
				t.Errorf("el pedido repetido dejó %d movimientos y %d repeticiones nuevos", m-movimientos, r-repeticiones)
			}
			if s.foto() != guardado {
				t.Error("el pedido repetido cambió lo guardado")
			}
		})
	}
}

// Dos pedidos a la vez con la misma clave, uno sin repetición y otro con repetición de fecha futura (tablas distintas, sin
// restricción que los junte): en cada ronda queda un solo objeto con la clave, un pedido recibe `201` y el otro `409`.
func TestLaCarreraEntreElMovimientoYLaRepeticionFuturaDejaUnObjetoUn201YUn409(t *testing.T) {
	const rondas = 20
	s := nuevoServidor(t)
	c, persona := s.nuevaCuenta("laura@ejemplo.test", false, true)
	for ronda := range rondas {
		clave := fmt.Sprintf("0192f3c4-ffff-4000-8000-%012d", ronda)
		cuerpos := []string{
			cuerpoDe("gasto", "1000", "2026-10-26", "4", conClave(clave)),
			cuerpoDe("gasto", "65000000", "2026-11-01", "4", arriendo+conClave(clave)),
		}
		var listos, salida sync.WaitGroup
		listos.Add(1)
		respuestas := make([]respuesta, 2)
		for i := range 2 {
			salida.Add(1)
			go func() {
				defer salida.Done()
				listos.Wait()
				respuestas[i] = s.enviarSinContar(c, 5000+ronda*2+i, cuerpos[i])
			}()
		}
		listos.Done()
		salida.Wait()
		objetos := s.cuantosConClave(persona, clave) + s.repeticionesConClave(persona, clave)
		if objetos != 1 {
			t.Errorf("ronda %d: %d objetos con la clave, se esperaba 1", ronda, objetos)
		}
		codigos := []int{respuestas[0].Codigo, respuestas[1].Codigo}
		if (codigos[0] != 201 || codigos[1] != 409) && (codigos[0] != 409 || codigos[1] != 201) {
			t.Errorf("ronda %d: respuestas %v, se esperaban un 201 y un 409", ronda, codigos)
		}
		for _, r := range respuestas {
			if r.Codigo == 409 && r.Cuerpo != reutilizada {
				t.Errorf("ronda %d: el 409 dijo %s", ronda, r.Cuerpo)
			}
		}
	}
}

// Corregir con PUT el movimiento guardado cambia su contenido: repetir el borrador con la misma clave es otro contenido, `409`,
// y queda una sola fila con el monto que dejó el PUT (el borrador se corrige guardando con una clave nueva).
func TestRepetirElBorradorDespuesDeUnPUTEs409YDejaElMontoDelPUT(t *testing.T) {
	formas(t, func(t *testing.T, android bool) {
		s := nuevoServidor(t)
		c, persona := s.nuevaCuenta("laura@ejemplo.test", android, true)
		borrador := cuerpoDe("gasto", "1000", "2026-10-26", "4", conClave(claveA))
		creado := s.crear(c, borrador)
		put := c.llamar("PUT", rutaMovimientos+"/"+*creado.MovimientoID, `{"tipo":"gasto","monto_centavos":2000,"fecha":"2026-10-26","categoria_id":4,"medio":"transferencia"}`)
		if put.Codigo != 200 {
			t.Fatalf("PUT: %d %s", put.Codigo, put.Cuerpo)
		}
		repetido := c.llamar("POST", rutaMovimientos, borrador)
		if repetido.Codigo != 409 || repetido.Cuerpo != reutilizada {
			t.Errorf("repetir el borrador tras el PUT: %d %s", repetido.Codigo, repetido.Cuerpo)
		}
		if n := s.cuantosConClave(persona, claveA); n != 1 || s.contar(`SELECT count(*) FROM movimiento`) != 1 {
			t.Errorf("filas tras repetir el borrador: %d con la clave y %d en total, se esperaba 1", n, s.contar(`SELECT count(*) FROM movimiento`))
		}
		if m := s.detalle(c, *creado.MovimientoID); m.MontoCentavos != 2000 {
			t.Errorf("el monto debe ser el del PUT: %d", m.MontoCentavos)
		}
		// Un PUT que deja el mismo contenido no cambia nada: repetir el borrador sigue siendo el mismo guardado.
		const otra = "0192f3c4-bbbb-4000-8000-0000000000d2"
		segundo := s.crear(c, cuerpoDe("gasto", "1000", "2026-10-26", "4", conClave(otra)))
		if r := c.llamar("PUT", rutaMovimientos+"/"+*segundo.MovimientoID, `{"tipo":"gasto","monto_centavos":1000,"fecha":"2026-10-26","categoria_id":4,"medio":"transferencia"}`); r.Codigo != 200 {
			t.Fatalf("PUT sin cambios: %d %s", r.Codigo, r.Cuerpo)
		}
		if r := c.llamar("POST", rutaMovimientos, cuerpoDe("gasto", "1000", "2026-10-26", "4", conClave(otra))); r.Codigo != 201 {
			t.Errorf("tras un PUT sin cambios: %d %s", r.Codigo, r.Cuerpo)
		}
	})
}
