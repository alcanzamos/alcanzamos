//go:build integration

package bd_test

import (
	"context"
	"strings"
	"testing"

	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/jackc/pgx/v5/stdlib"
	"github.com/pressly/goose/v3"

	"github.com/alcanzamos/alcanzamos/api/migraciones"
	"github.com/alcanzamos/alcanzamos/api/test/pgtest"
)

const migracion0010 = "0010_clave_idempotencia.sql"

// tablasConClave son las dos tablas que guardan la clave de idempotencia del guardado, con su restricción única por persona.
var tablasConClave = map[string]string{
	"movimiento":            "uq_movimiento_persona_clave_idempotencia",
	"movimiento_recurrente": "uq_movimiento_recurrente_persona_clave_idempotencia",
}

// adultaConCorreo crea una persona adulta con su perfil en una sola transacción.
func adultaConCorreo(t *testing.T, pool *pgxpool.Pool, correo string) string {
	t.Helper()
	ctx := context.Background()
	tx, err := pool.Begin(ctx)
	if err != nil {
		t.Fatal(err)
	}
	var id string
	if err := tx.QueryRow(ctx, `INSERT INTO persona (nombre, etapa) VALUES ('Prueba', 'adulta') RETURNING id::text`).Scan(&id); err != nil {
		t.Fatal(err)
	}
	if _, err := tx.Exec(ctx, `INSERT INTO perfil_adulto (persona_id, correo, correo_verificado) VALUES ($1::uuid, $2, true)`, id, correo); err != nil {
		t.Fatal(err)
	}
	if err := tx.Commit(ctx); err != nil {
		t.Fatal(err)
	}
	return id
}

// guardarConClave inserta un gasto o una repetición de la persona con la clave dada (vacía es sin clave).
func guardarConClave(pool *pgxpool.Pool, tabla, persona, clave string) error {
	var clavePg any
	if clave != "" {
		clavePg = clave
	}
	consultas := map[string]string{
		"movimiento":            `INSERT INTO movimiento (persona_id, tipo, monto, fecha, medio, categoria_id, clave_idempotencia) VALUES ($1::uuid, 'gasto', 1000, '2026-12-11', 'efectivo', 1, $2::uuid)`,
		"movimiento_recurrente": `INSERT INTO movimiento_recurrente (persona_id, tipo, categoria_id, periodicidad, monto_habitual, medio, inicio, clave_idempotencia) VALUES ($1::uuid, 'gasto', 1, 'mensual', 1000, 'efectivo', '2027-01-05', $2::uuid)`,
	}
	_, err := pool.Exec(context.Background(), consultas[tabla], persona, clavePg)
	return err
}

func columnasDeLaClave(t *testing.T, pool *pgxpool.Pool) int {
	t.Helper()
	var n int
	if err := pool.QueryRow(context.Background(), `SELECT count(*) FROM information_schema.columns WHERE table_schema = 'public' AND column_name = 'clave_idempotencia'`).Scan(&n); err != nil {
		t.Fatal(err)
	}
	return n
}

// 0010 (clave de idempotencia del guardado): sobre una base con datos de la 0009, subir deja la clave nula en todas las filas y
// no cambia ninguna otra columna; las dos columnas son uuid, nulas, sin valor por defecto y con comentario; cada tabla trae su
// restricción única por persona; bajar quita las columnas y las restricciones sin tocar las filas, y vuelve a subir.
func TestMigracion0010ClaveDeIdempotenciaSobreDatosCargados(t *testing.T) {
	ctx := context.Background()
	pool := pgtest.NuevaSinMigrar(t)
	p, err := goose.NewProvider(goose.DialectPostgres, stdlib.OpenDBFromPool(pool), migraciones.SQL)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := p.UpTo(ctx, 9); err != nil {
		t.Fatalf("subir hasta la 0009: %v", err)
	}
	laura := adultaConCorreo(t, pool, "laura@ejemplo.test")
	for _, sembrar := range []string{ // con la forma que dejan las migraciones hasta la 0009: sin la columna de la clave
		`INSERT INTO movimiento (persona_id, tipo, monto, fecha, medio, categoria_id) VALUES ($1::uuid, 'gasto', 25000, '2026-10-20', 'efectivo', 1)`,
		`INSERT INTO movimiento_recurrente (persona_id, tipo, categoria_id, periodicidad, monto_habitual, medio, inicio) VALUES ($1::uuid, 'gasto', 10, 'mensual', 1690000, 'efectivo', '2026-08-05')`,
	} {
		if _, err := pool.Exec(ctx, sembrar, laura); err != nil {
			t.Fatal(err)
		}
	}
	antes := map[string]string{}
	for tabla := range tablasConClave {
		antes[tabla] = filasSinLaClave(t, pool, tabla)
		if antes[tabla] == "" {
			t.Fatalf("la siembra no dejó filas en %s", tabla)
		}
	}

	if r, err := p.UpByOne(ctx); err != nil || r.Source.Path != migracion0010 {
		t.Fatalf("subir la 0010: %+v, %v", r, err)
	}
	for tabla, restriccion := range tablasConClave {
		if despues := filasSinLaClave(t, pool, tabla); despues != antes[tabla] {
			t.Errorf("%s: la 0010 cambió filas\nantes:   %s\ndespués: %s", tabla, antes[tabla], despues)
		}
		var tipo, nulo string
		var defecto *string
		var comentario *string
		if err := pool.QueryRow(ctx,
			`SELECT data_type, is_nullable, column_default, col_description(($1::text)::regclass, ordinal_position) FROM information_schema.columns
			 WHERE table_schema = 'public' AND table_name = $1::text AND column_name = 'clave_idempotencia'`, tabla).Scan(&tipo, &nulo, &defecto, &comentario); err != nil {
			t.Fatalf("columna de %s: %v", tabla, err)
		}
		if tipo != "uuid" || nulo != "YES" || defecto != nil || comentario == nil || *comentario == "" {
			t.Errorf("%s.clave_idempotencia: tipo %s, nulo %s, defecto %v, comentario %v", tabla, tipo, nulo, defecto, comentario)
		}
		var definicion string
		if err := pool.QueryRow(ctx, `SELECT pg_get_constraintdef(oid) FROM pg_constraint WHERE conrelid = ($1::text)::regclass AND conname = $2`, tabla, restriccion).Scan(&definicion); err != nil || definicion != "UNIQUE (persona_id, clave_idempotencia)" {
			t.Errorf("restricción %s: %q (%v)", restriccion, definicion, err)
		}
		var conClave int
		if err := pool.QueryRow(ctx, `SELECT count(*) FROM `+tabla+` WHERE clave_idempotencia IS NOT NULL`).Scan(&conClave); err != nil || conClave != 0 { // la tabla es una constante de la prueba
			t.Errorf("%s: %d filas con clave tras subir, se esperaban 0 (%v)", tabla, conClave, err)
		}
	}

	if r, err := p.Down(ctx); err != nil || r.Source.Path != migracion0010 {
		t.Fatalf("bajar la 0010: %+v, %v", r, err)
	}
	if n := columnasDeLaClave(t, pool); n != 0 {
		t.Errorf("tras bajar quedan %d columnas clave_idempotencia", n)
	}
	for tabla, restriccion := range tablasConClave {
		var n int
		if err := pool.QueryRow(ctx, `SELECT count(*) FROM pg_constraint WHERE conname = $1`, restriccion).Scan(&n); err != nil || n != 0 {
			t.Errorf("tras bajar queda la restricción %s (%v)", restriccion, err)
		}
		if despues := filasSinLaClave(t, pool, tabla); despues != antes[tabla] {
			t.Errorf("%s: bajar la 0010 cambió filas", tabla)
		}
	}
	if r, err := p.UpByOne(ctx); err != nil || r.Source.Path != migracion0010 {
		t.Fatalf("volver a subir la 0010: %+v, %v", r, err)
	}
	if n := columnasDeLaClave(t, pool); n != len(tablasConClave) {
		t.Errorf("tras volver a subir hay %d columnas clave_idempotencia", n)
	}
}

// filasSinLaClave es lo guardado en la tabla, una fila por línea, sin `clave_idempotencia` (que no existe antes de la 0010).
func filasSinLaClave(t *testing.T, pool *pgxpool.Pool, tabla string) string {
	t.Helper()
	var filas string
	if err := pool.QueryRow(context.Background(),
		`SELECT COALESCE(string_agg((to_jsonb(x) - 'clave_idempotencia')::text, E'\n' ORDER BY (to_jsonb(x) - 'clave_idempotencia')::text), '') FROM `+tabla+` x`).Scan(&filas); err != nil { // la tabla es una constante de la prueba
		t.Fatal(err)
	}
	return filas
}

// La restricción única es por persona: la misma clave dos veces para la misma persona choca (23505) y nada cambia; la misma
// clave de otra persona entra; sin clave no choca nunca; una fila compartida sin persona tampoco choca (los nulos no chocan).
// Con `ON CONFLICT (persona_id, clave_idempotencia) DO NOTHING` el repetido no inserta ni devuelve fila.
func TestLaClaveDeIdempotenciaEsUnicaPorPersonaEnLasDosTablas(t *testing.T) {
	ctx := context.Background()
	pool := pgtest.Nueva(t)
	laura := adultaConCorreo(t, pool, "laura@ejemplo.test")
	beto := adultaConCorreo(t, pool, "beto@ejemplo.test")
	const k1, k2 = "a0000000-0000-4000-8000-000000000001", "a0000000-0000-4000-8000-000000000002"

	for tabla, restriccion := range tablasConClave {
		if err := guardarConClave(pool, tabla, laura, k1); err != nil {
			t.Fatalf("%s: primer guardado: %v", tabla, err)
		}
		if got := violacion(guardarConClave(pool, tabla, laura, k1)); got != "23505 "+restriccion {
			t.Errorf("%s: la misma clave de la misma persona: %s; se esperaba 23505 %s", tabla, got, restriccion)
		}
		if n := contar(t, pool, tabla); n != 1 {
			t.Errorf("%s: el guardado repetido dejó %d filas, se esperaba 1", tabla, n)
		}
		for _, caso := range []struct{ que, persona, clave string }{
			{"la misma clave de otra persona", beto, k1},
			{"otra clave de la misma persona", laura, k2},
			{"sin clave, una vez", laura, ""},
			{"sin clave, otra vez", laura, ""},
		} {
			if err := guardarConClave(pool, tabla, caso.persona, caso.clave); err != nil {
				t.Errorf("%s: %s: %v", tabla, caso.que, err)
			}
		}
		if n := contar(t, pool, tabla); n != 5 {
			t.Errorf("%s: %d filas, se esperaban 5", tabla, n)
		}
	}

	// ON CONFLICT: el segundo guardado de (laura, k1) no inserta y no devuelve fila; el de otra clave sí.
	var id string
	err := pool.QueryRow(ctx,
		`INSERT INTO movimiento (persona_id, tipo, monto, fecha, medio, categoria_id, clave_idempotencia) VALUES ($1::uuid, 'gasto', 1, '2026-12-11', 'efectivo', 1, $2::uuid)
		 ON CONFLICT (persona_id, clave_idempotencia) DO NOTHING RETURNING id::text`, laura, k1).Scan(&id)
	if err == nil || !strings.Contains(err.Error(), "no rows") {
		t.Errorf("ON CONFLICT con la clave repetida debía no devolver fila: %q, %v", id, err)
	}
	if n := contar(t, pool, "movimiento"); n != 5 {
		t.Errorf("ON CONFLICT insertó: %d filas, se esperaban 5", n)
	}

	// Una clave que no es uuid la rechaza el tipo (22P02) y nada cambia.
	if got := violacion(guardarConClave(pool, "movimiento", laura, "no-es-uuid")); !strings.HasPrefix(got, "22P02") {
		t.Errorf("clave que no es uuid: %s; se esperaba 22P02", got)
	}

	// Una fila compartida sin persona (la titular borró su cuenta) con la misma clave dos veces: los nulos no chocan.
	tx, err := pool.Begin(ctx)
	if err != nil {
		t.Fatal(err)
	}
	var hogar string
	if err := tx.QueryRow(ctx, `INSERT INTO hogar (nombre, creado_en, administrador_id) VALUES ('Casa', '2026-12-01', $1::uuid) RETURNING id::text`, laura).Scan(&hogar); err != nil {
		t.Fatal(err)
	}
	if _, err := tx.Exec(ctx, `INSERT INTO miembro_hogar (persona_id, hogar_id) VALUES ($1::uuid, $2::uuid)`, laura, hogar); err != nil {
		t.Fatal(err)
	}
	if err := tx.Commit(ctx); err != nil {
		t.Fatal(err)
	}
	for range 2 {
		if _, err := pool.Exec(ctx,
			`INSERT INTO movimiento (persona_id, hogar_id, tipo, monto, fecha, medio, categoria_id, clave_idempotencia) VALUES (NULL, $1::uuid, 'gasto', 1, '2026-12-11', 'efectivo', 1, $2::uuid)`, hogar, k1); err != nil {
			t.Errorf("dos filas compartidas sin persona con la misma clave: %v", err)
		}
	}

	// Borrar la fila borra su clave: guardar otra vez con la misma crea otra.
	if _, err := pool.Exec(ctx, `DELETE FROM movimiento WHERE persona_id = $1::uuid AND clave_idempotencia = $2::uuid`, laura, k1); err != nil {
		t.Fatal(err)
	}
	if err := guardarConClave(pool, "movimiento", laura, k1); err != nil {
		t.Errorf("guardar otra vez tras borrar: %v", err)
	}
}
