//go:build integration

// Guardar dos veces el mismo borrador, por HTTP y contra PostgreSQL: la clave de idempotencia de `POST /api/v1/movimientos`
// (el `id_borrador` de la respuesta del chat) deja una sola fila por persona y clave, en `movimiento` y en
// `movimiento_recurrente`. Solo datos sintéticos. La hora es el 26 de octubre de 2026 a las 10:00 en Colombia.
package registro_test

import (
	"context"
	"fmt"
	"sync"
	"testing"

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
