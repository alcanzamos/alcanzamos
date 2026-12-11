//go:build integration

package pg_test

import (
	"context"
	"errors"
	"strings"
	"testing"
	"time"

	"github.com/jackc/pgx/v5/pgxpool"

	"github.com/alcanzamos/alcanzamos/api/src/fechas"
	"github.com/alcanzamos/alcanzamos/api/src/pg"
	"github.com/alcanzamos/alcanzamos/api/src/registro"
	"github.com/alcanzamos/alcanzamos/api/test/pgtest"
)

const (
	claveUno = "0192f3c4-dddd-4000-8000-000000000001"
	claveDos = "0192f3c4-dddd-4000-8000-000000000002"
)

func guardadoCon(persona, clave string, periodicidad fechas.Periodicidad, conMovimiento bool) registro.Guardado {
	return registro.Guardado{Persona: persona, Tipo: "gasto", Monto: 100, Fecha: ahora, CategoriaID: 1, Medio: "efectivo",
		Periodicidad: periodicidad, ConMovimiento: conMovimiento, Clave: clave}
}

func filas(t *testing.T, pool *pgxpool.Pool) (movimientos, repeticiones int) {
	t.Helper()
	return contar(t, pool, `SELECT count(*) FROM movimiento`), contar(t, pool, `SELECT count(*) FROM movimiento_recurrente`)
}

// Guardar con clave la deja en cada fila que crea; guardar otra vez con la misma clave de la misma persona no escribe nada y
// devuelve los ids de lo que ya estaba con Repetido (con otro contenido es ErrClaveReutilizada); otra persona con la misma clave guarda lo
// suyo; sin clave se guarda siempre.
func TestGuardarConClaveDevuelveLoYaGuardadoSinEscribir(t *testing.T) {
	e := nuevoEntorno(t)
	ctx := context.Background()
	repo := pg.NuevoMovimientos(e.pool)
	laura, beto := e.sembrar(t, "laura@ejemplo.test"), e.sembrar(t, "beto@ejemplo.test")

	casos := []struct {
		nombre                    string
		g                         registro.Guardado
		movimientos, repeticiones int // lo que deja un guardado
	}{
		{"movimiento solo", guardadoCon(laura, claveUno, "", true), 1, 0},
		{"repetición con su movimiento", guardadoCon(laura, claveDos, fechas.Mensual, true), 1, 1},
		{"repetición futura", guardadoCon(laura, "0192f3c4-dddd-4000-8000-000000000003", fechas.Mensual, false), 0, 1},
	}
	var m, r int
	for _, caso := range casos {
		primera, err := repo.Guardar(ctx, caso.g, ahora)
		if err != nil || primera.Repetido {
			t.Fatalf("%s: primer guardado: %+v, %v", caso.nombre, primera, err)
		}
		m, r = m+caso.movimientos, r+caso.repeticiones
		repetida, err := repo.Guardar(ctx, caso.g, ahora)
		if err != nil || !repetida.Repetido || repetida.MovimientoID != primera.MovimientoID || repetida.RecurrenteID != primera.RecurrenteID {
			t.Errorf("%s: repetido: %+v, %v; se esperaban los ids de %+v", caso.nombre, repetida, err, primera)
		}
		// El mismo contenido escrito de otra forma (la descripción vacía es la descripción nula) es el mismo guardado.
		vacia := ""
		igual := caso.g
		igual.Descripcion = &vacia
		if again, err := repo.Guardar(ctx, igual, ahora); err != nil || !again.Repetido || again.MovimientoID != primera.MovimientoID || again.RecurrenteID != primera.RecurrenteID {
			t.Errorf("%s: repetido con la descripción vacía: %+v, %v", caso.nombre, again, err)
		}
		if gm, gr := filas(t, e.pool); gm != m || gr != r {
			t.Errorf("%s: %d movimientos y %d repeticiones, se esperaban %d y %d", caso.nombre, gm, gr, m, r)
		}
		// La clave queda en cada fila que se creó, con la persona de la sesión.
		if n := contar(t, e.pool, `SELECT count(*) FROM movimiento WHERE persona_id = $1::uuid AND clave_idempotencia = $2::uuid`, laura, caso.g.Clave); n != caso.movimientos {
			t.Errorf("%s: %d movimientos con la clave, se esperaban %d", caso.nombre, n, caso.movimientos)
		}
		if n := contar(t, e.pool, `SELECT count(*) FROM movimiento_recurrente WHERE persona_id = $1::uuid AND clave_idempotencia = $2::uuid`, laura, caso.g.Clave); n != caso.repeticiones {
			t.Errorf("%s: %d repeticiones con la clave, se esperaban %d", caso.nombre, n, caso.repeticiones)
		}
		// Otra persona con la misma clave guarda lo suyo, no recibe lo de Laura.
		deBeto := caso.g
		deBeto.Persona = beto
		propio, err := repo.Guardar(ctx, deBeto, ahora)
		if err != nil || propio.Repetido || propio.MovimientoID == primera.MovimientoID && primera.MovimientoID != "" || propio.RecurrenteID == primera.RecurrenteID && primera.RecurrenteID != "" {
			t.Errorf("%s: la misma clave de otra persona: %+v, %v", caso.nombre, propio, err)
		}
		m, r = m+caso.movimientos, r+caso.repeticiones
	}

	// Sin clave se guarda siempre y la fila queda sin clave.
	for range 2 {
		if c, err := repo.Guardar(ctx, guardadoCon(laura, "", "", true), ahora); err != nil || c.Repetido || c.MovimientoID == "" {
			t.Fatalf("sin clave: %+v, %v", c, err)
		}
		m++
	}
	if gm, gr := filas(t, e.pool); gm != m || gr != r {
		t.Errorf("%d movimientos y %d repeticiones, se esperaban %d y %d", gm, gr, m, r)
	}
	if n := contar(t, e.pool, `SELECT count(*) FROM movimiento WHERE persona_id = $1::uuid AND clave_idempotencia IS NULL`, laura); n != 2 {
		t.Errorf("filas sin clave: %d, se esperaban 2", n)
	}
}

// esperarAQueUnGuardadoEspere espera a que alguna conexión de esta base esté esperando un candado (el INSERT que choca con la
// fila de otra transacción que todavía no confirma).
func esperarAQueUnGuardadoEspere(t *testing.T, pool *pgxpool.Pool) {
	t.Helper()
	limite := time.Now().Add(10 * time.Second)
	for time.Now().Before(limite) {
		if contar(t, pool, `SELECT count(*) FROM pg_stat_activity WHERE datname = current_database() AND wait_event_type = 'Lock'`) > 0 {
			return
		}
		time.Sleep(10 * time.Millisecond)
	}
	t.Fatal("el guardado no llegó a esperar el candado de la otra transacción")
}

type resultadoDeGuardar struct {
	creados registro.Creados
	err     error
}

// guardarMientrasOtraTransaccionTieneLaClave deja a otra transacción con la clave insertada y sin confirmar, lanza el guardado
// (que se queda esperando en el INSERT que choca) y termina esa transacción con `terminar` (commit o rollback).
func guardarMientrasOtraTransaccionTieneLaClave(t *testing.T, pool *pgxpool.Pool, insertar string, g registro.Guardado, confirmar bool) resultadoDeGuardar {
	t.Helper()
	ctx := context.Background()
	otra, err := pool.Begin(ctx)
	if err != nil {
		t.Fatal(err)
	}
	defer otra.Rollback(ctx) //nolint:errcheck // sin efecto tras el commit; si la prueba falla, no deja la conexión tomada
	if _, err := otra.Exec(ctx, insertar, g.Persona, g.Clave); err != nil {
		t.Fatal(err)
	}
	salida := make(chan resultadoDeGuardar, 1)
	go func() {
		c, err := pg.NuevoMovimientos(pool).Guardar(ctx, g, ahora)
		salida <- resultadoDeGuardar{c, err}
	}()
	esperarAQueUnGuardadoEspere(t, pool)
	if confirmar {
		err = otra.Commit(ctx)
	} else {
		err = otra.Rollback(ctx)
	}
	if err != nil {
		t.Fatal(err)
	}
	select {
	case r := <-salida:
		return r
	case <-time.After(10 * time.Second):
		t.Fatal("el guardado no terminó tras la otra transacción")
	}
	return resultadoDeGuardar{}
}

const (
	insertarMovimientoConClave   = `INSERT INTO movimiento (persona_id, tipo, monto, fecha, medio, categoria_id, clave_idempotencia) VALUES ($1::uuid, 'gasto', 100, '2026-11-10', 'efectivo', 1, $2::uuid)`
	insertarRepeticionConClave   = `INSERT INTO movimiento_recurrente (persona_id, tipo, categoria_id, periodicidad, monto_habitual, medio, inicio, clave_idempotencia) VALUES ($1::uuid, 'gasto', 1, 'mensual', 100, 'efectivo', '2026-11-10', $2::uuid)`
	idDelMovimientoDeLaOtraClave = `SELECT id::text FROM movimiento WHERE clave_idempotencia = $1::uuid`
)

// Dos guardados a la vez con la misma clave: el que llega segundo espera al que no ha confirmado y, cuando este confirma, el
// INSERT no inserta (`ON CONFLICT DO NOTHING`) y lee lo que guardó el otro. Queda una sola fila y el segundo la devuelve.
func TestUnGuardadoQueEsperaALaMismaClaveDevuelveLoQueGuardoElOtro(t *testing.T) {
	ctx := context.Background()
	e := nuevoEntorno(t)
	pool, laura := e.pool, e.sembrar(t, "laura@ejemplo.test")

	// Un movimiento solo.
	r := guardarMientrasOtraTransaccionTieneLaClave(t, pool, insertarMovimientoConClave, guardadoCon(laura, claveUno, "", true), true)
	var id string
	if err := pool.QueryRow(ctx, idDelMovimientoDeLaOtraClave, claveUno).Scan(&id); err != nil {
		t.Fatal(err)
	}
	if r.err != nil || !r.creados.Repetido || r.creados.MovimientoID != id || r.creados.RecurrenteID != "" {
		t.Errorf("movimiento solo: %+v, %v; se esperaba el movimiento %s", r.creados, r.err, id)
	}
	if m, rep := filas(t, pool); m != 1 || rep != 0 {
		t.Errorf("movimiento solo: %d movimientos y %d repeticiones, se esperaban 1 y 0", m, rep)
	}

	// La otra transacción guardó un movimiento sin repetición y este guardado trae repetición (otro contenido): inserta su
	// repetición y choca en el movimiento. Se descarta entera (no queda una repetición huérfana) y es ErrClaveReutilizada.
	r = guardarMientrasOtraTransaccionTieneLaClave(t, pool, insertarMovimientoConClave, guardadoCon(laura, claveDos, fechas.Mensual, true), true)
	if !errors.Is(r.err, registro.ErrClaveReutilizada) || r.creados.Repetido {
		t.Errorf("repetición descartada por otro contenido: %+v, %v; se esperaba ErrClaveReutilizada", r.creados, r.err)
	}
	if m, rep := filas(t, pool); m != 2 || rep != 0 {
		t.Errorf("tras descartar la repetición: %d movimientos y %d repeticiones, se esperaban 2 y 0", m, rep)
	}

	// La otra guardó una repetición futura (sin movimiento) y este guardado trae lo mismo: choca en la repetición.
	const claveTres = "0192f3c4-dddd-4000-8000-000000000003"
	r = guardarMientrasOtraTransaccionTieneLaClave(t, pool, insertarRepeticionConClave, guardadoCon(laura, claveTres, fechas.Mensual, false), true)
	var rec string
	if err := pool.QueryRow(ctx, `SELECT id::text FROM movimiento_recurrente WHERE clave_idempotencia = $1::uuid`, claveTres).Scan(&rec); err != nil {
		t.Fatal(err)
	}
	if r.err != nil || !r.creados.Repetido || r.creados.RecurrenteID != rec || r.creados.MovimientoID != "" {
		t.Errorf("repetición futura: %+v, %v; se esperaba la repetición %s", r.creados, r.err, rec)
	}
	if m, rep := filas(t, pool); m != 2 || rep != 1 {
		t.Errorf("repetición futura: %d movimientos y %d repeticiones, se esperaban 2 y 1", m, rep)
	}
}

// Si la otra transacción no confirma (se deshace), no hay nada que repetir: el guardado que esperaba inserta lo suyo.
func TestUnGuardadoQueEsperabaALaMismaClaveInsertaSiLaOtraSeDeshace(t *testing.T) {
	e := nuevoEntorno(t)
	pool, laura := e.pool, e.sembrar(t, "laura@ejemplo.test")
	r := guardarMientrasOtraTransaccionTieneLaClave(t, pool, insertarMovimientoConClave, guardadoCon(laura, claveUno, "", true), false)
	if r.err != nil || r.creados.Repetido || r.creados.MovimientoID == "" {
		t.Fatalf("%+v, %v", r.creados, r.err)
	}
	if n := contar(t, pool, `SELECT count(*) FROM movimiento WHERE persona_id = $1::uuid AND clave_idempotencia = $2::uuid`, laura, claveUno); n != 1 {
		t.Errorf("movimientos con la clave: %d, se esperaba 1", n)
	}
}

// Un fallo de la base al buscar la clave (en `movimiento` o en `movimiento_recurrente`) o con la base caída es un error de
// infraestructura: ni «repetido» ni un guardado a medias.
func TestUnFalloAlBuscarLaClaveNoGuardaNiDiceRepetido(t *testing.T) {
	ctx := context.Background()
	for _, tabla := range []string{"movimiento", "movimiento_recurrente"} {
		e := nuevoEntorno(t)
		pool, laura := e.pool, e.sembrar(t, "laura@ejemplo.test")
		if _, err := pool.Exec(ctx, `ALTER TABLE `+tabla+` DROP COLUMN clave_idempotencia`); err != nil { // la tabla es una constante de la prueba
			t.Fatal(err)
		}
		c, err := pg.NuevoMovimientos(pool).Guardar(ctx, guardadoCon(laura, claveUno, "", true), ahora)
		if err == nil || c.Repetido || errors.Is(err, registro.ErrCategoriaInvalida) || !strings.Contains(err.Error(), "buscar la clave") {
			t.Errorf("sin la columna de %s: %+v, %v", tabla, c, err)
		}
	}
	caida := pgtest.Nueva(t)
	caida.Close()
	if c, err := pg.NuevoMovimientos(caida).Guardar(ctx, guardadoCon("0192f3c4-0000-7000-8000-0000000000aa", claveUno, "", true), ahora); err == nil || c.Repetido {
		t.Errorf("con la base caída: %+v, %v", c, err)
	}
}

// Con clave y una persona que no existe el fallo sigue siendo el de la cuenta, no uno de la clave, y no queda nada.
func TestGuardarConClaveDeUnaPersonaInexistenteFallaComoSinClave(t *testing.T) {
	pool := pgtest.Nueva(t)
	repo := pg.NuevoMovimientos(pool)
	for _, p := range []fechas.Periodicidad{"", fechas.Mensual} {
		g := guardadoCon("0192f3c4-0000-7000-8000-0000000000aa", claveUno, p, true)
		if c, err := repo.Guardar(context.Background(), g, ahora); err == nil || c.Repetido || errors.Is(err, registro.ErrCategoriaInvalida) {
			t.Errorf("persona inexistente (periodicidad %q): %+v, %v", p, c, err)
		}
	}
	if m, r := filas(t, pool); m+r != 0 {
		t.Errorf("no queda nada guardado: %d y %d", m, r)
	}
}

// guardarConElCandadoDeLaClave tiene otra transacción con el candado de la clave (el que toma Guardar antes de buscar), lanza el
// guardado, que se queda esperando ese candado, y solo entonces guarda lo suyo (`insertar`) y confirma. Si Guardar buscara la
// clave antes de tomar el candado, no vería lo que la otra transacción guardó.
func guardarConElCandadoDeLaClave(t *testing.T, pool *pgxpool.Pool, insertar string, g registro.Guardado) resultadoDeGuardar {
	t.Helper()
	ctx := context.Background()
	otra, err := pool.Begin(ctx)
	if err != nil {
		t.Fatal(err)
	}
	defer otra.Rollback(ctx) //nolint:errcheck // sin efecto tras el commit
	if _, err := otra.Exec(ctx, `SELECT pg_advisory_xact_lock(hashtextextended($1::uuid::text || '|' || $2::uuid::text, 0))`, g.Persona, g.Clave); err != nil {
		t.Fatal(err)
	}
	salida := make(chan resultadoDeGuardar, 1)
	go func() {
		c, err := pg.NuevoMovimientos(pool).Guardar(ctx, g, ahora)
		salida <- resultadoDeGuardar{c, err}
	}()
	esperarAQueUnGuardadoEspere(t, pool)
	if _, err := otra.Exec(ctx, insertar, g.Persona, g.Clave); err != nil {
		t.Fatal(err)
	}
	if err := otra.Commit(ctx); err != nil {
		t.Fatal(err)
	}
	select {
	case r := <-salida:
		return r
	case <-time.After(10 * time.Second):
		t.Fatal("el guardado no terminó tras la otra transacción")
	}
	return resultadoDeGuardar{}
}

// El guardado toma el candado de (persona, clave) antes de buscar la clave: lo que otro guardado de la misma clave confirmó
// mientras este esperaba se ve en la búsqueda, también entre las dos tablas (un movimiento solo y una repetición futura no
// comparten ninguna restricción). Con el mismo contenido devuelve lo guardado; con otro, ErrClaveReutilizada; y no escribe nada.
func TestElGuardadoTomaElCandadoDeLaClaveAntesDeBuscarla(t *testing.T) {
	ctx := context.Background()
	e := nuevoEntorno(t)
	pool, laura := e.pool, e.sembrar(t, "laura@ejemplo.test")

	// La otra transacción guardó una repetición futura; este guardado es un movimiento solo (otro contenido).
	r := guardarConElCandadoDeLaClave(t, pool, insertarRepeticionConClave, guardadoCon(laura, claveUno, "", true))
	if !errors.Is(r.err, registro.ErrClaveReutilizada) || r.creados.Repetido {
		t.Errorf("movimiento solo contra una repetición guardada: %+v, %v; se esperaba ErrClaveReutilizada", r.creados, r.err)
	}
	if m, rep := filas(t, pool); m != 0 || rep != 1 {
		t.Errorf("tras el rechazo: %d movimientos y %d repeticiones, se esperaban 0 y 1", m, rep)
	}

	// La otra transacción guardó el mismo movimiento: se devuelve el suyo, sin escribir.
	r = guardarConElCandadoDeLaClave(t, pool, insertarMovimientoConClave, guardadoCon(laura, claveDos, "", true))
	var id string
	if err := pool.QueryRow(ctx, idDelMovimientoDeLaOtraClave, claveDos).Scan(&id); err != nil {
		t.Fatal(err)
	}
	if r.err != nil || !r.creados.Repetido || r.creados.MovimientoID != id {
		t.Errorf("el mismo movimiento: %+v, %v; se esperaba el %s", r.creados, r.err, id)
	}
	if m, rep := filas(t, pool); m != 1 || rep != 1 {
		t.Errorf("tras devolver lo guardado: %d movimientos y %d repeticiones, se esperaban 1 y 1", m, rep)
	}
}

// Qué es «el mismo contenido» (E13 clave de idempotencia): el pedido normalizado (tipo, monto, fecha, categoría, medio,
// descripción recortada o nula, y la periodicidad si se repite) contra lo guardado. Cada campo que cambia es otro contenido y no
// escribe nada; una repetición con fecha futura (sin movimiento) y un movimiento solo no se confunden; una repetición guardada
// cuyo movimiento ya se borró sigue siendo la misma.
func TestUnaClaveConOtroContenidoEsClaveReutilizadaYNoEscribeNada(t *testing.T) {
	ctx := context.Background()
	e := nuevoEntorno(t)
	repo := pg.NuevoMovimientos(e.pool)
	laura := e.sembrar(t, "laura@ejemplo.test")
	descripcion := "mercado"
	base := func(clave string, p fechas.Periodicidad, conMovimiento bool) registro.Guardado {
		g := guardadoCon(laura, clave, p, conMovimiento)
		g.Descripcion = &descripcion
		return g
	}
	cambios := map[string]func(g *registro.Guardado){
		"tipo":            func(g *registro.Guardado) { g.Tipo, g.CategoriaID = "ingreso", 17 },
		"monto":           func(g *registro.Guardado) { g.Monto++ },
		"fecha":           func(g *registro.Guardado) { g.Fecha = g.Fecha.AddDate(0, 0, -1) },
		"categoría":       func(g *registro.Guardado) { g.CategoriaID = 2 },
		"medio":           func(g *registro.Guardado) { g.Medio = "transferencia" },
		"descripción":     func(g *registro.Guardado) { otra := "Mercado"; g.Descripcion = &otra },
		"sin descripción": func(g *registro.Guardado) { g.Descripcion = nil },
	}
	tipos := []struct {
		nombre string
		g      registro.Guardado
	}{
		{"movimiento solo", base("0192f3c4-dddd-4000-8000-0000000000a1", "", true)},
		{"repetición con su movimiento", base("0192f3c4-dddd-4000-8000-0000000000a2", fechas.Mensual, true)},
		{"repetición futura", base("0192f3c4-dddd-4000-8000-0000000000a3", fechas.Mensual, false)},
	}
	for _, tipo := range tipos {
		if _, err := repo.Guardar(ctx, tipo.g, ahora); err != nil {
			t.Fatalf("%s: %v", tipo.nombre, err)
		}
	}
	instantanea := func() string {
		var f string
		if err := e.pool.QueryRow(ctx, `SELECT COALESCE((SELECT string_agg(to_jsonb(m)::text, '|' ORDER BY id) FROM movimiento m), '') || '#' || COALESCE((SELECT string_agg(to_jsonb(r)::text, '|' ORDER BY id) FROM movimiento_recurrente r), '')`).Scan(&f); err != nil {
			t.Fatal(err)
		}
		return f
	}
	guardado := instantanea()
	for _, tipo := range tipos {
		for campo, cambiar := range cambios {
			if tipo.g.Periodicidad != "" && !tipo.g.ConMovimiento && strings.HasSuffix(campo, "descripción") {
				continue // la descripción de una repetición con fecha futura no se guarda en ninguna parte: no hay con qué compararla
			}
			g := tipo.g
			cambiar(&g)
			if c, err := repo.Guardar(ctx, g, ahora); !errors.Is(err, registro.ErrClaveReutilizada) || c.Repetido {
				t.Errorf("%s con otro %s: %+v, %v; se esperaba ErrClaveReutilizada", tipo.nombre, campo, c, err)
			}
		}
	}
	// Otra repetición, o repetir un guardado que no se repetía (y al revés), también es otro contenido.
	for _, caso := range []struct {
		nombre string
		g      registro.Guardado
	}{
		{"otra periodicidad", base(tipos[1].g.Clave, fechas.Semanal, true)},
		{"otra periodicidad futura", base(tipos[2].g.Clave, fechas.Anual, false)},
		{"repetición en un movimiento solo", base(tipos[0].g.Clave, fechas.Mensual, true)},
		{"movimiento solo en una repetición", base(tipos[1].g.Clave, "", true)},
		{"movimiento solo en una repetición futura", base(tipos[2].g.Clave, "", true)},
		{"repetición futura en un movimiento solo", base(tipos[0].g.Clave, fechas.Mensual, false)},
	} {
		if c, err := repo.Guardar(ctx, caso.g, ahora); !errors.Is(err, registro.ErrClaveReutilizada) || c.Repetido {
			t.Errorf("%s: %+v, %v; se esperaba ErrClaveReutilizada", caso.nombre, c, err)
		}
	}
	if instantanea() != guardado {
		t.Error("un guardado rechazado cambió lo guardado")
	}

	// Lo mismo se reconoce: también una repetición guardada con movimiento a la que le borraron el movimiento, y una repetición
	// futura repetida cuando su fecha ya llegó (ConMovimiento es verdadero ahora y no cambia el contenido).
	if _, err := e.pool.Exec(ctx, `DELETE FROM movimiento WHERE persona_id = $1::uuid AND clave_idempotencia = $2::uuid`, laura, tipos[1].g.Clave); err != nil {
		t.Fatal(err)
	}
	if c, err := repo.Guardar(ctx, tipos[1].g, ahora); err != nil || !c.Repetido || c.MovimientoID != "" || c.RecurrenteID == "" {
		t.Errorf("repetición a la que le borraron el movimiento: %+v, %v", c, err)
	}
	llegada := tipos[2].g
	llegada.ConMovimiento = true
	if c, err := repo.Guardar(ctx, llegada, ahora); err != nil || !c.Repetido || c.MovimientoID != "" || c.RecurrenteID == "" {
		t.Errorf("repetición futura repetida cuando su fecha ya llegó: %+v, %v", c, err)
	}
	if m, rep := filas(t, e.pool); m != 1 || rep != 2 {
		t.Errorf("%d movimientos y %d repeticiones, se esperaban 1 y 2", m, rep)
	}
}
